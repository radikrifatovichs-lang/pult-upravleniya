"""Read-only, per-product actual purchases minus customer returns. No order forecasts."""
import sys as _ozon_sys
_ozon_sys.path.insert(0, '/var/lib/hermes/.hermes/scripts/ozon-http')
import ozon_http as _ozon_http

from collections import defaultdict
from datetime import datetime,timedelta,timezone
from decimal import Decimal,ROUND_HALF_UP,InvalidOperation
from pathlib import Path
from zoneinfo import ZoneInfo
import json,sys,time,os
from ozon_actual import summarize as summarize_finance
MSK=ZoneInfo('Europe/Moscow')

def minor(value):
 if isinstance(value,bool) or value in (None,''):return None
 try:
  d=Decimal(str(value))
  if not d.is_finite():raise ValueError('invalid_sale_amount')
  return int((d*100).quantize(Decimal(1),rounding=ROUND_HALF_UP))
 except InvalidOperation:raise ValueError('invalid_sale_amount') from None

def days(start,end):
 d=datetime.fromisoformat(start).date();last=datetime.fromisoformat(end).date()
 while d<=last:yield str(d);d+=timedelta(days=1)

def instant(value):
 d=datetime.fromisoformat(value.replace('Z','+00:00'))
 return d.replace(tzinfo=MSK) if d.tzinfo is None else d

def rows_from_events(events):
 grouped={}
 for e in events:
  k=(e['date'],e['product_id']);r=grouped.setdefault(k,{'date':k[0],'product_id':k[1],'sold_quantity':0,'returned_quantity':0,'sales_minor':0,'returns_minor':0})
  kind='returns' if e['returned'] else 'sales';r['returned_quantity' if e['returned'] else 'sold_quantity']+=e['quantity']
  if e['amount_minor'] is None:r[kind+'_minor']=None
  elif r[kind+'_minor'] is not None:r[kind+'_minor']+=abs(e['amount_minor'])
 for r in grouped.values():r['net_minor']=r['sales_minor']-r['returns_minor'] if r['sales_minor'] is not None and r['returns_minor'] is not None else None
 return sorted(grouped.values(),key=lambda r:(r['date'],r['product_id']))

def wb_rows(raw,start,end):
 latest={}
 for r in raw:
  key=r.get('saleID');nm=r.get('nmId')
  if not isinstance(key,str) or not key.startswith(('S','R')) or not isinstance(nm,int) or isinstance(nm,bool) or nm<=0:raise ValueError('sale_identity')
  changed=instant(r['lastChangeDate']);previous=latest.get(key)
  if previous and changed==previous[0] and any(previous[1].get(k)!=r.get(k) for k in ['nmId','date','priceWithDisc']):raise ValueError('conflicting_sale_identity')
  if previous is None or changed>previous[0]:latest[key]=(changed,r)
 events=[]
 for _,r in latest.values():
  day=str(instant(r['date']).astimezone(MSK).date())
  if not start<=day<=end:continue
  returned=r['saleID'].startswith('R');value=minor(r.get('priceWithDisc'))
  if value==0 or value is not None and value<0 and not returned:value=None
  events.append({'date':day,'product_id':str(r['nmId']),'quantity':1,'returned':returned,'amount_minor':value})
 return rows_from_events(events)

def ozon_rows(raw,day):
 seen=set();events=[]
 for r in raw:
  identity=r.get('accrual_id')
  if identity is None or identity in seen or r.get('date')!=day:raise ValueError('accrual_identity')
  seen.add(identity)
  for p in (r.get('posting') or {}).get('products',[]):
   c=p.get('commission')
   if c is None:continue # Logistics/services do not imply a purchase.
   sku=str(p.get('sku',''));qty=p.get('quantity');amount=c.get('seller_price')
   if not sku.isdigit() or not isinstance(qty,int) or isinstance(qty,bool) or qty<=0:raise ValueError('accrual_product')
   if not isinstance(amount,dict) or amount.get('currency')!='RUB':raise ValueError('accrual_currency')
   value=minor(amount.get('amount'))
   if value==0:continue # Money-only adjustments without product revenue are not new purchases.
   if value is None:raise ValueError('accrual_seller_price')
   # The nested commission money is the product-line total, not a unit price.
   events.append({'date':day,'product_id':sku,'quantity':qty,'returned':value<0,'amount_minor':value})
 return rows_from_events(events)

def ozon_accrual_total(raw):
 # All financial accruals, including non-product services; never add seller price twice.
 total=0
 for row in raw:
  money=row.get('total_amount')
  if not isinstance(money,dict) or money.get('currency')!='RUB':raise ValueError('accrual_total_currency')
  value=minor(money.get('amount'))
  if value is None:raise ValueError('accrual_total_unknown')
  total+=value
 return total

def save(path,value):
 temp=path.with_suffix('.tmp');temp.write_text(json.dumps(value,ensure_ascii=False,allow_nan=False));temp.chmod(0o600);os.replace(temp,path)

