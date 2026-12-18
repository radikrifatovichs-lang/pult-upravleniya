"""Read existing WB unit assumptions; no spreadsheet writes or new buyout policy."""
from datetime import datetime,timezone
from decimal import Decimal,ROUND_HALF_UP
import math
BOOK='1-xnHxUyAnkRzkqzA9MLZJZsgpkAHDJxsp4Nx0Ph6qAM'
def numeric(v):return isinstance(v,(float,int)) and not isinstance(v,bool) and math.isfinite(v)
def minor(v):return int((Decimal(str(v))*100).quantize(Decimal(1),rounding=ROUND_HALF_UP)) if numeric(v) and v>=0 else None
def build_source(tech,ids,prices,storage,observed_at=None,realized_ratios=None,acquiring_rate=None):
 buyer={}
 for i,r in enumerate(ids):
  pid=(str(int(r[0])) if numeric(r[0]) else str(r[0]).strip()) if r else None;p=prices[i] if i<len(prices) else []
  if pid and len(p)>2 and numeric(p[0]) and numeric(p[2]) and p[0]>0 and 0<=p[2]<=p[0]:buyer[pid]=p[2]/p[0]
 items={}
 for r in tech:
  if not r or not numeric(r[0]):continue
  pid=str(int(r[0]));r=r+[None]*max(0,14-len(r));rate=r[9];comm=r[8]
  if pid in items:raise ValueError('duplicate_forecast_product')
  items[pid]={'buyout':rate if numeric(rate) and 0<=rate<=1 else None,'commission':comm/100 if numeric(comm) and 0<=comm<=100 else None,'logistics':minor(r[11]),'unit_forward':minor(r[10]),'acquiring':minor(r[13]),'acquiring_rate':acquiring_rate if minor(r[13]) is None and numeric(acquiring_rate) and 0<=acquiring_rate<=1 else None,'buyer_ratio':(realized_ratios or {}).get(pid,buyer.get(pid,buyer.get(str(r[1]).strip()))),'buyer_basis':'realized_30d' if pid in (realized_ratios or {}) else 'unit_price_ratio'}
 amount=minor(storage)
 if amount is None:raise ValueError('forecast_storage_not_confirmed')
 return {'version':1,'observed_at':observed_at or datetime.now(timezone.utc).isoformat(),'book':'РР_WBOY_РНП+ФинУчет_6.0','items':items,'storage':amount,'source':{'buyout':'ЮнитТехничкаРНП J ← Юнит AS: продажи / заказы, с правилами исходной таблицы','logistics':'ЮнитТехничкаРНП L: уже с невыкупами','acquiring':'ЮнитТехничкаРНП N: на продажу; при отсутствии — плановая ставка Юнит BH1','buyer_ratio':'Доля цены покупателя за последние30 завершённых дней реализации по артикулу; при отсутствии — Юнит Y/W','storage':'Дневной (РНП) G121'},'table_issue':{'forecast_rows':'134:142','missing_formulas':[134,135,137,140,141],'broken_reference':'H136: ARRAYFORMULA(IFERROR(H134:134*#REF!))'}}
