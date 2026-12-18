import sys,unittest,copy,tempfile,json
from pathlib import Path
from datetime import datetime,timezone
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops/finance-repair'))
import reconcile_wb_sales as audit
def fixture():
 record={'date':'2026-12-17','revenue-before':15000,'revenue':10000,'quantity':2,'returns_quantity':1,'commission':5000,'penalties':0,'ads':100,'cost':1000,'operations':500,'margin':8000,'net':7500,'gaps':[]}
 fact={'date':record['date'],'payout':10000,'acquiring':200,'logistics':100,'storage':50,'acceptance':0,'supplements':0,'loss':0}
 amounts={r:record[k] for r,k in audit.HISTORY.items()};amounts.update({r:fact[k] for r,k in audit.FACTS.items()});amounts.update({19:0,20:5000,90:100,91:400})
 cells={'D9':{'v':46373},'D10':{'v':46373},**{'D'+str(r):{'v':v if r in [15,16] else v/100} for r,v in amounts.items()}}
 return {'cols':52,'cells':cells},{'native_finance':True,'timezone':'Europe/Moscow','records':[record]},{'records':[fact]}
class Reconciliation(unittest.TestCase):
 def test_all_line_items_and_no_percentage_columns(self):
  r,h,f=fixture();r['cells'].update({'W9':{'v':46373},'W10':{'v':46373},'W11':{'v':.7}})
  result=audit.compare(r,h,f,'2026-12-17');self.assertEqual(result['state'],'verified');self.assertEqual(len(result['checks']),21);self.assertFalse(result['differences'])
 def test_inserted_loyalty_row_follows_labels_instead_of_old_positions(self):
  r,h,f=fixture();moves={27:28,28:29,29:30,32:33,68:69,90:92,91:93,94:96}
  r['cells']={(key[0]+str(moves.get(int(key[1:]),int(key[1:])))):v for key,v in r['cells'].items()}
  for label,row in [('Реклама API',28),('Себестоимость',29),('Себестоимость брака',30),('Операционные расходы',33),('Маржа',69),('Чистая прибыль',96),('Налоги 1 %',92),('НДС 5 %',93)]:r['cells']['A'+str(row)]={'v':label}
  r['cells']['A84']={'v':'Себестоимость'};r['cells']['D84']={'v':.15}
  out=audit.compare(r,h,f,'2026-12-17');self.assertEqual(out['state'],'verified');self.assertFalse(out['differences'])
 def test_double_operating_expense_is_detected(self):
  r,h,f=fixture();h['records'][0]['net']-=500;self.assertEqual(audit.compare(r,h,f,'2026-12-17')['state'],'source_difference')
 def test_missing_day_or_not_yet_loaded_table_never_become_zero(self):
  r,h,f=fixture();h['records']=[];self.assertEqual(audit.compare(r,h,f,'2026-12-17')['state'],'pending_source')
  r,h,f=fixture();r['cells']['D11']['v']=0;self.assertEqual(audit.compare(r,h,f,'2026-12-17')['state'],'pending_source')
 def test_up_to_one_ruble_ignored_but_unit_count_exact(self):
  r,h,f=fixture();h['records'][0]['ads']+=100;out=audit.compare(r,h,f,'2026-12-17');self.assertEqual(out['state'],'verified');self.assertFalse(out['differences'])
  h['records'][0]['ads']+=1;self.assertEqual(audit.compare(r,h,f,'2026-12-17')['state'],'source_difference')
  h['records'][0]['quantity']+=1;out=audit.compare(r,h,f,'2026-12-17');self.assertEqual(next(r for r in out['differences'] if r['cell']=='D15')['status'],'different')
 def test_existing_proof_reclassified_without_source_calls(self):
  r,h,f=fixture();h['records'][0]['ads']+=1;out=audit.compare(r,h,f,'2026-12-17');out.pop('currency_tolerance_minor');out['state']='source_difference'
  with tempfile.TemporaryDirectory() as t,patch.object(audit,'ROOT',Path(t)),patch.object(audit,'publish',side_effect=AssertionError('no source calls for kopecks')):
   (Path(t)/'wb-sales-source-check-2026-12-18.json').write_text(json.dumps(out))
   self.assertEqual(audit.run(datetime(2026,12,18,4,1,tzinfo=timezone.utc))['state'],'already_verified')
 def test_other_filters_and_timezones_do_not_claim_match(self):
  r,h,f=fixture();r['cells']['A6']={'v':'Тестовый артикул'};self.assertEqual(audit.compare(r,h,f,'2026-12-17')['state'],'pending_source')
  r,h,f=fixture();h['timezone']='Asia/Yekaterinburg';self.assertEqual(audit.compare(r,h,f,'2026-12-17')['state'],'pending_source')
 def test_verified_day_is_read_once_and_before9_is_idle(self):
  with tempfile.TemporaryDirectory() as t,patch.object(audit,'ROOT',Path(t)),patch.object(audit,'publish',side_effect=AssertionError('no external calls')):
   self.assertEqual(audit.run(datetime(2026,12,18,3,59,tzinfo=timezone.utc))['state'],'before_daily_time')
   (Path(t)/'wb-sales-source-check-2026-12-18.json').write_text(json.dumps({'state':'verified'}))
   self.assertEqual(audit.run(datetime(2026,12,18,4,1,tzinfo=timezone.utc))['state'],'already_verified')
if __name__=='__main__':unittest.main()
