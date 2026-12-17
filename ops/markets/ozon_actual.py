"""Pure projection of already fetched Ozon accruals; no API, writes or credentials."""
from decimal import Decimal,ROUND_HALF_UP

def money(value):
 if not isinstance(value,dict) or value.get('currency')!='RUB' or value.get('amount') in (None,'') or isinstance(value.get('amount'),bool):raise ValueError('unknown_actual_money')
 n=Decimal(str(value['amount']))
 if not n.is_finite():raise ValueError('invalid_actual_money')
 return int((n*100).quantize(Decimal(1),rounding=ROUND_HALF_UP))

def summarize(raw):
 result=dict.fromkeys(['net_accrual_minor','seller_minor','buyer_minor','commission_minor','logistics_minor','ads_minor','acquiring_minor'],0)
 result.update(version=1,products=[]);fees={}
 def typed(value,bucket):
  if isinstance(value,dict):
   if 'type_id' in value and 'accrued' in value:
    key=value['type_id']
    if type(key) is not int:raise ValueError('unknown_actual_fee_type')
    bucket[key]=bucket.get(key,0)+money(value['accrued'])
   for v in value.values():typed(v,bucket)
  elif isinstance(value,list):
   for v in value:typed(v,bucket)
 for row in raw:
  net=money(row.get('total_amount'));result['net_accrual_minor']+=net
  local={};typed(row,local)
  for key,value in local.items():fees[key]=fees.get(key,0)+value
  seller=0;has_commission=False
  for product in (row.get('posting') or {}).get('products',[]):
   delivery=product.get('delivery')
   if delivery:result['logistics_minor']-=money(delivery.get('total_accrued'))
   c=product.get('commission')
   if not c:continue
   has_commission=True;s=money(c.get('seller_price'));b=money(c.get('sale_price'));seller+=s;result['seller_minor']+=s;result['buyer_minor']+=b
   sku=str(product.get('sku',''));quantity=product.get('quantity')
   if not sku.isdigit() or type(quantity) is not int or quantity<=0:raise ValueError('unknown_actual_product')
   result['products'].append({'product_id':sku,'quantity':quantity*(1 if s>0 else -1 if s<0 else 0)})
  if has_commission:result['commission_minor']+=seller-(net-sum(local.values()))
  elif abs(net-sum(local.values()))>1:raise ValueError('unexplained_actual_accrual')
 # Verified Ozon accrual dictionary: acquiring=1, CPC=41, courier invoices=142/143.
 result['acquiring_minor']=-fees.get(1,0);result['ads_minor']=-fees.get(41,0)
 result['logistics_minor']-=fees.get(142,0)+fees.get(143,0)
 result['fees_by_type']=fees
 return result
