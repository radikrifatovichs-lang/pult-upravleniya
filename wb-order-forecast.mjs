import {monthlyCost} from './wb-finance-model.mjs';
const DAY=86400000,num=Number.isFinite,int=Number.isSafeInteger;
export function validateWBOrderSource(s){
 if(s?.version!==1||!num(Date.parse(s.observed_at))||!s.items||Object.keys(s.items).length>2000||!int(s.storage)||s.storage<0)throw Error('invalid_order_forecast_source');
 for(const [id,u]of Object.entries(s.items)){
  if(!/^\d{1,20}$/.test(id))throw Error('invalid_order_forecast_product');
  for(const k of ['buyout','commission','buyer_ratio',...('return_rate' in u?['return_rate']:[]),...('acquiring_rate' in u?['acquiring_rate']:[])])if(u[k]!==null&&(!num(u[k])||u[k]<0||u[k]>1))throw Error('invalid_order_forecast_rate');
  for(const k of ['logistics','acquiring',...('reverse_return' in u?['reverse_return']:[])])if(u[k]!==null&&(!int(u[k])||u[k]<0))throw Error('invalid_order_forecast_cost');
 }
 return s;
}
import {forecastPause} from './profit-model.mjs';
export function forecastWBOrders(params,source,orders,range,advertising,now=Date.now(),article=null){
 const paused=forecastPause(range,now);if(paused)return paused;
 const gaps=new Set(),lines=Object.fromEntries(['revenue','buyer','commission','cost','logistics','acquiring','tax','storage','ads'].map(k=>[k,0])),rows=[],days=[];
 const fail=reason=>({net:null,lines,rows,days,expected:null,gaps:[reason]});
 try{validateWBOrderSource(source);}catch{return fail('Параметры прогноза прибыли WB ещё не получены.');}
 const age=now-Date.parse(source.observed_at);if(age< -60000||age>26*3600000)return fail('Параметры прогноза прибыли WB устарели.');
 if(!params?.products||!params?.costs||!params?.settings||!orders?.complete||orders.period?.timezone!=='Europe/Moscow'||!Array.isArray(orders.rows)||orders.price_basis!=='seller_price_before_marketplace_subsidy')return fail('Полные заказы WB с ценами до СПП ещё не получены.');
 if(!num(Date.parse(orders.observed_at))||now-Date.parse(orders.observed_at)>75*60000||now<Date.parse(orders.observed_at)-60000)return fail('Заказы WB устарели.');
 if(!/^20\d\d-\d\d-\d\d$/.test(range?.start??'')||!/^20\d\d-\d\d-\d\d$/.test(range?.end??'')||!num(Date.parse(range.start))||!num(Date.parse(range.end))||range.start>range.end||range.start<orders.period.start||range.end>orders.period.end||Date.parse(range.end)-Date.parse(range.start)>61*DAY)return fail('Нет полного периода заказов WB.');
 const productIds=new Set(params.products.filter(p=>!article||p.article===article).map(p=>p.product_id)),adAge=now-Date.parse(advertising?.observed_at);
 const adReady=advertising?.complete===true&&advertising.period?.timezone==='Europe/Moscow'&&advertising.period.start<=range.start&&advertising.period.end>=range.end&&num(adAge)&&adAge>=-60000&&adAge<=75*60000;
 if(adReady&&advertising.rows.some(r=>range.start<=r.date&&r.date<=range.end&&!int(r.spend_minor)))gaps.add('Не подтверждена сумма рекламы WB.');
 if(!adReady)gaps.add('Реклама WB за период ещё не подтверждена.');
 for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=DAY){
  const date=new Date(t).toISOString().slice(0,10),f=Object.fromEntries(Object.keys(lines).map(k=>[k,0])),dayRows=orders.rows.filter(r=>r.date===date&&(!article||productIds.has(r.product_id)));let expected=0,quantity=0,cancelled=0;
 const settings=params.settings.slice();
 if(date>='2027-01-01'&&date<'2028-01-01'&&settings.some(x=>x.key==='usn'&&x.effective_from==='2026-12-17'&&x.value===.01)&&!settings.some(x=>x.key==='usn'&&x.effective_from>='2027-01-01'&&x.effective_from<=date))settings.push({key:'usn',effective_from:'2027-01-01',value:.06});
 const rate=k=>settings.filter(r=>r.key===k&&r.effective_from<=date).sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]?.value,vat=rate('vat'),usn=rate('usn');
 if(![vat,usn].every(v=>num(v)&&v>=0&&v<=1))return fail('Не подтверждены ставки налогов WB.');
  for(const r of dayRows){
   quantity+=r.quantity;cancelled+=r.cancelled_quantity;
   const u=source.items[r.product_id],cost=monthlyCost(params.costs,r.product_id,date.slice(0,7)),known=params.products.find(p=>p.product_id===r.product_id),label=known?.article??r.product_id;
   if(!Number.isInteger(r.quantity)||!Number.isInteger(r.cancelled_quantity)||r.quantity<0||r.cancelled_quantity<0||r.cancelled_quantity>r.quantity){gaps.add(label+': некорректное количество заказов.');continue;}
   if(r.quantity===r.cancelled_quantity){rows.push({date,product_id:r.product_id,article:label,quantity:r.quantity,cancelled:r.cancelled_quantity,expected:0,gross_expected:0,returns_expected:0,lines:Object.fromEntries(Object.keys(f).map(k=>[k,0]))});continue;}
   if(!known||!u||!cost||!int(r.price_minor)||r.price_minor<=0||(!['buyout','commission','buyer_ratio',...('return_rate' in u?['return_rate']:[]),'logistics'].every(k=>num(u[k]))||!(num(u.acquiring)||num(u.acquiring_rate)))){gaps.add(label+': не подтверждены цена, выкуп, расходы или себестоимость.');continue;}
   // J is already sales / all orders, including cancellations: do not multiply
   // by (1-cancel-rate) again. Known cancellations cap expected buyouts.
   const gross=Math.min(r.quantity-r.cancelled_quantity,r.quantity*u.buyout),returns=gross*u.return_rate,q=gross-returns,revenue=q*r.price_minor,buyer=revenue*u.buyer_ratio;
   const v={revenue,buyer,commission:revenue*u.commission,cost:q*cost.value,logistics:gross*u.logistics+returns*u.reverse_return,acquiring:q*(u.acquiring??r.price_minor*u.acquiring_rate),tax:buyer/(1+vat)*(vat+usn)};
   for(const [k,value]of Object.entries(v))f[k]+=value;
   expected+=q;rows.push({date,product_id:r.product_id,article:label,quantity:r.quantity,cancelled:r.cancelled_quantity,expected:q,gross_expected:gross,returns_expected:returns,buyout:u.buyout,buyout_basis:u.buyout_basis,return_rate:u.return_rate,return_sample:u.return_sample,return_basis:u.return_basis,cost_month:cost.month,cost_carried:cost.carried,lines:v});
  }
  // L already includes unsuccessful deliveries. No second reverse-logistics charge.
  f.storage=article?0:source.storage;
  f.ads=adReady?advertising.rows.filter(r=>r.date===date&&(!article||productIds.has(r.product_id))).reduce((s,r)=>s+r.spend_minor,0):null;
  if(f.ads!==null&&!int(f.ads))gaps.add('Некорректная сумма рекламы WB.');
  const net=f.revenue-f.commission-f.cost-f.logistics-f.acquiring-f.tax-f.storage-(f.ads??0);
  for(const k of Object.keys(lines))if(f[k]!==null)lines[k]+=f[k];
  days.push({date,quantity,cancelled,expected,net:Math.round(net),lines:Object.fromEntries(Object.entries(f).map(([k,v])=>[k,v===null?null:Math.round(v)]))});
 }
 const expected=days.reduce((s,d)=>s+d.expected,0),net=lines.revenue-lines.commission-lines.cost-lines.logistics-lines.acquiring-lines.tax-lines.storage-lines.ads;
 return {net:gaps.size?null:Math.round(net),lines:Object.fromEntries(Object.entries(lines).map(([k,v])=>[k,Math.round(v)])),rows,days:gaps.size?days.map(d=>({...d,net:null})):days,expected,gaps:[...gaps],observed_at:source.observed_at,orders_observed_at:orders.observed_at,timezone:'Europe/Moscow',advertising_timezone:'Europe/Moscow',basis:'unit_buyout_per_all_orders',operations_included:false};
}
