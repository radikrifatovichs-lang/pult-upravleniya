import importlib.util,unittest,threading,time,json
from pathlib import Path
from unittest.mock import patch
from datetime import datetime,timezone
from urllib.request import Request,urlopen
from urllib.error import HTTPError
spec=importlib.util.spec_from_file_location('positions',Path(__file__).parents[1]/'ops/campaigns/positions.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class PositionTests(unittest.TestCase):
 def test_exact_origin_nonce_region_and_freshness_and_two_sequential_observations(self):
  with patch.object(m,'PORT',0),m.Session() as session:
   answers=[]
   def collect():
    answers.append(session.measure(10,'fixture query',timeout=3));answers.append(session.measure(11,'another query',timeout=3))
   thread=threading.Thread(target=collect);thread.start()
   for _ in range(100):
    if session.server is not None:break
    time.sleep(.01)
   server=session.server;url=f'http://127.0.0.1:{server.server_port}'
   def send(path,body,origin=m.ORIGIN):
    with urlopen(Request(url+path,data=json.dumps(body).encode(),headers={'Origin':origin,'Content-Type':'application/json'}),timeout=4) as r:return json.load(r)
   with self.assertRaises(HTTPError) as e:send('/next',{},'https://foreign.example')
   self.assertEqual(e.exception.code,403)
   for item,query in [(10,'fixture query'),(11,'another query')]:
    job=send('/next',{});self.assertEqual(job['item'],item);self.assertEqual(job['query'],query)
    obs={'id':job['id'],'status':'found','rank':4,'sampleSize':40,'region':'Москва','query':query,'item':item,'source':'visible_search','profile':'server Chrome :47 · RANAN','observed_at':datetime.now(timezone.utc).isoformat()}
    for change in [{'id':'wrong'},{'region':'Казань'},{'observed_at':'2020-01-01T00:00:00Z'},{'rank':0}]:
     with self.assertRaises(HTTPError):send('/finish',{**obs,**change})
    self.assertEqual(send('/finish',obs),{'accepted':True})
   thread.join(4);self.assertFalse(thread.is_alive());self.assertEqual([a['rank'] for a in answers],[4,4])
 def test_timeout_is_unknown_not_zero_and_does_not_change_advertising(self):
  with patch.object(m,'PORT',0):r=m.measure(10,'fixture',timeout=.05)
  self.assertEqual(r['status'],'unavailable');self.assertNotIn('rank',r)
if __name__=='__main__':unittest.main()
