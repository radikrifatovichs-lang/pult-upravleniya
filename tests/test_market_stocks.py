import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops/markets'))
from stocks import wb_sizes,ozon_sizes
class StocksTest(unittest.TestCase):
 def test_wb_warehouses_sum_and_zero_unknown_separate(self):
  cards={10:{'vendorCode':'fictional','sizes':[{'chrtID':1,'techSize':'S'},{'chrtID':2,'techSize':'M'},{'chrtID':3,'techSize':'L'}]}}
  result=wb_sizes(cards,[{'nmId':10,'chrtId':1,'warehouseId':1,'quantity':0},{'nmId':10,'chrtId':2,'warehouseId':1,'quantity':3},{'nmId':10,'chrtId':2,'warehouseId':2,'quantity':4}]);q={x['size']:x['quantity'] for x in result['10']['sizes']};self.assertEqual(q,{'S':0,'M':7,'L':None})
 def test_duplicate_wb_inventory_is_rejected(self):
  row={'nmId':10,'chrtId':1,'warehouseId':1,'quantity':0}
  with self.assertRaises(ValueError):wb_sizes({},[row,row])
 def test_ozon_only_exact_advertised_skus_no_related_sizes(self):
  products=[{'sku':1,'offer_id':'pants_S'},{'sku':2,'offer_id':'pants_M'},{'sku':3,'offer_id':'pants_L'}]
  split=lambda s:tuple(s.rsplit('_',1));cs=[{'id':'7','products':[{'sku':'1'},{'sku':'2'},{'sku':'1'}]},{'id':'8','products':[{'sku':'3'}]}]
  result=ozon_sizes(products,{'1':0,'2':5},cs,split);self.assertEqual(result['8'][0]['sizes'],[{'size':'L','quantity':None,'sku':'3'}]);self.assertEqual(len(result['7']),1);q={x['size']:x['quantity'] for x in result['7'][0]['sizes']};self.assertEqual(q,{'S':0,'M':5});self.assertEqual({x['sku'] for x in result['7'][0]['sizes']},{'1','2'})
if __name__=='__main__':unittest.main()
