import io
import json
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from server import Store
from mttr_tests import workbook
import ticket_mttr as tm

JOB_HEADER={'B':'tt_id','C':'jb_id','G':'jb_create_date','H':'jb_report_date','AL':'AL'}
ALARM_HEADER={'A':'Alarm SN','B':'Alarm ID','AD':'Ticket ID'}

def job(ticket='T1',id='J1',person='Alice',start='2026-11-02 08:00:00',end='2026-11-02 10:00:00'):
    return {'B':ticket,'C':id,'G':start,'H':end,'AL':person}

def alarm(sn='S1',ticket='T1',id='X',**extras):
    return {'A':sn,'AD':ticket,'B':id,**extras}

class TicketMttrTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.store=Store(Path(self.tmp.name))
    def jobs(self,*rows):return self.store.import_ticket_jobs(workbook([JOB_HEADER,*rows]),'jobs.xlsx')
    def alarms(self,*rows,allow='X'):return self.store.import_ticket_alarms(workbook([ALARM_HEADER,*rows]),'alarms.xlsx',allow)
    def data(self,hours=None):return self.store.ticket_operation(tm.get_dataset,hours)
    def details(self,**filters):return self.store.ticket_operation(tm.list_details,filters)
    def test_all_alarm_ids_required_even_when_uncleared_or_missing_dates_or_duration(self):
        self.jobs(job());self.alarms(alarm(),alarm('S2',id='Y',I='0',K='invalid'))
        self.assertEqual(self.data()['totalJobs'],0)
        self.assertEqual(self.data()['diagnostics']['outsideAllowlist'],1)
        d=self.store.ticket_operation(tm.update_allowlist,{'allowlist':'X,Y'})
        self.assertEqual((d['totalJobs'],d['totalAlarms']),(1,2))
        self.alarms(alarm('S3',id=''),allow='X,Y')
        self.assertEqual(self.data()['totalJobs'],0)
    def test_no_alarm_no_ticket_and_alarm_sn_duplicates_update_links(self):
        self.jobs(job());self.assertEqual(self.data()['diagnostics']['noAlarms'],1)
        self.alarms(alarm(),alarm());self.alarms(alarm())
        self.assertEqual((self.data()['storedRows'],self.data()['totalJobs']),(1,1))
        self.alarms(alarm(ticket='T2'))
        self.assertEqual(self.data()['totalJobs'],0)
    def test_longest_job_drives_owner_period_and_cap_before_person_selection(self):
        self.alarms(alarm())
        self.jobs(job(id='short',person='Alice'),job(id='long',person='Bob',start='2026-11-09 08:00:00',end='2026-11-09 12:00:00'))
        row=self.details()['rows'][0]
        self.assertEqual((row['ticketId'],row['jobId'],row['assignee'],row['date'],row['seconds']),('T1','long','Bob','2026-11-09',14400))
        self.assertEqual(self.details(assignees=['Alice'])['total'],0)
        self.assertEqual(self.details(start='2026-11-02',end='2026-11-06')['total'],0)
        self.assertEqual(self.data(3)['totalJobs'],0)
        self.assertEqual(self.data(4)['totalJobs'],1)
        self.store.ticket_operation(tm.update_policy,{'mode':'include','names':['Alice']})
        self.assertEqual(self.data()['totalJobs'],0)
        self.store.ticket_operation(tm.update_policy,{'mode':'include','names':['bOb']})
        self.assertEqual(self.data()['totalJobs'],1)
    def test_ties_are_deterministic_across_import_orders(self):
        self.alarms(alarm());self.jobs(job(id='Z',person='Z'),job(id='A',person='A'),job(id='old',person='C',start='2026-11-01 08:00:00',end='2026-11-01 10:00:00'))
        self.assertEqual(self.details()['rows'][0]['jobId'],'old')
        self.jobs(job(id='old',person='C',start='2026-11-02 08:00:00',end='2026-11-02 10:00:00'))
        self.assertEqual(self.details()['rows'][0]['jobId'],'A')
    def test_missing_winner_owner_does_not_fall_back_to_shorter_named_job(self):
        self.alarms(alarm());self.jobs(job(),job(id='long',person='',end='2026-11-02 12:00:00'))
        self.assertEqual((self.data()['totalJobs'],self.data()['diagnostics']['missingALTickets']),(0,1))
    def test_invalid_negative_and_zero_job_times_and_corrected_import(self):
        self.alarms(alarm());self.jobs(job(id='zero',end='2026-11-02 08:00:00'),job(id='negative',end='2026-11-01 08:00:00'),job(id='bad',end=''))
        self.assertEqual((self.data()['totalJobs'],self.data()['days'][0]['totalSeconds']),(1,0))
        self.assertEqual(self.data()['diagnostics']['invalidTimeRows'],2)
        self.jobs(job(id='bad',end='2026-11-02 13:00:00'))
        self.assertEqual(self.details()['rows'][0]['seconds'],18000)
        self.jobs(job(id='bad',end=''))
        self.assertEqual(self.details()['rows'][0]['seconds'],0)
    def test_numeric_excel_times_and_decimal_duration_limit(self):
        self.alarms(alarm());self.jobs(job(start=('n','46328.5'),end=('n','46328.75')))
        self.assertEqual(self.details()['rows'][0]['seconds'],21600)
        self.assertEqual(self.data(6)['totalJobs'],1)
        self.assertEqual(self.data(5.999)['totalJobs'],0)
    def test_dedup_job_id_before_ticket_grouping_and_independent_clearing(self):
        self.alarms(alarm(),alarm('S2','T2'))
        self.jobs(job(),job(ticket='T2',end='2026-11-02 11:00:00'))
        self.assertEqual(self.details()['rows'][0]['ticketId'],'T2')
        self.jobs(job(ticket='T2',end='2026-11-02 12:00:00'))
        self.assertEqual(self.data()['mappedJobs'],1)
        self.assertEqual(self.details()['rows'][0]['seconds'],14400)
        self.store.ticket_operation(tm.clear,'job')
        self.assertEqual((self.data()['mappedJobs'],self.data()['storedRows']),(0,2))
        self.jobs(job());self.assertEqual(self.data()['totalJobs'],1)
        self.store.ticket_operation(tm.clear,'alarm')
        self.assertEqual((self.data()['totalJobs'],self.data()['mappedJobs']),(0,1))
    def test_backup_restore_and_old_backups_preserve_other_mttr_data(self):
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
    def test_failed_file_leaves_existing_imports_intact(self):
        self.jobs(job());self.alarms(alarm());revision=self.data()['revision']
        with self.assertRaises(Exception):self.jobs(job(ticket='',id=''))
        self.assertEqual(self.data()['revision'],revision)
        self.assertEqual(self.data()['totalJobs'],1)

if __name__=='__main__':unittest.main()
