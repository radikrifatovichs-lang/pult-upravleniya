import {forecastWBOrders} from './wb-order-forecast.mjs';
import {modelArticle,wbArticleFinance} from './article-finance.mjs';
import {forecastProfit} from './profit-model.mjs';
const int=Number.isSafeInteger,DAY=86400000;
export function dates(range){const out=[];for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=DAY){if(out.length>=366)throw Error('invalid_period');out.push(new Date(t).toISOString().slice(0,10));}return out;}
const sum=(rows,k)=>rows.every(r=>int(r[k]))?rows.reduce((s,r)=>s+r[k],0):null;
export function articleCatalog(market,snapshot,orders){
 const names=new Set();const add=a=>{if(typeof a==='string'&&a.trim())names.add(modelArticle(a,market));};
 for(const r of orders?.rows??[])add(r.article_group??r.article);
 if(market==='wb')for(const p of snapshot?.article_finance?.products??[])add(p.article);
 else{for(const a of Object.keys(snapshot?.finance?.profit?.items??{}))add(a);for(const r of snapshot?.finance?.profit?.article_finance?.rows??[])add(r.article);}
 return [...names].sort((a,b)=>a.localeCompare(b,'ru'));
}
export function selectArticleOrders(market,snapshot,article,range,zone=market==='ozon'?'Europe/Moscow':'Asia/Yekaterinburg'){
 const source=zone==='Europe/Moscow'?snapshot?.campaign_orders:snapshot;
 if(!source||source.period.start>range.start||source.period.end<range.end)return {quantity:null,amount:null,cancelled:null,rows:[],reason:'Источник заказов не покрывает период.'};
 const selected=source.rows.filter(r=>range.start<=r.date&&r.date<=range.end&&modelArticle(r.article_group??r.article,market)===article);
 return {quantity:selected.reduce((s,r)=>s+r.quantity,0),cancelled:selected.reduce((s,r)=>s+r.cancelled_quantity,0),amount:selected.every(r=>int(r.price_minor))?selected.reduce((s,r)=>s+r.price_minor*r.quantity,0):null,rows:selected};
}
export function articleAds(market,orders,article,range,now=Date.now()){
 const ad=orders?.advertising,age=now-Date.parse(ad?.observed_at);
 if(!ad?.complete||!Number.isFinite(age)||age< -60000||age>40*60000||ad.period?.start>range.start||ad.period?.end<range.end)return null;
 const ids=new Set();for(const r of [...(orders?.rows??[]),...(orders?.campaign_orders?.rows??[])])if(modelArticle(r.article_group??r.article,market)===article)ids.add(r.product_id);
 for(const [id,name] of Object.entries(ad.catalog??{}))if(modelArticle(name,market)===article)ids.add(id);
 const rows=ad.rows.filter(r=>ids.has(r.product_id)&&range.start<=r.date&&r.date<=range.end);return sum(rows,'spend_minor');
}
export function productSales(market,snapshot,orders,article,range,now=Date.now()){
 const fields=['before','buyer','commission','logistics','acquiring','storage','acceptance','services','fines','cost','tax','ads','net'],wanted=dates(range),output=[];let shared=0,reason=null;
 if(market==='wb'){
  const source=snapshot?.article_finance,age=now-Date.parse(source?.observed_at);
  if(snapshot?.finance?.generation!=='ozon-seller-2027-v1'||snapshot.finance.profit?.seller_at!==api?.observed_at||!source||!Number.isFinite(age)||age< -60000||age>26*3600000)return {rows:[],reason:'Детализация отчёта реализации ещё не получена.',shared:null};
  const adAge=now-Date.parse(orders?.advertising?.observed_at),freshAd=Number.isFinite(adAge)&&adAge>=-60000&&adAge<=40*60000?orders.advertising:null;
  const days=wbArticleFinance(source.days,source.products,freshAd);
  for(const date of wanted){const d=days.find(d=>d.date===date);if(!d?.complete){reason='Не все финансовые дни подтверждены.';continue;}
   const rows=d.rows.filter(r=>r.article===article),f=Object.fromEntries(fields.map(k=>[k,rows.length?sum(rows.map(r=>r.fields),k):0]));
   if(!freshAd?.complete||freshAd.period?.start>date||freshAd.period?.end<date){f.ads=null;f.net=null;}
   // Services aren't a separate WB field in this source.
   f.services=0;output.push({date,sales:sum(rows,'sales'),returns:sum(rows,'returns'),fields:f});
   const total=sum(d.rows.map(r=>r.fields),'net');shared=shared!==null&&total!==null&&int(d.fields.net)?shared+total-d.fields.net:null;
  }
 }else{
  const source=snapshot?.finance?.profit?.article_finance,api=snapshot?.buyouts,age=now-Date.parse(source?.observed_at),apiAge=now-Date.parse(api?.observed_at);
  if(snapshot?.finance?.generation!=='ozon-seller-2027-v1'||snapshot.finance.profit?.seller_at!==api?.observed_at||!source||!Number.isFinite(age)||age< -60000||age>26*3600000||!Number.isFinite(apiAge)||apiAge< -60000||apiAge>90*60000)return {rows:[],reason:'Детализация начислений ещё не получена.',shared:null};
  for(const date of wanted){const d=source.days.find(d=>d.date===date),live=api.days?.find(d=>d.date===date);
   if(!d||!live?.complete||!live.finance||[['before','seller_minor'],['buyer','buyer_minor'],['accrual','net_accrual_minor']].some(([k,a])=>!int(d[k])||!int(live.finance[a])||Math.abs(d[k]-live.finance[a])>100)){reason='Детализация по товарам расходится с итогом Seller API. Прибыль товара пока не подтверждена.';continue;}
   const rows=source.rows.filter(r=>r.date===date&&modelArticle(r.article,'ozon')===article),f=Object.fromEntries(fields.map(k=>[k,rows.length?sum(rows.map(r=>r.fields),k):0]));
   for(const k of ['storage','acceptance','fines'])f[k]=0;output.push({date,sales:sum(rows,'sales'),returns:sum(rows,'returns'),fields:f});
   const unallocated=source.rows.filter(r=>r.date===date&&!r.article);const expenses=unallocated.map(r=>r.fields);const cash=expenses.every(f=>int(f.payout)&&int(f.logistics)&&int(f.acquiring)&&int(f.services)&&int(f.ads))?expenses.reduce((s,f)=>s-f.payout+f.logistics+f.acquiring+f.services+f.ads,0):null;
   const m=snapshot.finance.profit.monthly[date.slice(0,7)],daily=snapshot.finance.operating_by_day;
   const monthly=daily&&Number.isFinite(m?.interest)&&Number.isFinite(daily[date]??0)
    ?Math.round(((daily[date]??0)+m.interest/new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7),0)).getUTCDate())*100):null;
   shared=shared!==null&&cash!==null&&monthly!==null?shared+cash+monthly:null;
  }
 }
 if(output.length!==wanted.length)reason??='Нет данных за весь период.';
 const totals=Object.fromEntries(fields.map(k=>[k,!reason?sum(output.map(r=>r.fields),k):null]));
 return {rows:output,totals,sales:!reason?sum(output,'sales'):null,returns:!reason?sum(output,'returns'):null,shared:reason?null:shared,reason:reason??(totals.net===null?'Не подтверждены себестоимость, налоги или реклама товара.':null)};
}
export function productForecast(snapshot,orders,article,range,now=Date.now()){
 const o=selectArticleOrders('ozon',orders,article,range),spend=articleAds('ozon',orders,article,range,now),base=snapshot?.finance?.profit;
 if(!base||o.quantity===null)return {net:null,cost:null,ads:spend,reason:o.reason??'Нет параметров прогноза прибыли.'};
 const inputs={...base,other_daily:0,monthly:Object.fromEntries(Object.keys(base.monthly??{}).map(k=>[k,{operating:0,payment:0,interest:0,payment_treatment:'expense'}]))};
 const result=forecastProfit(inputs,{rows:o.rows.map(r=>({...r,taxDate:r.date}))},range,spend===null?null:spend/100,now,orders?.campaign_orders??orders);
 return {net:result.net===null?null:Math.round(result.net*100),cost:result.net===null?null:Math.round(result.lines.cost*100),ads:spend,lines:result.lines,reason:result.gaps.join('; '),expected:result.expected};
}
export function productWBForecast(snapshot,orders,article,range,now=Date.now()){
 const source=snapshot?.article_forecast,days=source?.records?.filter(d=>range.start<=d.date&&d.date<=range.end)??[],ad=articleAds('wb',orders,article,range,now);
 const age=now-Date.parse(source?.observed_at);if(days.length!==dates(range).length||!Number.isFinite(age)||age< -60000||age>90*60000)return {rows:[],reason:'Предварительный расчёт по товару ещё не получен.',shared:null};
 const rows=days.map(d=>{const parts=(d.articles??[]).filter(a=>a.article===article),fields=Object.fromEntries(['revenue-before','revenue','commission','cost','logistics','acquiring','tax'].map(k=>[k,sum(parts.map(p=>p.fields),k)]));return {date:d.date,sales:parts.reduce((s,p)=>s+p.sales,0),returns:parts.reduce((s,p)=>s+p.returns,0),fields:{...fields,before:fields['revenue-before'],buyer:fields.revenue,storage:0,acceptance:0,services:0,fines:0,ads:null,net:null}};});
 const totals=Object.fromEntries(['before','buyer','commission','cost','logistics','acquiring','tax'].map(k=>[k,sum(rows.map(r=>r.fields),k)]));totals.ads=ad;
 totals.net=['before','commission','cost','logistics','acquiring','tax','ads'].every(k=>int(totals[k]))?totals.before-totals.commission-totals.cost-totals.logistics-totals.acquiring-totals.tax-totals.ads:null;
 if(rows.length===1){rows[0].fields.ads=ad;rows[0].fields.net=totals.net;}
 const shared=days.every(d=>int(d.fields.storage)&&int(d.fields.operations))?days.reduce((s,d)=>s+d.fields.storage+d.fields.operations,0):null;
 return {rows,totals,sales:sum(rows,'sales'),returns:sum(rows,'returns'),shared,reason:totals.net===null?'Не подтверждены параметры или реклама товара.':null};
}

export function productWBOrderForecast(state,orders,article,range,now=Date.now()){
 const r=forecastWBOrders(state?.parameters,state?.order_forecast_source,orders?.campaign_orders?{...orders.campaign_orders,advertising:orders.advertising}:null,range,orders?.advertising,now,article);
 const lines=Object.fromEntries(Object.entries(r.lines).map(([k,v])=>[k,v/100]));Object.assign(lines,{forward:lines.logistics,reverse:0,cancelled_logistics:0,taxes:lines.tax});
 return {net:r.net,cost:r.net===null?null:r.lines.cost,ads:r.net===null?null:r.lines.ads,lines,reason:r.gaps.join('; '),expected:r.expected,basis:'wb_orders'};
}
