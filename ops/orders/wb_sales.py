"""Hourly WB purchases/returns, with an explicitly preliminary profit estimate. No sheet writes."""
import sys,json,os,fcntl,time
from pathlib import Path
from datetime import datetime,timedelta,timezone,date
from decimal import Decimal,ROUND_HALF_UP
from calendar import monthrange
from urllib.parse import urlencode
from model import EKB,MSK,instant
STATE=Path('/var/lib/hermes/.hermes/state/pult-orders')

def decimal(v):
 if isinstance(v,bool) or not isinstance(v,(int,float)):raise ValueError('unknown_input')
 d=Decimal(str(v))
 if not d.is_finite():raise ValueError('invalid_input')
 return d

def cents(v):return int((v*100).quantize(Decimal(1),rounding=ROUND_HALF_UP))
def price(v,is_return=False):
 try:
  d=decimal(v)
  if is_return:d=abs(d)
  return d if d>0 else None
 except ValueError:return None

def read_unit_ranges(client,wait=time.sleep):
 # Retry only this fixed read; never restart sales collection or publication here.
 from rnp_google import RNP_BOOK,GoogleAccessError
 transient={'Google request failed: TimeoutError','Google request failed: URLError',
            'Google request failed: ConnectionResetError','Google request failed: RemoteDisconnected'}
 for attempt in range(3):
  try:return client.values_many(RNP_BOOK,["'Unit'!B4:X52","'Инфо'!B2:C2120"])
  except GoogleAccessError as error:
   message=str(error)
   retryable=message in transient or message.split(':',1)[0] in {'Google HTTP 500','Google HTTP 502','Google HTTP 503','Google HTTP 504'}
   if not retryable or attempt==2:raise
   wait((5,15)[attempt])

def read_sales_basis(publish,wait=time.sleep):
 # wb_sales_basis is a read-only operation, despite using POST to the adapter.
 from urllib.error import HTTPError,URLError
 for attempt in range(3):
  try:return publish({'operation':'wb_sales_basis'},'https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-markets')
  except HTTPError as error:
   if error.code not in (429,500,502,503,504) or attempt==2:raise
   delay=(5,15)[attempt]
   if error.code==429:
    try:delay=float(error.headers.get('Retry-After') or 60)
    except (TypeError,ValueError):delay=60
    if not 0<=delay<=180:raise
   wait(delay)
  except (TimeoutError,URLError,ConnectionResetError) as error:
   if attempt==2:raise
   wait((5,15)[attempt])

def profiles(client):
 from rnp_google import RNP_BOOK
 raw=read_unit_ranges(client)['valueRanges'];names={}
 for row in raw[1].get('values',[]):
  if len(row)<2 or not row[1]:continue
  sku=str(int(row[0]));name=str(row[1])
  if name in names and names[name]!=sku:raise ValueError('ambiguous_unit_product')
  names[name]=sku
 out={}
 for row in raw[0].get('values',[]):
  if not row or row[0] not in names:continue
  sku=names[row[0]]
  if sku in out:raise ValueError('duplicate_unit_product')
  try:
   p={k:decimal(row[i-1]) for k,i in [('cost',10),('tax',12),('commission',13),('acquiring',14),('storage',19),('logistics',23)]}
   if any(v<0 for v in p.values()) or any(p[k]>1 for k in ['tax','commission','acquiring']):raise ValueError('invalid_unit_rate')
   out[sku]=p
  except (ValueError,IndexError):continue
 return out

def monthly_overhead(basis,day):
 serial=(day.replace(day=1)-date(1899,12,30)).days
 try:index=basis['month_dates'].index(serial);row=next(r for r in basis['rows'] if r['label']=='Операционные расходы');amount=decimal(row['values'][index])
 except (KeyError,ValueError,IndexError,StopIteration):return None
 return amount/Decimal(monthrange(day.year,day.month)[1]) if amount>=0 else None

