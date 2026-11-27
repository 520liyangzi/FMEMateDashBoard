"""Per-Job report-create MTTR, joined through C -> AE and qualified by any allowlisted alarm."""
from contextlib import contextmanager, closing
from datetime import datetime, timezone, date
import hashlib
import json
import math
import sqlite3
import tempfile
from alarm_mttr import (_rows, _occurrence, _job_key, _id, _valid_id, _valid_value,
                        _display_name, _policy_names, normalize_allowlist,
                        _max_duration_hours, _cap_seconds)
from mttr_import import MttrImportError

TABLE_COLUMNS = {
    'ticket_report_alarms': ('signature', 'ticket_id', 'alarm_id'),
    'ticket_report_job_alarms': ('signature', 'job_id', 'alarm_id'),
    'ticket_report_jobs': ('job_id', 'ticket_id', 'created_at', 'reported_at', 'seconds', 'assignee', 'person_key'),
    'ticket_report_time_issues': ('job_id', 'reason'),
    'ticket_report_allowlist': ('alarm_id',),
    'ticket_report_names': ('person_key', 'name'),
    'ticket_report_settings': ('key', 'value'),
}
CALCULATION_VERSION = 'job-report-v3-any-alarm'
TIME_ISSUES = {'missing_report','missing_create','invalid_date','negative_duration'}
TABLES = set(TABLE_COLUMNS) | {'ticket_report_winners'}
SCHEMA = '''
CREATE TABLE IF NOT EXISTS ticket_report_alarms(signature TEXT PRIMARY KEY,ticket_id TEXT NOT NULL,alarm_id TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ticket_report_alarm_ticket ON ticket_report_alarms(ticket_id);
CREATE TABLE IF NOT EXISTS ticket_report_job_alarms(signature TEXT PRIMARY KEY,job_id TEXT NOT NULL,alarm_id TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ticket_report_alarm_job ON ticket_report_job_alarms(job_id);
CREATE TABLE IF NOT EXISTS ticket_report_jobs(job_id TEXT PRIMARY KEY,ticket_id TEXT NOT NULL,created_at TEXT NOT NULL,reported_at TEXT NOT NULL,seconds REAL,assignee TEXT NOT NULL,person_key TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ticket_report_job_ticket ON ticket_report_jobs(ticket_id);
CREATE TABLE IF NOT EXISTS ticket_report_time_issues(job_id TEXT PRIMARY KEY,reason TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ticket_report_allowlist(alarm_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS ticket_report_names(person_key TEXT PRIMARY KEY,name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ticket_report_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ticket_report_winners(ticket_id TEXT PRIMARY KEY,job_id TEXT NOT NULL,day TEXT NOT NULL,seconds REAL NOT NULL,alarm_count INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ticket_report_winner_day ON ticket_report_winners(day);
INSERT OR IGNORE INTO ticket_report_settings VALUES('revision',lower(hex(randomblob(16))));
'''


def setting(db, key, default=None):
    row = db.execute('SELECT value FROM ticket_report_settings WHERE key=?', (key,)).fetchone()
    return json.loads(row[0]) if row and key != 'revision' else row[0] if row else default


def save_setting(db, key, value):
    db.execute('INSERT OR REPLACE INTO ticket_report_settings VALUES(?,?)', (key, json.dumps(value, ensure_ascii=False)))


def refresh(db):
    db.execute('DELETE FROM ticket_report_winners')
    # Keep the existing cache schema for backups, with one key per Job in this version.
    db.execute('''INSERT INTO ticket_report_winners
        WITH alarm_sets AS (
            SELECT a.job_id,count(*) AS alarm_count,
                   count(w.alarm_id) AS matching_alarm_count
            FROM ticket_report_job_alarms a LEFT JOIN ticket_report_allowlist w USING(alarm_id)
            GROUP BY a.job_id
        )
        SELECT j.job_id,j.job_id,substr(j.created_at,1,10),j.seconds,a.alarm_count
        FROM ticket_report_jobs j JOIN alarm_sets a USING(job_id)
        WHERE j.seconds IS NOT NULL AND a.matching_alarm_count>0''')
    db.execute("INSERT OR REPLACE INTO ticket_report_settings VALUES('revision',lower(hex(randomblob(16))))")
    save_setting(db,'calculation',CALCULATION_VERSION)


