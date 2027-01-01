"use strict";
// Reconcile existing sources without changing their amounts or financial formulas.
globalThis.PultFinanceCompleteness = (() => {
 const DAY=86400000,validDay=d=>/^\d{4}-\d{2}-\d{2}$/.test(d??''),number=v=>typeof v==='number'&&Number.isFinite(v);
 const sheetDay=v=>number(v)&&v>40000&&v<60000?new Date(Math.round((v-25569)*DAY)).toISOString().slice(0,10):validDay(v)?v:null;
// U РР ОЗОН, Цены H. December archive and January 2027 revision.
function datedRate(profit,date){
 if(profit?.source!=='РР_WBOY_OZON-3.5 · Юнит / НачисленияЛК / P&L26'||!/^202(?:6-12|7-\d{2})-\d{2}$/.test(date))return null;
 return {vat:.05,usn:date<'2027-01-01'?.01:.06};
}
 function assess(finance,source,range,now=Date.now()){
  const fail=(reason,days=[])=>({ready:false,reason,incomplete_days:days});
  if(!validDay(range?.start)||!validDay(range?.end)||range.start>range.end)return fail('Не подтверждён период финансов.');
  if(!finance||!Array.isArray(finance.daily)||finance.scope?.[0]!=='Все группы'||String(finance.scope?.[4]).toLowerCase()!=='итого')return fail('Полнота финансов выбранной группы не подтверждена.');
  if(!source||source.version!==1||source.market!=='ozon'||source.price_basis!=='seller_before_marketplace_discount'||source.period?.timezone!=='Europe/Moscow'||!Array.isArray(source.rows)||!Array.isArray(source.days))return fail('Нет независимого подтверждения продаж за период.');
  const age=now-Date.parse(source.observed_at),financeAge=now-Date.parse(finance.observed_at);
  if(!number(age)||age< -60000||age>90*60000||!number(financeAge)||financeAge< -60000||financeAge>90*60000)return fail('Финансовые источники устарели; итог не подтверждён.');
  if(range.start<source.period.start||range.end>source.period.end)return fail('Источник продаж не покрывает весь период.');
  const coverage=new Map(),totals=new Map(),seen=new Set(),bad=[];
  for(const d of source.days){if(coverage.has(d.date))return fail('Повтор даты в подтверждении продаж.');coverage.set(d.date,d);}
  for(const r of source.rows){
   if(!validDay(r.date)||!/^\d+$/.test(String(r.product_id))||![r.sold_quantity,r.returned_quantity,r.sales_minor,r.returns_minor].every(v=>Number.isSafeInteger(v)&&v>=0)||!Number.isSafeInteger(r.net_minor)||r.net_minor!==r.sales_minor-r.returns_minor)return fail('Не подтверждены суммы продаж или возвратов.');
   const key=r.date+':'+r.product_id;if(seen.has(key))return fail('Повтор строки в источнике продаж.');seen.add(key);
   const t=totals.get(r.date)??{sold:0,returned:0,net:0};t.sold+=r.sold_quantity;t.returned+=r.returned_quantity;t.net+=r.net_minor;totals.set(r.date,t);
  }
  const dates=finance.daily[0]??[];
  for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=DAY){
   const day=new Date(t).toISOString().slice(0,10),indices=dates.flatMap((v,i)=>sheetDay(v)===day?[i]:[]);
   const confirmation=coverage.get(day);
   if(confirmation?.complete!==true||!Number.isSafeInteger(confirmation.net_accrual_minor)||indices.length!==1){bad.push(day);continue;}
   const i=indices[0],sold=finance.daily[36-25]?.[i],returned=finance.daily[41-25]?.[i],revenue=finance.daily[38-25]?.[i],actual=totals.get(day)??{sold:0,returned:0,net:0};
   // Zero revenue is legitimate after returns; counts and signed net must agree.
   const costs=finance.daily[104-25]?.[i],goods=finance.daily[103-25]?.[i],ads=finance.daily[106-25]?.[i];
   // API accrual is after marketplace fees/ads, before seller cost of goods and tax.
   const accrued=revenue-(costs-goods)-ads;
   if(![sold,returned,revenue,costs,goods,ads].every(number)||sold!==actual.sold||returned!==actual.returned||Math.abs(Math.round(revenue*100)-actual.net)>1||Math.abs(Math.round(accrued*100)-confirmation.net_accrual_minor)>1)bad.push(day);
  }
  if(bad.length)return fail('Финансовые данные неполные или расходятся с подтверждёнными продажами за '+bad.join(', ')+'.',bad);
  const units=Object.values(finance.profit?.items??{}),rates=new Map();
  for(const u of units){if(![u.usn,u.vat].every(v=>number(v)&&v>=0&&v<=1)||!['УСН-доходы','Доходы'].includes(u.tax_system))return fail('Не подтверждены налоговые параметры расчёта.');rates.set(u.usn+':'+u.vat,u);}
  const archived=finance.daily_source==='ozon_accrual_api_v1'&&datedRate(finance.profit,range.start);
  if(archived&&(!rates.size||[...rates.values()].some(r=>r.vat!==.05||![.01,.06].includes(r.usn)))||!archived&&rates.size!==1)return fail('Налоговые параметры источников требуют сверки.');
  const taxDays=[];
  for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=DAY){
   const day=new Date(t).toISOString().slice(0,10),i=dates.findIndex(v=>sheetDay(v)===day),buyer=finance.daily[39-25]?.[i],tax=finance.daily[105-25]?.[i];
   // Existing daily-sheet formula, checked against the agreed Unit rates; do not replace it.
   const rate=archived?datedRate(finance.profit,day):[...rates.values()][0];
   if(!rate)return fail("Ставки за период не подтверждены.");
   const expected=buyer/(1+rate.vat)*(rate.usn+rate.vat);
   if(!number(buyer)||!number(tax)||Math.abs(Math.round(expected*100)-Math.round(tax*100))>1)taxDays.push(day);
  }
  if(taxDays.length)return fail('Налог дневного отчёта не совпадает со ставками «Юнит». Итог прибыли требует сверки.',taxDays);
  return {ready:true,reason:null,incomplete_days:[]};
 }
 // A schedule is an estimate. Only a matching reconciliation releases yesterday's result.
 function pending(market,range,proof,stamp,valid,now=Date.now()){
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(now);
  const day=new Date(Date.parse(today)-DAY).toISOString().slice(0,10);
  if(range.end<day||range.start>=today)return '';
  if(valid&&proof?.day===day&&Date.parse(proof.source)===Date.parse(stamp)
     &&Date.parse(stamp)>=Date.parse(today+'T00:00:00+03:00')&&Date.parse(stamp)<=now+60000)return '';
  const plan=Date.parse(today+'T10:15:00+05:00');
  const schedule=(market==='WB'?'Плановая проверка WB в 09:31. ':'')+'По плану обновление финансовых таблиц в 09:50, сводка прибыли в 10:15 ЕКБ.';
  return market+' · Прибыль за вчера пока не подтверждена. '+schedule+
    (now<plan?'':' Плановое время сводки прошло. Ждём подтверждения данных.');
 }
 function confirmationTime(range,now=Date.now()){
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(now);
  const day=new Date(Date.parse(today)-DAY).toISOString().slice(0,10);
  if(range.start!==day||range.end!==day)return '';
  return now<Date.parse(today+'T10:15:00+05:00')
    ?'Ориентир для подтверждения прибыли — 10:15 ЕКБ.'
    :'К 10:15 ЕКБ прибыль не подтверждена. Сверка задерживается.';
 }
 return {assess,pending,confirmationTime};
})();
