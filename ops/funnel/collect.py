"""Read-only product funnel. Native Hermes; never advertising/pricing writes."""
import json,sys,time,fcntl,os
from pathlib import Path
from datetime import datetime,timedelta,timezone
from zoneinfo import ZoneInfo
from urllib.error import HTTPError
ROOT=Path.home()/'.hermes/state/pult-funnel'
sys.path.insert(0,str(Path.home()/'.hermes/scripts/pult-orders'))
from collect import publish,request,read_credentials
sys.path.insert(0,str(Path.home()/'.hermes/skills/ranan-marketplaces'))
from catalog import request_json
URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-orders'


def stamp():return datetime.now(timezone.utc).isoformat()
def save(path,data):
 tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(data,ensure_ascii=False,allow_nan=False));tmp.chmod(0o600);os.replace(tmp,path)
def count(x):
 if isinstance(x,bool) or not isinstance(x,(int,float)) or x<0 or int(x)!=x:raise ValueError('unknown_funnel_count')
 return int(x)
def amount(x):
 if isinstance(x,bool) or not isinstance(x,(int,float)) or x<0:raise ValueError('unknown_funnel_amount')
 return x

def wb_rows(response,ids,start,end):
 if not isinstance(response,list):raise ValueError('wb_funnel_shape')
 rows=[];seen=set()
 for p in response:
  pid=str(p['product']['nmId'])
  if pid not in ids or pid in seen:raise ValueError('wb_funnel_scope')
  seen.add(pid)
  for h in p['history']:
   if not start<=h['date']<=end:raise ValueError('wb_funnel_period')
   rows.append({'product_id':pid,'date':h['date'],'visits':count(h['openCount']),'carts':count(h['cartCount']),'orders':count(h['orderCount']),'amount':amount(h['orderSum'])})
 if set(ids)!=seen:raise ValueError('wb_funnel_missing_products')
 if len({(r['product_id'],r['date']) for r in rows})!=len(rows):raise ValueError('funnel_duplicate_day')
 return rows

def ozon_rows(response,start,end):
 data=response.get('result',{}).get('data');totals=response.get('result',{}).get('totals')
 if not isinstance(data,list) or not isinstance(totals,list):raise ValueError('ozon_funnel_shape')
 # Premium metrics may be silently omitted, leaving only ordered_units/revenue.
 # Never map a short positional metrics array onto visits or carts.
 if len(totals)!=4 or any(len(r.get('metrics',[]))!=4 for r in data):raise ValueError('ozon_funnel_metrics_unavailable')
 rows=[]
 for r in data:
  d=r['dimensions'];v=r['metrics'];pid=str(d[0]['id']);day=d[1]['id']
  if not pid.isdigit() or not start<=day<=end:raise ValueError('ozon_funnel_scope')
  rows.append({'product_id':pid,'date':day,'visits':count(v[0]),'carts':count(v[1]),'orders':count(v[2]),'amount':amount(v[3])})
 if len({(r['product_id'],r['date']) for r in rows})!=len(rows):raise ValueError('funnel_duplicate_day')
 return rows

def merge(old,market,rows,at,start,end):
 cutoff=str(datetime.fromisoformat(end).date()-timedelta(days=89));by={}
 if old and old.get('status')=='ready':
  for r in old['rows']:
   if cutoff<=r['date']<=end:by[(r['product_id'],r['date'])]=r
 for r in rows:by[(r['product_id'],r['date'])]=r
 values=sorted(by.values(),key=lambda r:(r['date'],r['product_id']))
 return {'version':1,'market':market,'status':'ready','timezone':'Europe/Moscow','observed_at':at,'source':'WB Sales Funnel history' if market=='wb' else 'Ozon Seller Analytics','reason':'','period':{'start':min([r['date'] for r in values]+[start]),'end':end},'rows':values}

