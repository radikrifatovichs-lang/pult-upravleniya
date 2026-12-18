import sys,json,tempfile,unittest
from pathlib import Path
from datetime import datetime,timezone
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops/finance-repair'))
import mirror_finance_reports as mirror
class MirrorTests(unittest.TestCase):
 def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.old=mirror.ROOT;mirror.ROOT=Path(self.tmp.name)
 def tearDown(self):mirror.ROOT=self.old;self.tmp.cleanup()
 def test_before_daily_time_does_not_read_sources(self):
  with patch.object(mirror,'capture',side_effect=AssertionError('no collection')),patch.object(mirror,'publish',side_effect=AssertionError('no network')):self.assertEqual(mirror.run(datetime(2026,12,18,3,59,tzinfo=timezone.utc))['state'],'before_daily_time')
 def test_verified_mirror_is_not_recollected(self):
  (mirror.ROOT/'source-mirror-2026-12-18.json').write_text('{"phase":"verified"}')
  with patch.object(mirror,'capture',side_effect=AssertionError('no collection')),patch.object(mirror,'publish',side_effect=AssertionError('no network')):self.assertEqual(mirror.run(datetime(2026,12,18,4,1,tzinfo=timezone.utc))['state'],'already_verified')
 def test_unknown_publish_is_read_only_and_not_replayed(self):
  dest=mirror.ROOT/'mirror/2026-12-18';dest.mkdir(parents=True);report={'id':'dashboard','cells':{'B2':{'v':0}}};(dest/'dashboard-source.json').write_text(json.dumps(report));state={'phase':'publishing','done':[],'intent':{'id':'dashboard','sha256':mirror.digest(report)}};(mirror.ROOT/'source-mirror-2026-12-18.json').write_text(json.dumps(state));calls=[]
  def read(body,url):calls.append(body['operation']);return {'mode':'google_table_mirror','comparison':{},'report':report}
  with patch.object(mirror,'publish',side_effect=read):self.assertEqual(mirror.run(datetime(2026,12,18,4,1,tzinfo=timezone.utc))['state'],'needs_review')
  self.assertEqual(calls,['report'])
if __name__=='__main__':unittest.main()
