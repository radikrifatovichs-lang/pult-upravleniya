// Shared contracts. Monetary bid values are integer minor units, metric amounts RUB.
import {validateClusterAction} from './campaigns-clusters.mjs';
export {clusterRows,clusterMetrics,clusterScope,validatePositionStrategy,evaluatePositionStrategy,validateClusterStrategy,evaluateClusterStrategy,clusterControl} from './campaigns-clusters.mjs';
export const validNumber=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const sum=(rows,key)=>rows.length&&rows.every(r=>validNumber(r[key]))?rows.reduce((a,r)=>a+r[key],0):null;
const ratio=(a,b,k=1)=>validNumber(a)&&validNumber(b)&&b>0?a/b*k:null;
export function metrics(rows,buyouts=null){
 const direct=rows.filter(r=>r.conversion==='direct');
 const m={spend:sum(direct,'spend'),views:sum(direct,'views'),clicks:sum(direct,'clicks'),carts:sum(rows,'carts'),orders:sum(rows,'orders'),revenue:sum(rows,'revenue')};
 m.ctr=ratio(m.clicks,m.views,100);m.cpc=ratio(m.spend,m.clicks);m.cpl=ratio(m.spend,m.carts);m.cpo=ratio(m.spend,m.orders);m.drr=ratio(m.spend,m.revenue,100);
 m.buyout=buyouts?.mature===true&&buyouts.source&&buyouts.start&&buyouts.end&&validNumber(buyouts.redeemed)&&validNumber(buyouts.settled)&&buyouts.redeemed<=buyouts.settled?ratio(buyouts.redeemed,buyouts.settled,100):null;
 m.saleCost=ratio(m.cpo,m.buyout,100);return m;
}
// Display-only WB campaign attribution. Do not use global CPO in an item's profit model.
export function attributionMetrics(rows){
 const m=metrics(rows),types=['direct','multicard','associated'];
 for(const type of types){const part=rows.filter(r=>r.conversion===type);m[type+'Orders']=rows.length?(part.length?sum(part,'orders'):0):null;m[type+'Revenue']=rows.length?(part.length?sum(part,'revenue'):0):null;}
 m.directCpo=ratio(m.spend,m.directOrders);m.directDrr=ratio(m.spend,m.directRevenue,100);
 return m;
}
export function combinedMetrics(products){
 const rows=products.map(p=>p.metrics),m={};
 for(const k of ['spend','views','clicks','carts','orders','revenue'])m[k]=sum(rows,k);
 for(const [k,d,f] of [['cpc','clicks',1],['cpl','carts',1],['cpo','orders',1],['drr','revenue',100]])m[k]=ratio(m.spend,m[d],f);
 m.ctr=ratio(m.clicks,m.views,100);
 const covered=rows.length&&rows.every(r=>validNumber(r.orders)&&(r.orders===0||validNumber(r.buyout)));
 const predicted=covered?rows.reduce((a,r)=>a+r.orders*(r.buyout??0)/100,0):null;
 m.buyout=rows.length===1?rows[0].buyout??null:ratio(predicted,m.orders,100);m.saleCost=ratio(m.spend,predicted);return m;
}
function fail(code){throw Object.assign(new Error(code),{status:400,code});}
const integer=(x,min=0,max=100000000)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
function keys(value,allowed){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))fail('unexpected_fields');}
export function validateStrategy(c,s){
 keys(s,['mode','enabled','nm_id','placement','metric','threshold','minViews','minClicks','minOrders','windowDays','intervalMinutes','minBid','maxBid','step','above','below','timezone']);
 if(!['observe','bid','minus'].includes(s.mode)||typeof s.enabled!=='boolean'||s.timezone!=='Asia/Yekaterinburg')fail('invalid_strategy');
 if(![1,3,7,14,30].includes(s.windowDays)||![15,30,60,120,360,1440].includes(s.intervalMinutes))fail('invalid_schedule');
 if(!integer(s.minViews,1)||!integer(s.minClicks,1)||!integer(s.minOrders,1)||!['cpc','cpl','cpo','drr'].includes(s.metric)||!validNumber(s.threshold)||s.threshold===0)fail('invalid_evidence');
 if(!c.bids?.some(b=>b.nm_id===s.nm_id&&b.placement===s.placement))fail('unknown_scope');
 if(s.mode==='minus'&&!c.capabilities?.minus)fail('minus_not_supported');
 if(s.mode==='bid'){
  if(s.enabled&&c.write_access?.ready===false)fail('write_access_not_ready');
  const b=c.bids.find(b=>b.nm_id===s.nm_id&&b.placement===s.placement);
  if(!c.capabilities?.bid||!integer(b.min,1)||!integer(b.step,1)||!integer(s.minBid,b.min)||!integer(s.maxBid,s.minBid)||!integer(s.step,1)||s.minBid%b.step||s.maxBid%b.step||s.step%b.step)fail('invalid_bid_bounds');
  if(!['decrease','hold'].includes(s.above)||!['increase','hold'].includes(s.below))fail('invalid_bid_action');
 }
 // The first executor deliberately supports only observation and bounded item bids.
 if(s.mode==='minus')fail('use_existing_phrase_executor');
 return structuredClone(s);
}
export function validateAction(c,a){
 if(['cluster_bid','cluster_strategy','cluster_disable'].includes(a?.kind))return validateClusterAction(c,a);
 if(c.currency!=='RUB'||![4,9,11].includes(c.status))fail('campaign_not_editable');
 if(a?.kind==='bid'){
  if(c.write_access?.ready===false)fail('write_access_not_ready');
  keys(a,['kind','nm_id','placement','value']);
  const b=c.bids?.find(b=>b.nm_id===a.nm_id&&b.placement===a.placement);
  if(!c.capabilities?.bid||!b||!integer(b.value,1)||!integer(b.min,1)||!integer(b.step,1)||!integer(a.value,b.min)||a.value%b.step||a.value===b.value)fail('invalid_bid');
  return {...a,old:b.value,payment:c.payment};
 }
 if(a?.kind==='strategy'){
  keys(a,['kind','strategy']);return {kind:'strategy',strategy:validateStrategy(c,a.strategy),old_revision:c.bidder?.revision??0};
 }
 if(a?.kind==='disable'){
  keys(a,['kind']);if(c.bidder?.managed_by!=='pult')fail('external_bidder');
  return {kind:'disable',old_revision:c.bidder.revision};
 }
 fail('invalid_action');
}
export function evaluateStrategy(c,s,m){
 validateStrategy(c,s);
 if(!s.enabled||s.mode!=='bid'||!['views','clicks','orders'].every(k=>validNumber(m[k]))||m.views<s.minViews||m.clicks<s.minClicks||m.orders<s.minOrders||!validNumber(m[s.metric]))return null;
 const b=c.bids.find(b=>b.nm_id===s.nm_id&&b.placement===s.placement);
 if(b.value<s.minBid||b.value>s.maxBid)return null;
 const direction=m[s.metric]>s.threshold?s.above:m[s.metric]<s.threshold?s.below:'hold';
 if(direction==='hold')return null;
 const value=Math.max(s.minBid,Math.min(s.maxBid,b.value+(direction==='increase'?s.step:-s.step)));
 if(value===b.value)return null;
 return validateAction(c,{kind:'bid',nm_id:s.nm_id,placement:s.placement,value});
}
