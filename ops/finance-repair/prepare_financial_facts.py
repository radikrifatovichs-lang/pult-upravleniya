"""One-time financial history read, followed by exact WB API day replacements. No Google writes."""
import sys,json
from pathlib import Path
from decimal import Decimal,ROUND_HALF_UP
from datetime import datetime,date,timedelta,timezone
sys.path.insert(0,'/srv/workspace/Рабочий сбор/scripts')
from rnp_google import GoogleSheets,access_token,COST_BOOK
ROOT=Path.home()/'.hermes/state/pult-finance-migration'
K=['before','buyer','payout','logistics','acquiring','storage','acceptance','fines','supplements','other','cost','loss']
def minor(v):return int((Decimal(str(v or 0))*100).quantize(Decimal(1),rounding=ROUND_HALF_UP))
def serial_day(v):return str(date(1899,12,30)+timedelta(days=int(v)))
def normalize_api(rows,params):
 records={}
 for r in rows:
  if r.get('currency')!='RUB':raise ValueError('unsupported_currency')
  day=str(r['rrDate'])[:10];pid=str(r['nmId'] or 0);item=records.setdefault((day,pid),{'date':day,'product_id':pid,'sales':0,'returns':0,**dict.fromkeys(K,0),'origin':'wb_finance_api'})
  doc=r.get('docTypeName');sign=1 if doc=='Продажа' else -1 if doc=='Возврат' else 0;q=int(r.get('quantity') or 0)
  if sign:
   if q not in [0,1]:raise ValueError('multi_unit_price_basis_requires_verification')
   item['sales' if sign>0 else 'returns']+=q
   for dest,src in [('before','retailPriceWithDisc'),('buyer','retailAmount'),('payout','forPay')]:item[dest]+=sign*minor(r[src])
   if q:
    costs=sorted([v for v in params['costs'] if v['product_id']==pid and v['month']<=day[:7]],key=lambda v:v['month'])
    if costs and item['cost'] is not None:item['cost']+=sign*q*costs[-1]['value']
    else:item['cost']=None
  for dest,src in [('logistics','deliveryService'),('acquiring','acquiringFee'),('storage','paidStorage'),('acceptance','paidAcceptance'),('fines','penalty'),('supplements','additionalPayment'),('other','deduction')]:
   if src not in r or r[src] is None:raise ValueError('missing_financial_field:'+src)
   item[dest]+=minor(r[src])
 return records
def supplement_losses(records,client=None):
 """Loss quantities are not yet mapped in the API. Keep this explicit table input."""
 c=client or GoogleSheets(access_token());meta=c.metadata(COST_BOOK);n=next(s['properties']['gridProperties']['rowCount'] for s in meta['sheets'] if s['properties']['title']=='Реализация_дейли')
 grids=c.values_many(COST_BOOK,[f"'Реализация_дейли'!C2:G{n}",f"'Реализация_дейли'!AB2:AB{n}",f"'Реализация_дейли'!AE2:AE{n}"])['valueRanges'];identities=grids[0].get('values',[]);amounts=grids[1].get('values',[]);loyalty_rows=grids[2].get('values',[]);loyalty={};losses={};dates=set()
 for i,r in enumerate(identities):
  if len(r)<5 or not isinstance(r[4],(int,float)):continue
  day=serial_day(r[4]);dates.add(day);key=(day,str(int(r[0] or 0)));v=amounts[i][0] if i<len(amounts) and amounts[i] else None
  lv=loyalty_rows[i][0] if i<len(loyalty_rows) and loyalty_rows[i] else 0
  if lv in ['',None]:lv=0
  if not isinstance(lv,(int,float)):raise ValueError('loyalty_source_not_numeric')
  loyalty[key]=loyalty.get(key,0)+minor(lv)
  if not isinstance(v,(int,float)):losses[key]=None
  elif losses.get(key,0) is not None:losses[key]=losses.get(key,0)+minor(v)
 for key,r in records.items():
  r['loss']=losses.get(key,0) if r['date'] in dates else None;r['loss_origin']='table_input'
  r['loyalty']=loyalty.get(key,0) if r['date'] in dates else None;r['loyalty_origin']='Реализация_дейли AE'
 return records
def prepare():
 c=GoogleSheets(access_token());m=c.metadata(COST_BOOK);tabs={s['properties']['title']:s['properties']['gridProperties'] for s in m['sheets']};records={}
 for start in range(2,tabs['Реализация_дейли']['rowCount']+1,4000):
  end=min(start+3999,tabs['Реализация_дейли']['rowCount']);rows=c.values(COST_BOOK,f"'Реализация_дейли'!A{start}:AB{end}").get('values',[])
  for raw in rows:
   r=raw+[0]*(28-len(raw))
   if not isinstance(r[6],(int,float)):continue
   day=serial_day(r[6]);pid=str(int(r[2] or 0))
   if day<'2026-01-01':continue
   key=(day,pid);item=records.setdefault(key,{'date':day,'product_id':pid,'sales':0,'returns':0,**dict.fromkeys(K,0),'origin':'initial_table_financial_history'})
   item['sales']+=int(r[20] or 0);item['returns']+=int(r[21] or 0)
   mapping={'before':8,'buyer':9,'payout':10,'logistics':12,'acquiring':14,'storage':17,'acceptance':18,'fines':15,'supplements':16,'other':19,'loss':27}
   for k,i in mapping.items():item[k]+=minor(r[i])
   item['cost']+=minor(r[25])-minor(r[26])
 api=json.loads((ROOT/'wb-finance-api-20261216-17.json').read_text());params=json.loads((ROOT/'parameters-state.json').read_text())['parameters'];replaced={str(r['rrDate'])[:10] for r in api['rows']}
 for k in list(records):
  if k[0] in replaced:del records[k]
 records.update(normalize_api(api['rows'],params))
 # Initial ad archive is separate from later complete API campaign snapshots.
 ads={};N=tabs['СтатистикаРК']['rowCount']
 for start in range(2,N+1,20000):
  rows=c.values(COST_BOOK,f"'СтатистикаРК'!N{start}:U{min(N,start+19999)}").get('values',[])
  for r in rows:
   if len(r)>7 and isinstance(r[7],(int,float)) and isinstance(r[0],(int,float)):
    day=serial_day(r[7]);ads[day]=ads.get(day,0)+minor(r[0])
 out={'observed_at':datetime.now(timezone.utc).isoformat(),'records':list(records.values()),'ads_by_day':ads,'api_periods':[{'start':'2026-12-16','end':'2026-12-17','terminal_204':True}],'history_source':'РР_WBOY_РНП+ФинУчет_6.0 / Реализация_дейли — первоначальный перенос','timezone':'Europe/Moscow'}
 p=ROOT/'financial-facts-ready.json';p.write_text(json.dumps(out,ensure_ascii=False));p.chmod(0o600);print(json.dumps({'records':len(out['records']),'api_replaced_dates':sorted(replaced),'ad_dates':len(ads),'path':str(p)},ensure_ascii=False))
 return out
if __name__=='__main__':prepare()
