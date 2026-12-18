import unittest,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops/orders'))
from wb_order_source import build_source
class Source(unittest.TestCase):
 def test_exact_units_and_actual_parameters(self):
  r=[1,'a',None,None,None,None,1000,None,43.5,.25,None,120.555,None,12.345]
  s=build_source([r],[['a']],[[1000,None,700]],15.25)
  self.assertEqual(s['items']['1'],{'buyout':.25,'commission':.435,'buyer_ratio':.7,'logistics':12056,'unit_forward':None,'acquiring':1235,'acquiring_rate':None,'buyer_basis':'unit_price_ratio'});self.assertEqual(s['storage'],1525)
 def test_missing_is_not_zero_and_duplicate_is_rejected(self):
  s=build_source([[1]],[[1]],[],0);self.assertIsNone(s['items']['1']['buyout']);self.assertIsNone(s['items']['1']['buyer_ratio'])
  with self.assertRaises(ValueError):build_source([[1],[1]],[],[],0)
if __name__=='__main__':unittest.main()
