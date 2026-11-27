import io
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from server import Store
from mttr_tests import workbook
import ticket_mttr as tm

JOB_HEADER={'B':'tt_id','C':'jb_id','G':'jb_create_date','H':'jb_report_date','AL':'AL'}
ALARM_HEADER={'A':'Alarm SN','B':'Alarm ID','AD':'Ticket ID','AE':'jobid'}

def job(ticket='T1',id='J1',person='Alice',start='2026-11-02 08:00:00',end='2026-11-02 10:00:00'):
    return {'B':ticket,'C':id,'G':start,'H':end,'AL':person}

def alarm(sn='S1',job_id='J1',id='X',**extras):
    return {'A':sn,'AE':job_id,'B':id,**extras}

class JobReportMttrTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.store=Store(Path(self.tmp.name))
    def jobs(self,*rows):return self.store.import_ticket_jobs(workbook([JOB_HEADER,*rows]),'jobs.xlsx')
    def alarms(self,*rows,allow='X'):return self.store.import_ticket_alarms(workbook([ALARM_HEADER,*rows]),'alarms.xlsx',allow)
    def data(self,hours=None):return self.store.ticket_operation(tm.get_dataset,hours)
    def details(self,**filters):return self.store.ticket_operation(tm.list_details,filters)
    def test_each_job_counts_separately_with_own_person_date_duration_even_with_same_tt_id(self):
        self.alarms(alarm(job_id='short',AD='wrong'),alarm('S2','long',AD='wrong'))
        self.jobs(job(id='short'),job(id='long',person='Bob',start='2026-11-09 08:00:00',end='2026-11-09 12:00:00'))
        rows=self.details()['rows']
        self.assertEqual([(r['jobId'],r['assignee'],r['date'],r['seconds']) for r in rows],
                         [('long','Bob','2026-11-09',14400),('short','Alice','2026-11-02',7200)])
        self.assertNotIn('ticketId',rows[0])
        self.assertEqual(self.data()['totalJobs'],2)
        self.assertEqual(self.details()['totalSeconds']/self.details()['total'],10800)
        self.assertEqual(self.details(assignees=['Alice'])['total'],1)
        self.assertEqual(self.details(start='2026-11-02',end='2026-11-06')['total'],1)
        self.assertEqual(self.data(3)['totalJobs'],1)
        self.assertEqual(self.data(4)['totalJobs'],2)
        self.store.ticket_operation(tm.update_policy,{'mode':'include','names':['alice']})
        self.assertEqual(self.data()['totalJobs'],1)
        self.assertEqual(self.details()['rows'][0]['jobId'],'short')
        self.store.ticket_operation(tm.update_policy,{'mode':'exclude','names':['alice']})
        self.assertEqual(self.details()['rows'][0]['jobId'],'long')
    def test_job_with_blank_tt_id_is_valid_and_ad_cannot_substitute_for_ae(self):
        self.jobs(job(ticket=''))
        self.alarms(alarm(job_id='wrong',AD='J1'))
        self.assertEqual(self.data()['totalJobs'],0)
        self.assertEqual(self.data()['diagnostics']['noAlarms'],1)
        self.alarms(alarm(AD='wrong'))
        self.assertEqual(self.data()['totalJobs'],1)
        self.assertEqual(self.data()['diagnostics']['jobIdSamples'],['J1'])
        self.assertEqual(self.data()['diagnostics']['alarmJobSamples'],['J1'])
        self.store.restore(self.store.backup())
        self.assertEqual(self.data()['totalJobs'],1)
    def test_any_allowlisted_alarm_qualifies_job_once_despite_other_or_blank_ids(self):
        self.jobs(job(),job(id='J2'),job(id='J3'))
        self.alarms(alarm(),alarm('S2',id='Y',I='0',K='invalid'),alarm('S3',id=''),
                    alarm('S4',id='X'),alarm('S5','J2','Y'),alarm('S6','J3',''))
        self.assertEqual([r['jobId'] for r in self.details()['rows']],['J1'])
        self.assertEqual(self.details()['totalSeconds'],7200)
        self.assertEqual(self.details()['rows'][0]['alarmCount'],4)
        self.assertEqual(self.data()['diagnostics']['outsideAllowlist'],2)
        d=self.store.ticket_operation(tm.update_allowlist,{'allowlist':'X,Y'})
        self.assertEqual((d['totalJobs'],d['totalAlarms']),(2,5))
        self.assertEqual(d['diagnostics']['outsideAllowlist'],1)
        self.store.ticket_operation(tm.update_allowlist,{'allowlist':'Y'})
        self.assertEqual(self.data()['totalJobs'],2)
        self.store.ticket_operation(tm.update_allowlist,{'allowlist':[]})
        self.assertEqual(self.data()['totalJobs'],0)
        self.assertEqual(self.data()['diagnostics']['outsideAllowlist'],3)
    def test_user_october_example_matches_person_period_and_94_minute_duration(self):
        self.jobs(job(person='Example FME',start='2026/10/18 7:13',end='2026/10/18 8:47'))
        self.alarms(alarm(),alarm('S2',id='Y'),alarm('S3',id=''))
        rows=self.details(start='2026-10-12',end='2026-10-23',assignees=['Example FME'])
        self.assertEqual((rows['total'],rows['totalSeconds']),(1,5640))
        self.assertEqual(rows['rows'][0]['date'],'2026-10-18')
        self.assertEqual(self.details(start='2026-10-12',end='2026-10-23',assignees=['Someone else'])['total'],0)
        self.assertEqual(self.details(maxDurationHours=1)['total'],0)
        self.assertEqual(self.details(maxDurationHours=2)['total'],1)
    def test_upgrade_recalculates_previous_all_match_cache_without_reimport(self):
        self.jobs(job());self.alarms(alarm(),alarm('S2',id='Y'))
        with self.store.connect() as db:
            db.execute('DELETE FROM ticket_report_winners')
            tm.save_setting(db,'calculation','job-report-v2')
        saved=self.store.backup()
        self.store=Store(Path(self.tmp.name))
        self.assertEqual(self.data()['totalJobs'],1)
        self.assertFalse(self.data()['needsAlarmReimport'])
        self.assertEqual(self.data()['storedRows'],2)
        self.store.restore(saved)
        self.assertEqual(self.data()['totalJobs'],1)
        revision=self.data()['revision']
        self.store=Store(Path(self.tmp.name))
        self.assertEqual(self.data()['revision'],revision)
    def test_no_alarm_and_alarm_sn_duplicates_update_links(self):
        self.jobs(job());self.assertEqual(self.data()['diagnostics']['noAlarms'],1)
        self.alarms(alarm(),alarm());self.alarms(alarm())
        self.assertEqual((self.data()['storedRows'],self.data()['totalJobs']),(1,1))
        self.alarms(alarm(job_id='J2'))
        self.assertEqual(self.data()['totalJobs'],0)
        self.assertEqual(self.data()['storedRows'],1)
    def test_missing_al_only_excludes_its_job(self):
        self.alarms(alarm(),alarm('S2','long'))
        self.jobs(job(),job(id='long',person='',end='2026-11-02 12:00:00'))
        self.assertEqual((self.data()['totalJobs'],self.data()['diagnostics']['missingALJobs']),(1,1))
    def test_invalid_negative_zero_and_reimports_override_stale_valid_rows(self):
        self.alarms(alarm(job_id='zero'),alarm('S2','negative'),alarm('S3','bad'))
        self.jobs(job(id='zero',end='2026-11-02 08:00:00'),job(id='negative',end='2026-11-01 08:00:00'),job(id='bad',end=''))
        self.assertEqual((self.data()['totalJobs'],self.data()['days'][0]['totalSeconds']),(1,0))
        self.assertEqual(self.data()['diagnostics']['invalidTimeRows'],2)
        self.jobs(job(id='bad',end='2026-11-02 13:00:00'))
        self.assertEqual(self.details()['totalSeconds'],18000)
        self.jobs(job(id='bad',end=''))
        self.assertEqual([r['jobId'] for r in self.details()['rows']],['zero'])
        self.jobs(job(id='bad'),job(id='bad',end=''))
        self.assertEqual(self.data()['totalJobs'],1)
        self.jobs(job(id='bad'))
        self.assertEqual(self.data()['totalJobs'],2)
    def test_numeric_excel_times_and_decimal_duration_limit(self):
        self.alarms(alarm());self.jobs(job(start=('n','46328.5'),end=('n','46328.75')))
        self.assertEqual(self.details()['rows'][0]['seconds'],21600)
        self.assertEqual(self.data(6)['totalJobs'],1)
        self.assertEqual(self.data(5.999)['totalJobs'],0)
    def test_dedup_by_job_id_across_files_and_independent_clearing(self):
        self.alarms(alarm(),alarm('S2','J2'))
        self.jobs(job(),job(ticket='T2',end='2026-11-02 11:00:00'))
        self.assertEqual(self.details()['rows'][0]['seconds'],10800)
        self.jobs(job(ticket='T2',person='Bob',end='2026-11-02 12:00:00'))
        self.assertEqual(self.data()['mappedJobs'],1)
        self.assertEqual(self.details()['rows'][0]['seconds'],14400)
        self.assertEqual(self.details()['rows'][0]['assignee'],'Bob')
        self.store.ticket_operation(tm.clear,'job')
        self.assertEqual((self.data()['mappedJobs'],self.data()['storedRows']),(0,2))
        self.jobs(job());self.assertEqual(self.data()['totalJobs'],1)
        self.store.ticket_operation(tm.clear,'alarm')
        self.assertEqual((self.data()['totalJobs'],self.data()['mappedJobs']),(0,1))
    def test_backup_restore_and_old_backups(self):
        self.jobs(job());self.alarms(alarm());self.store.ticket_operation(tm.update_policy,{'mode':'include','names':['alice']})
        saved=self.store.backup();self.store.ticket_operation(tm.clear,'job');self.store.restore(saved)
        self.assertEqual(self.details()['rows'][0]['seconds'],7200)
        self.assertEqual(self.data()['alPolicy'],{'mode':'include','names':['alice']})
        with zipfile.ZipFile(io.BytesIO(saved)) as archive:
            manifest=archive.read('manifest.json');path=Path(self.tmp.name)/'old.db';path.write_bytes(archive.read('report.db'))
        with sqlite3.connect(path) as db:
            for table in tm.TABLES:db.execute('DROP TABLE '+table)
        old=io.BytesIO()
        with zipfile.ZipFile(old,'w') as archive:
            archive.writestr('manifest.json',manifest);archive.writestr('report.db',path.read_bytes())
        self.store.restore(old.getvalue());self.assertEqual(self.data()['totalJobs'],0)
    def test_legacy_ad_links_and_maximum_cache_require_reimport_and_are_never_reused(self):
        self.jobs(job())
        with self.store.connect() as db:
            db.execute("INSERT INTO ticket_report_alarms VALUES('sn:old','J1','X')")
            db.execute("INSERT INTO ticket_report_winners VALUES('T1','J1','2026-11-02',7200,1)")
            db.execute("DELETE FROM ticket_report_settings WHERE key='calculation'")
        self.store=Store(Path(self.tmp.name))
        self.assertTrue(self.data()['needsAlarmReimport'])
        self.assertEqual(self.data()['totalJobs'],0)
        self.store.restore(self.store.backup())
        self.assertTrue(self.data()['needsAlarmReimport'])
        self.alarms(alarm())
        self.assertFalse(self.data()['needsAlarmReimport'])
        self.assertEqual(self.data()['totalJobs'],1)
    def test_user_date_formats_and_blank_report_diagnostics(self):
        ids=['minute','seconds','blank','bad','negative','missing-create']
        self.alarms(*(alarm(str(i),id) for i,id in enumerate(ids)))
        self.jobs(job(id='minute',start='2026/10/1 8:26',end='2026/10/1 10:14'),
                  job(id='seconds',start='2026/11/1  1:02:33',end='2026/11/1  2:02:33'),
                  job(id='blank',start='2026/10/1 8:26',end=''),
                  job(id='bad',start='2026/10/1 8:26',end='wrong'),
                  job(id='negative',start='2026/10/1 8:26',end='2026/10/1 7:26'),job(id='missing-create',start=''))
        self.assertEqual({r['jobId']:r['seconds'] for r in self.details()['rows']},{'minute':6480,'seconds':3600})
        d=self.data()['diagnostics']
        self.assertEqual((d['missingReportRows'],d['missingCreateRows'],d['invalidDateRows'],d['negativeDurationRows'],d['unknownTimeRows']),(1,1,1,1,0))
        self.assertEqual((d['importedJobs'],d['matchedAlarmJobs']),(6,6))
        self.jobs(job(id='minute',start='2026/10/1 8:26',end=''))
        self.assertEqual(self.details()['rows'][0]['jobId'],'seconds')
        self.jobs(job(id='seconds',end=''))
        self.assertEqual(self.data()['totalJobs'],0)
        saved=self.store.backup();self.store.ticket_operation(tm.clear,'job')
        self.assertEqual(self.data()['diagnostics']['missingReportRows'],0)
        self.store.restore(saved)
        self.assertEqual(self.data()['diagnostics']['missingReportRows'],3)
        self.jobs(job(id='blank'))
        self.assertEqual(self.data()['diagnostics']['missingReportRows'],2)
    def test_preexisting_invalid_rows_remain_unknown_until_reimported(self):
        self.jobs(job(end=''))
        with self.store.connect() as db:db.execute('DELETE FROM ticket_report_time_issues')
        self.assertEqual(self.data()['diagnostics']['unknownTimeRows'],1)
        self.jobs(job(end=''))
        self.assertEqual(self.data()['diagnostics']['unknownTimeRows'],0)
        self.assertEqual(self.data()['diagnostics']['missingReportRows'],1)
        self.assertEqual(self.data()['diagnostics']['matchedAlarmJobs'],0)
    def test_failed_file_leaves_existing_imports_intact(self):
        self.jobs(job());self.alarms(alarm());revision=self.data()['revision']
        with self.assertRaises(Exception):self.jobs(job(id=''))
        self.assertEqual(self.data()['revision'],revision)
        self.assertEqual(self.data()['totalJobs'],1)

if __name__=='__main__':unittest.main()
