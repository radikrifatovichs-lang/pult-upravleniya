import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parents[1]/'ops/orders'))
from model import aggregate,wb_item,ozon_items,money

class OrderTests(unittest.TestCase):
 def test_wb_seller_price_not_buyer_price_and_ekb_midnight(self):
  r={'srid':'fixture','supplierArticle':'shirt','nmId':1,'isCancel':True,'date':'2026-12-12T22:15:00','lastChangeDate':'2026-12-13T01:00:00','priceWithDisc':1000,'finishedPrice':600,'totalPrice':2000}
  x=wb_item(r);self.assertEqual(x['date'],'2026-12-13');self.assertEqual(x['price_minor'],100000)
  s=aggregate([x],'2026-12-13','2026-12-13','wb','2026-12-13T10:00:00Z');self.assertEqual(s['totals'],{'quantity':1,'cancelled_quantity':1,'amount_minor':100000,'unpriced_quantity':0})
 def test_ozon_quantity_currency_and_different_prices_are_separate(self):
  p={'posting_number':'fixture','status':'delivering','created_at':'2026-12-12T20:00:00Z','products':[{'offer_id':'pants','sku':1,'quantity':2,'price':{'amount':'3493.01','currency':'RUB'}},{'offer_id':'pants','sku':1,'quantity':1,'price':{'amount':'3500','currency':'RUB'}}]}
  rows=ozon_items(p,'FBO');s=aggregate(rows,'2026-12-13','2026-12-13','ozon','2026-12-13T10:00:00Z');self.assertEqual(s['totals']['quantity'],3);self.assertEqual(s['totals']['amount_minor'],1048602);self.assertEqual(len(s['rows']),2)
  p['products'][0]['price']['currency']='USD'
  with self.assertRaises(ValueError):ozon_items(p,'FBO')
 def test_unpublished_prices_do_not_become_zero_and_duplicates_fail(self):
  self.assertIsNone(money(0));x={'identity':'a','date':'2026-12-13','article':'a','product_id':'1','price_minor':None,'quantity':2,'cancelled':False};s=aggregate([x],'2026-12-13','2026-12-13','wb','2026-12-13T10:00:00Z');self.assertIsNone(s['totals']['amount_minor']);self.assertEqual(s['totals']['unpriced_quantity'],2)
  with self.assertRaises(ValueError):aggregate([x,x],'2026-12-13','2026-12-13','wb','2026-12-13T10:00:00Z')
 def test_confirmed_empty_collection_is_zero(self):
  s=aggregate([],'2026-12-13','2026-12-13','ozon','2026-12-13T10:00:00Z');self.assertEqual(s['totals']['amount_minor'],0);self.assertEqual(s['totals']['quantity'],0)

if __name__=='__main__':unittest.main()
