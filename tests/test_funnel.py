import importlib.util,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('funnel_collect',Path(__file__).parents[1]/'ops/funnel/collect.py');f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)
class Funnel(unittest.TestCase):
 def test_wb_exact_fields(self):
  rows=f.wb_rows([{'product':{'nmId':1},'history':[{'date':'2026-12-15','openCount':100,'cartCount':20,'orderCount':5,'orderSum':1000}]}],['1'],'2026-12-15','2026-12-15');self.assertEqual(rows[0]['visits'],100);self.assertEqual(rows[0]['orders'],5)
 def test_ozon_short_positional_response_never_becomes_visits(self):
  for n in [0,1,2,3]:
   with self.assertRaisesRegex(ValueError,'metrics_unavailable'):f.ozon_rows({'result':{'data':[],'totals':[0]*n}},'2026-12-15','2026-12-15')
 def test_ozon_full_response(self):
  result={'result':{'data':[{'dimensions':[{'id':'1'},{'id':'2026-12-15'}],'metrics':[100,20,5,1000]}],'totals':[100,20,5,1000]}}
  row=f.ozon_rows(result,'2026-12-15','2026-12-15')[0];self.assertEqual((row['visits'],row['carts'],row['orders']),(100,20,5))
 def test_history_replacement_and_preservation(self):
  r={'product_id':'1','date':'2026-12-15','visits':100,'carts':20,'orders':5,'amount':1000};a=f.merge(None,'wb',[r],'2026-12-16T12:00:00Z','2026-12-10','2026-12-16');b=f.merge(a,'wb',[{**r,'visits':200}],'2026-12-16T13:00:00Z','2026-12-10','2026-12-16');self.assertEqual(len(b['rows']),1);self.assertEqual(b['rows'][0]['visits'],200)
 def test_missing_wb_product_is_not_zero(self):
  with self.assertRaisesRegex(ValueError,'missing_products'):f.wb_rows([],['1'],'2026-12-15','2026-12-15')
if __name__=='__main__':unittest.main()
