// Organic + advertising funnel; ratios use one source/scope, never ad clicks.
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const day=x=>typeof x==='string'&&DATE.test(x)&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString().slice(0,10)===x;
const count=x=>Number.isSafeInteger(x)&&x>=0;
const number=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
export function validateFunnel(s){
 if(!s||s.version!==1||!['wb','ozon'].includes(s.market)||s.timezone!=='Europe/Moscow'||!['ready','unavailable'].includes(s.status)||!Number.isFinite(Date.parse(s.observed_at))||typeof s.source!=='string'||s.source.length>200||typeof s.reason!=='string'||s.reason.length>600||!day(s.period?.start)||!day(s.period?.end)||s.period.start>s.period.end||!Array.isArray(s.rows)||s.rows.length>100000)throw Error('invalid_funnel');
 const seen=new Set();for(const r of s.rows){const id=r.product_id+':'+r.date;if((typeof r.product_id!=='string'||!/^\d+$/.test(r.product_id))||!day(r.date)||r.date<s.period.start||r.date>s.period.end||seen.has(id)||!['visits','carts','orders'].every(k=>r[k]===null||count(r[k]))||!(r.amount===null||number(r.amount)))throw Error('invalid_funnel_row');seen.add(id);}
 return {version:1,market:s.market,timezone:s.timezone,status:s.status,observed_at:s.observed_at,source:s.source,reason:s.reason,period:{...s.period},rows:s.rows.map(r=>({product_id:r.product_id,date:r.date,visits:r.visits,carts:r.carts,orders:r.orders,amount:r.amount}))};
}
export function funnelTotals(source,market,range,productIds,now=Date.now()){
 const empty={visits:null,carts:null,orders:null,amount:null,to_cart:null,to_order:null,observed_at:source?.observed_at??null,reason:source?.reason||'Воронка продаж ещё не загружена.'};
 if(!source)return empty;let s;try{s=validateFunnel(source);}catch{return {...empty,reason:'Данные воронки не прошли проверку.'};}
 if(s.market!==market||s.status!=='ready')return empty;
 if(now-Date.parse(s.observed_at)>8*3600000||Date.parse(s.observed_at)>now+60000)return {...empty,reason:'Воронка продаж давно не обновлялась.'};
 if(!day(range?.start)||!day(range?.end)||range.start>range.end||range.start<s.period.start||range.end>s.period.end)return {...empty,reason:'Воронка доступна за '+s.period.start+' — '+s.period.end+'.'};
 if(!Array.isArray(productIds)||!productIds.length)return {...empty,reason:'Состав товара для воронки не подтверждён.'};
 const ids=new Set(productIds.map(String)),byKey=new Map(s.rows.map(r=>[r.product_id+':'+r.date,r])),rows=[];
 for(let at=Date.parse(range.start);at<=Date.parse(range.end);at+=86400000)for(const id of ids){const r=byKey.get(id+':'+new Date(at).toISOString().slice(0,10));if(!r)return {...empty,reason:'Не все дни и товары подтверждены воронкой.'};rows.push(r);}
 const sum=k=>rows.every(r=>number(r[k]))?rows.reduce((v,r)=>v+r[k],0):null;
 const visits=sum('visits'),carts=sum('carts'),orders=sum('orders'),amount=sum('amount');
 return {visits,carts,orders,amount,to_cart:visits>0&&carts!==null?carts/visits*100:null,to_order:carts>0&&orders!==null?orders/carts*100:null,observed_at:s.observed_at,reason:!['visits','carts','orders'].every(k=>rows.every(r=>number(r[k])))?'Источник не передал часть показателей.':''};
}
