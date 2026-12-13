"""The real review job must be visible with its real scheduler state."""
import importlib.util,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('market_control_registry',Path(__file__).parents[1]/'ops/markets/collect.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class ReviewControlTests(unittest.TestCase):
 def test_selfcheck_reports_only_real_failure_transitions_in_isolated_transport(self):
  class Sock:
   sent=[]
   def __init__(self,*args):pass
   def __enter__(self):return self
   def __exit__(self,*args):pass
   def settimeout(self,*args):pass
   def connect(self,path):self.path=path
   def sendall(self,data):self.sent.append(json.loads(data))
   def recv(self,n):return b'{"ok":true,"turn_id":"isolated-not-a-live-turn"}\n'
  with tempfile.TemporaryDirectory() as d,patch.object(module,'ROOT',Path(d)),patch.object(module.socket,'socket',Sock):
   module.notify_selfcheck({'passed':True,'issues':[]});self.assertEqual(Sock.sent,[])
   failed={'passed':False,'issues':['Изолированная фикстура, не живая ошибка']};module.notify_selfcheck(failed);module.notify_selfcheck(failed);self.assertEqual(len(Sock.sent),1);self.assertEqual(Sock.sent[0]['operation'],'deliver');self.assertEqual(Sock.sent[0]['thread_id'],'01a26435-3390-7ca1-8164-7624dcd752ba');self.assertNotIn('approve',Sock.sent[0]);module.notify_selfcheck({'passed':True,'issues':[]});module.notify_selfcheck(failed);self.assertEqual(len(Sock.sent),2)
 def test_reviews_scope_schedule_and_error_are_not_hidden(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);folder=root/'.hermes/cron';folder.mkdir(parents=True)
   row={'id':'e24a5b54759e','name':'Ozon — отзывы каждый час → этот чат Codex','enabled':True,'schedule':{'display':'0 * * * *'},'last_status':'error','last_run_at':'2026-12-13T12:01:01Z','next_run_at':'2026-12-13T18:00:00+05:00'}
   (folder/'jobs.json').write_text(json.dumps({'jobs':[row]}))
   with patch.object(module.Path,'home',return_value=root):result=module.controls()
   self.assertEqual(result['wb'],[]);self.assertEqual(len(result['ozon']),1)
   task=result['ozon'][0]
   self.assertEqual(task['section'],'Отзывы');self.assertEqual(task['last_status'],'error');self.assertEqual(task['next_run'],row['next_run_at'])
   self.assertIn('1–3',task['summary']);self.assertIn('без текста',task['scope_label']);self.assertEqual(task['schedule'],'0 * * * *')
   row['enabled']=False;row['last_status']='ok';(folder/'jobs.json').write_text(json.dumps({'jobs':[row]}))
   with patch.object(module.Path,'home',return_value=root):task=module.controls()['ozon'][0]
   self.assertFalse(task['enabled']);self.assertEqual(task['last_status'],'ok')
   (folder/'jobs.json').write_text(json.dumps({'jobs':[{'id':'f7439d612e3f','name':'Заказы WB и Ozon','enabled':True,'schedule':{'display':'every 30m'}}]}))
   with patch.object(module.Path,'home',return_value=root):both=module.controls()
   self.assertEqual(len(both['wb']),1);self.assertEqual(len(both['ozon']),1);self.assertIn('WB',both['wb'][0]['scope_label']);self.assertIn('OZON',both['ozon'][0]['scope_label'])

if __name__=='__main__':unittest.main()
