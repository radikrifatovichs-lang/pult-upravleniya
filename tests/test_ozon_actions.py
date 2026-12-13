import unittest,importlib.util,tempfile,copy,json
from pathlib import Path
from datetime import datetime,timedelta,timezone
spec=importlib.util.spec_from_file_location('ozon_actions',Path(__file__).parents[1]/'ops/markets/ozon_actions.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class OzonActionTests(unittest.TestCase):
 def campaign(self):return {'id':'123','title':'Fictional','state':'CAMPAIGN_STATE_RUNNING','advObjectType':'SKU','PaymentType':'CPC','productCampaignMode':'PRODUCT_CAMPAIGN_MODE_AUTO','budget_config':{'currency':'RUB','daily':'0','weekly':'2000000000','total':'0'},'products_complete':True,'products':[{'sku':'100','title':'First'},{'sku':'101','title':'Second'}]}
 def command(self,c,raw):return {'id':'fictional','campaign_id':123,'expected_control_hash':m.contract(c),'expires_at':(datetime.now(timezone.utc)+timedelta(minutes=10)).isoformat(),'action':m.contract(c,raw)}
 def test_budget_uses_only_one_patch_and_exact_micro_units(self):
  c=self.campaign();command=self.command(c,{'kind':'ozon_budget','budget_type':'weekly','value':'2500000000'});writes=[]
  with tempfile.TemporaryDirectory() as d:
   path=Path(d)/'intent.json'
   def write(method,url,body):
    self.assertTrue(path.exists());writes.append((method,url,body));c['budget_config']['weekly']=body['weeklyBudget']
   self.assertEqual(m.execute(command,lambda:c,write,path,wait=lambda _:None)[0],'completed');self.assertEqual(writes,[('PATCH','/api/client/campaign/123',{'weeklyBudget':'2500000000'})]);self.assertEqual(m.execute(command,lambda:c,write,path)[0],'needs_review');self.assertEqual(len(writes),1)
 def test_remove_checks_exact_remaining_set_and_preserves_budget(self):
  c=self.campaign();command=self.command(c,{'kind':'ozon_remove_products','skus':['100']});writes=[]
  with tempfile.TemporaryDirectory() as d:
   def write(method,path,body):writes.append((method,path,body));c['products']=[p for p in c['products'] if p['sku'] not in body['sku']]
   status,_,after=m.execute(command,lambda:c,write,Path(d)/'intent.json',wait=lambda _:None);self.assertEqual(status,'completed');self.assertEqual(after['products'][0]['sku'],'101');self.assertEqual(writes,[('POST','/api/client/campaign/123/products/delete',{'sku':['100']})])
 def test_unknown_or_partial_outcome_never_retries(self):
  for partial in [True,False]:
   c=self.campaign();command=self.command(c,{'kind':'ozon_remove_products','skus':['100']});writes=[]
   with tempfile.TemporaryDirectory() as d:
    path=Path(d)/'intent.json'
    def write(*args):
     writes.append(args)
     if partial:c['products']=[]
     else:raise TimeoutError()
    self.assertEqual(m.execute(command,lambda:c,write,path,wait=lambda _:None)[0],'needs_review');self.assertEqual(m.execute(command,lambda:c,write,path)[0],'needs_review');self.assertEqual(len(writes),1)
 def test_changed_scope_is_rejected_before_external_write(self):
  c=self.campaign();command=self.command(c,{'kind':'ozon_budget','budget_type':'weekly','value':'2500000000'});c['products'].pop()
  with tempfile.TemporaryDirectory() as d:self.assertEqual(m.execute(command,lambda:c,lambda *a:self.fail('Unexpected write'),Path(d)/'intent.json')[0],'failed')
if __name__=='__main__':unittest.main()
