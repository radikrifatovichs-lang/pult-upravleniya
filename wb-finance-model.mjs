// Money is integer kopecks. Monthly cost lookup never reads a future month.
export const PARAM_KEYS=['vat','usn','daily_storage','monthly_operations'];
export const NORM_KEYS=['commission','logistics','acquiring'];
export function monthlyCost(costs,product,month){
 const candidates=costs.filter(x=>x.product_id===product&&x.month<=month&&Number.isSafeInteger(x.value)&&x.value>=0).sort((a,b)=>b.month.localeCompare(a.month));
 const row=candidates[0];return row?{...row,carried:row.month!==month}:null;
}
export function effective(list,key,day,product){
 return list.filter(x=>x.key===key&&x.effective_from<=day&&(product===undefined||x.product_id===product)).sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]??null;
}
// Effective dates are evaluated per sale. Keep the approved 2027 transition for
// a site still holding the original December rate and respect later owner settings.
export function wbTax(settings,date){
 const rate=key=>effective(settings,key,date);
 let vat=rate('vat'),usn=rate('usn');
 if(date<'2026-12-17'&&date>='2026-01-01'){
  // Original parameters were imported on 17 December. Only extend the known historical pair.
  vat??=settings.find(r=>r.key==='vat'&&r.effective_from==='2026-12-17'&&r.value===.05);
  usn??=settings.find(r=>r.key==='usn'&&r.effective_from==='2026-12-17'&&r.value===.01);
 }
 if(date>='2027-01-01'&&date<'2028-01-01'&&usn?.value===.01&&usn.effective_from==='2026-12-17')
  usn={value:.06,effective_from:'2027-01-01'};
 return {vat:vat?.value,usn:usn?.value};
}
export function validateParams(p){
 if(!p||!Array.isArray(p.products)||!Array.isArray(p.costs)||!Array.isArray(p.norms)||!Array.isArray(p.settings)||p.products.length>2000||p.costs.length>50000||p.norms.length>20000||p.settings.length>2000)throw Error('invalid_parameters');
 const ids=new Set(),keys=new Set();for(const r of p.products){if(!/^\d{1,20}$/.test(r.product_id)||typeof r.article!=='string'||r.article.length>200||ids.has(r.product_id))throw Error('invalid_product');ids.add(r.product_id);}
 const unique=(key)=>{if(keys.has(key))throw Error('duplicate_parameter');keys.add(key);};
 for(const r of p.costs){if(!ids.has(r.product_id)||!/^20\d\d-(0[1-9]|1[0-2])$/.test(r.month)||!Number.isSafeInteger(r.value)||r.value<0||r.value>1000000000)throw Error('invalid_cost');unique('cost/'+r.product_id+'/'+r.month);}
 for(const r of p.norms){if(!ids.has(r.product_id)||!NORM_KEYS.includes(r.key)||!validDay(r.effective_from)||!Number.isFinite(r.value)||r.value<0||(r.key==='commission'?r.value>1:!Number.isSafeInteger(r.value)||r.value>1000000000))throw Error('invalid_norm');unique(r.key+'/'+r.product_id+'/'+r.effective_from);}
 for(const r of p.settings){if(!PARAM_KEYS.includes(r.key)||!validDay(r.effective_from)||!Number.isFinite(r.value)||(r.key!=='monthly_operations'&&r.value<0)||(['vat','usn'].includes(r.key)?r.value>1:!Number.isSafeInteger(r.value)||Math.abs(r.value)>10000000000))throw Error('invalid_setting');unique(r.key+'/'+r.effective_from);}
 return p;
}
const validDay=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const round=v=>Math.round(v);
export function calculateWB(params,inputs,advertising){
 validateParams(params);if(!inputs?.period||!Array.isArray(inputs.rows)||inputs.rows.length>100000)throw Error('invalid_finance_inputs');
 const days=new Map(),products=new Map(params.products.map(x=>[x.product_id,x]));
 const addDay=d=>{if(!days.has(d))days.set(d,{date:d,quantity:0,returns_quantity:0,articles:[],fields:{'revenue-before':0,revenue:0,commission:0,cost:0,logistics:0,acquiring:0,storage:null,operations:null,tax:0,ads:null,net:null,profit:null},gaps:[],preliminary:true});return days.get(d);};
 for(let d=inputs.period.start;d<=inputs.period.end;d=new Date(Date.parse(d)+86400000).toISOString().slice(0,10)){if(days.size>=62)throw Error('period_too_large');addDay(d);}
 const grouped=new Map();for(const row of inputs.rows){if(!validDay(row.date)||row.date<inputs.period.start||row.date>inputs.period.end||!/^\d+$/.test(row.product_id)||!Number.isInteger(row.sales)||!Number.isInteger(row.returns)||row.sales<0||row.returns<0||!Number.isSafeInteger(row.before)||!Number.isSafeInteger(row.buyer))throw Error('invalid_sale');const key=row.date+'/'+row.product_id;if(grouped.has(key))throw Error('duplicate_sale_aggregate');grouped.set(key,row);}
 for(const row of grouped.values()){
  const d=addDay(row.date),id=row.product_id,q=row.sales-row.returns,cost=monthlyCost(params.costs,id,row.date.slice(0,7)),norm=Object.fromEntries(NORM_KEYS.map(k=>[k,effective(params.norms,k,row.date,id)])),{vat,usn}=wbTax(params.settings,row.date);
  const f={'revenue-before':row.before,revenue:row.buyer,cost:cost?cost.value*q:null,commission:norm.commission?round(row.before*norm.commission.value):null,logistics:norm.logistics?norm.logistics.value*q:null,acquiring:norm.acquiring?norm.acquiring.value*q:null,tax:Number.isFinite(vat)&&Number.isFinite(usn)?round(row.buyer/(1+vat)*(vat+usn)):null};
  d.quantity+=row.sales;d.returns_quantity+=row.returns;
  for(const [key,value] of Object.entries(f)){if(value===null){d.fields[key]=null;d.gaps.push((products.get(id)?.article??id)+': нет параметра '+key);}else if(d.fields[key]!==null)d.fields[key]+=value;}
  d.articles.push({product_id:id,article:products.get(id)?.article??id,sales:row.sales,returns:row.returns,fields:f,cost_month:cost?.month??null,cost_carried:cost?.carried??false});
 }
 for(const d of days.values()){
  const storage=effective(params.settings,'daily_storage',d.date),operations=effective(params.settings,'monthly_operations',d.date);
  d.fields.storage=storage?.value??null;
  const dailyOperations=operations?.source?.kind==='operations_ledger'&&operations.daily_values;
  d.operations_basis=dailyOperations?'payment_date':'monthly_allocation';
  const dayAmount=dailyOperations?(Object.hasOwn(dailyOperations,d.date)?dailyOperations[d.date]:0):null;
  d.fields.operations=dailyOperations?(Number.isSafeInteger(dayAmount)?dayAmount:null):operations?round(operations.value/new Date(Date.UTC(Number(d.date.slice(0,4)),Number(d.date.slice(5,7)),0)).getUTCDate()):null;
  const adReady=advertising?.complete===true&&advertising.period?.start<=d.date&&advertising.period?.end>=d.date&&Number.isFinite(Date.parse(advertising.observed_at))&&Math.abs(Date.parse(inputs.observed_at)-Date.parse(advertising.observed_at))<=4500000;
  if(adReady)d.fields.ads=advertising.rows.filter(x=>x.date===d.date).reduce((a,r)=>a+r.spend_minor,0);
  for(const k of ['storage','operations','ads'])if(d.fields[k]===null)d.gaps.push('Нет данных: '+k);
  if(!inputs.complete)d.gaps.push('Неполная выборка API');
  if(!d.gaps.length){const f=d.fields;f.net=f.profit=f['revenue-before']-['commission','cost','logistics','acquiring','tax','storage','operations','ads'].reduce((a,k)=>a+f[k],0);}
  d.fields.costs=['commission','cost','logistics','acquiring','tax','storage','operations','ads'].every(k=>d.fields[k]!==null)?['commission','cost','logistics','acquiring','tax','storage','operations','ads'].reduce((a,k)=>a+d.fields[k],0):null;
  d.fields.margin=d.fields.net!==null?d.fields.net+d.fields.operations:null;d.fields.penalties=null;
  d.gaps=[...new Set(d.gaps)];d.ads_timezone='Europe/Moscow';d.timezone=inputs.timezone;
 }
 return {observed_at:inputs.observed_at,source:'WB API — продажи и возвраты; расходы по сохранённым нормативам',preliminary:true,records:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))};
}
export function compareWB(calculation,comparison){
 return calculation.records.map(d=>{const s=comparison?.days?.find(x=>x.date===d.date);return {articles:d.articles.map(a=>({api:a,sheet:comparison?.articles?.find(s=>s.date===d.date&&s.product_id===a.product_id)??null})),date:d.date,api_sales:d.quantity,api_returns:d.returns_quantity,sheet_sales:s?.sales??null,sheet_returns:s?.returns??null,metrics:Object.fromEntries(['revenue-before','revenue','cost','commission','logistics','acquiring','tax','ads'].map(k=>[k,{api:d.fields[k]??null,sheet:s?.[k]??null,delta:d.fields[k]!=null&&s?.[k]!=null?d.fields[k]-s[k]:null}])),note:'Расходы API-расчёта — нормативы по артикулам; расходы таблицы могут использовать среднее по ассортименту. Это предварительный расчёт, не отчёт реализации.'};});
}
