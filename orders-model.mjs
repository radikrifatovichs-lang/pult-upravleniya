const DATE=/^\d{4}-\d{2}-\d{2}$/;
export function validateOrders(s){
 if(!s||!['wb','ozon'].includes(s.market)||s.complete!==true||s.price_basis!=='seller_price_before_marketplace_subsidy'||s.includes_cancelled!==true||s.period?.timezone!=='Asia/Yekaterinburg'||!DATE.test(s.period.start)||!DATE.test(s.period.end)||s.period.start>s.period.end||Date.parse(s.period.end)-Date.parse(s.period.start)>31*86400000||!Number.isFinite(Date.parse(s.observed_at))||!Number.isFinite(Date.parse(s.as_of))||!Array.isArray(s.rows)||s.rows.length>50000)throw Error('invalid_orders_snapshot');
 const seen=new Set();let quantity=0,cancelled_quantity=0,amount=0,unpriced_quantity=0;
 const rows=s.rows.map(r=>{
  if(!DATE.test(r.date)||r.date<s.period.start||r.date>s.period.end||typeof r.article!=='string'||!r.article.trim()||r.article.length>300||typeof r.product_id!=='string'||!/^\d+$/.test(r.product_id)||!Number.isSafeInteger(r.quantity)||r.quantity<=0||!Number.isSafeInteger(r.cancelled_quantity)||r.cancelled_quantity<0||r.cancelled_quantity>r.quantity||r.price_minor!==null&&(!Number.isSafeInteger(r.price_minor)||r.price_minor<=0))throw Error('invalid_order_row');
  const key=JSON.stringify([r.date,r.article,r.product_id,r.price_minor]);if(seen.has(key))throw Error('duplicate_order_row');seen.add(key);
  quantity+=r.quantity;cancelled_quantity+=r.cancelled_quantity;
  if(r.price_minor===null)unpriced_quantity+=r.quantity;else amount+=r.price_minor*r.quantity;
  return {date:r.date,article:r.article,product_id:r.product_id,price_minor:r.price_minor,quantity:r.quantity,cancelled_quantity:r.cancelled_quantity};
 });
 if(!Number.isSafeInteger(amount)||!Number.isSafeInteger(quantity))throw Error('orders_overflow');
 const totals={quantity,cancelled_quantity,amount_minor:unpriced_quantity?null:amount,unpriced_quantity};
 if(Object.entries(totals).some(([k,v])=>s.totals?.[k]!==v))throw Error('orders_totals_mismatch');
 return {market:s.market,complete:true,observed_at:s.observed_at,as_of:s.as_of,period:s.period,source:String(s.source??'').slice(0,150),price_basis:s.price_basis,includes_cancelled:true,rows,totals};
}
export function orderRange(period,today){
 const shift=(date,n)=>new Date(Date.parse(date+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
 if(period==='today')return {start:today,end:today};
 const end=shift(today,-1);return {start:shift(end,1-Number(period)),end};
}
export function selectOrders(s,range){
 const report=validateOrders(s);if(range.start<report.period.start||range.end>report.period.end)return null;
 const rows=new Map();let quantity=0,cancelled=0,amount=0,unpriced=0;
 for(const r of report.rows.filter(r=>range.start<=r.date&&r.date<=range.end)){
  const key=JSON.stringify([r.article,r.product_id,r.price_minor]);const row=rows.get(key)||{article:r.article,product_id:r.product_id,price_minor:r.price_minor,quantity:0,cancelled_quantity:0};row.quantity+=r.quantity;row.cancelled_quantity+=r.cancelled_quantity;rows.set(key,row);
  quantity+=r.quantity;cancelled+=r.cancelled_quantity;if(r.price_minor===null)unpriced+=r.quantity;else amount+=r.price_minor*r.quantity;
 }
 return {rows:[...rows.values()].sort((a,b)=>a.article.localeCompare(b.article,'ru')||(a.price_minor??-1)-(b.price_minor??-1)),quantity,cancelled_quantity:cancelled,amount_minor:unpriced?null:amount,unpriced_quantity:unpriced};
}
