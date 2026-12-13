"""Read-only WB/Ozon size stocks. Missing records never imply zero stock."""
from collections import defaultdict
from datetime import datetime,timezone
from pathlib import Path
import sys,time

def wb_sizes(cards,items):
 indexed={};seen=set()
 for r in items:
  nm,chrt,w,q=(r.get(k) for k in ['nmId','chrtId','warehouseId','quantity'])
  if any(type(x) is not int for x in [nm,chrt,w,q]) or q<0:raise ValueError('invalid_inventory')
  key=(nm,chrt,w)
  if key in seen:raise ValueError('duplicate_inventory')
  seen.add(key);indexed[nm,chrt]=indexed.get((nm,chrt),0)+q
 out={}
 for nm,c in cards.items():
  sizes=defaultdict(list);ids=set()
  for s in c.get('sizes',[]):
   cid=s.get('chrtID');name=s.get('techSize')
   if type(cid) is not int or cid in ids or not isinstance(name,str):raise ValueError('size_identity')
   ids.add(cid);sizes[name].append(indexed.get((int(nm),cid)))
  out[str(nm)]={'article':c.get('vendorCode') or str(nm),'sizes':[{'size':s,'quantity':sum(q) if q and all(x is not None for x in q) else None} for s,q in sorted(sizes.items())]}
 return out

def read_wb(campaigns):
 sys.path[:0]=['/var/lib/hermes/.hermes/scripts/wb-ad-advisor','/var/lib/hermes/.hermes/skills/ranan-marketplaces']
 from observer import API
 import catalog
 api=API();wanted={int(p['nm_id']) for c in campaigns for p in c['products']};cards={};cursor={'limit':100};seen=set()
 for _ in range(100):
  r=catalog.request_json('https://content-api.wildberries.ru/content/v2/get/cards/list',{'Authorization':api.token},{'settings':{'cursor':cursor,'filter':{'withPhoto':-1}}})
  batch=r.get('cards')
  if not isinstance(batch,list):raise ValueError('cards_incomplete')
  for c in batch:
   if c.get('nmID') in wanted:cards[c['nmID']]={k:c[k] for k in ['nmID','vendorCode','sizes']}
  if wanted.issubset(cards) or len(batch)<100:break
  nxt=r.get('cursor',{});key=(nxt.get('updatedAt'),nxt.get('nmID'))
  if not all(key) or key in seen:raise ValueError('cards_pagination')
  seen.add(key);cursor={'limit':100,'updatedAt':key[0],'nmID':key[1]};time.sleep(.7)
 else:raise ValueError('cards_limit')
 items=[]
 for i in range(0,len(wanted),1000):
  ids=sorted(wanted)[i:i+1000];offset=0
  for page in range(100):
   if page or i:time.sleep(20.1)
   r=catalog.request_json('https://seller-analytics-api.wildberries.ru/api/analytics/v1/stocks-report/wb-warehouses',{'Authorization':api.token},{'nmIds':ids,'limit':250000,'offset':offset})
   batch=r.get('data',{}).get('items')
   if not isinstance(batch,list):raise ValueError('stock_incomplete')
   items.extend(batch)
   if len(batch)<250000:break
   offset+=len(batch)
  else:raise ValueError('stock_pagination')
 data=wb_sizes(cards,items)
 for nm in wanted:
  if str(nm) not in data:data[str(nm)]={'article':str(nm),'sizes':[],'error':'Карточка или размеры не получены'}
 return {'observed_at':datetime.now(timezone.utc).isoformat(),'source':'Остатки складов WB, без товара в пути','by_product':data}

