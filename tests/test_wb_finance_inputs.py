import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops/orders'))
from wb_finance import aggregate_sales
class WBInputs(unittest.TestCase):
 def test_latest_identity_and_ekb_day(self):
  base={'saleID':'S1','date':'2026-12-16T22:30:00','lastChangeDate':'2026-12-17T00:00:00','nmId':1,'priceWithDisc':100,'finishedPrice':80}
  returned={**base,'saleID':'R2','priceWithDisc':-100,'finishedPrice':-80}
  r=aggregate_sales([base,{**base,'lastChangeDate':'2026-12-17T01:00:00'},returned],'2026-12-17','2026-12-17')
  self.assertEqual(len(r),1);self.assertEqual(r[0]['sales'],1);self.assertEqual(r[0]['returns'],1);self.assertEqual(r[0]['before'],0)
 def test_unknown_price_does_not_become_zero(self):
  with self.assertRaises(ValueError):aggregate_sales([{'saleID':'S1','date':'2026-12-17T12:00:00','lastChangeDate':'2026-12-17T12:01:00','nmId':1,'priceWithDisc':None,'finishedPrice':50}],'2026-12-17','2026-12-17')
if __name__=='__main__':unittest.main()
