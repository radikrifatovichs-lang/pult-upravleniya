"use strict";
globalThis.PultFinanceActual=(()=>{
 const day=86400000,numeric=v=>typeof v==='number'&&Number.isFinite(v),minor=v=>Math.round(v*100);
// U РР ОЗОН, Цены H. December archive and January 2027 revision.
function datedRate(profit,date){
 if(profit?.source!=='Ozon Seller API · Ozon2027 · Юнит'||!/^202(?:6-12|7-\d{2})-\d{2}$/.test(date))return null;
 return {vat:.05,usn:date<'2027-01-01'?.01:.06};
}
 function project(base,source,range,now=Date.now()){
  const fail=reason=>({finance:null,reason});
  if(base?.generation!=='ozon-seller-2027-v1'||base?.profit?.generation!=='ozon-seller-2027-v1'||base.profit?.source!=='Ozon Seller API · Ozon2027 · Юнит'||base.profit.seller_at!==source?.observed_at||source?.complete!==true||!base?.profit?.items||!source||source.market!=='ozon'||source.period?.timezone!=='Europe/Moscow'||!Array.isArray(source.days)||!Array.isArray(source.rows)||!range?.start||!range?.end)return fail('Полные начисления Ozon из API ещё не получены.');
  const age=now-Date.parse(source.observed_at),parameters=now-Date.parse(base.observed_at);
  if(!numeric(age)||age< -60000||age>90*60000||!numeric(parameters)||parameters< -60000||parameters>26*3600000)return fail('Начисления или параметры расчёта устарели.');
  const rates=new Map();
  for(const u of Object.values(base.profit.items)){if(![u.usn,u.vat].every(v=>numeric(v)&&v>=0&&v<=1)||!['УСН-доходы','Доходы'].includes(u.tax_system))return fail('Не подтверждены налоговые параметры.');rates.set(u.usn+':'+u.vat,u);}
  const legacy=datedRate(base.profit,range.start);
  if(legacy&&(!rates.size||[...rates.values()].some(r=>r.vat!==.05||![.01,.06].includes(r.usn)))||!legacy&&rates.size!==1)return fail('Налоговые параметры требуют сверки.');
  const coverage=new Map(),columns=[],gaps=[];
  for(const d of source.days){if(coverage.has(d.date))return fail('Повтор дня финансового источника.');coverage.set(d.date,d);}
  for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=day){
   const date=new Date(t).toISOString().slice(0,10),d=coverage.get(date),f=d?.finance;
   if(d?.complete!==true||f?.version!==1||!['net_accrual_minor','seller_minor','buyer_minor','commission_minor','logistics_minor','ads_minor','acquiring_minor'].every(k=>Number.isSafeInteger(f[k]))||!Array.isArray(f.products)||d.net_accrual_minor!==f.net_accrual_minor){gaps.push(date);continue;}
   let cost=0,bad=false;
   for(const p of f.products){
    if(!Number.isSafeInteger(p.quantity)){bad=true;break;}if(p.quantity===0)continue;
    const article=source.articles?.[p.product_id],u=base.profit.items[article];
    if(!article||!u||!numeric(u.cost)||u.cost<=0){bad=true;break;}cost+=p.quantity*minor(u.cost);
   }
   if(bad){gaps.push(date+' (нет себестоимости или артикула)');continue;}
   const rows=source.rows.filter(r=>r.date===date);
   const sold=rows.reduce((s,r)=>s+r.sold_quantity,0),returned=rows.reduce((s,r)=>s+r.returned_quantity,0),net=rows.reduce((s,r)=>s+r.net_minor,0);
   if(![sold,returned,net,cost].every(Number.isSafeInteger)||net!==f.seller_minor){gaps.push(date+' (расходятся источники)');continue;}
   const rate=legacy?datedRate(base.profit,date):[...rates.values()][0];
   if(!rate)return fail("Ставки за период не подтверждены.");
   const tax=f.buyer_minor/100/(1+rate.vat)*(rate.usn+rate.vat);
   columns.push({date,sold,returned,cost:cost/100,tax,f});
  }
  if(gaps.length||!columns.length)return fail('Неполные финансовые данные: '+gaps.join(', ')+'.');
  const finance=structuredClone(base),daily=Array.from({length:90},()=>[]);
  for(const c of columns){
   const values={25:c.date,36:c.sold,38:c.f.seller_minor/100,39:c.f.buyer_minor/100,41:c.returned,96:c.f.logistics_minor/100,98:c.f.commission_minor/100,99:c.f.acquiring_minor/100,103:c.cost,104:(c.f.seller_minor-c.f.net_accrual_minor-c.f.ads_minor)/100+c.cost,105:c.tax,106:c.f.ads_minor/100};
   for(let row=25;row<=114;row++)daily[row-25].push(values[row]??null);
  }
  finance.daily=daily;finance.parameters_observed_at=base.observed_at;finance.observed_at=source.observed_at;finance.daily_source='ozon_accrual_api_v1';finance.scope=['Все группы','','','','Итого'];
  return {finance,reason:null};
 }
 return {project};
})();
