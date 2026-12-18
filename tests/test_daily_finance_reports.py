import importlib.util,json,sys,tempfile,unittest
from pathlib import Path
from datetime import datetime,timezone
from unittest.mock import patch
base=Path(__file__).resolve().parents[1]/'ops/finance-repair';sys.path.insert(0,str(base));spec=importlib.util.spec_from_file_location('daily_finance_test',base/'daily_finance_reports.py');daily=importlib.util.module_from_spec(spec);spec.loader.exec_module(daily)
class DailyFinanceTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.old=daily.ROOT;daily.ROOT=Path(self.tmp.name)
 def tearDown(self):daily.ROOT=self.old;self.tmp.cleanup()
 def test_before_9_never_calls_sources(self):
  with patch.object(daily,'publish',side_effect=AssertionError('no network')),patch.object(daily,'fetch',side_effect=AssertionError('no network')):
   self.assertEqual(daily.run_native(datetime(2026,12,18,3,59,tzinfo=timezone.utc))['state'],'before_daily_time')
 def test_verified_day_not_replayed(self):
  (daily.ROOT/'daily-2026-12-18.json').write_text(json.dumps({'phase':'verified'}))
  with patch.object(daily,'publish',side_effect=AssertionError('no network')):
   self.assertEqual(daily.run_native(datetime(2026,12,18,4,1,tzinfo=timezone.utc))['state'],'already_verified')
 def test_unknown_publication_is_only_read_not_sent_again(self):
  state={'phase':'publish_intent','facts_sha256':daily.digest({'records':[1]})};p=daily.ROOT/'daily-2026-12-18.json';p.write_text(json.dumps(state));calls=[]
  def reader(body,url):calls.append(body['operation']);return {'facts':{'records':[]}}
  with patch.object(daily,'publish',side_effect=reader),patch.object(daily,'fetch',side_effect=AssertionError('no fetch')):
   self.assertEqual(daily.run_native(datetime(2026,12,18,4,1,tzinfo=timezone.utc))['state'],'needs_review')
  self.assertEqual(calls,['facts_state']);self.assertEqual(json.loads(p.read_text()),state)
if __name__=='__main__':unittest.main()