def ozon_sizes(products,counts,campaigns,split_offer):
 by_sku={str(p['sku']):p for p in products if p.get('sku')};families=defaultdict(set)
 for sku,p in by_sku.items():
  base,size=split_offer(p.get('offer_id',''))
  if base:families[base].add(sku)
 result={}
 for c in campaigns:
  groups={};unmapped=[]
  for advertised in c.get('products',[]):
   sku=str(advertised['sku']);p=by_sku.get(sku);base,size=split_offer(p['offer_id']) if p else (None,None)
   if not base:unmapped.append({'article':advertised.get('title') or sku,'sizes':[],'error':'Размеры товара не сопоставлены'});continue
   if base in groups:continue
   grouped=defaultdict(list)
   for family_sku in families[base]:
    _,size=split_offer(by_sku[family_sku]['offer_id']);grouped[size].append(counts.get(family_sku))
   groups[base]={'article':base,'sizes':[{'size':size,'quantity':sum(q) if all(v is not None for v in q) else None} for size,q in sorted(grouped.items())]}
  result[c['id']]=list(groups.values())+unmapped
 return result

def read_ozon(campaigns):
 sys.path[:0]=[str(Path.home()/'.hermes/scripts/ozon-stock-monitor'),str(Path.home()/'.hermes/skills/ranan-marketplaces')]
 from monitor import request,aggregate,split_offer,confirmed_zero
 from catalog import read_credentials
 cid,key=read_credentials('ozon.credentials',2)
 def seller(path,body):return request('https://api-seller.ozon.ru',path,{'Client-Id':cid,'Api-Key':key},body)
 ids=[];cursor='';seen=set()
 for _ in range(100):
  data=seller('/v3/product/list',{'filter':{'visibility':'ALL'},'limit':1000,'last_id':cursor})['result'];ids.extend(p['product_id'] for p in data['items'])
  if len(data['items'])<1000:break
  nxt=data.get('last_id')
  if not nxt or nxt in seen:raise ValueError('catalog_pagination')
  seen.add(nxt);cursor=nxt
 else:raise ValueError('catalog_limit')
 products=[];ids=list(dict.fromkeys(ids))
 for i in range(0,len(ids),100):products.extend(seller('/v3/product/info/list',{'product_id':ids[i:i+100]})['items'])
 if {str(p['id']) for p in products}!={str(x) for x in ids}:raise ValueError('catalog_incomplete')
 by_sku={str(p['sku']):p for p in products if p.get('sku')};wanted_bases=set()
 for c in campaigns:
  for a in c.get('products',[]):
   p=by_sku.get(str(a['sku']))
   if p:
    base,size=split_offer(p['offer_id'])
    if base:wanted_bases.add(base)
 wanted=[s for s,p in by_sku.items() if split_offer(p['offer_id'])[0] in wanted_bases];rows=[]
 for i in range(0,len(wanted),100):
  data=seller('/v1/analytics/stocks',{'skus':[int(x) for x in wanted[i:i+100]]})
  if data.get('has_next') or data.get('has_more'):raise ValueError('stocks_pagination')
  rows.extend(data['items'])
 counts=aggregate(rows);missing=[s for s in wanted if s not in counts]
 for i in range(0,len(missing),100):
  chunk=missing[i:i+100];d=seller('/v4/product/info/stocks',{'filter':{'product_id':[str(by_sku[s]['id']) for s in chunk],'visibility':'ALL'},'limit':1000,'cursor':''})
  stock_items=d.get('items')
  if not isinstance(stock_items,list) or int(d.get('total_items',d.get('total',len(stock_items))))>len(stock_items):raise ValueError('zero_check_incomplete')
  index={str(p['product_id']):p for p in stock_items}
  for s in chunk:
   if confirmed_zero(by_sku[s],index.get(str(by_sku[s]['id']),{})):counts[s]=0
 for sku,p in by_sku.items():
  if any(r.get('source')!='fbo' for r in (p.get('stocks') or {}).get('stocks',[])):counts.pop(sku,None)
 return {'observed_at':datetime.now(timezone.utc).isoformat(),'source':'Доступно на складах FBO Ozon; размеры по базовому артикулу продавца','by_campaign':ozon_sizes(products,counts,campaigns,split_offer)}
