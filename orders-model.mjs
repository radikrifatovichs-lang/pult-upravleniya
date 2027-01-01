const DATE=/^\d{4}-\d{2}-\d{2}$/;
function validateOrderSnapshot(s,zone){
 if(!s||!['wb','ozon'].includes(s.market)||s.complete!==true||s.price_basis!=='seller_price_before_marketplace_subsidy'||s.includes_cancelled!==true||s.period?.timezone!==zone||!DATE.test(s.period.start)||!DATE.test(s.period.end)||s.period.start>s.period.end||Date.parse(s.period.end)-Date.parse(s.period.start)>31*86400000||!Number.isFinite(Date.parse(s.observed_at))||!Number.isFinite(Date.parse(s.as_of))||!Array.isArray(s.rows)||s.rows.length>50000)throw Error('invalid_orders_snapshot');
 const seen=new Set();let quantity=0,cancelled_quantity=0,amount=0,unpriced_quantity=0;
 const rows=s.rows.map(r=>{
  if(!DATE.test(r.date)||r.date<s.period.start||r.date>s.period.end||typeof r.article!=='string'||!r.article.trim()||r.article.length>300||typeof r.product_id!=='string'||!/^\d+$/.test(r.product_id)||!Number.isSafeInteger(r.quantity)||r.quantity<=0||!Number.isSafeInteger(r.cancelled_quantity)||r.cancelled_quantity<0||r.cancelled_quantity>r.quantity||r.price_minor!==null&&(!Number.isSafeInteger(r.price_minor)||r.price_minor<=0))throw Error('invalid_order_row');
  if(r.buyer_price_minor!=null&&(!Number.isSafeInteger(r.buyer_price_minor)||r.buyer_price_minor<=0))throw Error('invalid_buyer_price');if(r.article_group!=null&&(typeof r.article_group!=='string'||!r.article_group.trim()||r.article_group.length>300))throw Error('invalid_article_group');
  const key=JSON.stringify([r.date,r.article,r.product_id,r.price_minor,r.buyer_price_minor??null]);if(seen.has(key))throw Error('duplicate_order_row');seen.add(key);
  quantity+=r.quantity;cancelled_quantity+=r.cancelled_quantity;
  if(r.price_minor===null)unpriced_quantity+=r.quantity;else amount+=r.price_minor*r.quantity;
  return {date:r.date,article:r.article,product_id:r.product_id,price_minor:r.price_minor,buyer_price_minor:r.buyer_price_minor??null,article_group:r.article_group??r.article,quantity:r.quantity,cancelled_quantity:r.cancelled_quantity};
 });
 if(!Number.isSafeInteger(amount)||!Number.isSafeInteger(quantity))throw Error('orders_overflow');
 const totals={quantity,cancelled_quantity,amount_minor:unpriced_quantity?null:amount,unpriced_quantity};
 if(Object.entries(totals).some(([k,v])=>s.totals?.[k]!==v))throw Error('orders_totals_mismatch');
 return {market:s.market,complete:true,observed_at:s.observed_at,as_of:s.as_of,period:s.period,source:String(s.source??'').slice(0,150),price_basis:s.price_basis,includes_cancelled:true,rows,totals,advertising:validateAdvertising(s.advertising)};
}
export function validateSalesToday(s){
 const keys=['date','timezone','observed_at','quantity','returns_quantity','preliminary','fields','gaps','basis'];
 const fields=['revenue-before','revenue','commission','cost','tax','acquiring','storage','logistics','operations','ads','penalties','margin','net'];
 if(!s||Object.keys(s).some(k=>!keys.includes(k))||!DATE.test(s.date??'')||s.timezone!=='Asia/Yekaterinburg'||s.preliminary!==true||!Number.isFinite(Date.parse(s.observed_at))||![s.quantity,s.returns_quantity].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000)||!s.fields||Object.keys(s.fields).length!==fields.length||fields.some(k=>s.fields[k]!==null&&(!Number.isSafeInteger(s.fields[k])||Math.abs(s.fields[k])>1e14))||!Array.isArray(s.gaps)||s.gaps.length>20||s.gaps.some(x=>typeof x!=='string'||x.length>200)||typeof s.basis!=='string'||s.basis.length>1000)throw Error('invalid_wb_sales');
 if(s.fields.net!==null&&(s.fields.margin===null||s.fields.operations===null||s.fields.net!==s.fields.margin-s.fields.operations))throw Error('invalid_sales_profit');
 return {...s,fields:{...s.fields},gaps:[...s.gaps]};
}
export function validateOrders(s){
 const report=validateOrderSnapshot(s,'Asia/Yekaterinburg');
 report.sales_today=s.sales_today==null?null:validateSalesToday(s.sales_today);if(report.sales_today&&s.market!=='wb')throw Error('sales_market_mismatch');
 report.campaign_orders=null;
 if(s.campaign_orders!=null){
  const c=validateOrderSnapshot(s.campaign_orders,'Europe/Moscow');
  if(c.market!==report.market||c.as_of!==report.as_of||c.observed_at!==report.observed_at||c.period.start!==report.period.start||c.period.end>report.period.end)throw Error('campaign_order_scope');
  report.campaign_orders=c;
 }
 return report;
}
export function campaignTotals(snapshot,range,productIds,spend,now=Date.now()){
 const unavailable={quantity:null,cancelled_quantity:null,amount:null,cost:null,drr:null,observed_at:snapshot?.observed_at??null,reason:'Общие заказы за этот период ещё не получены.'};
 if(!snapshot?.campaign_orders||!Array.isArray(productIds)||!productIds.length||!productIds.every(x=>/^\d+$/.test(String(x)))||!DATE.test(range?.start)||!DATE.test(range?.end)||range.start>range.end)return unavailable;
 const s=validateOrderSnapshot(snapshot.campaign_orders,'Europe/Moscow'),age=now-Date.parse(s.observed_at);
 if(s.market!==snapshot.market||s.as_of!==snapshot.as_of||s.observed_at!==snapshot.observed_at)return {...unavailable,reason:'Источник общих заказов не соответствует площадке.'};
 const delayed=s.market==='wb'&&age>40*60000;
 if(age< -60000||age>(s.market==='wb'?90:40)*60000)return {...unavailable,reason:'Данные общих заказов устарели.'};
 if(range.start<s.period.start||range.end>s.period.end)return {...unavailable,reason:'Источник общих заказов не покрывает выбранный период.'};
 const ids=new Set(productIds.map(String));let quantity=0,cancelled=0,minor=0,unknown=false;
 for(const r of s.rows){if(!ids.has(r.product_id)||r.date<range.start||r.date>range.end)continue;quantity+=r.quantity;cancelled+=r.cancelled_quantity;if(r.price_minor===null)unknown=true;else minor+=r.quantity*r.price_minor;}
 const amount=unknown?null:minor/100,expense=typeof spend==='number'&&Number.isFinite(spend)&&spend>=0?spend:null;
 return {...(delayed?{delayed:true}:{}),quantity,cancelled_quantity:cancelled,amount,cost:expense!==null&&quantity>0?expense/quantity:null,drr:expense!==null&&amount>0?expense/amount*100:null,observed_at:s.observed_at,reason:unknown?'Часть заказов без подтверждённой цены; общий ДРР не рассчитан.':null};
}
// Seller model scope is independent of the advertised-size list and stock quantities.
export function ozonModelProductIds(campaign,stocks,snapshot=null){
 const advertised=(campaign?.products??[]).map(p=>String(p.sku));
 if(campaign?.products_error||campaign?.products_complete===false||!advertised.length||stocks?.scope!=='campaign_sizes_v3')return null;
 const groups=stocks.by_campaign?.[campaign.id];if(!Array.isArray(groups)||!groups.length)return null;
 const ids=new Set(),bases=new Set();
 for(const g of groups){
  if(g.error||typeof g.article!=='string'||!g.article||!Array.isArray(g.sizes)||!g.sizes.length)return null;
  const skus=g.sizes.map(s=>String(s.sku));if(skus.some(s=>!/^\d+$/.test(s))||!skus.some(s=>advertised.includes(s)))return null;
  bases.add(g.article);for(const id of skus)ids.add(id);
 }
 if(advertised.some(s=>!ids.has(s)))return null;
 // Include historical sizes present in Seller orders even if absent from the current catalog.
 for(const row of snapshot?.campaign_orders?.rows??[])if(bases.has(row.article.replace(/_(?:[2-9]?X{0,3}[SL]|M|[3-8][0-9])$/i,'')))ids.add(row.product_id);
 return [...ids];
}
export function ozonModelTotals(snapshot,range,campaign,stocks,spend,now=Date.now()){
 const ids=snapshot?.market==='ozon'?ozonModelProductIds(campaign,stocks,snapshot):null;
 if(!ids)return {quantity:null,cancelled_quantity:null,amount:null,cost:null,drr:null,reason:'Полный состав размеров товара ещё не подтверждён.'};
 return {...campaignTotals(snapshot,range,ids,spend,now),scope:'all_model_sizes'};
}
export function buyoutTotals(report,market,range,productIds,spend,now=Date.now()){
 const unknown=reason=>({drr:null,net_minor:null,sold_quantity:null,returned_quantity:null,reason,observed_at:report?.observed_at??null});
 if(!report||report.version!==1||report.market!==market||report.period?.timezone!=='Europe/Moscow'||report.price_basis!=='seller_before_marketplace_discount'||!Array.isArray(report.rows)||report.rows.length>50000||!Array.isArray(report.days)||!Array.isArray(productIds)||!productIds.length||productIds.some(id=>!/^\d+$/.test(String(id))))return unknown('Данные выкупов всех размеров ещё не подтверждены.');
 const age=now-Date.parse(report.observed_at);if(!Number.isFinite(age)||age< -60000||age>90*60000)return unknown('Данные выкупов устарели.');
 if(!DATE.test(range?.start)||!DATE.test(range?.end)||range.start>range.end||range.start<report.period.start||range.end>report.period.end)return unknown('Источник выкупов не покрывает весь период.');
 const coverage=new Map(report.days.map(d=>[d.date,d.complete]));
 for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=86400000)if(coverage.get(new Date(t).toISOString().slice(0,10))!==true)return unknown('Есть дни без подтверждённых данных выкупов.');
 const ids=new Set(productIds.map(String)),seen=new Set();let net=0,sold=0,returned=0,unpriced=false;
 for(const r of report.rows){
  if(!DATE.test(r.date)||!/^\d+$/.test(r.product_id)||![r.sold_quantity,r.returned_quantity].every(v=>Number.isSafeInteger(v)&&v>=0)||![r.sales_minor,r.returns_minor].every(v=>v===null||Number.isSafeInteger(v)&&v>=0)||r.net_minor!==(r.sales_minor===null||r.returns_minor===null?null:r.sales_minor-r.returns_minor))throw Error('invalid_buyout_row');
  const key=r.date+':'+r.product_id;if(seen.has(key))throw Error('duplicate_buyout_row');seen.add(key);
  if(!ids.has(r.product_id)||r.date<range.start||r.date>range.end)continue;
  sold+=r.sold_quantity;returned+=r.returned_quantity;if(r.net_minor===null)unpriced=true;else net+=r.net_minor;
 }
 if(!Number.isSafeInteger(net)||!Number.isSafeInteger(sold)||!Number.isSafeInteger(returned))throw Error('buyout_overflow');
 const expense=typeof spend==='number'&&Number.isFinite(spend)&&spend>=0?spend:null;
 return {drr:unpriced||expense===null||net<=0?null:expense*10000/net,net_minor:unpriced?null:net,sold_quantity:sold,returned_quantity:returned,observed_at:report.observed_at,preliminary:report.preliminary===true,reason:unpriced?'Не подтверждены цены части выкупов.':net<=0?'Выкупы за вычетом возвратов — ноль или меньше.':expense===null?'Не подтверждён расход кампании.':null};
}
export function orderRange(period,today){
 const shift=(date,n)=>new Date(Date.parse(date+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
 if(period==='today')return {start:today,end:today};
 const end=shift(today,-1);return {start:shift(end,1-Number(period)),end};
}
export function orderView(s,zone='Asia/Yekaterinburg'){
 const report=validateOrders(s);
 if(zone==='Asia/Yekaterinburg')return report;
 if(zone!=='Europe/Moscow')throw Error('unsupported_order_timezone');
 return report.campaign_orders?{...report.campaign_orders,advertising:report.advertising}:null;
}
export function selectOrders(s,range,zone='Asia/Yekaterinburg'){
 const report=orderView(s,zone);if(!report)return null;if(range.start<report.period.start||range.end>report.period.end)return null;
 const rows=new Map();let quantity=0,cancelled=0,amount=0,unpriced=0;
 for(const r of report.rows.filter(r=>range.start<=r.date&&r.date<=range.end)){
  const split=s.market==='ozon'&&range.start<'2027-01-01'&&range.end>='2027-01-01';
  const taxDate=split?(r.date<'2027-01-01'?range.start:range.end):null;
  const key=JSON.stringify([r.article,r.product_id,r.price_minor,taxDate]);const row=rows.get(key)||{...(split?{taxDate}:{}),article:r.article,product_id:r.product_id,price_minor:r.price_minor,quantity:0,cancelled_quantity:0};row.quantity+=r.quantity;row.cancelled_quantity+=r.cancelled_quantity;rows.set(key,row);
  quantity+=r.quantity;cancelled+=r.cancelled_quantity;if(r.price_minor===null)unpriced+=r.quantity;else amount+=r.price_minor*r.quantity;
 }
 return {rows:[...rows.values()].sort((a,b)=>a.article.localeCompare(b.article,'ru')||(a.price_minor??-1)-(b.price_minor??-1)),quantity,cancelled_quantity:cancelled,amount_minor:unpriced?null:amount,unpriced_quantity:unpriced};
}

function validateAdvertising(a){
 if(a==null)return null;
 if(!a.period)return {complete:false,error:String(a.error??'Нет рекламного отчёта').slice(0,100),rows:[],catalog:{}};
 if(!DATE.test(a.period.start)||!DATE.test(a.period.end)||a.period.start>a.period.end||!Number.isFinite(Date.parse(a.observed_at))||!Array.isArray(a.rows)||a.rows.length>200000)throw Error('invalid_advertising');
 const rows=a.rows.map(r=>{if(!DATE.test(r.date)||r.date<a.period.start||r.date>a.period.end||!/^\d+$/.test(r.product_id)||!['spend_minor','revenue_minor','unallocated_minor'].every(k=>r[k]===null||Number.isSafeInteger(r[k])&&r[k]>=0))throw Error('invalid_advertising_row');return {date:r.date,product_id:r.product_id,spend_minor:r.spend_minor,revenue_minor:r.revenue_minor,unallocated_minor:r.unallocated_minor};});
 const catalog=Object.fromEntries(Object.entries(a.catalog??{}).map(([k,v])=>{if(!/^\d+$/.test(k)||typeof v!=='string'||!v||v.length>300)throw Error('invalid_ad_catalog');return [k,v];}));
 return {complete:a.complete===true,observed_at:a.observed_at,period:{start:a.period.start,end:a.period.end,timezone:String(a.period.timezone??'').slice(0,40)},source:String(a.source??'').slice(0,150),notes:(a.notes??[]).slice(0,5).map(x=>String(x).slice(0,600)),rows,catalog};
}
export function articleGroup(article,market){
 return market==='ozon'?article.replace(/_(?:3[68]|[456][02468]|7[02]|XS|S|M|L|XL|XXL|[2345]XL)$/i,''):article;
}
export function articleReport(snapshot,range,now=Date.now(),zone='Asia/Yekaterinburg'){
 const s=orderView(snapshot,zone);if(!s)return null;if(range.start<s.period.start||range.end>s.period.end)return null;
 const groups=new Map(),byId=new Map();const rowFor=article=>{if(!groups.has(article))groups.set(article,{article,quantity:0,cancelled_quantity:0,buyer_amount_minor:0,seller_amount_minor:0,unpriced_quantity:0,spend_minor:0,ad_revenue_minor:0,unallocated_minor:0,product_ids:new Set()});return groups.get(article);};
 for(const r of s.rows){const article=articleGroup(r.article_group,s.market);if(byId.has(r.product_id)&&byId.get(r.product_id)!==article)throw Error('conflicting_product_article');byId.set(r.product_id,article);
  if(r.date<range.start||r.date>range.end)continue;const g=rowFor(article);g.product_ids.add(r.product_id);g.quantity+=r.quantity;g.cancelled_quantity+=r.cancelled_quantity;
  if(r.buyer_price_minor===null){g.buyer_amount_minor=null;g.unpriced_quantity+=r.quantity;}else if(g.buyer_amount_minor!==null)g.buyer_amount_minor+=r.quantity*r.buyer_price_minor;
  if(r.price_minor===null)g.seller_amount_minor=null;else if(g.seller_amount_minor!==null)g.seller_amount_minor+=r.quantity*r.price_minor;
 }
 const ad=s.advertising,age=now-Date.parse(ad?.observed_at);const adReady=!!ad?.complete&&age>=-60000&&age<=40*60000&&ad.period.start<=range.start&&ad.period.end>=range.end;
 for(const [id,article] of Object.entries(ad?.catalog??{}))if(!byId.has(id))byId.set(id,articleGroup(article,s.market));
 if(adReady)for(const r of ad.rows){if(r.date<range.start||r.date>range.end)continue;
  const article=byId.get(r.product_id)||'Не сопоставлен '+(s.market==='wb'?'WB ':'SKU ')+r.product_id;const g=rowFor(article);g.product_ids.add(r.product_id);
  for(const [key,source] of [['spend_minor','spend_minor'],['ad_revenue_minor','revenue_minor'],['unallocated_minor','unallocated_minor']]){if(r[source]===null)g[key]=null;else if(g[key]!==null)g[key]+=r[source];}
 }
 const ratio=(a,b)=>a===0?0:Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&b>0?a/b*100:null;
 const rows=[...groups.values()].map(g=>({...g,product_ids:[...g.product_ids],spend_minor:adReady?g.spend_minor:null,ad_revenue_minor:adReady&&g.unallocated_minor===0?g.ad_revenue_minor:null,drr_ad:adReady&&g.unallocated_minor===0?ratio(g.spend_minor,g.ad_revenue_minor):null,drr_total:adReady?ratio(g.spend_minor,g.seller_amount_minor):null})).sort((a,b)=>b.quantity-a.quantity||a.article.localeCompare(b.article,'ru'));
 const sum=k=>rows.every(r=>r[k]!==null)?rows.reduce((a,r)=>a+r[k],0):null;
 const totals={quantity:sum('quantity'),cancelled_quantity:sum('cancelled_quantity'),buyer_amount_minor:sum('buyer_amount_minor'),seller_amount_minor:sum('seller_amount_minor'),spend_minor:adReady?sum('spend_minor'):null,ad_revenue_minor:adReady?sum('ad_revenue_minor'):null};totals.drr_ad=ratio(totals.spend_minor,totals.ad_revenue_minor);totals.drr_total=ratio(totals.spend_minor,totals.seller_amount_minor);
 return {rows,totals,ad_ready:adReady,ad_source:ad?.source,notes:ad?.notes??[],unpriced_quantity:rows.reduce((a,r)=>a+r.unpriced_quantity,0)};
}
