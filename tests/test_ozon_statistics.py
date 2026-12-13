import importlib.util,sys,tempfile,types,unittest
from pathlib import Path
from datetime import datetime,timedelta
from zoneinfo import ZoneInfo
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]/'ops/markets'
sys.path.insert(0,str(ROOT))
from ozon_statistics import normalize_daily,normalize_fast,merge_reports,history_carts,selected_cpo_products
class StatisticsTest(unittest.TestCase):
 def test_cpo_empty_requires_successful_complete_list(self):
  self.assertEqual(selected_cpo_products(lambda path,body:{'products':[],'total':'0'}),[])
  with self.assertRaises(ValueError):selected_cpo_products(lambda path,body:{'products':[],'total':'1'})
 def test_cpo_only_enabled_products_are_active(self):
  rows=[{'sku':'1','title':'One','searchPromoStatus':False},{'sku':'2','title':'Two','searchPromoStatus':True}]
  self.assertEqual(selected_cpo_products(lambda path,body:{'products':rows,'total':'2'}),[{'sku':'2','title':'Two'}])
  with self.assertRaises(ValueError):selected_cpo_products(lambda path,body:{'products':[{'sku':'1'}],'total':'1'})
 def test_old_dates_rejected_by_fast_normalizer(self):
  with self.assertRaises(ValueError):normalize_fast([{'campaignId':'1','date':'2026-12-01','sku':'2'}],'2026-12-12',['1'])
 def test_no_double_count_campaign_totals_and_sku_details(self):
  h=normalize_daily([{'id':'1','date':'2026-12-12','moneySpent':'900','views':'100','clicks':'10','orders':'3','ordersMoney':'1000'}],'2026-12-11','2026-12-12',['1'])
  f=normalize_fast([{'campaignId':'1','date':'2026-12-12','sku':'2','expense':'100','views':'100','clicks':'10','orders':'3','sales':'1000','toCart':'5'}],'2026-12-12',['1'])
  merged=merge_reports(h,f,'2026-12-11','2026-12-12',['1']);self.assertEqual(sum(x['expense'] for x in merged),100);self.assertEqual(next(x for x in merged if x['date']=='2026-12-11')['toCart'],None)
 def test_historical_cart_totals_reconciled(self):
  report={'1':{'report':{'rows':[{'sku':'2','date':'11.12.2026','toCart':'4'}],'totals':{'toCart':'4'}}}}
  carts,covered=history_carts(report,'2026-12-01','2026-12-12',['1']);self.assertEqual(carts[('1','2026-12-11')],4);self.assertEqual(covered,{'1'})
  report['1']['report']['totals']['toCart']='8'
  with self.assertRaises(ValueError):history_carts(report,'2026-12-01','2026-12-12',['1'])
 def test_empty_cart_cells_require_confirmation_by_report_total(self):
  report={'1':{'report':{'rows':[{'sku':'2','date':'11.12.2026','toCart':''}],'totals':{'toCart':'0'}}}}
  carts,covered=history_carts(report,'2026-12-01','2026-12-12',['1']);self.assertEqual(carts[('1','2026-12-11')],0);self.assertEqual(covered,{'1'})
  report['1']['report']['totals']['toCart']='7'
  carts,covered=history_carts(report,'2026-12-01','2026-12-12',['1']);self.assertEqual(covered,set());self.assertEqual(carts,{})
 def test_collector_uses_yesterday_endpoint_and_period_report_separately(self):
  spec=importlib.util.spec_from_file_location('collector_under_test',ROOT/'collect.py');c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
  end=(datetime.now(ZoneInfo('Europe/Moscow')).date()-timedelta(days=1)).isoformat();called=[]
  def request(host,path,headers,body=None):
   called.append(path)
   if path=='/api/client/token':return {'access_token':'fictional'}
   if path.startswith('/api/client/statistics/daily/json?'):return {'rows':[{'id':'1','date':end,'views':'10','clicks':'2','moneySpent':'100','orders':'1','ordersMoney':'200'}]}
   if path=='/api/client/statistics/products/sku':
    self.assertEqual(body['dateFrom'],end);self.assertEqual(body['dateTo'],end)
    return {'rows':[{'campaignId':'1','date':end,'sku':'2','views':'10','clicks':'2','expense':'100','orders':'1','sales':'200','toCart':'3'}]}
   if path=='/api/client/statistics/json':self.assertEqual(body['groupBy'],'DATE');return {'UUID':'fictional-report'}
   if path=='/api/client/statistics/fictional-report':return {'state':'NOT_STARTED'}
   self.fail('Unexpected request '+path)
  def pages(fetch,path,field):return [{'id':'1','title':'fictional','state':'CAMPAIGN_STATE_RUNNING','advObjectType':'SKU'}] if path=='/api/client/campaign' else [{'sku':'2','title':'fictional'}]
  with tempfile.TemporaryDirectory() as tmp,patch.object(c,'ROOT',Path(tmp)),patch.dict(sys.modules,{'monitor':types.SimpleNamespace(request=request,pages=pages),'catalog':types.SimpleNamespace(read_credentials=lambda *a:('fictional','fictional'))}):
   data=c.collect();self.assertIsNone(data['statistics_error']);self.assertEqual(len(data['campaigns'][0]['daily']),30);self.assertTrue(data['campaigns'][0]['statistics_available']);self.assertTrue(data['history_error']);self.assertEqual(sum(x['expense'] for x in data['campaigns'][0]['daily']),100)
if __name__=='__main__':unittest.main()
