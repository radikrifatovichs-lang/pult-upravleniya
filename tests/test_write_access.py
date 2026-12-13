import importlib.util,tempfile,unittest,json,os
from pathlib import Path
spec=importlib.util.spec_from_file_location('access',Path(__file__).parents[1]/'ops/campaigns/write_access.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class AccessTests(unittest.TestCase):
 def test_no_owner_grant_or_insecure_file_never_enables_writer(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'grant.json';self.assertFalse(m.info(p)['ready']);p.write_text(json.dumps({'enabled':True}));p.chmod(0o600);self.assertFalse(m.info(p)['ready'])
   grant={'enabled':True,'authorization':'owner-confirmed-bids-v1','operations':m.OPERATIONS,'approval':{'thread':'01a26435-3390-7ca1-8164-7624dcd752ba','owner_answer':'Fictional isolated fixture, no live owner decision'}};p.write_text(json.dumps(grant));self.assertTrue(m.info(p)['ready']);p.chmod(0o644);self.assertFalse(m.info(p)['ready'])
 def test_no_token_is_loaded_for_unapproved_or_unlisted_operations(self):
  with self.assertRaises(PermissionError):m.token_for('DELETE','/adv/v0/normquery/bids')
if __name__=='__main__':unittest.main()
