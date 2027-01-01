// U РР ОЗОН, Цены H. December archive and January 2027 revision.
function datedRate(profit,date){
 if(profit?.source!=='РР_WBOY_OZON-3.5 · Юнит / НачисленияЛК / P&L26'||!/^202(?:6-12|7-\d{2})-\d{2}$/.test(date))return null;
 return {vat:.05,usn:date<'2027-01-01'?.01:.06};
}
import {ledgerArticleFinance} from './article-finance.mjs';
// Ozon order forecast. No credentials or customer records; expenses are estimates, not settlements.
const DAY=86400000;
const day=n=>new Date(n).toISOString().slice(0,10);
const serial=v=>typeof v==='number'&&v>40000&&v<60000?day((v-25569)*DAY):null;
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const group=a=>String(a).replace(/_(?:\d+(?:[-–]\d+)?|[2-5]?X{0,2}[SML])$/i,'');
const add=(a,b)=>{for(const k of ['sales','returns','refusals'])a[k]+=b[k];return a;};
const empty=()=>({sales:0,returns:0,refusals:0});
export function buildProfitInputs(units,ledger,months,overheads,observedAt,paymentTreatment='expense',buyoutPolicy=null){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(observedAt));
 const end=day(Date.parse(today)-DAY),start=day(Date.parse(end)-29*DAY),items={},articles={},groups={},shop=empty();let fees=0,first=null,last=null,historyStart=null;
 for(const r of ledger){const date=serial(r[15]);if(date&&date<=end)historyStart=!historyStart||date<historyStart?date:historyStart;if(!date||date<start||date>end)continue;first=!first||date<first?date:first;last=!last||date>last?date:last;
  // I/K/M: other services / FBO services / miscellaneous. Ads, commission,
  // acquiring and forward/reverse delivery are explicitly excluded here.
  for(const i of [6,8,10]){if(r[i]!==''&&r[i]!=null&&!finite(r[i]))throw Error('invalid_other_fee');fees-=r[i]||0;}
  const a=r[0];if(typeof a!=='string'||!a)continue;
  const c={sales:r[11]??0,returns:r[12]??0,refusals:r[14]??0};if(Object.values(c).some(v=>!finite(v)||v<0))throw Error('invalid_buyout_counts');
  add(articles[a]??=empty(),c);add(groups[group(a)]??=empty(),c);add(shop,c);
 }
 for(const r of units){const a=r[1];if(typeof a!=='string'||!a.trim())continue;if(items[a])throw Error('duplicate_unit_article');
  const price=r[21],cost=r[28],commission=r[33],acquiring=finite(r[35])&&finite(price)&&price>0?r[35]/price:null;
  items[a]={cost,commission,acquiring,forward:r[42],reverse:r[43],tax_system:r[52]?.trim()||units[0]?.[52],usn:r[53],vat:r[55],group:group(a)};
 }
 const monthly={};
 for(let i=0;i<months.length;i++){const date=serial(months[i]);if(!date)continue;const key=date.slice(0,7);const value=label=>overheads.find(r=>r[0]===label)?.[i+1];
  // The legacy payment category may be removed from P&L after debt is moved to DDS.
  // Only an absent category means zero; missing cells and required totals stay unknown.
  const operating=value('Операционные расходы'),payment=overheads.some(r=>r[0]==='(-) Оплата Ozon')?value('(-) Оплата Ozon'):0,interest=value('(-) Займ (Выплата процентов)');
  monthly[key]={operating,payment,interest,payment_treatment:paymentTreatment};
 }
 return {version:1,observed_at:observedAt,article_finance:ledgerArticleFinance(ledger,items,observedAt),history_start:historyStart,buyout_policy:buyoutPolicy,window:{start,end,days:30,available_start:first,available_end:last},items,articles,groups,shop,other_daily:first?Math.max(0,fees)/(Math.round((Date.parse(end)-Date.parse(first))/DAY)+1):null,monthly,source:'РР_WBOY_OZON-3.5 · Юнит / НачисленияЛК / P&L26'};
}
function coefficient(c){const n=(c?.sales??0)+(c?.refusals??0);if(!n||c.returns>c.sales)return null;return {rate:(c.sales-c.returns)/n,return_rate:c.returns/n,sample:n,...c};}
export function buyoutFor(inputs,article){
 const policy=inputs.buyout_policy;
 if(policy?.mode==='planned_until_month'){
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(inputs.observed_at));
  const mature=date>=policy.actual_not_before&&inputs.history_start&&inputs.history_start<=inputs.window.start&&inputs.window.available_end===inputs.window.end;
  if(!mature){
   const rate=policy.rate,observed=coefficient(inputs.shop);if(!finite(rate)||rate<=0||rate>=1||!observed)return null;
   return {rate,return_rate:Math.min(1-rate,observed.return_rate),sample:null,kind:'Плановый выкуп (допущение)',actual_not_before:policy.actual_not_before};
  }
 }
 for(const [kind,c] of [['Артикул',inputs.articles?.[article]],['Группа без размера',inputs.groups?.[group(article)]],['Весь магазин Ozon',inputs.shop]]){const x=coefficient(c);if(x&&(x.sample>=10||kind==='Весь магазин Ozon'))return {...x,kind};}return null;
}
const forecastHour=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Yekaterinburg',hour:'2-digit',hourCycle:'h23'});
const forecastDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
export function forecastPause(range,now){
 const h=Number(forecastHour.format(now));
 if((h>=9&&h<23)||range?.end!==forecastDay.format(now))return null;
 return {paused:true,net:null,expected:null,days:[],lines:{},rows:[],warnings:[],gaps:['Прогноз за сегодня доступен с 09:00 до 23:00 ЕКБ']};
}
export function forecastProfit(inputs,orders,range,ads,now=Date.now(),history=null){
 const paused=forecastPause(range,now);if(paused)return paused;
 const gaps=[],warnings=[],lines={revenue:0,cost:0,commission:0,acquiring:0,forward:0,reverse:0,cancelled_logistics:0,taxes:0,advertising:0,other:0,overhead:0},rows=[];
 if(!inputs||inputs.version!==1||!orders)return {net:null,gaps:['Ещё не загружены заказы или параметры расчёта'],warnings,lines,rows};
 const age=now-Date.parse(inputs.observed_at);if(!Number.isFinite(age)||age>26*3600000||age< -60000)gaps.push('Параметры расчёта устарели');
 if(!finite(ads)||ads<0)gaps.push('Не подтверждены расходы рекламы за выбранный период');else lines.advertising=ads;
 let quantity=0,expected=0;
 const monthlyCancelled=history?.rows?.filter(r=>inputs.window.start<=r.date&&r.date<=inputs.window.end).reduce((s,r)=>s+r.cancelled_quantity,0);
 const cancelShipping=monthlyCancelled>0?Math.min(1,inputs.shop.refusals/monthlyCancelled):null;
 for(const r of orders.rows){const u=inputs.items[r.article],b=buyoutFor(inputs,r.article),q=r.quantity-r.cancelled_quantity;quantity+=q;
  const missing=[];if(r.cancelled_quantity&&cancelShipping===null)gaps.push('Нет месячной истории отмен для оценки их логистики');
  if(!u||!['cost','commission','acquiring','forward','reverse','usn','vat'].every(k=>finite(u[k])&&u[k]>=0)||u.commission>1||u.acquiring>1||u.usn>1||u.vat>1||u.tax_system!=='УСН-доходы')missing.push('себестоимость / тарифы / налоги');
  if(!b)missing.push('статистика завершённых покупок');if(!Number.isSafeInteger(r.price_minor)||r.price_minor<=0)missing.push('цена заказа');
  if(missing.length){if(q)gaps.push(r.article+': '+missing.join(', '));rows.push({article:r.article,quantity:q,missing});continue;}
  const retained=q*b.rate,returned=q*b.return_rate,price=r.price_minor/100,revenue=retained*price;
  // Returned goods keep their cost as stock; their reverse delivery is charged.
  const rates=datedRate(inputs,r.taxDate??range.start);
  if(rates&&(u.vat!==.05||![.01,.06].includes(u.usn)))gaps.push('Ставки Ozon требуют сверки');
  if(rates&&range.start<'2027-01-01'&&range.end>='2027-01-01'&&!r.taxDate)gaps.push('Нет даты для выбора ставки Ozon');
  const {vat,usn}=rates??u,taxBase=revenue/(1+vat),taxes=revenue-taxBase+taxBase*usn;
  lines.revenue+=revenue;lines.cost+=retained*u.cost;lines.commission+=revenue*u.commission;
  lines.acquiring+=(retained+returned)*price*u.acquiring;
  if(r.cancelled_quantity&&cancelShipping!==null)lines.cancelled_logistics+=r.cancelled_quantity*cancelShipping*(u.forward+u.reverse);
  lines.forward+=q*u.forward;lines.reverse+=(q-retained)*u.reverse;lines.taxes+=taxes;expected+=retained;
  rows.push({article:r.article,quantity:q,expected:retained,rate:b.rate,sample:b.sample,kind:b.kind,actual_not_before:b.actual_not_before,price});
 }
 const days=Math.round((Date.parse(range.end)-Date.parse(range.start))/DAY)+1;
 if(!finite(inputs.other_daily))gaps.push('Нет истории хранения и прочих услуг Ozon');else {const coveredDays=inputs.window.available_start?Math.max(0,Math.round((Date.parse(range.end)-Date.parse(range.start>inputs.window.available_start?range.start:inputs.window.available_start))/DAY)+1):0;lines.other=inputs.other_daily*coveredDays;}
 // Forecast before operating expenses and loan interest, matching the server.
 if(inputs.window.available_start>inputs.window.start)warnings.push('В месячном окне есть данные только с '+inputs.window.available_start);
 if(rows.some(r=>r.kind==='Плановый выкуп (допущение)'))warnings.push('Использован плановый процент, а не фактический выкуп. Автоматический переход на факт после '+inputs.buyout_policy.actual_not_before+' при наличии 30 дней истории.');
 if(rows.some(r=>r.kind&&r.kind!=='Артикул'&&r.kind!=='Плановый выкуп (допущение)'))warnings.push('При выборке меньше 10 завершённых покупок: группа, затем магазин; источник указан по каждому артикулу');
 warnings.push('Отменённые заказы исключены из ожидаемой выручки; их логистика оценена отдельно по доле отказов ПВЗ среди месячных отмен. Резерв прочих услуг основан на фактических начислениях; прогноз прибыли предварительный.');
 const expenses=Object.entries(lines).filter(([k])=>k!=='revenue').reduce((s,[,v])=>s+v,0);
 return {net:gaps.length?null:lines.revenue-expenses,subtotal:lines.revenue-expenses,gaps:[...new Set(gaps)],warnings,lines,rows,quantity,expected,days,observed_at:inputs.observed_at,window:inputs.window};
}

// Radik, 16.12.2026: December's 40,000 RUB payment settles existing debt.
// Apply only to the exact confirmed month and amount; retain raw P&L for audit.
export function excludeConfirmedDebtRepayment(finance){
 const month='2026-12',m=finance.profit?.monthly?.[month];
 if(!m||!finite(m.payment)||m.payment===0)return finance;
 if(m.payment_treatment==='debt_repayment')return finance;
 if(m.payment!==40000||m.payment_treatment!=='expense'||!finite(m.operating)||m.operating<m.payment)throw Error('debt_repayment_source_changed');
 const result=structuredClone(finance);
 result.profit.monthly[month].payment_treatment='debt_repayment';
 result.month_net_source=[...finance.month_net];
 result.month_net=finance.month_net.map((net,i)=>serial(finance.month_dates[i])?.slice(0,7)===month&&finite(net)?net+m.payment:net);
 result.debt_repayments={[month]:{amount:m.payment,source:'РР_WBOY_OZON-3.5 · P&L26 · (-) Оплата Ozon',treatment:'settlement_of_existing_debt',decision_date:'2026-12-16'}};
 return result;
}
