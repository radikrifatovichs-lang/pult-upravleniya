"""The real review job must be visible with its real scheduler state."""
import importlib.util,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('market_control_registry',Path(__file__).parents[1]/'ops/markets/collect.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class ReviewControlTests(unittest.TestCase):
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

if __name__=='__main__':unittest.main()
