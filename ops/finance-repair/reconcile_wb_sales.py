"""Read-only comparison with the owner's weekly sheet, in the existing daily chain."""
import json,sys,fcntl
from pathlib import Path
from datetime import datetime,date,timedelta,timezone
from decimal import Decimal,ROUND_HALF_UP
from zoneinfo import ZoneInfo
sys.path.insert(0,'/srv/workspace/Приложения/pult-upravleniya/ops/orders')
sys.path.insert(0,'/srv/workspace/Рабочий сбор/scripts')
from rnp_google import GoogleSheets,access_token,COST_BOOK
def publish(body,url):
 from collect import publish as reader
 return reader(body,url)
ROOT=Path.home()/'.hermes/state/pult-finance-migration'
BASE='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/'
HISTORY={11:'revenue-before',12:'revenue',15:'quantity',16:'returns_quantity',18:'commission',25:'penalties',27:'ads',28:'cost',32:'operations',68:'margin',94:'net'}
FACTS={13:'payout',21:'acquiring',22:'logistics',23:'storage',24:'acceptance',26:'supplements',29:'loss'}
CURRENCY_TOLERANCE_MINOR=100  # Owner: ignore monetary differences <=1 RUB.
def apply_tolerance(result):
 for r in result.get('checks',[]):
  tolerance=CURRENCY_TOLERANCE_MINOR if r['unit']=='kopecks' else 0
  r['status']='equal' if r['delta']==0 else 'within_tolerance' if abs(r['delta'])<=tolerance else 'different'
 result['differences']=[r for r in result.get('checks',[]) if r['status']=='different']
 result['currency_tolerance_minor']=CURRENCY_TOLERANCE_MINOR
 if result.get('state') in ['verified','source_difference']:
  result['state']='source_difference' if result['differences'] else 'verified'
 return result
def serial(v):
 return (date(1899,12,30)+timedelta(days=int(v))).isoformat() if isinstance(v,(int,float)) and not isinstance(v,bool) else None
def column(n):
 s=''
 while n:n,r=divmod(n-1,26);s=chr(65+r)+s
 return s
def compare(report,history,facts,end):
 cells=report['cells'];value=lambda a:cells.get(a,{}).get('v')
 if value('A6') not in [None,'']:return {'state':'pending_source','reason':'source_article_filter_active'}
 if history.get('timezone')!='Europe/Moscow' or history.get('native_finance') is not True:return {'state':'pending_source','reason':'financial_day_basis_not_confirmed'}
 labels={}
 for k,v in cells.items():
  if k.startswith('A') and k[1:].isdigit():
   label=str(v.get('v','')).strip().casefold();row=int(k[1:]);labels[label]=min(row,labels.get(label,row))
 history_rows=dict(HISTORY);fact_rows=dict(FACTS)
 for label,key in [('Выручка до СПП','revenue-before'),('Выручка после СПП','revenue'),('Продажи','quantity'),('Возвраты','returns_quantity'),('Комиссия WB','commission'),('Штрафы','penalties'),('Реклама API','ads'),('Себестоимость','cost'),('Операционные расходы','operations'),('Маржа','margin'),('Чистая прибыль','net')]:
  row=labels.get(label.casefold())
  if row is not None:history_rows={n:k for n,k in history_rows.items() if k!=key};history_rows[row]=key
 for label,key in [('К перечислению от WB','payout'),('Эквайринг','acquiring'),('Логистика','logistics'),('Платное хранение','storage'),('Платная приемка','acceptance'),('Доплаты','supplements'),('Себестоимость брака','loss')]:
  row=labels.get(label.casefold())
  if row is not None:fact_rows={n:k for n,k in fact_rows.items() if k!=key};fact_rows[row]=key
 margin_row=next(n for n,k in history_rows.items() if k=='margin');net_row=next(n for n,k in history_rows.items() if k=='net')
 tax_rows=(labels.get('налоги 1 %',90),labels.get('ндс 5 %',91))
 byday={r['date']:r for r in history['records']};byfact={}
 for r in facts.get('records',[]):byfact.setdefault(r['date'],[]).append(r)
 start=(date.fromisoformat(end)-timedelta(days=6)).isoformat();periods=[];checks=[];missing=[]
 # The source's monetary report and its ARRAYFORMULA ranges are D:S.
 # The separate percentage comparison to the right repeats the dates.
 for c in range(4,min(report['cols'],19)+1):
  col=column(c);a=serial(value(col+'9'));b=serial(value(col+'10'))
  if not a or not b or b<a or b>end or b<start or a>end:continue
  dates=[(date.fromisoformat(a)+timedelta(days=i)).isoformat() for i in range((date.fromisoformat(b)-date.fromisoformat(a)).days+1)]
  if len(dates)>63:continue
  periods.append({'column':col,'start':a,'end':b})
  if any(d not in byday or d not in byfact or byday[d].get('gaps') for d in dates):missing.append(col+': financial day unavailable');continue
  # An API day present while the sheet's sales and revenue are still zero is delay,
  # not a confirmed zero or a reason to overwrite the sheet.
  if value(col+'11') in [0,None,''] and any(byday[d].get('revenue-before') for d in dates):missing.append(col+': table realization pending');continue
  actual={}
  for row,key in history_rows.items():
   amounts=[byday[d].get(key) for d in dates]
   actual[row]=sum(amounts) if all(isinstance(v,int) and not isinstance(v,bool) for v in amounts) else None
  for row,key in fact_rows.items():
   amounts=[r.get(key) for d in dates for r in byfact[d]]
   actual[row]=sum(amounts) if all(isinstance(v,int) and not isinstance(v,bool) for v in amounts) else None
  actual[19]=actual[12]-actual[13] if actual[12] is not None and actual[13] is not None else None
  actual[20]=actual[11]-actual[12] if actual[11] is not None and actual[12] is not None else None
  actual['taxes']=actual[margin_row]-actual[net_row] if actual[margin_row] is not None and actual[net_row] is not None else None
  for row,amount in actual.items():
   source=tuple(value(col+str(n)) for n in tax_rows) if row=='taxes' else (value(col+str(row)),)
   if amount is None or not all(isinstance(v,(int,float)) and not isinstance(v,bool) for v in source):missing.append(col+str(row)+': amount unavailable');continue
   units=1 if row in [15,16] else 100
   sheet=sum(Decimal(str(v)) for v in source)*units
   sheet=int(sheet.quantize(Decimal(1),rounding=ROUND_HALF_UP));delta=amount-sheet
   tolerance=0 if row in [15,16] else CURRENCY_TOLERANCE_MINOR
   checks.append({'cell':col+str(row),'site':amount,'sheet':sheet,'delta':delta,'unit':'units' if units==1 else 'kopecks','status':'equal' if delta==0 else 'within_tolerance' if abs(delta)<=tolerance else 'different'})
 differences=[r for r in checks if r['status']=='different']
 covered={d for p in periods for d in byday if p['start']<=d<=p['end']}
 if end not in covered:missing.append('yesterday_not_in_completed_source_period')
 state='pending_source' if missing or not checks else 'source_difference' if differences else 'verified'
 return {'state':state,'periods':periods,'checks':checks,'differences':differences,'missing':missing,'currency_tolerance_minor':CURRENCY_TOLERANCE_MINOR,'table_observed_at':report.get('observed_at'),'financial_source_observed_at':history.get('source_observed_at')}
