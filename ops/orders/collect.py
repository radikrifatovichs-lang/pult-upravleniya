"""Hermes read-only order collector. Raw customer data is never persisted."""
import json,sys,time,fcntl,os,hashlib
from pathlib import Path
from datetime import datetime,timedelta,timezone
from urllib.request import Request,build_opener,ProxyHandler,HTTPRedirectHandler
from urllib.parse import urlencode
from urllib.error import HTTPError
from model import EKB,MSK,instant,wb_item,ozon_items,aggregate
STATE=Path('/var/lib/hermes/.hermes/state/pult-orders');URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-orders'
sys.path.insert(0,'/var/lib/hermes/.hermes/skills/ranan-marketplaces')
from catalog import read_credentials,NoRedirects

def save(path,value):
 tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(value,ensure_ascii=False,allow_nan=False)+'\n');tmp.chmod(0o600);os.replace(tmp,path)

def request(url,headers,body=None,retry_read=False):
 opener=build_opener(ProxyHandler({}),NoRedirects())
 req=Request(url,data=json.dumps(body).encode() if body is not None else None,headers={**headers,'Content-Type':'application/json'},method='POST' if body is not None else 'GET')
 for attempt in range(3 if retry_read else 1):
  try:
   with opener.open(req,timeout=60) as r:return json.load(r)
  except HTTPError as error:
   if not retry_read or attempt==2 or error.code not in (429,500,502,503,504):raise
   try:delay=float(error.headers.get('Retry-After') or error.headers.get('X-Ratelimit-Retry') or 61)
   except (TypeError,ValueError):delay=61
   time.sleep(min(120,max(21,delay)))

def read_wb(start,end,as_of):
 token,=read_credentials('wildberries.token',1)
 cursor=datetime.fromisoformat(start).replace(tzinfo=EKB).astimezone(MSK).isoformat();orders={};cursors=set()
 for page in range(50):
  if cursor in cursors:raise ValueError('wb_repeated_cursor')
  cursors.add(cursor)
  if page:time.sleep(61)
  rows=request('https://statistics-api.wildberries.ru/api/v1/supplier/orders?'+urlencode({'dateFrom':cursor,'flag':0}),{'Authorization':token},retry_read=True)
  if not isinstance(rows,list):raise ValueError('wb_response_shape')
  for row in rows:
   item=wb_item(row);old=orders.get(item['identity'])
   if old is None or item['changed_at']>=old['changed_at']:orders[item['identity']]=item
  if len(rows)<80000:break
  nxt=rows[-1].get('lastChangeDate')
  if not nxt or instant(nxt,MSK)<=instant(cursor,MSK):raise ValueError('wb_cursor_stalled')
  cursor=nxt
 else:raise ValueError('wb_page_limit')
 return aggregate(orders.values(),start,end,'wb',as_of)

def read_ozon(start,end,as_of):
 cid,key=read_credentials('ozon.credentials',2);headers={'Client-Id':cid,'Api-Key':key};items=[]
 since=datetime.fromisoformat(start).replace(tzinfo=EKB).astimezone(timezone.utc).isoformat().replace('+00:00','Z')
 for scheme,path in [('FBO','/v3/posting/fbo/list'),('FBS','/v4/posting/fbs/list')]:
  cursor='';seen=set();postings=set()
  for page in range(1000):
   r=request('https://api-seller.ozon.ru'+path,headers,{'cursor':cursor,'filter':{'since':since,'to':as_of},'limit':100,'sort_dir':'asc','translit':False,'with':{'analytics_data':False,'financial_data':False,'legal_info':False}},retry_read=True)
   if not isinstance(r.get('postings'),list) or not isinstance(r.get('has_next'),bool):raise ValueError('ozon_response_shape')
   for p in r['postings']:
    identity=p.get('posting_number')
    if identity in postings:raise ValueError('ozon_repeated_posting')
    postings.add(identity);items.extend(ozon_items(p,scheme))
   if not r['has_next']:break
   nxt=r.get('cursor')
   if not nxt or nxt in seen or nxt==cursor:raise ValueError('ozon_cursor_stalled')
   seen.add(nxt);cursor=nxt;time.sleep(.3)
  else:raise ValueError('ozon_page_limit')
 return aggregate(items,start,end,'ozon',as_of)

def publish(body):
 cfg=json.loads(Path('/var/lib/hermes/.hermes/secrets/pult-campaigns.json').read_text())
 return request(URL,{'x-worker-token':cfg['token']},body)

def main():
 os.umask(0o077);STATE.mkdir(parents=True,exist_ok=True)
 with (STATE/'lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return
  now=datetime.now(timezone.utc);today=now.astimezone(EKB).date();start=str(today-timedelta(days=30));end=str(today);as_of=now.isoformat().replace('+00:00','Z');results=[]
  for market,reader in [('wb',read_wb),('ozon',read_ozon)]:
   try:
    market_start=str(min(today,now.astimezone(MSK).date())-timedelta(days=30)) if market=='ozon' else start
    snapshot=reader(market_start,end,as_of);save(STATE/(market+'-latest.json'),snapshot)
    result=publish({'operation':'publish','market':market,'snapshot':snapshot});results.append({'market':market,'ok':True,'quantity':snapshot['totals']['quantity']})
   except Exception as error:
    fault={'market':market,'checked_at':datetime.now(timezone.utc).isoformat(),'error':type(error).__name__,'http_status':getattr(error,'code',None),'mutations':0};save(STATE/(market+'-last-error.json'),fault)
    try:publish({'operation':'error','market':market,'attempt':fault['checked_at'],'error':fault['error']})
    except Exception:pass
    results.append({'market':market,'ok':False,'error':fault['error'],'http_status':fault['http_status']})
  save(STATE/'last-result.json',{'checked_at':datetime.now(timezone.utc).isoformat(),'results':results})
  print(json.dumps({'results':results}))
  if any(not x['ok'] for x in results):raise SystemExit(1)

if __name__=='__main__':main()
