// Projections of existing rows only. No queries or distribution of shared expenses.
export const modelArticle=(a,market)=>market==='ozon'?String(a).replace(/_(?:3[68]|[456][02468]|7[02]|XS|S|M|L|XL|XXL|[2345]XL)$/i,''):String(a);
const money=v=>Math.round((v+Number.EPSILON)*100),finite=Number.isFinite;
export function ledgerArticleFinance(ledger,items,observed_at){
 const map=new Map(),days=new Map();
 for(const r of ledger){
  if(!finite(r[15])||r[15]<40000||r[15]>60000)continue;
  const date=new Date((Math.floor(r[15])-25569)*86400000).toISOString().slice(0,10),article=typeof r[0]==='string'?r[0].trim():'',key=date+'\n'+article;
  if(!map.has(key))map.set(key,{date,article,sales:0,returns:0,fields:Object.fromEntries(['before','buyer','payout','logistics','acquiring','services','ads','cost'].map(k=>[k,0]))});
  const row=map.get(key),f=row.fields;
  for(const [key,index,sign] of [['before',2,1],['buyer',3,1],['payout',4,1],['logistics',5,-1],['acquiring',9,-1],['ads',7,-1]]){const v=r[index]??0;if(typeof v!=='number'||!finite(v))f[key]=null;else if(f[key]!==null)f[key]+=sign*money(v);}
  for(const i of [6,8,10]){const v=r[i]??0;if(typeof v!=='number'||!finite(v))f.services=null;else if(f.services!==null)f.services-=money(v);}
  for(const [k,i] of [['sales',11],['returns',12]]){const v=r[i]??0;row[k]=Number.isInteger(v)&&v>=0&&row[k]!==null?row[k]+v:null;}
  const c=r[16];if(c!=null&&typeof c==='number'&&finite(c)){if(f.cost!==null)f.cost+=money(c);}else if((r[11]??0)||(r[12]??0))f.cost=null;
 }
 for(const r of map.values()){
  const f=r.fields,u=items[r.article],validTax=u&&['Доходы','УСН-доходы'].includes(u.tax_system)&&finite(u.usn)&&finite(u.vat);
  if(r.article&&f.cost===0&&r.sales!==r.returns&&u?.cost>0)f.cost=null;
  f.commission=f.before!==null&&f.payout!==null?f.before-f.payout:null;f.tax=f.buyer===0?0:validTax&&f.buyer!==null?money(f.buyer/100/(1+u.vat)*(u.vat+(r.date<'2027-01-01'?.01:r.date<'2028-01-01'?.06:u.usn))):null;
  const keys=['payout','logistics','acquiring','services','ads','cost','tax'];f.net=keys.every(k=>Number.isSafeInteger(f[k]))?f.payout-f.logistics-f.acquiring-f.services-f.ads-f.cost-f.tax:null;
  if(!days.has(r.date))days.set(r.date,{date:r.date,before:0,buyer:0,accrual:0});const d=days.get(r.date);
  for(const k of ['before','buyer'])d[k]=d[k]!==null&&f[k]!==null?d[k]+f[k]:null;
  const cash=['payout','logistics','acquiring','services','ads'];d.accrual=d.accrual!==null&&cash.every(k=>Number.isSafeInteger(f[k]))?d.accrual+f.payout-f.logistics-f.acquiring-f.services-f.ads:null;
 }
 return {version:1,observed_at,source:'Ozon Seller API · Ozon2027 · Юнит',days:[...days.values()],rows:[...map.values()]};
}
export function wbArticleFinance(days,products,advertising){
 const names=new Map(products.map(p=>[String(p.product_id),p.article]));
 return days.map(d=>{
  const rows=new Map(),rowFor=a=>{if(!rows.has(a))rows.set(a,{date:d.date,article:a,sales:0,returns:0,fields:Object.fromEntries(['before','buyer','payout','commission','logistics','acquiring','storage','acceptance','fines','supplements','cost','loss','loyalty','tax','ads'].map(k=>[k,0]))});return rows.get(a);};
  for(const a of d.articles??[]){const name=names.get(String(a.product_id))??a.article;if(!name||String(a.product_id)==='0')continue;const row=rowFor(name),f=row.fields;row.sales+=a.sales;row.returns+=a.returns;
   for(const k of ['before','buyer','payout','logistics','acquiring','storage','acceptance','fines','supplements','cost','loss','loyalty','tax']){const v=k==='loyalty'&&a[k]===undefined?0:a[k];f[k]=f[k]!==null&&Number.isSafeInteger(v)?f[k]+v:null;}
  }
  const ad=advertising,ready=ad?.complete===true&&ad.period?.start<=d.date&&ad.period?.end>=d.date;
  if(ready)for(const a of ad.rows??[]){if(a.date!==d.date)continue;const name=names.get(String(a.product_id));if(!name)continue;const f=rowFor(name).fields;f.ads=f.ads!==null&&Number.isSafeInteger(a.spend_minor)?f.ads+a.spend_minor:null;}
  for(const row of rows.values()){
   const f=row.fields;f.commission=f.before!==null&&f.payout!==null?f.before-f.payout:null;
   if(!ready)f.ads=null;const expenses=['logistics','storage','acceptance','fines','ads','cost','loss','loyalty','tax'];f.net=[...expenses,'payout','supplements'].every(k=>Number.isSafeInteger(f[k]))?f.payout-expenses.reduce((s,k)=>s+f[k],0)+f.supplements:null;
  }
  return {date:d.date,rows:[...rows.values()],fields:d.fields,complete:!d.gaps?.length};
 });
}
