// Preserve source precision; round sums only once, to kopecks.
const SCALE=10n**18n,CENT=10n**16n;
export const SEPARATE_ADS='(-) Реклама (оплачена деньгами, а не с баланса ВБ)';
const DAY=/^20\d{2}-\d{2}-\d{2}$/,MONTH=/^20\d{2}-(0[1-9]|1[0-2])$/;
export function precise(value){if(typeof value!=='string'||!/^[-]?\d{1,12}(\.\d{1,18})?$/.test(value))throw Error('invalid_amount');const negative=value.startsWith('-'),[whole,fraction='']=(negative?value.slice(1):value).split('.');return (BigInt(whole)*SCALE+BigInt(fraction.padEnd(18,'0')))*(negative?-1n:1n);}
export function minor(value){const sign=value<0n?-1n:1n,n=(value*sign+CENT/2n)/CENT,result=Number(n*sign);if(!Number.isSafeInteger(result)||Math.abs(result)>1e14)throw Error('amount_overflow');return result;}
export function validateLedger(rows){
 if(!Array.isArray(rows)||rows.length>10000)throw Error('ledger_too_large');const ids=new Set();
 for(const r of rows){if(!r||typeof r.id!=='string'||!/^[-a-f0-9]{36}$/i.test(r.id)||ids.has(r.id)||!DAY.test(r.payment_date??'')||new Date(r.payment_date).toISOString().slice(0,10)!==r.payment_date||!MONTH.test(r.pnl_month??'')||!['expense','income'].includes(r.kind)||!['pnl','dds'].includes(r.accounting)||typeof r.article!=='string'||!r.article.trim()||r.article.length>300||r.note!=null&&(typeof r.note!=='string'||r.note.length>500))throw Error('invalid_operation');if((r.article.trim().startsWith('(+)')&&r.kind!=='income')||(r.article.trim().startsWith('(-)')&&r.kind!=='expense'))throw Error('operation_direction_mismatch');if(r.kind==='income'&&r.accounting!=='dds')throw Error('cash_income_only');precise(r.amount_rub);ids.add(r.id);}
 return rows;
}
export function operating(r){return r.kind==='expense'&&r.accounting==='pnl'&&r.article.trim()!==SEPARATE_ADS;}
export function yearTotals(rows,year){
 validateLedger(rows);if(!/^20\d\d$/.test(String(year)))throw Error('invalid_year');
 const result=[];for(let i=1;i<=12;i++){
  const month=String(year)+'-'+String(i).padStart(2,'0');const t={month,count:0,pnl_count:0,dds_only_count:0},s={operating:0n,separate_ads:0n,pnl_expenses:0n,dds_only_expenses:0n,cash_out:0n,cash_in:0n};
  for(const r of rows){const amount=precise(r.amount_rub);if(r.pnl_month===month&&r.accounting==='pnl'){t.pnl_count++;if(r.kind==='expense'){s.pnl_expenses+=amount;if(operating(r))s.operating+=amount;else s.separate_ads+=amount;}}
   if(r.payment_date.slice(0,7)===month){t.count++;if(r.accounting==='dds'){t.dds_only_count++;if(r.kind==='expense')s.dds_only_expenses+=amount;}const cash=r.kind==='income'?amount:-amount;if(cash>=0)s.cash_in+=cash;else s.cash_out-=cash;}
  }for(const [k,v] of Object.entries(s))t[k+'_minor']=minor(v);t.cash_net_minor=t.cash_in_minor-t.cash_out_minor;result.push(t);
 }return result;
}
export function operatingByDay(rows){const sums=new Map();for(const r of rows)if(operating(r))sums.set(r.payment_date,(sums.get(r.payment_date)??0n)+precise(r.amount_rub));return new Map([...sums].map(([k,v])=>[k,minor(v)]));}
function coveredYears(ledger){return new Set([String(ledger.import_year),...ledger.operations.flatMap(r=>[r.pnl_month.slice(0,4),r.payment_date.slice(0,4)]).filter(y=>Number(y)>=ledger.import_year)]);}
export function withLedger(params,ledger){
 if(!ledger?.active)return params;validateLedger(ledger.operations);const years=coveredYears(ledger);const settings=params.settings.filter(x=>x.key!=='monthly_operations'||!years.has(x.effective_from.slice(0,4)));
 const daily=operatingByDay(ledger.operations);
 for(const year of years)for(const month of yearTotals(ledger.operations,year))settings.push({key:'monthly_operations',effective_from:month.month+'-01',value:month.operating_minor,daily_values:Object.fromEntries([...daily].filter(([day])=>day.slice(0,7)===month.month)),source:{kind:'operations_ledger',revision:ledger.revision}});
 return {...params,settings};
}
export function ledgerSummary(state,year){
 const months=yearTotals(state.operations,year),s={operating:0n,separate_ads:0n,pnl_expenses:0n,dds_only_expenses:0n,cash_out:0n,cash_in:0n};
 for(const r of state.operations){const amount=precise(r.amount_rub);if(r.pnl_month.startsWith(year+'-')&&r.accounting==='pnl'&&r.kind==='expense'){s.pnl_expenses+=amount;if(operating(r))s.operating+=amount;else s.separate_ads+=amount;}if(r.payment_date.startsWith(year+'-')){if(r.kind==='expense'&&r.accounting==='dds')s.dds_only_expenses+=amount;const cash=r.kind==='income'?amount:-amount;if(cash>=0)s.cash_in+=cash;else s.cash_out-=cash;}}
 const total=Object.fromEntries(Object.entries(s).map(([k,v])=>[k+'_minor',minor(v)]));total.cash_net_minor=total.cash_in_minor-total.cash_out_minor;return {revision:state.revision,import_year:state.import_year,active:state.active,months,total};}


export function applyHistoryOperations(history,ledger){
 if(!ledger?.active||history.operations_included===false)return history;const amounts=operatingByDay(ledger.operations),years=coveredYears(ledger);
 return {...history,operations_revision:ledger.revision,source:history.source+' · операционные расходы из журнала сайта',records:history.records.map(r=>{if(!years.has(r.date.slice(0,4)))return r;const operations=amounts.get(r.date)??0;if(!Number.isSafeInteger(r.operations)||!Number.isSafeInteger(r.net)||!Number.isSafeInteger(r.margin))return {...r,net:null,margin:null,operations:null};const difference=r.operations-operations;return {...r,operations,net:r.net+difference,margin:r.margin+difference};})};
}
export function applyMonthOperations(valueRanges,oldOperations,ledger){
 if(!ledger?.active)return valueRanges;const result=structuredClone(valueRanges),totals=[...coveredYears(ledger)].flatMap(y=>yearTotals(ledger.operations,y));const starts=result[0]?.values?.[0]??[],profits=result[1]?.values?.[0]??[];
 for(let i=0;i<starts.length;i++){const d=typeof starts[i]==='number'?new Date(Date.UTC(1899,11,30)+starts[i]*86400000).toISOString().slice(0,7):String(starts[i]).slice(0,7);const m=totals.find(x=>x.month===d);if(m&&typeof profits[i]==='number'&&typeof oldOperations[i]==='number')profits[i]=profits[i]+(Math.round(oldOperations[i]*100)-m.operating_minor)/100;}
 return result;
}
