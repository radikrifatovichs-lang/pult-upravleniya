"""Validate Ozon report scope, units and daily totals before publishing to the UI."""
from datetime import date,timedelta,datetime
import math

def number(value):
 if value is None or value=='':return None
 if isinstance(value,bool):raise ValueError('boolean_metric')
 n=float(str(value).replace('\u00a0','').replace(' ','').replace(',','.'))
 if not math.isfinite(n) or n<0:raise ValueError('invalid_metric')
 return n

def day(value):
 if not isinstance(value,str):raise ValueError('invalid_date')
 for fmt in ['%Y-%m-%d','%d.%m.%Y']:
  try:return datetime.strptime(value,fmt).date().isoformat()
  except ValueError:pass
 raise ValueError('invalid_date')

def normalize_daily(rows,start,end,ids):
 out=[];seen=set()
 for r in rows:
  cid=str(r['id']);d=day(r['date']);key=(cid,d)
  if cid not in ids:continue
  if not start<=d<=end or key in seen:raise ValueError('report_scope')
  seen.add(key);out.append({'campaignId':cid,'date':d,'sku':'__campaign__','views':number(r.get('views')),'clicks':number(r.get('clicks')),'expense':number(r.get('moneySpent')),'orders':number(r.get('orders')),'sales':number(r.get('ordersMoney')),'toCart':None})
 return out

def normalize_fast(rows,yesterday,ids):
 out=[];seen=set()
 for r in rows:
  cid=str(r['campaignId']);d=day(r['date']);sku=str(r['sku']);key=(cid,d,sku)
  if cid not in ids or d!=yesterday or key in seen:raise ValueError('fast_scope')
  seen.add(key);out.append({'campaignId':cid,'date':d,'sku':sku,**{k:number(r.get(k)) for k in ['views','clicks','expense','orders','sales','toCart']}})
 return out

def merge_reports(history,fast,start,end,ids):
 # Both report requests have an explicit, complete campaign/date scope.
 # Replace a whole campaign/day with SKU rows; never sum both representations.
 out=[r for r in history if r['date']!=end]
 out.extend(fast)
 existing={(r['campaignId'],r['date']) for r in out}
 current=date.fromisoformat(start);last=date.fromisoformat(end)
 while current<=last:
  d=current.isoformat()
  for cid in ids:
   if (cid,d) not in existing:out.append({'campaignId':cid,'date':d,'sku':'__campaign__','views':0,'clicks':0,'expense':0,'orders':0,'sales':0,'toCart':0 if d==end else None})
  current+=timedelta(days=1)
 return out

def history_carts(report,start,end,ids):
 result={};validated=set()
 for cid in ids:
  block=report.get(cid)
  if not isinstance(block,dict) or not isinstance(block.get('report',{}).get('rows'),list):continue
  payload=block['report'];rows=payload['rows'];seen=set();cart_total=0;pending=[]
  for r in rows:
   d=day(r['date']);sku=str(r['sku']);key=(d,sku)
   if not start<=d<=end or key in seen:raise ValueError('cart_report_scope')
   seen.add(key);cart=number(r.get('toCart'));pending.append((d,cart))
   if cart is not None:cart_total+=cart
  total=number(payload.get('totals',{}).get('toCart'))
  missing=any(cart is None for _,cart in pending)
  # Empty cells are zero only when the report total proves that no carts are missing.
  if missing and (total is None or abs(total-cart_total)>0.01):continue
  if total is not None and abs(total-cart_total)>0.01:raise ValueError('cart_totals_mismatch')
  for d,cart in pending:result[(cid,d)]=result.get((cid,d),0)+(cart if cart is not None else 0)
  validated.add(cid)
 return result,validated


def selected_cpo_products(perf):
 products=[];seen=set();expected=None
 for page in range(1,101):
  data=perf('/api/client/campaign/search_promo/v2/products',{'page':page,'pageSize':100})
  batch=data.get('products');total=data.get('total')
  if not isinstance(batch,list) or not str(total).isdigit():raise ValueError('cpo_products_unconfirmed')
  total=int(total)
  if expected is not None and total!=expected:raise ValueError('cpo_products_moved')
  expected=total
  for row in batch:
   sku=str(row.get('sku',''))
   if not sku.isdigit() or sku in seen or type(row.get('searchPromoStatus')) is not bool:raise ValueError('cpo_product_identity')
   seen.add(sku)
   if row['searchPromoStatus']:products.append({'sku':sku,'title':row.get('title','')})
  if len(seen)==total:return products
  if not batch or len(seen)>total:raise ValueError('cpo_products_incomplete')
 raise ValueError('cpo_products_limit')
