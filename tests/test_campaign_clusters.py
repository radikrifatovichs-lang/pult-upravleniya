import importlib.util,json,tempfile,unittest,copy
from pathlib import Path
ROOT=Path(__file__).parents[1]/'ops/campaigns'
spec=importlib.util.spec_from_file_location('cluster_support',ROOT/'clusters.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class ClusterTests(unittest.TestCase):
 def campaign(self):return {'id':1,'status':9,'currency':'RUB','payment':'cpm','capabilities':{'clusterBid':True},'products':[{'nm_id':10,'clusters':{'active_known':True,'minus_known':True,'bids_known':True,'rows':[{'query':'test','state':'active','bid':{'value':48000,'explicit':False,'min':40000,'max':4000000,'step':100}}]}}]}
 def command(self):return {'id':'fictional','campaign_id':1,'action':{'kind':'cluster_bid','nm_id':10,'query':'test','old':48000,'old_override':None,'value':50000}}
 def save(self,path,value):path.write_text(json.dumps(value))
 def test_cluster_scope_dates_duplicates_and_unknown_revenue(self):
  response={'items':[{'advertId':1,'nmId':10,'dailyStats':[{'date':'2026-12-12','stat':{'normQuery':'test','spend':50,'views':100,'clicks':10,'atbs':2,'orders':1,'currency':'RUB'}}]}]}
  out=m.normalize_stats(response,{(1,10)},'2026-12-06','2026-12-12');self.assertIsNone(out['1:10'][0]['revenue']);self.assertEqual(out['1:10'][0]['carts'],2)
  self.assertEqual(m.normalize_stats({'items':[{'advertId':1,'nmId':10}]},{(1,10)},'2026-12-06','2026-12-12'),{'1:10':[]})
  bad=copy.deepcopy(response);bad['items'][0]['dailyStats']*=2
  with self.assertRaises(ValueError):m.normalize_stats(bad,{(1,10)},'2026-12-06','2026-12-12')
  with self.assertRaises(ValueError):m.normalize_stats(response,{(2,10)},'2026-12-06','2026-12-12')
 def test_writer_has_durable_intent_exact_minor_units_and_single_write(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);c=self.campaign();writes=[]
   def write(method,path,body):
    self.assertTrue((root/'fictional.json').exists());writes.append((method,path,body));c['products'][0]['clusters']['rows'][0]['bid'].update(value=50000,explicit=True)
    return {'success':[{'advertId':1,'nmId':10,'normQuery':'test','currency':'RUB'}],'failed':[]}
   status,_=m.execute_cluster_bid(self.command(),lambda:c,write,root,self.save,wait=lambda _:None)
   self.assertEqual(status,'completed');self.assertEqual(writes[0],('POST','/api/advert/v1/normquery/bids',{'bids':[{'advertId':1,'nmId':10,'normQuery':'test','bidMinorUnits':50000}]}))
   self.assertEqual(m.execute_cluster_bid(self.command(),lambda:c,write,root,self.save)[0],'needs_review');self.assertEqual(len(writes),1)
 def test_unknown_outcome_is_not_retried(self):
  with tempfile.TemporaryDirectory() as d:
   writes=[]
   def write(*args):writes.append(args);raise TimeoutError()
   self.assertEqual(m.execute_cluster_bid(self.command(),self.campaign,write,Path(d),self.save,wait=lambda _:None)[0],'needs_review')
   self.assertEqual(m.execute_cluster_bid(self.command(),self.campaign,write,Path(d),self.save,wait=lambda _:None)[0],'needs_review');self.assertEqual(len(writes),1)
 def test_changed_override_minus_membership_or_currency_blocks_write(self):
  for mutate in [lambda c:c.update(payment='cpc'),lambda c:c.update(currency='USD'),lambda c:c['products'][0]['clusters']['rows'][0].update(state='minus'),lambda c:c['products'][0]['clusters']['rows'][0]['bid'].update(explicit=True),lambda c:c['products'][0]['clusters'].update(minus_known=False)]:
   with tempfile.TemporaryDirectory() as d:
    c=self.campaign();mutate(c);self.assertEqual(m.execute_cluster_bid(self.command(),lambda:c,lambda *a:self.fail('Unexpected write'),Path(d),self.save)[0],'failed')
if __name__=='__main__':unittest.main()