def read_source(client):
 meta=client.metadata(BOOK);grids={s['properties']['title']:s['properties']['gridProperties'] for s in meta['sheets']};n=grids['ЮнитТехничкаРНП']['rowCount'];m=grids['Юнит']['rowCount']
 if n>2001 or m>5000:raise ValueError('forecast_source_bounds_changed')
 ranges=[f"'ЮнитТехничкаРНП'!A2:N{n}",f"'Юнит'!C3:C{m}",f"'Юнит'!W3:Y{m}","'Дневной (РНП)'!G121:G121","'Юнит'!BH1:BH1",f"'Юнит'!AM3:AM{m}",f"'Юнит'!BX3:BZ{m}"]
 v=client.values_many(BOOK,ranges)['valueRanges'];rows=[r.get('values',[]) for r in v]
 from collect import publish
 from datetime import date,timedelta
 from zoneinfo import ZoneInfo
 native=publish({'operation':'product_snapshot','market':'wb'},'https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-markets')['article_finance']
 end=datetime.now(ZoneInfo('Europe/Moscow')).date()-timedelta(days=1);start=end-timedelta(days=29);totals={};all_totals={}
 if abs((datetime.now(timezone.utc)-datetime.fromisoformat(native['observed_at'].replace('Z','+00:00'))).total_seconds())>26*3600:raise ValueError('realized_tax_basis_stale')
 expected_days={str(start+timedelta(days=i)) for i in range(30)}
 if not expected_days.issubset({d['date'] for d in native['days']}):raise ValueError('realized_tax_window_incomplete')
 for d in native['days']:
  if d['date']<=str(end):
   for a in d['articles']:
    z=all_totals.setdefault(a['product_id'],[0,0]);z[0]+=a['sales'];z[1]+=a['returns']
  if not str(start)<=d['date']<=str(end):continue
  for a in d['articles']:
   v=totals.setdefault(a['product_id'],[0,0,0,0]);v[0]+=a['before'];v[1]+=a['buyer'];v[2]+=a['sales'];v[3]+=a['returns']
 ratios={k:v[1]/v[0] for k,v in totals.items() if v[0]>0 and 0<=v[1]<=v[0]}
 source=build_source(rows[0],rows[1],rows[2],rows[3][0][0] if rows[3] and rows[3][0] else None,realized_ratios=ratios,acquiring_rate=rows[4][0][0] if rows[4] and rows[4][0] else None)
 reverse={str(r[0]).strip():minor(rows[5][i][0]) for i,r in enumerate(rows[1]) if r and i<len(rows[5]) and rows[5][i]}
 names={str(int(r[0])):str(r[1]).strip() for r in rows[0] if len(r)>1 and numeric(r[0])}
 categories={str(int(r[0])):str(r[2]) for r in rows[0] if len(r)>2 and numeric(r[0])}
 category_returns={};category_orders={}
 for pid,t in totals.items():
  cat=categories.get(pid)
  if not cat:continue
  v=category_returns.setdefault(cat,[0,0]);v[0]+=t[2];v[1]+=t[3]
 by_article={str(r[0]).strip():rows[6][i] for i,r in enumerate(rows[1]) if r and i<len(rows[6])}
 for pid,name in names.items():
  cat=categories.get(pid);counts=by_article.get(name,[])
  if not cat or len(counts)<2 or not all(numeric(x) for x in counts[:2]):continue
  v=category_orders.setdefault(cat,[0,0]);v[0]+=counts[0];v[1]+=counts[1]
 for pid,u in source['items'].items():
  cat=categories.get(pid);co=category_orders.get(cat,[0,0]);u['buyout_basis']='article_unit';u['buyout_source_value']=u['buyout']
  # The sheet's fallback can yield 100% with no finished sales. Use the same
  # category's observed sold/orders ratio, never a guessed 100%.
  if u['buyout'] is None or u['buyout']>=.98:
   u['buyout']=co[1]/co[0] if co[0]>0 and 0<=co[1]/co[0]<.98 else None;u['buyout_basis']='category:'+str(cat);u['buyout_sample_orders']=co[0]
  t=totals.get(pid,[0,0,0,0]);gross,returned=t[2],t[3];basis='last_30_days'
  if gross==0:
   gross,returned=category_returns.get(cat,[0,0]);basis='category:'+str(cat)
   if gross==0:gross,returned=all_totals.get(pid,[0,0]);basis='available_history'
  u['return_rate']=returned/gross if gross>0 and 0<=returned<=gross else None;u['return_sample']=gross;u['return_basis']=basis;u['reverse_return']=reverse.get(names.get(pid))
  if u['buyout_basis']!='article_unit':
   u['logistics_source_value']=u['logistics']
   u['logistics']=int(Decimal(str((u['unit_forward']+(1-u['buyout'])*u['reverse_return'])/u['buyout'])).quantize(Decimal(1),rounding=ROUND_HALF_UP)) if u['buyout'] and u['unit_forward'] is not None and u['reverse_return'] is not None else None
 source['source']['returns']='WB Finance API: возвраты / выкупы за30 завершённых дней по артикулу, при нулевой выборке — та же категория за30дней, затем доступная история артикула; обратная логистика Юнит AM'
 source['buyer_window']={'start':str(start),'end':str(end),'observed_at':native['observed_at']}
 return source
