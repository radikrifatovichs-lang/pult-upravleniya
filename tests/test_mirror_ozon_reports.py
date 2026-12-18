import importlib.util,json,sys,tempfile,unittest
from pathlib import Path
from datetime import datetime,timezone
from unittest.mock import patch
base=Path(__file__).resolve().parents[1]/'ops/finance-repair';sys.path.insert(0,str(base));spec=importlib.util.spec_from_file_location('ozon_mirror_test',base/'mirror_ozon_reports.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class OzonMirrorTests(unittest.TestCase):
 def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.old=m.ROOT;m.ROOT=Path(self.tmp.name)
 def tearDown(self):m.ROOT=self.old;self.tmp.cleanup()
 def test_initial_import_none_comparison_and_completed_day_not_replayed(self):
  report={'id':'ozon_dashboard','cells':{},'groups':[]};stored={};calls=[]
  def send(b,url):
   op=b['operation'];calls.append(op)
   if op=='state':return {'reports':[]}
   if op=='ozon_capture_report':return {'report':report}
   if op=='initial_import':stored.update(report=b['report'],sha=b['sha256']);return {'ok':True}
   if op=='report':return {'report':stored['report'],'comparison':None,'source_audit':{'sha256':stored['sha']}}
   raise AssertionError(op)
  with patch.object(m,'IDS',['ozon_dashboard']),patch.object(m,'publish',side_effect=send):self.assertEqual(m.run(datetime(2026,12,18,4,tzinfo=timezone.utc))['state'],'verified')
  self.assertEqual(calls,['state','ozon_capture_report','initial_import','report'])
  with patch.object(m,'publish',side_effect=AssertionError('no replay')):self.assertEqual(m.run(datetime(2026,12,18,5,tzinfo=timezone.utc))['state'],'already_verified')
 def test_unknown_publication_is_read_only_until_proven(self):
  report={'id':'ozon_dashboard','cells':{}};(m.ROOT/'2026-12-18-ozon_dashboard.json').write_text(json.dumps(report));state={'date':'2026-12-18','done':[],'phase':'running','intent':{'id':'ozon_dashboard','sha256':m.digest(report),'action':'initial_import'}};(m.ROOT/'2026-12-18.json').write_text(json.dumps(state));calls=[]
  def read(b,url):
   calls.append(b['operation']);return {'reports':[]} if b['operation']=='state' else {'report':{},'comparison':None,'source_audit':{}}
  with patch.object(m,'IDS',['ozon_dashboard']),patch.object(m,'publish',side_effect=read):self.assertEqual(m.run(datetime(2026,12,18,4,tzinfo=timezone.utc))['state'],'needs_review')
  self.assertEqual(calls,['state','report']);self.assertEqual(json.loads((m.ROOT/'2026-12-18.json').read_text()),state)
 def test_before_9_does_not_read(self):
  with patch.object(m,'publish',side_effect=AssertionError('no source')):self.assertEqual(m.run(datetime(2026,12,18,3,59,tzinfo=timezone.utc))['state'],'before_daily_time')
if __name__=='__main__':unittest.main()
