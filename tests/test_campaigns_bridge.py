import importlib.util,tempfile,unittest,json
from unittest.mock import patch
from pathlib import Path
spec=importlib.util.spec_from_file_location('bridge',Path(__file__).parents[1]/'ops/campaigns/bridge.py');b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
class BridgeTests(unittest.TestCase):
 def test_transform_keeps_all_campaigns_and_carts_without_fabricating_coverage(self):
  s={'observed_at':'2026-12-12T00:00:00Z','period':{'start':'2026-12-05','end':'2026-12-11'},'campaigns':[{'advertId':1,'status':9,'currency':'RUB','settings':{'name':'test','paymentType':'cpc','placements':['search']},'nms':[{'nmId':10,'bids':[{'type':'search','value':1000}]}]}], 'statistics':[{'advertId':1,'nmId':10,'date':'2026-12-11','conversionType':'direct','sum':100,'views':100,'clicks':10,'atbs':2,'orders':1,'sumPrice':1000,'currency':'RUB'}]}
  result=b.transform(s);c=result['items'][0];self.assertEqual(c['products'][0]['rows'][0]['carts'],2);self.assertIsNone(c['products'][0]['buyouts']);self.assertEqual(c['bidder']['state'],'unknown');self.assertFalse(c['capabilities']['clusterBid']);self.assertIsNone(c['bids'][0]['min'])
 def test_placement_normalization(self):
  self.assertEqual(b.placement('recommendation'),'recommendations')
 def test_exact_writer_journals_before_request_and_never_retries_unknown(self):
  with tempfile.TemporaryDirectory() as d:
   command={'id':'test','campaign_id':1,'action':{'kind':'bid','nm_id':10,'placement':'search','value':1200,'old':1000,'payment':'cpc'}}
   current={'id':1,'status':9,'payment':'cpc','currency':'RUB','bids':[{'nm_id':10,'placement':'search','value':1000,'min':500,'step':1}]}
   calls=[]
   def write(*args):
    self.assertTrue((Path(d)/'test.json').exists());calls.append(args);raise TimeoutError()
   self.assertEqual(b.execute_bid(command,lambda:current,write,Path(d),wait=lambda _:None)[0],'needs_review');self.assertEqual(len(calls),1)
   self.assertEqual(b.execute_bid(command,lambda:current,write,Path(d),wait=lambda _:None)[0],'needs_review');self.assertEqual(len(calls),1)
 def test_changed_old_bid_or_scope_blocks_write(self):
  with tempfile.TemporaryDirectory() as d:
   c={'id':'x','campaign_id':1,'action':{'kind':'bid','nm_id':10,'placement':'search','value':1200,'old':1000,'payment':'cpc'}}
   current={'id':1,'status':9,'payment':'cpc','currency':'RUB','bids':[{'nm_id':10,'placement':'search','value':1100,'min':500,'step':1}]}
   self.assertEqual(b.execute_bid(c,lambda:current,lambda *a:self.fail('unexpected mutation'),Path(d))[0],'failed')
 def test_write_success_requires_readback_and_cannot_run_twice(self):
  with tempfile.TemporaryDirectory() as d:
   command={'id':'test','campaign_id':1,'action':{'kind':'bid','nm_id':10,'placement':'search','value':1200,'old':1000,'payment':'cpm'}}
   state={'id':1,'status':9,'payment':'cpm','currency':'RUB','bids':[{'nm_id':10,'placement':'search','value':1000,'min':500,'step':1}]};calls=[]
   def write(method,path,body):calls.append(body);state['bids'][0]['value']=body['bids'][0]['nm_bids'][0]['bid_kopecks']
   self.assertEqual(b.execute_bid(command,lambda:state,write,Path(d))[0],'completed');self.assertEqual(len(calls),1)
   self.assertEqual(b.execute_bid(command,lambda:state,write,Path(d),wait=lambda _:None)[0],'needs_review');self.assertEqual(len(calls),1)
 def test_buyout_is_ratio_of_totals_with_pending_excluded_not_daily_mean(self):
  result=b.buyout_report({'data':{'products':[{'product':{'nmId':10,'title':'test','vendorCode':'v'},'statistic':{'selected':{'period':{'start':'2026-10-30','end':'2026-11-28'},'buyoutCount':60,'cancelCount':40,'orderCount':110}}}], 'currency':'RUB'}},'2026-10-30','2026-11-28',{10})
  self.assertEqual(result['10']['settled'],100);self.assertEqual(result['10']['redeemed'],60);self.assertEqual(result['10']['pending_estimate'],10)
  with self.assertRaises(ValueError):b.buyout_report({'data':{'products':[],'currency':'USD'}},'a','b',{10})
 def test_auto_crash_after_write_does_not_repeat_on_restart(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);runtime={'1':{'revision':1,'state':'running','strategy':{'enabled':True,'intervalMinutes':60},'next_check':'2000-01-01T00:00:00+00:00'}};b.save(root/'strategies.json',runtime)
   state={'id':1,'status':9,'currency':'RUB','payment':'cpc','products':[],'capabilities':{'bid':True},'bids':[{'nm_id':10,'placement':'search','value':1000,'min':500,'step':1}]};writes=[]
   class WB:
    def single(self,cid):return state
    def request(self,method,path,query,body):writes.append(body);state['bids'][0]['value']=body['bids'][0]['nm_bids'][0]['bid_kopecks']
   original=b.save
   def interrupted(path,value):
    if path.name=='strategies.json' and writes:raise OSError('simulated crash after external write')
    return original(path,value)
   def action(*args):return {'kind':'bid','nm_id':10,'placement':'search','value':state['bids'][0]['value']-100,'old':state['bids'][0]['value'],'payment':'cpc'}
   with patch.object(b,'save',interrupted),patch.object(b,'node_contract',action):
    with self.assertRaises(OSError):b.automate(WB(),root,{'items':[state]})
   with patch.object(b,'node_contract',action):b.automate(WB(),root,{'items':[state]})
   self.assertEqual(len(writes),1,'An uncertain automatic action must block another bid change after restart')
   self.assertEqual(json.loads((root/'strategies.json').read_text())['1']['state'],'error')
 def test_cluster_auto_uncertain_write_stays_blocked_after_restart(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);b.save(root/'cluster-strategies.json',{'1':{'revision':1,'state':'running','strategy':{'enabled':True,'intervalMinutes':60}}})
   state={'id':1,'products':[]};writes=[]
   class WB:
    def single(self,cid):return state
   def uncertain(*args):writes.append(1);return 'needs_review','Unknown external outcome'
   with patch.object(b,'node_contract',return_value=[{'kind':'cluster_bid'}]),patch.object(b.cluster_support,'execute_cluster_bid',uncertain):
    b.automate_clusters(WB(),root,{'items':[state]});b.automate_clusters(WB(),root,{'items':[state]})
   self.assertEqual(writes,[1]);self.assertIn('pending_auto',json.loads((root/'cluster-strategies.json').read_text())['1'])
 def test_unavailable_real_position_keeps_strategy_running_without_any_write(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);strategy={'mode':'cluster_position','enabled':True,'nm_id':10,'query':'fixture','targetPosition':10,'maxBid':60000,'step':1000,'intervalMinutes':5,'region':'Москва','timezone':'Asia/Yekaterinburg'}
   b.save(root/'cluster-strategies.json',{'1':{'revision':1,'state':'running','strategy':strategy}})
   state={'id':1,'status':9,'currency':'RUB','payment':'cpm','capabilities':{'clusterBid':True},'products':[{'nm_id':10,'clusters':{'active_known':True,'minus_known':True,'bids_known':True,'rows':[{'query':'fixture','state':'active','bid':{'value':48000,'explicit':False,'min':40000,'max':4000000,'step':100}}]}}]}
   class WB:
    def single(self,cid):return state
   with patch.object(b.cluster_support,'execute_cluster_bid',side_effect=AssertionError('Unexpected write')):
    b.automate_clusters(WB(),root,{'items':[state]},position_reader=lambda s:{'status':'unavailable','reason':'Москва не подтверждена'})
   result=json.loads((root/'cluster-strategies.json').read_text())['1'];self.assertEqual(result['state'],'running');self.assertNotIn('pending_auto',result);self.assertEqual(result['position_history'][0]['observation']['status'],'unavailable');self.assertEqual(result['last_reason'],'Москва не подтверждена')
 def test_write_rejection_is_failed_and_lost_reply_can_be_verified_without_rewrite(self):
  from urllib.error import HTTPError
  for rejected in [True,False]:
   with tempfile.TemporaryDirectory() as d:
    c={'id':1,'status':9,'currency':'RUB','payment':'cpc','bids':[{'nm_id':10,'placement':'search','value':1000,'min':500,'step':1}]};cmd={'id':'fixture','campaign_id':1,'action':{'kind':'bid','nm_id':10,'placement':'search','value':1200,'old':1000,'payment':'cpc'}};writes=[]
    def write(*args):
     writes.append(1)
     if rejected:raise HTTPError('https://fixture',403,'denied',{},None)
     c['bids'][0]['value']=1200;raise TimeoutError('Fictional lost response after apply')
    result=b.execute_bid(cmd,lambda:c,write,Path(d),wait=lambda _:None)[0];self.assertEqual(result,'failed' if rejected else 'completed');self.assertEqual(len(writes),1)
 def test_delayed_wb_readback_rechecks_only_reads_never_the_write(self):
  with tempfile.TemporaryDirectory() as d:
   command={'id':'delayed','campaign_id':1,'action':{'kind':'bid','nm_id':10,'placement':'search','value':1200,'old':1000,'payment':'cpc'}};reads=[];writes=[];waits=[]
   def read():
    reads.append(1);value=1200 if len(reads)>=3 else 1000
    return {'id':1,'status':9,'currency':'RUB','payment':'cpc','bids':[{'nm_id':10,'placement':'search','value':value,'min':500,'step':1}]}
   status,_=b.execute_bid(command,read,lambda *a:writes.append(a),Path(d),wait=waits.append)
   self.assertEqual(status,'completed');self.assertEqual(len(writes),1);self.assertGreater(len(reads),2);self.assertTrue(waits)
if __name__=='__main__':unittest.main()