def collect(market,start,end,request,credentials,wait=time.sleep):
 now=lambda:datetime.now(timezone.utc).isoformat();coverage=[];rows=[]
 if market=='wb':
  from urllib.parse import urlencode
  token,=credentials('wildberries.token',1);cursor=datetime.fromisoformat(start).replace(tzinfo=MSK).isoformat();raw=[];seen=set()
  for page in range(50):
   if cursor in seen:raise ValueError('sales_cursor_stalled')
   seen.add(cursor)
   if page:wait(61)
   batch=request('https://statistics-api.wildberries.ru/api/v1/supplier/sales?'+urlencode({'dateFrom':cursor,'flag':0}),{'Authorization':token})
   if not isinstance(batch,list):raise ValueError('sales_response')
   raw.extend(batch)
   if len(batch)<80000:break
   nxt=batch[-1].get('lastChangeDate')
   if not nxt or instant(nxt)<=instant(cursor):raise ValueError('sales_cursor_stalled')
   cursor=nxt
  else:raise ValueError('sales_pagination')
  rows=wb_rows(raw,start,end);coverage=[{'date':d,'complete':True} for d in days(start,end)];source='WB Statistics /supplier/sales · цена продавца до СПП'
 elif market=='ozon':
  client,key=credentials('ozon.credentials',2);headers={'Client-Id':client,'Api-Key':key}
  for d in days(start,end):
   raw=[];cursor='';seen=set()
   try:
    for page in range(100):
     data=request('https://api-seller.ozon.ru/v1/finance/accrual/by-day',headers,{'date':d,'limit':1000,'last_id':cursor})
     if not isinstance(data.get('accruals'),list):raise ValueError('accrual_response')
     raw.extend(data['accruals']);nxt=data.get('last_id')
     if not nxt:break
     if nxt==cursor or nxt in seen:raise ValueError('accrual_cursor_stalled')
     seen.add(nxt);cursor=nxt;wait(.5)
    else:raise ValueError('accrual_pagination')
    parsed=ozon_rows(raw,d);accrual=ozon_accrual_total(raw)
    entry={'date':d,'complete':True,'net_accrual_minor':accrual}
    try:entry['finance']=summarize_finance(raw)
    except (ValueError,KeyError,TypeError) as error:entry['finance_error']=str(error)
    rows.extend(parsed);coverage.append(entry)
   except Exception as error:coverage.append({'date':d,'complete':False,'error':type(error).__name__,'http_status':getattr(error,'code',None)})
   wait(.25)
  source='Ozon Seller /v1/finance/accrual/by-day · цена продавца до скидки площадки'
 else:raise ValueError('market')
 return {'version':1,'market':market,'observed_at':now(),'period':{'start':start,'end':end,'timezone':'Europe/Moscow'},'price_basis':'seller_before_marketplace_discount','source':source,'complete':all(d['complete'] for d in coverage),'days':coverage,'rows':rows,'preliminary':True,'mutations':0}

def attach_articles(result):
 if result.get('market')!='ozon':return result
 try:
  source=json.loads((Path.home()/'.hermes/state/pult-orders/ozon-latest.json').read_text());mapping={};conflicts=set()
  if source.get('market')!='ozon':raise ValueError('article_source_market')
  for row in source.get('rows',[]):
   sku=str(row.get('product_id',''));article=row.get('article')
   if not sku.isdigit() or not isinstance(article,str) or not article:continue
   if sku in mapping and mapping[sku]!=article:conflicts.add(sku)
   mapping[sku]=article
  result['articles']={k:v for k,v in mapping.items() if k not in conflicts};result['articles_observed_at']=source.get('observed_at')
 except (OSError,ValueError,TypeError):result['articles']={}
 return result

def load(market,root,start,end):
 sys.path.insert(0,str(Path.home()/'.hermes/skills/ranan-marketplaces'))
 from catalog import request_json,read_credentials
 cache=root/('buyouts-'+market+'.json');old=None
 if cache.exists():
  old=json.loads(cache.read_text());age=(datetime.now(timezone.utc)-datetime.fromisoformat(old['observed_at'])).total_seconds()
  financial_totals=market!='ozon' or all(not d.get('complete') or d.get('finance',{}).get('version')==1 for d in old.get('days',[]))
  if old.get('version')==1 and financial_totals and old.get('period')=={'start':start,'end':end,'timezone':'Europe/Moscow'} and 0<=age<(3600 if old.get('complete') else 300):return attach_articles(old),None
 def request(url,headers,body=None):
  for attempt in range(3):
   try:
    if body is not None:return request_json(url,headers,body)
    from urllib.request import Request,build_opener,ProxyHandler
    from catalog import NoRedirects
    with _ozon_http.open_url(Request(url,headers=headers,method='GET'),opener=build_opener(ProxyHandler({}),NoRedirects()),timeout=60) as response:return json.load(response)
   except Exception as e:
    if attempt==2 or getattr(e,'code',None) not in (429,500,502,503,504):raise
    time.sleep(21 if market=='ozon' else 61)
 try:
  result=attach_articles(collect(market,start,end,request,read_credentials));save(cache,result);return result,None if result['complete'] else 'Часть дней выкупов ещё не подтверждена источником.'
 except Exception as e:return old,'Не удалось обновить выкупы: '+type(e).__name__
