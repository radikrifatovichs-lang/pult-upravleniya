"use strict";
// Reconcile existing sources without changing their amounts or financial formulas.
globalThis.PultFinanceCompleteness = (() => {
 const DAY=86400000,validDay=d=>/^\d{4}-\d{2}-\d{2}$/.test(d??''),number=v=>typeof v==='number'&&Number.isFinite(v);
 const sheetDay=v=>number(v)&&v>40000&&v<60000?new Date(Math.round((v-25569)*DAY)).toISOString().slice(0,10):validDay(v)?v:null;
 function assess(finance,source,range,now=Date.now()){
  const fail=(reason,days=[])=>({ready:false,reason,incomplete_days:days});
  if(!validDay(range?.start)||!validDay(range?.end)||range.start>range.end)return fail('Не подтверждён период финансов.');
  if(!finance||!Array.isArray(finance.daily)||finance.scope?.[0]!=='Все группы'||String(finance.scope?.[4]).toLowerCase()!=='итого')return fail('Полнота финансов выбранной группы не подтверждена.');
  if(!source||source.version!==1||source.market!=='ozon'||source.price_basis!=='seller_before_marketplace_discount'||source.period?.timezone!=='Europe/Moscow'||!Array.isArray(source.rows)||!Array.isArray(source.days))return fail('Нет независимого подтверждения продаж за период.');
  const age=now-Date.parse(source.observed_at),financeAge=now-Date.parse(finance.observed_at);
  if(!number(age)||age< -60000||age>90*60000||!number(financeAge)||financeAge< -60000||financeAge>90*60000)return fail('Финансовые источники устарели; итог не подтверждён.');
  if(range.start<source.period.start||range.end>source.period.end)return fail('Источник продаж не покрывает весь период.');
  const coverage=new Map(),totals=new Map(),seen=new Set(),bad=[];
  for(const d of source.days){if(coverage.has(d.date))return fail('Повтор даты в подтверждении продаж.');coverage.set(d.date,d.complete===true);}
  for(const r of source.rows){
   if(!validDay(r.date)||!/^\d+$/.test(String(r.product_id))||![r.sold_quantity,r.returned_quantity,r.sales_minor,r.returns_minor].every(v=>Number.isSafeInteger(v)&&v>=0)||!Number.isSafeInteger(r.net_minor)||r.net_minor!==r.sales_minor-r.returns_minor)return fail('Не подтверждены суммы продаж или возвратов.');
   const key=r.date+':'+r.product_id;if(seen.has(key))return fail('Повтор строки в источнике продаж.');seen.add(key);
   const t=totals.get(r.date)??{sold:0,returned:0,net:0};t.sold+=r.sold_quantity;t.returned+=r.returned_quantity;t.net+=r.net_minor;totals.set(r.date,t);
  }
  const dates=finance.daily[0]??[];
  for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=DAY){
   const day=new Date(t).toISOString().slice(0,10),indices=dates.flatMap((v,i)=>sheetDay(v)===day?[i]:[]);
   if(coverage.get(day)!==true||indices.length!==1){bad.push(day);continue;}
   const i=indices[0],sold=finance.daily[36-25]?.[i],returned=finance.daily[41-25]?.[i],revenue=finance.daily[38-25]?.[i],actual=totals.get(day)??{sold:0,returned:0,net:0};
   // Zero revenue is legitimate after returns; counts and signed net must agree.
   if(![sold,returned,revenue].every(number)||sold!==actual.sold||returned!==actual.returned||Math.abs(Math.round(revenue*100)-actual.net)>1)bad.push(day);
  }
  if(bad.length)return fail('Финансовые данные неполные или расходятся с подтверждёнными продажами за '+bad.join(', ')+'.',bad);
  return {ready:true,reason:null,incomplete_days:[]};
 }
 return {assess};
})();
