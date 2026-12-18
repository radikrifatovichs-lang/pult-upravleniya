import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops/finance-repair'))
from prepare_financial_facts import supplement_losses
class Source:
 def __init__(self,fee):self.fee=fee
 def metadata(self,book):return {'sheets':[{'properties':{'title':'Реализация_дейли','gridProperties':{'rowCount':2}}}]}
 def values_many(self,book,areas):
  assert len(areas)==3 and 'AE2:AE2' in areas[2]
  return {'valueRanges':[{'values':[[1,'','','',46373]]},{'values':[[0]]},{'values':[[self.fee]]}]}
class Loyalty(unittest.TestCase):
 def test_source_fee_refund_and_empty(self):
  for fee,expected in [(550,55000),(-550,-55000),('',0)]:
   r={('2026-12-17','1'):{'date':'2026-12-17'}};supplement_losses(r,Source(fee));self.assertEqual(r[('2026-12-17','1')]['loyalty'],expected)
 def test_invalid_fee_is_not_zero(self):
  with self.assertRaises(ValueError):supplement_losses({('2026-12-17','1'):{'date':'2026-12-17'}},Source('bad'))
if __name__=='__main__':unittest.main()