def normalize(rows,day,asof,unit,overhead,ads):
 latest={};limit=instant(asof)
 for row in rows:
  ident=str(row.get('saleID',''))
  if not ident or ident[0] not in 'SR':raise ValueError('unknown_sale_identity')
  if not row.get('date') or not row.get('lastChangeDate'):raise ValueError('unknown_sale_date')
  changed=instant(row['lastChangeDate'],MSK)
  if ident not in latest or changed>latest[ident][0]:latest[ident]=(changed,row)
 chosen=[r for _,r in latest.values() if instant(r['date'],MSK).astimezone(EKB).date()==day and instant(r['date'],MSK)<=limit]
 fields={k:Decimal(0) for k in ['revenue-before','revenue','commission','cost','tax','acquiring','storage','logistics']};missing=set();unknown_before=unknown_buyer=False;sales=returns=0
 for r in chosen:
  sign=1 if str(r['saleID']).startswith('S') else -1;sales+=sign==1;returns+=sign==-1
  before,buyer=price(r.get('priceWithDisc'),is_return=sign<0),price(r.get('finishedPrice'),is_return=sign<0);p=unit.get(str(r.get('nmId')))
  if before is None:unknown_before=True;missing.add('WB ещё не передал цену до СПП')
  else:fields['revenue-before']+=sign*before
  if buyer is None:unknown_buyer=True;missing.add('WB ещё не передал цену покупателя')
  else:fields['revenue']+=sign*buyer
  if not p:missing.add('Не все артикулы имеют полные расходы в Unit');continue
  for k in ['cost','storage','logistics']:fields[k]+=sign*p[k]
  if before is not None:
   for k in ['commission','acquiring']:fields[k]+=sign*before*p[k]
  if buyer is not None:fields['tax']+=sign*buyer*p['tax']
 known_costs=not missing
 values={k:cents(v) if k.startswith('revenue') or known_costs else None for k,v in fields.items()}
 if unknown_before:values['revenue-before']=None
 if unknown_buyer:values['revenue']=None
 values['operations']=None if overhead is None else cents(overhead)
 values['ads']=ads;values['penalties']=None
 if overhead is None:missing.add('Не получены общие расходы за текущий месяц')
 if ads is None:missing.add('Не подтверждены расходы рекламы за сегодня')
 values['margin']=cents(fields['revenue-before']-sum(fields[k] for k in ['commission','cost','tax','acquiring','storage','logistics']))-ads if known_costs and ads is not None else None
 values['net']=values['margin']-values['operations'] if values['margin'] is not None and values['operations'] is not None else None
 return {'date':str(day),'timezone':'Asia/Yekaterinburg','observed_at':asof,'quantity':sales,'returns_quantity':returns,'preliminary':True,'fields':values,'gaps':sorted(missing),'basis':'Выкупы и возвраты WB; затраты на единицу из Unit рабочей РНП, общие расходы P&L26 — доля месяца. Логистика, хранение, комиссия и налоги предварительные; штрафы и поздние начисления уточняются по отчётам реализации. Реклама — календарный день Москвы.'}

def collect():
 from collect import request,publish,save,read_credentials
 token,=read_credentials('wildberries.token',1);now=datetime.now(timezone.utc);day=now.astimezone(EKB).date();start=day-timedelta(days=30);cursor=datetime.combine(start,datetime.min.time(),EKB).astimezone(MSK).isoformat();rows=[];seen=set()
 for page in range(10):
  if cursor in seen:raise ValueError('repeated_sales_cursor')
  seen.add(cursor)
  if page:time.sleep(61)
  batch=request('https://statistics-api.wildberries.ru/api/v1/supplier/sales?'+urlencode({'dateFrom':cursor,'flag':0}),{'Authorization':token},retry_read=True)
  if not isinstance(batch,list):raise ValueError('invalid_sales_response')
  rows.extend(batch)
  if len(batch)<80000:break
  nxt=batch[-1].get('lastChangeDate')
  if not nxt or instant(nxt,MSK)<=instant(cursor,MSK):raise ValueError('sales_cursor_stalled')
  cursor=nxt
 else:raise ValueError('sales_page_limit')
 # Site parameters are the primary source. Google is used only by an independent comparison.
 from wb_finance import publish_inputs,URL as FINANCE_URL
 asof=datetime.now(timezone.utc).isoformat()
 publish_inputs(rows,str(start),str(day),asof,publish)
 report=publish({'operation':'report'},FINANCE_URL)['calculation']
 daily=next(r for r in report['records'] if r['date']==str(day))
 f={k:daily['fields'].get(k) for k in ['revenue-before','revenue','commission','cost','tax','acquiring','storage','logistics','operations','ads','net']}
 f['penalties']=None;f['margin']=f['net']+f['operations'] if f['net'] is not None and f['operations'] is not None else None
 result={'date':str(day),'timezone':'Asia/Yekaterinburg','observed_at':asof,'quantity':daily['quantity'],'returns_quantity':daily['returns_quantity'],'preliminary':True,'fields':f,'gaps':daily['gaps'][:20],'basis':'WB API — продажи и возвраты; месячная себестоимость и нормативы расходов из Параметров WB. Нормативы не являются фактическими начислениями; окончательная прибыль — после отчёта реализации. Реклама — календарный день Москвы.'}
 save(STATE/'wb-sales-today.json',result);return result


def main():
 from collect import publish
 os.umask(0o077);STATE.mkdir(parents=True,exist_ok=True)
 with (STATE/'wb-sales.lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return
  result=collect();answer=publish({'operation':'sales_publish','market':'wb','snapshot':result});assert answer.get('ok') is True
  sys.path.insert(0,'/srv/workspace/Приложения/pult-upravleniya/ops/finance-repair')
  from daily_finance_reports import run as reconcile_finance
  reconciliation=reconcile_finance()
  if reconciliation.get('state')=='needs_review':raise RuntimeError('Financial snapshot publication needs read-only review; do not replay')
  print(json.dumps({'ok':True,'date':result['date'],'sales':result['quantity'],'returns':result['returns_quantity'],'revenue_before_minor':result['fields']['revenue-before'],'net_preliminary_minor':result['fields']['net'],'gaps':result['gaps']}))
if __name__=='__main__':main()
