"""WB API sales -> private site inputs. No sheet or marketplace writes.
Initial import is separate; periodic execution never overwrites owner parameters.
"""
import json,sys
from pathlib import Path
from datetime import datetime,date,timedelta,timezone
from decimal import Decimal,ROUND_HALF_UP
from model import EKB,MSK,instant
URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-wb-finance'
STATE=Path('/var/lib/hermes/.hermes/state/pult-orders')
def money(v):
 if isinstance(v,bool) or not isinstance(v,(int,float,Decimal)):raise ValueError('unknown_wb_amount')
 d=Decimal(str(v))
 if not d.is_finite():raise ValueError('invalid_wb_amount')
 return int((d*100).quantize(Decimal(1),rounding=ROUND_HALF_UP))
def aggregate_sales(raw,start,end):
 latest={}
 for r in raw:
  ident=r.get('saleID');changed=instant(r['lastChangeDate'],MSK)
  if not isinstance(ident,str) or not ident.startswith(('S','R')):raise ValueError('sale_identity')
  if ident not in latest or changed>latest[ident][0]:latest[ident]=(changed,r)
 out={}
 for _,r in latest.values():
  day=str(instant(r['date'],MSK).astimezone(EKB).date())
  if not start<=day<=end:continue
  sku=str(r['nmId']);sign=1 if r['saleID'].startswith('S') else -1
  item=out.setdefault((day,sku),{'date':day,'product_id':sku,'sales':0,'returns':0,'before':0,'buyer':0})
  item['sales' if sign>0 else 'returns']+=1
  item['before']+=sign*abs(money(r['priceWithDisc']));item['buyer']+=sign*abs(money(r['finishedPrice']))
 return list(out.values())
def comparison(client):
 from rnp_google import COST_BOOK
 areas=["'Дневной (РНП)'!G25:BR25",*["'Дневной (РНП)'!G%d:BR%d"%(r,r) for r in [44,46,47,118,122]]]
 v=client.values_many(COST_BOOK,areas)['valueRanges'];grids=[r.get('values',[[]])[0] if r.get('values') else [] for r in v];days=[]
 for i,serial in enumerate(grids[0]):
  if not isinstance(serial,(int,float)):continue
  d={'date':str(date(1899,12,30)+timedelta(days=int(serial)))}
  for k,g in zip(['sales','revenue-before','revenue','commission','cost'],grids[1:]):
   x=g[i] if i<len(g) else None;d[k]=int(x) if k in ('sales','returns') and isinstance(x,(int,float)) else money(x) if isinstance(x,(int,float)) else None
  days.append(d)
 articles={}
 for row in client.values(COST_BOOK,"'ПродажиWB'!B4:L10000").get('values',[]):
  if len(row)<8 or not isinstance(row[7],(int,float)) or not isinstance(row[6],(int,float)) or len(row)<6 or not isinstance(row[5],(int,float)):continue
  day=str(date(1899,12,30)+timedelta(days=int(row[7])));sku=str(int(row[6]));sign=1 if row[5]>0 else -1
  if day<str(date.today()-timedelta(days=32)):continue
  item=articles.setdefault((day,sku),{'date':day,'product_id':sku,'sales':0,'returns':0,'revenue-before':0,'revenue':0,'cost':0})
  item['sales' if sign>0 else 'returns']+=1;item['revenue-before']+=money(row[5]);item['revenue']+=money(row[4]) if isinstance(row[4],(int,float)) else 0
  if len(row)>10 and isinstance(row[10],(int,float)):
   if item['cost'] is not None:item['cost']+=money(row[10])
  else:item['cost']=None
 for d in days:
  matches=[a for a in articles.values() if a['date']==d['date']]
  d['returns']=sum(a['returns'] for a in matches) if matches else None
 from wb_order_source import read_source
 forecast_source=read_source(client)
 return {'order_forecast_source':forecast_source,'articles':list(articles.values()),'observed_at':datetime.now(timezone.utc).isoformat(),'source':'РР_WBOY_РНП+ФинУчет_6.0 / Дневной (РНП)','days':days}
def publish_inputs(raw,start,end,asof,publish):
 from collect import save
 cached=STATE/'wb-finance-comparison.json';comp=json.loads(cached.read_text()) if cached.exists() else None
 # A sheet comparison failure must not block the API source. Refresh at most hourly.
 if not comp or (datetime.now(timezone.utc)-instant(comp['observed_at'])).total_seconds()>3600:
  try:
   sys.path.insert(0,'/srv/workspace/Рабочий сбор/scripts');from rnp_google import GoogleSheets,access_token
   comp=comparison(GoogleSheets(access_token()));save(cached,comp)
  except Exception:
   pass
 inputs={'period':{'start':start,'end':end},'timezone':'Asia/Yekaterinburg','complete':True,'observed_at':asof,'rows':aggregate_sales(raw,start,end),'comparison':comp,'order_forecast_source':comp.get('order_forecast_source') if comp else None}
 save(STATE/'wb-finance-api-inputs.json',inputs)
 answer=publish({'operation':'inputs_publish','inputs':inputs},URL)
 if not answer.get('ok'):raise ValueError('finance_publish_not_confirmed')
 return inputs
