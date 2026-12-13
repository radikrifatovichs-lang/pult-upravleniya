"""Operational orders, prices before marketplace subsidy. No customer fields."""
from collections import defaultdict
from datetime import datetime,timedelta,timezone
from decimal import Decimal,InvalidOperation
from zoneinfo import ZoneInfo
EKB=ZoneInfo('Asia/Yekaterinburg');MSK=ZoneInfo('Europe/Moscow')

def instant(value,zone=timezone.utc):
 if not isinstance(value,str):raise ValueError('missing_order_time')
 t=datetime.fromisoformat(value.replace('Z','+00:00'))
 return t.replace(tzinfo=zone) if t.tzinfo is None else t

def money(value):
 try:
  if isinstance(value,bool):raise ValueError('boolean_price')
  n=Decimal(str(value))
  if not n.is_finite() or n<0 or n*100!=(n*100).to_integral_value():raise ValueError('invalid_price')
  return int(n*100) if n>0 else None
 except InvalidOperation:raise ValueError('invalid_price') from None

def wb_item(row):
 if not row.get('srid') or not row.get('supplierArticle') or not isinstance(row.get('isCancel'),bool):raise ValueError('wb_order_scope')
 nm=row.get('nmId')
 if isinstance(nm,bool) or not isinstance(nm,int) or nm<=0:raise ValueError('wb_product_id')
 return {'identity':str(row['srid']),'changed_at':instant(row['lastChangeDate'],MSK),'date':instant(row['date'],MSK).astimezone(EKB).date().isoformat(),'article':str(row['supplierArticle']),'product_id':str(nm),'price_minor':money(row.get('priceWithDisc')),'quantity':1,'cancelled':row['isCancel']}

def ozon_items(posting,scheme):
 identity=posting.get('posting_number');created=posting.get('created_at')
 if not identity or not isinstance(posting.get('products'),list) or not posting.get('status'):raise ValueError('ozon_posting_scope')
 out=[];cancelled=posting['status'] in ('cancelled','canceled');day=instant(created).astimezone(EKB).date().isoformat()
 for i,p in enumerate(posting['products']):
  qty=p.get('quantity');price=p.get('price');sku=p.get('sku');article=p.get('offer_id')
  if not article or not sku or isinstance(qty,bool) or not isinstance(qty,int) or qty<=0:raise ValueError('ozon_product_scope')
  if not isinstance(price,dict) or price.get('currency')!='RUB':raise ValueError('ozon_price_currency')
  out.append({'identity':scheme+':'+str(identity)+':'+str(i),'date':day,'article':str(article),'product_id':str(sku),'price_minor':money(price.get('amount')),'quantity':qty,'cancelled':cancelled})
 return out

def aggregate(items,start,end,market,as_of):
 rows={};seen=set()
 for item in items:
  if item['identity'] in seen:raise ValueError('duplicate_order')
  seen.add(item['identity'])
  if not start<=item['date']<=end:continue
  key=(item['date'],item['article'],item['product_id'],item['price_minor'])
  row=rows.setdefault(key,{k:item[k] for k in ['date','article','product_id','price_minor']});row.setdefault('quantity',0);row.setdefault('cancelled_quantity',0)
  row['quantity']+=item['quantity'];row['cancelled_quantity']+=item['quantity'] if item['cancelled'] else 0
 values=sorted(rows.values(),key=lambda r:(r['date'],r['article'],r['price_minor'] or 0));unknown=sum(r['quantity'] for r in values if r['price_minor'] is None)
 return {'market':market,'observed_at':datetime.now(timezone.utc).isoformat(),'as_of':as_of,'period':{'start':start,'end':end,'timezone':'Asia/Yekaterinburg'},'source':'WB Statistics /supplier/orders' if market=='wb' else 'Ozon Seller postings FBO/FBS','price_basis':'seller_price_before_marketplace_subsidy','includes_cancelled':True,'complete':True,'rows':values,'totals':{'quantity':sum(r['quantity'] for r in values),'cancelled_quantity':sum(r['cancelled_quantity'] for r in values),'amount_minor':None if unknown else sum(r['quantity']*r['price_minor'] for r in values),'unpriced_quantity':unknown},'mutations':0}
