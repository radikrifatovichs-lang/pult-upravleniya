import importlib.util,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('actual',Path(__file__).parents[1]/'ops/markets/ozon_actual.py');a=importlib.util.module_from_spec(spec);spec.loader.exec_module(a)
def money(n):return {'amount':str(n),'currency':'RUB'}
def sale(sign=1):return {'total_amount':money(sign*700),'posting':{'products':[{'sku':123,'quantity':1,'commission':{'seller_price':money(sign*1000),'sale_price':money(sign*800)}}]}}
def fee():return {'total_amount':money(-50),'non_item_fee':{'type_id':41,'accrued':money(-50)}}
class ActualTests(unittest.TestCase):
 def test_sale_fees_and_expenses_are_separate_and_counted_once(self):
  delivery={'total_amount':money(-30),'posting':{'products':[{'sku':123,'quantity':1,'delivery':{'total_accrued':money(-30),'services':[{'type_id':32,'accrued':money(-30)}]}}]}}
  r=a.summarize([sale(),fee(),delivery]);self.assertEqual(r['net_accrual_minor'],62000);self.assertEqual(r['seller_minor'],100000);self.assertEqual(r['buyer_minor'],80000);self.assertEqual(r['commission_minor'],30000);self.assertEqual(r['logistics_minor'],3000);self.assertEqual(r['ads_minor'],5000);self.assertEqual(r['products'][0]['quantity'],1)
 def test_returns_reverse_revenue_and_quantity_not_cost_twice(self):
  r=a.summarize([sale(-1)]);self.assertEqual(r['seller_minor'],-100000);self.assertEqual(r['buyer_minor'],-80000);self.assertEqual(r['commission_minor'],-30000);self.assertEqual(r['products'][0]['quantity'],-1)
 def test_missing_currency_amount_or_unexplained_non_sale_payment_is_unknown(self):
  for r in [{'total_amount':money(5)}, {'total_amount':money(1),'non_item_fee':{'type_id':41,'accrued':{'amount':None,'currency':'RUB'}}}]:
   with self.assertRaises(ValueError):a.summarize([r])
  r=sale();r['posting']['products'][0]['commission']['sale_price']['currency']='USD'
  with self.assertRaises(ValueError):a.summarize([r])
 def test_empty_confirmed_day_is_zero_and_service_rebate_keeps_sign(self):
  self.assertEqual(a.summarize([])['net_accrual_minor'],0)
  r={'total_amount':money(10),'non_item_fee':{'type_id':1,'accrued':money(10)}};self.assertEqual(a.summarize([r])['acquiring_minor'],-1000)
if __name__=='__main__':unittest.main()
