"""Approved 2026 ledger migration. Read sheets only; initial site import once, with receipts."""
import sys,json,uuid,hashlib
from pathlib import Path
from datetime import date,timedelta,datetime,timezone
from decimal import Decimal,ROUND_HALF_UP
sys.path.insert(0,str(Path(__file__).resolve().parent));from collect import publish,save,STATE
sys.path.insert(0,'/srv/workspace/Рабочий сбор/scripts');from rnp_google import GoogleSheets,access_token,COST_BOOK
URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-wb-operations'
ADS='(-) Реклама (оплачена деньгами, а не с баланса ВБ)'
YEAR=2026;PREVIEW=STATE/'wb-operations-2026-ready.json';JOURNAL=STATE/'wb-operations-2026-import-receipt.json';REQUEST='20548a38-1391-4429-96d3-c4ec59187917'
def day(v):
 if isinstance(v,bool) or not isinstance(v,(int,float)):raise ValueError('invalid_source_date')
 return date(1899,12,30)+timedelta(days=int(v))
def cents(n):return int((n*100).quantize(Decimal('1'),rounding=ROUND_HALF_UP))
def prepare():
 client=GoogleSheets(access_token());meta=client.metadata(COST_BOOK);tab=next(s['properties'] for s in meta['sheets'] if s['properties']['title']=='Операции');assert tab['sheetId']==1456329505
 last=tab['gridProperties']['rowCount'];assert last<=10000
 raw=client.values_many(COST_BOOK,["'Операции'!A1:E"+str(last),"'Операции'!I1:K"+str(last),"'P&L26'!B1:AO184","'P&L26'!A125:A125","'Недельная динамика'!A1:U94"])
 rows,flags,pl,admode,settings=[r.get('values',[]) for r in raw['valueRanges']]
 assert rows[1][:5]==['Дата платежа','Расчетный счет','Статья/операция','Месяц','Сумма'],'headers_changed'
 assert admode==[[True]],'advertising_model_changed'
 assert settings[31][1] is True and settings[26][20] is True,'approved_expense_settings_changed'
 result=[];daily={};month_sums={};old_daily={};categories={r[0] for i,r in enumerate(settings[32:57]) if r and r[0] and i!=1}
 for i,r in enumerate(rows):
  if len(r)<5 or not isinstance(r[4],(int,float)) or isinstance(r[4],bool):continue
  paid=day(r[0]);month=day(r[3]);article=str(r[2]);amount=Decimal(str(r[4]))
  if paid.year==YEAR and article in categories:old_daily[str(paid)]=old_daily.get(str(paid),Decimal(0))+amount
  if paid.year!=YEAR and month.year!=YEAR:continue
  assert month.day==1 and article.startswith(('(-)','(+)')),'unknown_operation_type'
  flag=flags[i][0] if i<len(flags) and flags[i] else None;assert flag in ('Идет в P&L','В ДДС'),'unknown_accounting_flag'
  kind='expense' if article.startswith('(-)') else 'income';accounting='pnl' if flag=='Идет в P&L' else 'dds';assert kind!='income' or accounting=='dds','income_pnl_requires_model_review'
  ident=str(uuid.uuid5(uuid.NAMESPACE_URL,COST_BOOK+'/1456329505/'+str(i+1)))
  source={'book':COST_BOOK,'tab':'Операции','sheet_id':1456329505,'row':i+1,'accounting_label':flag}
  result.append({'id':ident,'payment_date':str(paid),'pnl_month':str(month)[:7],'article':article,'kind':kind,'accounting':accounting,'amount_rub':format(amount,'f'),'source':source})
  if kind=='expense' and accounting=='pnl' and article.strip()!=ADS:
   month_sums[str(month)[:7]]=month_sums.get(str(month)[:7],Decimal(0))+amount
   if paid.year==YEAR:daily[str(paid)]=daily.get(str(paid),Decimal(0))+amount
 monthly=[]
 for i,serial in enumerate(pl[2]):
  if not isinstance(serial,(int,float)) or day(serial).year!=YEAR:continue
  month=str(day(serial))[:7];expected=Decimal(str(pl[130][i]));actual=month_sums.get(month,Decimal(0));assert cents(expected)==cents(actual),'pnl_month_mismatch:'+month
  monthly.append({'month':month,'pnl_minor':cents(expected),'operations_minor':cents(actual)})
 assert len(monthly)==12 and len({r['id'] for r in result})==len(result)
 for d in set(daily)|set(old_daily):assert cents(daily.get(d,Decimal(0)))==cents(old_daily.get(d,Decimal(0))),'actual_day_model_mismatch:'+d
 raw_digest=hashlib.sha256(json.dumps(result,ensure_ascii=False,sort_keys=True).encode()).hexdigest()
 audit={'observed_at':datetime.now(timezone.utc).isoformat(),'book':COST_BOOK,'tab':'Операции','year':YEAR,'record_count':len(result),'pnl_count':sum(r['accounting']=='pnl' for r in result),'dds_count':sum(r['accounting']=='dds' for r in result),'income_count':sum(r['kind']=='income' for r in result),'negative_corrections':sum(Decimal(r['amount_rub'])<0 for r in result),'monthly':monthly,'actual_days_verified':len(set(daily)|set(old_daily)),'sha256':raw_digest,'source_accounting_preserved':True,'separate_ads_not_deducted_twice':True}
 return {'operations':result,'source_audit':audit,'operation':'save','expected_revision':0,'request_id':REQUEST}
def apply():
 data=json.loads(PREVIEW.read_text());state=publish({'operation':'state'},URL)
 if state['revision']:
  assert state['operations']==data['operations'],'site_already_changed_stop'
  print(json.dumps({'status':'already_imported_readback_only','revision':state['revision'],'active':state['active']}));return
 assert not JOURNAL.exists(),'unknown_import_outcome_do_not_repeat'
 save(JOURNAL,{'phase':'intent','request_id':REQUEST,'sha256':data['source_audit']['sha256']})
 try:r=publish({k:v for k,v in data.items() if k!='source_audit'},URL)
 except Exception:save(JOURNAL,{'phase':'unknown','request_id':REQUEST});raise
 state=publish({'operation':'state'},URL);assert r.get('ok') and state['revision']==1 and state['operations']==data['operations'],'import_not_verified'
 save(JOURNAL,{'phase':'rows_verified','revision':1,'sha256':data['source_audit']['sha256']})
 r=publish({'operation':'activate','import_year':YEAR,'source_audit':data['source_audit']},URL)
 state=publish({'operation':'state'},URL);assert r.get('ok') and state['active'] and state['source_audit']==data['source_audit']
 save(JOURNAL,{'phase':'verified','revision':1,'active':True,'record_count':len(state['operations']),'sha256':data['source_audit']['sha256'],'verified_at':datetime.now(timezone.utc).isoformat()});print(json.dumps({'status':'verified','records':len(state['operations']),'revision':1,'active':True}))
if __name__=='__main__':
 if '--apply' in sys.argv:apply()
 else:
  data=prepare();save(PREVIEW,data);print(json.dumps({k:v for k,v in data['source_audit'].items() if k not in ('monthly','book')},ensure_ascii=False))