def collect_wb(old,end):
 start=str(datetime.fromisoformat(end).date()-timedelta(days=6));source=publish({'operation':'sources','market':'wb'},URL)
 ids=sorted({str(p['nm_id']) for c in source['items'] if c['status'] in [9,11] for p in c['products'] if p.get('advertised') is not False})
 # Source catalogue can include historical attributed items. They are harmless to
 # collect, but UI scope always uses current advertised product IDs only.
 token,=read_credentials('wildberries.token',1);rows=[]
 for i in range(0,len(ids),20):
  if i:time.sleep(21)
  batch=ids[i:i+20];body={'selectedPeriod':{'start':start,'end':end},'nmIds':[int(x) for x in batch],'skipDeletedNm':False,'aggregationLevel':'day'}
  for attempt in range(2):
   try:r=request_json('https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products/history',{'Authorization':token},body);break
   except HTTPError as error:
    if attempt or error.code not in [429,500,502,503,504]:raise
    delay=float(error.headers.get('Retry-After') or error.headers.get('X-Ratelimit-Retry') or 21)
    if delay>180:raise
    time.sleep(max(21,delay))
  rows.extend(wb_rows(r,batch,start,end))
 return merge(old,'wb',rows,stamp(),start,end)

def collect_ozon(old,end):
 start=str(datetime.fromisoformat(end).date()-timedelta(days=29));cap=ROOT/'ozon-capability.json'
 if cap.exists():
  c=json.loads(cap.read_text())
  if c.get('available') is False and time.time()-c.get('checked_at',0)<86400:
   return {'version':1,'market':'ozon','status':'unavailable','timezone':'Europe/Moscow','observed_at':stamp(),'source':'Ozon Seller Analytics','reason':c['reason'],'period':{'start':start,'end':end},'rows':[]}
 cid,key=read_credentials('ozon.credentials',2);headers={'Client-Id':cid,'Api-Key':key};rows=[]
 for offset in range(0,50000,1000):
  body={'date_from':start,'date_to':end,'metrics':['hits_view_pdp','hits_tocart_pdp','ordered_units','revenue'],'dimension':['sku','day'],'filters':[],'sort':[],'limit':1000,'offset':offset}
  response=request('https://api-seller.ozon.ru/v1/analytics/data',headers,body,retry_read=True)
  try:part=ozon_rows(response,start,end)
  except ValueError as error:
   if str(error)!='ozon_funnel_metrics_unavailable':raise
   reason='API Ozon не передаёт переходы и корзины; доступ к расширенной аналитике не подтверждён.'
   save(cap,{'available':False,'checked_at':time.time(),'reason':reason})
   return {'version':1,'market':'ozon','status':'unavailable','timezone':'Europe/Moscow','observed_at':stamp(),'source':'Ozon Seller Analytics','reason':reason,'period':{'start':start,'end':end},'rows':[]}
  rows.extend(part)
  if len(part)<1000:break
 else:raise ValueError('ozon_funnel_page_limit')
 save(cap,{'available':True,'checked_at':time.time()});return merge(old,'ozon',rows,stamp(),start,end)

def run():
 ROOT.mkdir(parents=True,exist_ok=True,mode=0o700);results=[]
 with (ROOT/'lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);end=str(datetime.now(ZoneInfo('Europe/Moscow')).date())
  for market,reader in [('wb',collect_wb),('ozon',collect_ozon)]:
   current=publish({'operation':'funnel_state','market':market},URL).get('funnel')
   data=reader(current,end);save(ROOT/(market+'-latest.json'),data)
   try:answer=publish({'operation':'funnel_publish','market':market,'funnel':data},URL)
   except Exception:
    actual=publish({'operation':'funnel_state','market':market},URL).get('funnel')
    if actual!=data:raise RuntimeError('funnel_publish_unknown_outcome') from None
    answer={'ok':True}
   if answer.get('ok') is not True:raise RuntimeError('funnel_publish_unconfirmed')
   # Independent readback, no publication retry.
   actual=publish({'operation':'funnel_state','market':market},URL).get('funnel')
   if actual!=data:raise RuntimeError('funnel_readback_mismatch')
   results.append({'market':market,'status':data['status'],'rows':len(data['rows']),'observed_at':data['observed_at']})
 save(ROOT/'last-result.json',{'checked_at':stamp(),'results':results,'business_mutations':0});return results
if __name__=='__main__':
 os.umask(0o077);print(json.dumps({'ok':True,'results':run()},ensure_ascii=False))
