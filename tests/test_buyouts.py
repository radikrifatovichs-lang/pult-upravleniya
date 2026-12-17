import importlib.util,unittest,os,sys
from pathlib import Path
path=os.environ.get('PULT_BUYOUTS_SOURCE',str(Path(__file__).parents[1]/'ops/markets/buyouts.py'));sys.path.insert(0,str(Path(path).parent));spec=importlib.util.spec_from_file_location('buyouts',path);b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
class BuyoutTests(unittest.TestCase):
 def test_financial_total_includes_non_product_fees_once(self):
  raw=[{'accrual_id':1,'date':'2026-12-14','total_amount':{'amount':'730','currency':'RUB'},'posting':{'products':[{'sku':1,'quantity':1,'commission':{'seller_price':{'amount':'1000','currency':'RUB'}}}]}},{'accrual_id':2,'date':'2026-12-14','total_amount':{'amount':'-50','currency':'RUB'}}]
  x=b.collect('ozon','2026-12-14','2026-12-14',lambda *a:{'accruals':raw},lambda *a:('client','key'),wait=lambda n:None)
  self.assertTrue(x['complete']);self.assertEqual(x['days'][0]['net_accrual_minor'],68000);self.assertEqual(x['rows'][0]['sales_minor'],100000)
 def test_unknown_financial_amount_prevents_day_completion(self):
  raw=[{'accrual_id':1,'date':'2026-12-14','total_amount':{'amount':None,'currency':'RUB'}}]
  x=b.collect('ozon','2026-12-14','2026-12-14',lambda *a:{'accruals':raw},lambda *a:('client','key'),wait=lambda n:None);self.assertFalse(x['complete'])
 def test_wb_negative_return_price_signed_once_dedup_and_moscow_date(self):
  base={'nmId':1,'date':'2026-12-14T23:00:00+03:00','lastChangeDate':'2026-12-15T00:00:00+03:00'}
  sale={**base,'saleID':'S1','priceWithDisc':1000};ret={**base,'saleID':'R1','priceWithDisc':-400}
  rows=b.wb_rows([sale,sale,ret,{**sale,'saleID':'S2','nmId':2}], '2026-12-14','2026-12-14');self.assertEqual(rows[0]['net_minor'],60000);self.assertEqual(rows[0]['sold_quantity'],1);self.assertEqual(rows[0]['returned_quantity'],1)
 def test_missing_price_is_unknown_and_conflicting_ids_are_rejected(self):
  s={'nmId':1,'date':'2026-12-14','lastChangeDate':'2026-12-14','saleID':'S1','priceWithDisc':None};self.assertIsNone(b.wb_rows([s],'2026-12-14','2026-12-14')[0]['net_minor'])
  with self.assertRaises(ValueError):b.wb_rows([s,{**s,'priceWithDisc':5}],'2026-12-14','2026-12-14')
 def test_ozon_line_amount_not_multiplied_by_quantity_and_returns_signed_once(self):
  def row(i,amount,quantity=1):return {'accrual_id':i,'date':'2026-12-14','posting':{'products':[{'sku':1,'quantity':quantity,'commission':{'seller_price':{'amount':amount,'currency':'RUB'}}}]}}
  r=b.ozon_rows([row(1,'3000',2),row(2,'-1000')],'2026-12-14')[0];self.assertEqual(r['sold_quantity'],2);self.assertEqual(r['returned_quantity'],1);self.assertEqual(r['net_minor'],200000)
  with self.assertRaises(ValueError):b.ozon_rows([row(1,'3000'),row(1,'3000')],'2026-12-14')
 def test_empty_api_day_confirmed_and_missing_page_is_not_zero(self):
  def api(url,headers,body=None):
   if body['date']=='2026-12-14':return {'accruals':[]}
   raise ValueError('not_ready')
  x=b.collect('ozon','2026-12-14','2026-12-15',api,lambda *a:('client','key'),wait=lambda n:None);self.assertEqual(x['rows'],[]);self.assertTrue(x['days'][0]['complete']);self.assertFalse(x['days'][1]['complete']);self.assertFalse(x['complete'])
if __name__=='__main__':unittest.main()
