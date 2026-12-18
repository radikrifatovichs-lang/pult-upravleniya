import {monthlyCost} from './wb-finance-model.mjs';
import {operatingByDay,yearTotals} from './wb-operations-model.mjs';
const minor=n=>Math.round(Number(n)*100),DAY=86400000;
const K=['before','buyer','payout','logistics','acquiring','storage','acceptance','fines','supplements','other','cost','loss'];
export function validateFacts(p){
 if(!p||!Array.isArray(p.records)||p.records.length>100000||!Number.isFinite(Date.parse(p.observed_at)))throw Error('invalid_facts');const seen=new Set();
 for(const r of p.records){if(!/^20\d\d-\d\d-\d\d$/.test(r.date)||!/^\d{1,20}$/.test(r.product_id)||seen.has(r.date+'/'+r.product_id))throw Error('invalid_fact_identity');seen.add(r.date+'/'+r.product_id);for(const k of K)if(r[k]!==null&&!Number.isSafeInteger(r[k]))throw Error('invalid_fact_amount');if('loyalty' in r&&r.loyalty!==null&&!Number.isSafeInteger(r.loyalty))throw Error('invalid_fact_loyalty');for(const k of ['sales','returns'])if(!Number.isInteger(r[k])||r[k]<0)throw Error('invalid_fact_quantity');}
 return p;
}
export function calculateFacts(p,parameters,ledger,advertising){
 validateFacts(p);const days=new Map(),operations=ledger?.active?operatingByDay(ledger.operations):null;
 for(const r of p.records){let d=days.get(r.date);if(!d){d={date:r.date,sales:0,returns:0,articles:[],gaps:[],fields:Object.fromEntries([...K,'loyalty'].map(k=>[k,0]))};days.set(r.date,d);}
  const row={...structuredClone(r),loyalty:r.loyalty===undefined?0:r.loyalty},cost=monthlyCost(parameters.costs,r.product_id,r.date.slice(0,7));row.article=parameters.products.find(p=>p.product_id===r.product_id)?.article??r.product_id;
  // Fees with nmID=0 are real unallocated charges; no fictitious product cost is required.
  if(r.sales||r.returns){if(cost){row.cost=cost.value*(r.sales-r.returns);row.cost_month=cost.month;}else if(r.origin==='initial_table_financial_history'&&r.cost!==null&&r.cost!==0){row.cost_origin='initial_table_cost';}else d.gaps.push('Нет себестоимости: '+r.product_id);}
  d.sales+=r.sales;d.returns+=r.returns;d.articles.push(row);
  for(const k of [...K,'loyalty'])if(row[k]===null)d.fields[k]=null;else if(d.fields[k]!==null)d.fields[k]+=row[k];
 }
 for(const d of days.values()){
  const f=d.fields,adReady=advertising?.complete===true&&advertising.period.start<=d.date&&advertising.period.end>=d.date;
  f.ads=adReady?advertising.rows.filter(r=>r.date===d.date).reduce((a,r)=>a+r.spend_minor,0):p.ads_by_day?.[d.date]??null;
  f.operations=operations?.get(d.date)??(ledger?.active?0:null);
  const vat=parameters.settings.filter(r=>r.key==='vat').sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]?.value;
  const usn=parameters.settings.filter(r=>r.key==='usn').sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]?.value;
  // This is the existing accepted daily-history tax rule, distinct from P&L26's VAT threshold.
  f.tax=Number.isFinite(vat)&&Number.isFinite(usn)&&f.buyer!==null?Math.round(f.buyer/(1+vat)*usn+(d.date>'2026-09-01'?f.buyer/(1+vat)*vat:0)):null;
  f.commission=f.before!==null&&f.payout!==null?f.before-f.payout:null;
  f.commission_ex_acquiring=f.commission!==null&&f.acquiring!==null?f.commission-f.acquiring:null;
  f.reward=f.buyer!==null&&f.payout!==null?f.buyer-f.payout:null;
  f.spp=f.before!==null&&f.buyer!==null?f.before-f.buyer:null;
  const expenses=['logistics','storage','acceptance','fines','ads','cost','loss','loyalty','operations','tax'];
  for(const k of expenses)if(f[k]===null)d.gaps.push('Нет данных: '+k);
  f.net=!d.gaps.length&&f.payout!==null&&f.supplements!==null?f.payout-expenses.reduce((s,k)=>s+f[k],0)+f.supplements:null;
  d.source=d.articles.every(a=>a.origin==='wb_finance_api')?'WB Finance API':'Перенесённая финансовая история';d.preliminary=true;
 }
 return [...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export function overlayFinancialReport(report,days,ledger=null,parameters=null){
 const r=structuredClone(report),byDate=new Map(days.map(d=>[d.date,d]));r.native_financial_last_date=days.at(-1)?.date??null;
 const set=(a,v,origin='site_formula')=>{if(r.cells[a])r.cells[a]={...r.cells[a],v,text:'',error:v===null?'Не подтверждено':null,origin};};
 const iso=n=>typeof n==='number'?new Date(Date.UTC(1899,11,30)+n*DAY).toISOString().slice(0,10):null;
 const sum=(records,key)=>records.some(x=>x.fields[key]===null)?null:records.reduce((s,d)=>s+(d.fields[key]??0),0);
 if(r.id==='daily'){
  const map={44:'sales',46:'before',47:'buyer',48:'payout',49:'returns',118:'commission_ex_acquiring',116:'logistics',119:'acquiring',120:'fines',122:'cost'};
  for(let c=7;c<=r.cols;c++){
   const col=column(c),v=r.cells[col+'25']?.v;if(typeof v!=='number')continue;const date=new Date(Date.UTC(1899,11,30)+v*DAY).toISOString().slice(0,10),d=byDate.get(date);
   const awaiting=typeof r.cells[col+'46']?.v==='number'&&r.cells[col+'46'].v===0&&d?.fields.before!==0;
   for(const [row,key] of Object.entries(map)){
    const a=col+row;if(!r.cells[a])continue;
    if(!d){if(date<new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(new Date()))r.cells[a]={...r.cells[a],v:null,text:'',error:'Отчёт реализации не получен',origin:'api_missing'};continue;}
    const value=['sales','returns'].includes(key)?d[key]:d.fields[key];r.cells[a]={...r.cells[a],v:value===null?null:['sales','returns'].includes(key)?value:value/100,text:'',error:value===null?'Не подтверждено':null,origin:d.source==='WB Finance API'?'finance_api':'site_history_formula',source_day:date};
   }
   if(d&&awaiting){
    for(const row of [50,56,57,58,60,61,62,63,67,68,69,99,103,106,117,121,123,124,126])set(col+row,null,'api_missing');
    if(d.sales){set(col+'56',d.fields.before/100/d.sales);set(col+'57',d.fields.buyer/100/d.sales);set(col+'117',d.fields.logistics/100/d.sales);}
    if(d.fields.before)set(col+'58',1-d.fields.buyer/d.fields.before);
    set(col+'124',d.fields.tax===null?null:d.fields.tax/100,'finance_api');
   }
   if(d&&typeof r.rnp_storage_by_day?.[date]==='number'){
    const storage=r.rnp_storage_by_day[date];set(col+'121',storage,'table_input');
    const q=d.sales,tax=d.fields.tax===null?null:d.fields.tax/100,parts=['commission_ex_acquiring','acquiring','logistics','fines','cost'].map(k=>d.fields[k]),total=parts.every(x=>x!==null)?parts.reduce((s,v)=>s+v,0)/100+storage:null;
    const forecasting=r.cells.D59?.v===true;
    set(col+'117',q?d.fields.logistics/100/q:null);set(col+'123',total);set(col+'124',tax,'finance_api');set(col+'126',total===null?null:d.fields.before/100-total+d.fields.cost/100);
    if(!forecasting&&total!==null&&tax!==null){const beforeAds=d.fields.before/100-total-tax,afterAds=d.fields.ads===null?null:beforeAds-d.fields.ads/100;set(col+'60',beforeAds);set(col+'62',afterAds);set(col+'74',d.fields.ads===null?null:d.fields.ads/100,'finance_api');set(col+'61',d.fields.before?beforeAds/(d.fields.before/100):null);set(col+'63',d.fields.before&&afterAds!==null?afterAds/(d.fields.before/100):null);}
   }
  }
 }
 if(r.id==='daily')r.notices=['Прибыль в строке62 исходного РНП не включает общие операционные расходы. Полный дневной финансовый результат показан выше. Хранение РНП использует распределённую сумму «Платное хранение»; финансовый отчёт учитывает все начисления, включая нераспределённые.'];
 if(r.id==='weekly'){
  const mapping={11:'before',12:'buyer',13:'payout',18:'commission',19:'reward',20:'spp',21:'acquiring',22:'logistics',23:'storage',24:'acceptance',25:'fines',26:'supplements',27:'ads',28:'cost',29:'loss',32:'operations'};
  for(let c=5;c<=Math.min(r.cols,21);c++){
   const col=column(c),start=iso(r.cells[col+'9']?.v),end=iso(r.cells[col+'10']?.v);if(!start||!end)continue;const rows=days.filter(d=>d.date>=start&&d.date<=end);
   if(rows.length!==Math.round((Date.parse(end)-Date.parse(start))/DAY)+1){for(const row of [...Object.keys(mapping),15,16,68,90,91,94])set(col+row,null,'api_missing');continue;}
   for(const [row,key] of Object.entries(mapping)){const amount=sum(rows,key);set(col+row,amount===null?null:amount/100,'finance_api');}
   set(col+'15',rows.reduce((s,d)=>s+d.sales,0),'finance_api');set(col+'16',rows.reduce((s,d)=>s+d.returns,0),'finance_api');
   const net=rows.every(d=>d.fields.net!==null)?rows.reduce((s,d)=>s+d.fields.net,0):null,tax=sum(rows,'tax');set(col+'94',net===null?null:net/100);set(col+'68',net!==null&&tax!==null?(net+tax)/100:null);
  }
 }
 if(r.id==='pnl'&&ledger?.active&&parameters){
  const year=String(r.cells.B2?.v??2026),months=yearTotals(ledger.operations,Number(year));
  const vat=parameters.settings.filter(x=>x.key==='vat').sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]?.value,usn=parameters.settings.filter(x=>x.key==='usn').sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]?.value;
  const mapping={6:'before',18:'buyer',42:'payout',66:'returns',90:'sales',113:'commission_ex_acquiring',114:'reward',115:'spp',116:'logistics',117:'storage',118:'acceptance',119:'fines',120:'supplements',121:'acquiring',126:'cost',127:'loss'};
  for(let c=3;c<=r.cols;c++){
   const col=column(c),start=iso(r.cells[col+'3']?.v),end=iso(r.cells[col+'4']?.v);if(!start||!end)continue;const rows=days.filter(d=>d.date>=start&&d.date<=end);if(!rows.length)continue;
   for(const [row,key] of Object.entries(mapping)){const amount=['sales','returns'].includes(key)?rows.reduce((s,d)=>s+d[key],0):sum(rows,key);set(col+row,amount===null?null:['sales','returns'].includes(key)?amount:amount/100,'finance_api');}
   // API history before campaign coverage retains the explicitly migrated monthly archive.
   const fullMonth=rows.at(-1)?.date===end;
   const nativeAd=fullMonth&&rows.every(d=>d.fields.ads!==null);
   const ad=nativeAd?sum(rows,'ads'):typeof r.cells[col+'123']?.v==='number'?Math.round(r.cells[col+'123'].v*100):null;
   set(col+'123',ad===null?null:ad/100,nativeAd?'finance_api':'table_input');
   const month=months.find(m=>m.month===start.slice(0,7)),operations=month?.operating_minor??null;set(col+'131',operations===null?null:operations/100);
   for(let row=132;row<=164;row++){
    const label=r.cells['B'+row]?.v;if(typeof label!=='string'||!label.startsWith('(-)'))continue;
    const cashAds=label==='(-) Реклама (оплачена деньгами, а не с баланса ВБ)';
    const amount=cashAds?0:ledger.operations.filter(x=>x.accounting==='pnl'&&x.kind==='expense'&&x.article===label&&x.pnl_month===start.slice(0,7)).reduce((s,x)=>s+Number(x.amount_rub),0);set(col+row,amount);
   }
   const val=row=>typeof r.cells[col+row]?.v==='number'?r.cells[col+row].v:null;
   const before=val(6),buyer=val(18),payout=val(42),cost=val(126),loss=val(127),supplements=val(120),expenses=[val(116),val(117),val(118),val(119),ad===null?null:ad/100];
   const margin=payout!==null&&cost!==null&&loss!==null&&supplements!==null&&expenses.every(x=>x!==null)?payout-expenses.reduce((s,n)=>s+n,0)+supplements+(val(124)??0)-cost-loss-(val(128)??0)-(val(112)??0):null;
   const ebitda=margin!==null&&operations!==null?margin-operations/100:null,tax=buyer!==null&&Number.isFinite(vat)&&Number.isFinite(usn)?buyer/(1+vat)*usn:null;
   // Preserve the actual P&L26 formula. The threshold differs from daily/weekly tax rules.
   const thresholdRef=r.cells[col+'169']?.formula?.match(/IF\(\$?([A-Z]+)\$?18>20000000/i)?.[1];
   const threshold=thresholdRef===col?buyer:thresholdRef?r.cells[thresholdRef+'18']?.v:null;
   const nds=buyer!==null&&Number.isFinite(vat)&&typeof threshold==='number'?threshold>20000000?buyer/(1+vat)*vat:0:null,financial=val(170);
   set(col+'111',before!==null&&payout!==null&&expenses.every(x=>x!==null)?before-payout+expenses.reduce((s,n)=>s+n,0)-(val(124)??0):null);
   set(col+'125',margin!==null&&cost!==null&&loss!==null?margin+cost+loss+(val(128)??0)+(val(112)??0):null);set(col+'129',margin);set(col+'166',ebitda);set(col+'168',tax);set(col+'169',nds);
   set(col+'175',ebitda!==null&&financial!==null&&tax!==null&&nds!==null?ebitda+financial-tax-nds:null);
   for(const [row,numerator,denominator] of [[130,margin,buyer],[167,ebitda,buyer],[176,val(175),before]])set(col+row,numerator!==null&&denominator?numerator/denominator:null);
  }
  r.notices=['Сохранены фактические ссылки формул P&L26: часть месяцев проверяет порог НДС по годовой выручке AA18, часть — по месячной. Реклама незавершённого месяца включает начисления текущего дня из контрольного источника. Правила налогов требуют отдельного согласования перед изменением.'];
 }
 return r;
}
function column(n){let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;}