def run(now=None):
 now=now or datetime.now(timezone.utc);local=now.astimezone(ZoneInfo('Asia/Yekaterinburg'))
 if local.hour<9:return {'state':'before_daily_time'}
 ROOT.mkdir(mode=0o700,parents=True,exist_ok=True);day=str(local.date());path=ROOT/('wb-sales-source-check-'+day+'.json')
 with (ROOT/'wb-sales-source-check.lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return {'state':'already_running'}
  if path.exists():
   previous=json.loads(path.read_text())
   if previous.get('state') in ['verified','source_difference'] and previous.get('currency_tolerance_minor')!=CURRENCY_TOLERANCE_MINOR:
    previous=apply_tolerance(previous);previous['tolerance_applied_at']=now.isoformat()
    temporary=path.with_suffix('.tmp');temporary.write_text(json.dumps(previous,ensure_ascii=False,indent=2));temporary.chmod(0o600);temporary.replace(path)
   if previous.get('state') in ['verified','source_difference']:return {'state':'already_verified' if previous['state']=='verified' else 'source_difference','proof':str(path),'differences':len(previous.get('differences',[]))}
  history=publish({'operation':'wb_sales_history'},BASE+'pult-markets')
  facts=publish({'operation':'facts_state'},BASE+'pult-finance-reports')['facts']
  raw=GoogleSheets(access_token()).values(COST_BOOK,"'Недельная динамика'!A6:AZ160").get('values',[])
  report={'cols':52,'observed_at':datetime.now(timezone.utc).isoformat(),'cells':{column(c)+str(r):{'v':v} for r,row in enumerate(raw,6) for c,v in enumerate(row,1)}}
  result=compare(report,history,facts,(local.date()-timedelta(days=1)).isoformat())
  result.update(checked_at=datetime.now(timezone.utc).isoformat(),book='РР_WBOY_РНП+ФинУчет_6.0',tab='Недельная динамика',sheet_id=867854665,marketplace_writes=0,spreadsheet_writes=0)
  temporary=path.with_suffix('.tmp');temporary.write_text(json.dumps(result,ensure_ascii=False,indent=2));temporary.chmod(0o600);temporary.replace(path)
  return {'state':result['state'],'proof':str(path),'checks':len(result.get('checks',[])),'differences':len(result.get('differences',[])),'missing':result.get('missing',[]),'reason':result.get('reason')}
if __name__=='__main__':print(json.dumps(run(),ensure_ascii=False))