def upgrade(db):
    # Rebuild previous eligibility results from retained C/AE links when rules change.
    # Legacy AD-only imports still require the original alarm files.
    if setting(db,'calculation') != CALCULATION_VERSION:
        refresh(db)


@contextmanager
def stage_import(content, filename, source):
    """Stage the entire input on disk, including unknown alarm IDs and invalid Job times."""
    with tempfile.TemporaryDirectory(prefix='fmemate-ticket-') as tmp, closing(sqlite3.connect(tmp+'/stage.db')) as staged:
        staged.executescript(SCHEMA)
        table = 'ticket_report_job_alarms' if source == 'alarm' else 'ticket_report_jobs'
        stats = dict.fromkeys(('sourceRows','validRows','missingJobIds','missingAlarmIds','missingAlarmSN',
                               'missingAssignees','invalidDates','negativeDurations','duplicateRows','addedRows'),0)
        with _rows(content, filename) as (name, meta, rows):
            stats.update(filename=name,sheetName=meta['sheetName'],importedAt=datetime.now(timezone.utc).isoformat())
            for row in rows:
                if row['_row'] == 1:
                    continue
                stats['sourceRows'] += 1
                job = _job_key(row.get('AE' if source == 'alarm' else 'C',''))
                if not _valid_value(job):
                    stats['missingJobIds'] += 1
                    continue
                if source == 'alarm':
                    alarm = _id(row.get('B',''))
                    if not _valid_id(alarm):
                        alarm = ''
                        stats['missingAlarmIds'] += 1
                    sn = _id(row.get('A',''))
                    if _valid_value(sn):
                        signature = 'sn:'+sn
                    else:
                        stats['missingAlarmSN'] += 1
                        values = {k:v for k,v in row.items() if not k.startswith('_')}
                        signature = 'row:'+hashlib.sha256(json.dumps(values,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
                    staged.execute('INSERT OR REPLACE INTO ticket_report_job_alarms VALUES(?,?,?)',(signature,job,alarm))
                else:
                    ticket = _job_key(row.get('B',''))
                    if not _valid_value(ticket):
                        ticket = ''
                    created = _occurrence(row.get('G',''),meta['date1904'])
                    reported = _occurrence(row.get('H',''),meta['date1904'])
                    seconds = None
                    reason = ''
                    if not str(row.get('H','')).strip():
                        reason = 'missing_report'
                    elif not str(row.get('G','')).strip():
                        reason = 'missing_create'
                    elif created is None or reported is None:
                        reason = 'invalid_date'
                    if created is None or reported is None:
                        stats['invalidDates'] += 1
                    else:
                        delta = (reported-created).total_seconds()
                        if delta < 0:
                            stats['negativeDurations'] += 1
                            reason = 'negative_duration'
                        else:
                            seconds = delta
                    if reason:
                        staged.execute('INSERT OR REPLACE INTO ticket_report_time_issues VALUES(?,?)',(job,reason))
                    else:
                        staged.execute('DELETE FROM ticket_report_time_issues WHERE job_id=?',(job,))
                    person = _display_name(row.get('AL',''))
                    if not _valid_value(person):
                        person = ''
                        stats['missingAssignees'] += 1
                    staged.execute('INSERT OR REPLACE INTO ticket_report_jobs VALUES(?,?,?,?,?,?,?)',
                                   (job,ticket,created.isoformat() if created else '',reported.isoformat() if reported else '',
                                    seconds,person,person.casefold()))
                stats['validRows'] += 1
        unique = staged.execute(f'SELECT count(*) FROM {table}').fetchone()[0]
        stats['duplicateRows'] = stats['validRows']-unique
        if not unique:
            raise MttrImportError('没有可关联的记录，请核对 Job C 列与告警 AE 列的 jb_id。 / No linked rows. Check Job C and alarm AE job IDs.', stats)
        yield stats, staged


def merge_import(db, staged, source, allowlist=None):
    stats, incoming = staged
    stats = dict(stats)
    table = 'ticket_report_job_alarms' if source == 'alarm' else 'ticket_report_jobs'
    columns = TABLE_COLUMNS[table]
    previous = db.execute(f'SELECT count(*) FROM {table}').fetchone()[0]
    db.executemany(f'INSERT OR REPLACE INTO {table} VALUES({",".join("?" for _ in columns)})',
                   incoming.execute(f'SELECT {",".join(columns)} FROM {table} ORDER BY rowid'))
    if source == 'job':
        db.executemany('DELETE FROM ticket_report_time_issues WHERE job_id=?',incoming.execute('SELECT job_id FROM ticket_report_jobs'))
        db.executemany('INSERT INTO ticket_report_time_issues VALUES(?,?)',incoming.execute('SELECT job_id,reason FROM ticket_report_time_issues'))
    added = db.execute(f'SELECT count(*) FROM {table}').fetchone()[0]-previous
    unique = incoming.execute(f'SELECT count(*) FROM {table}').fetchone()[0]
    stats['addedRows'] = added
    if source == 'alarm':
        stats['duplicateRows'] = stats['validRows']-added
        if allowlist is not None:
            replace_allowlist(db, allowlist)
    else:
        stats.update(mappedJobs=unique,existingJobs=unique-added,personColumn='AL')
    save_setting(db,'lastImport' if source == 'alarm' else 'lastJobImport',stats)
    refresh(db)
    return get_dataset(db)


def replace_allowlist(db, value):
    ids = normalize_allowlist(value)
    db.execute('DELETE FROM ticket_report_allowlist')
    db.executemany('INSERT INTO ticket_report_allowlist VALUES(?)',((v,) for v in ids))


def update_allowlist(db, payload):
    if not isinstance(payload,dict) or set(payload) != {'allowlist'}:
        raise MttrImportError('请提供告警白名单 / Supply an alarm allowlist.')
    replace_allowlist(db,payload['allowlist'])
    refresh(db)
    return get_dataset(db)


def policy(db):
    return dict(mode=setting(db,'mode','all'),names=[r[0] for r in db.execute('SELECT name FROM ticket_report_names ORDER BY rowid')])


def update_policy(db, payload):
    if set(payload) != {'mode','names'} or payload['mode'] not in ('all','include','exclude'):
        raise MttrImportError('人员规则无效 / Invalid personnel policy.')
    names = _policy_names(payload['names'])
    if payload['mode'] != 'all' and not names:
        raise MttrImportError('请至少提供一个姓名 / Supply at least one name.')
    save_setting(db,'mode',payload['mode'])
    db.execute('DELETE FROM ticket_report_names')
    db.executemany('INSERT INTO ticket_report_names VALUES(?,?)',names.items())
    refresh(db)
    return get_dataset(db)


def cohort(db, hours=None):
    max_hours = _max_duration_hours(hours)
    query = ''' FROM ticket_report_winners w JOIN ticket_report_jobs j USING(job_id)
        JOIN (SELECT person_key,min(assignee) AS display_name FROM ticket_report_jobs
              WHERE person_key<>'' GROUP BY person_key) n USING(person_key) WHERE 1=1'''
    mode = policy(db)['mode']
    if mode != 'all':
        query += (' AND EXISTS' if mode == 'include' else ' AND NOT EXISTS') + ' (SELECT 1 FROM ticket_report_names p WHERE p.person_key=j.person_key)'
    values = []
    if max_hours is not None:
        query += ' AND w.seconds<=?'
        values.append(_cap_seconds(max_hours))
    return query, values


def get_dataset(db, max_duration_hours=None):
    query, values = cohort(db,max_duration_hours)
    days, people = {}, []
    total_alarms = 0
    for day, person, count, seconds, alarms in db.execute('SELECT w.day,n.display_name,count(*),sum(w.seconds),sum(w.alarm_count)'+query+' GROUP BY w.day,n.display_name ORDER BY w.day,n.display_name',values):
        item = days.setdefault(day,dict(date=day,count=0,totalSeconds=0))
        item['count'] += count
        item['totalSeconds'] += seconds
        people.append(dict(date=day,assignee=person,count=count,totalSeconds=seconds))
        total_alarms += alarms
    dates = sorted(days)
    winners = db.execute('SELECT count(*) FROM ticket_report_winners').fetchone()[0]
    uncapped_query, uncapped_values = cohort(db)
    named = db.execute('SELECT count(*)'+uncapped_query,uncapped_values).fetchone()[0]
    missing = db.execute("SELECT count(*) FROM ticket_report_winners JOIN ticket_report_jobs USING(job_id) WHERE person_key=''").fetchone()[0]
    no_alarms = db.execute('SELECT count(*) FROM ticket_report_jobs j WHERE NOT EXISTS(SELECT 1 FROM ticket_report_job_alarms a WHERE a.job_id=j.job_id)').fetchone()[0]
    total_jobs = db.execute('SELECT count(*) FROM ticket_report_jobs').fetchone()[0]
    issues = dict(db.execute('''SELECT coalesce(i.reason,'unknown'),count(*) FROM ticket_report_jobs j
        LEFT JOIN ticket_report_time_issues i USING(job_id) WHERE j.seconds IS NULL
        GROUP BY coalesce(i.reason,'unknown')'''))
    diagnostics = dict(noAlarms=no_alarms,
        outsideAllowlist=db.execute('''SELECT count(*) FROM ticket_report_jobs j
            WHERE EXISTS(SELECT 1 FROM ticket_report_job_alarms a WHERE a.job_id=j.job_id)
              AND NOT EXISTS(SELECT 1 FROM ticket_report_job_alarms a JOIN ticket_report_allowlist l USING(alarm_id)
                             WHERE a.job_id=j.job_id)''').fetchone()[0],
        invalidTimeRows=sum(issues.values()),missingALJobs=missing,
        importedJobs=total_jobs,matchedAlarmJobs=total_jobs-no_alarms,
        missingReportRows=issues.get('missing_report',0),missingCreateRows=issues.get('missing_create',0),
        invalidDateRows=issues.get('invalid_date',0),negativeDurationRows=issues.get('negative_duration',0),
        unknownTimeRows=issues.get('unknown',0),
        jobIdSamples=[r[0] for r in db.execute('SELECT job_id FROM ticket_report_jobs ORDER BY job_id LIMIT 5')],
        alarmJobSamples=[r[0] for r in db.execute('SELECT DISTINCT job_id FROM ticket_report_job_alarms ORDER BY job_id LIMIT 5')])
    alarm_rows = db.execute('SELECT count(*) FROM ticket_report_job_alarms').fetchone()[0]
    legacy_alarms = db.execute('SELECT count(*) FROM ticket_report_alarms').fetchone()[0]
    total = sum(d['count'] for d in days.values())
    result = dict(formatVersion=5,source='alarm-tickets',calculationUnit='job',allowlist=[r[0] for r in db.execute('SELECT alarm_id FROM ticket_report_allowlist ORDER BY rowid')],
        revision=setting(db,'revision'),alPolicy=policy(db),alDiagnostics=dict(missingALJobs=missing,filteredOutJobs=winners-missing-named),
        days=list(days.values()),personDays=people,totalJobs=total,totalAlarms=total_alarms,
        storedRows=alarm_rows,
        mappedJobs=db.execute('SELECT count(*) FROM ticket_report_jobs').fetchone()[0],
        earliestDate=dates[0] if dates else None,latestDate=dates[-1] if dates else None,
        lastImport=setting(db,'lastImport'),lastJobImport=setting(db,'lastJobImport'),
        unassignedJobs=missing,legacyUnlinkedRows=0,needsAlarmReimport=bool(legacy_alarms and not alarm_rows),diagnostics=diagnostics)
    if max_duration_hours is not None:
        result['durationFilter'] = dict(maxDurationHours=max_duration_hours,excludedJobs=named-total)
    return result


def list_details(db, payload):
    if set(payload)-{'start','end','assignees','offset','limit','maxDurationHours'}:
        raise MttrImportError('未知的筛选条件 / Unknown detail filter.')
    query, values = cohort(db,payload.get('maxDurationHours'))
    for key, operator in [('start','>='),('end','<=')]:
        value = payload.get(key)
        if value is not None:
            if not isinstance(value,str) or date.fromisoformat(value).isoformat() != value:
                raise MttrImportError('日期格式无效 / Invalid date.')
            query += f' AND w.day{operator}?'
            values.append(value)
    if payload.get('start','') > payload.get('end','9999-12-31'):
        raise MttrImportError('日期范围无效 / Invalid date range.')
    people = payload.get('assignees')
    if people is not None:
        if not isinstance(people,list) or len(people)>10000 or any(not isinstance(p,str) or len(p)>512 for p in people):
            raise MttrImportError('人员筛选无效 / Invalid people selection.')
        # JSON parameter avoids SQLite's host-parameter limit for large lists.
        query += ' AND n.display_name IN (SELECT value FROM json_each(?))'
        values.append(json.dumps(people))
    offset,limit = payload.get('offset',0),payload.get('limit',100)
    if type(offset) is not int or not 0<=offset<=9007199254740991 or type(limit) is not int or not 1<=limit<=1000:
        raise MttrImportError('分页参数无效 / Invalid pagination.')
    total,seconds = db.execute('SELECT count(*),coalesce(sum(w.seconds),0)'+query,values).fetchone()
    rows = [dict(jobId=r[0],assignee=r[1],date=r[2],seconds=r[3],createdAt=r[4],reportedAt=r[5],alarmCount=r[6])
            for r in db.execute('SELECT w.job_id,n.display_name,w.day,w.seconds,j.created_at,j.reported_at,w.alarm_count'+query+' ORDER BY w.day DESC,w.job_id LIMIT ? OFFSET ?',values+[limit,offset])]
    return dict(rows=rows,total=total,totalSeconds=seconds,revision=setting(db,'revision'),offset=offset,limit=limit)


def clear(db, source):
    if source not in ('alarm','job'):
        raise MttrImportError('导入类型无效 / Invalid source.')
    db.execute('DELETE FROM '+('ticket_report_job_alarms' if source=='alarm' else 'ticket_report_jobs'))
    if source == 'alarm':
        db.execute('DELETE FROM ticket_report_alarms')
    if source == 'job':
        db.execute('DELETE FROM ticket_report_time_issues')
    db.execute('DELETE FROM ticket_report_settings WHERE key=?',('lastImport' if source=='alarm' else 'lastJobImport',))
    refresh(db)
    return get_dataset(db)


def restore_tables(source, dest, tables):
    """Restore validated ledgers and rebuild derived winners; older backups have no ticket data."""
    for table, columns in TABLE_COLUMNS.items():
        if table not in tables:
            continue
        if {r[1] for r in source.execute(f'PRAGMA table_info({table})')} != set(columns):
            raise MttrImportError('Ticket 备份字段无效 / Invalid ticket backup columns.')
        for row in source.execute(f'SELECT {",".join(columns)} FROM {table}'):
            row = tuple(row)
            if any(v is not None and not isinstance(v,(str,int,float)) for v in row):
                raise MttrImportError('Ticket 备份内容无效 / Invalid ticket backup values.')
            if table in ('ticket_report_alarms','ticket_report_job_alarms'):
                if not all(isinstance(v,str) for v in row) or not _valid_value(row[1]) or (row[2] and not _valid_id(row[2])) or not row[0].startswith(('sn:','row:')):
                    raise MttrImportError('Ticket 告警备份无效 / Invalid ticket alarm backup.')
            elif table == 'ticket_report_jobs':
                job,ticket,created,reported,seconds,person,key = row
                if not all(isinstance(v,str) for v in (job,ticket,created,reported,person,key)) or not _valid_value(job) or (ticket and not _valid_value(ticket)) or person != _display_name(person) or key != person.casefold():
                    raise MttrImportError('Ticket Job 备份无效 / Invalid ticket Job backup.')
                if seconds is not None and (type(seconds) not in (float,int) or not math.isfinite(seconds) or seconds<0 or abs((datetime.fromisoformat(reported)-datetime.fromisoformat(created)).total_seconds()-seconds)>1e-6):
                    raise MttrImportError('Ticket 时长备份无效 / Invalid ticket duration backup.')
            elif table == 'ticket_report_time_issues':
                if row[1] not in TIME_ISSUES or not dest.execute('SELECT 1 FROM ticket_report_jobs WHERE job_id=? AND seconds IS NULL',(row[0],)).fetchone():
                    raise MttrImportError('Invalid ticket time diagnostics backup.')
            elif table == 'ticket_report_allowlist':
                if not _valid_id(row[0]):raise MttrImportError('Invalid ticket allowlist backup.')
            elif table == 'ticket_report_names':
                if _policy_names([row[1]]) != {row[0]:row[1]}:raise MttrImportError('Invalid ticket personnel backup.')
            else:
                key,value = row
                if key in ('revision','calculation'):continue
                if key not in ('mode','lastImport','lastJobImport'):raise MttrImportError('Invalid ticket settings backup.')
                parsed = json.loads(value)
                if key == 'mode' and parsed not in ('all','include','exclude'):raise MttrImportError('Invalid ticket policy backup.')
                if key != 'mode' and not isinstance(parsed,dict):raise MttrImportError('Invalid ticket import backup.')
            dest.execute(f'INSERT OR REPLACE INTO {table} VALUES({",".join("?" for _ in columns)})',row)
    refresh(dest)
