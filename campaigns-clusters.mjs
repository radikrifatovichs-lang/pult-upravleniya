// Search-cluster contracts shared by the browser, API and Hermes. Bids use minor units.
const fail=code=>{throw Object.assign(new Error(code),{status:400,code});};
const int=(v,min=0,max=100000000)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const fields=(v,allowed)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))fail('unexpected_fields');};
export function clusterRows(c,nm){return c.products?.find(p=>p.nm_id===nm&&p.advertised!==false)?.clusters?.rows??[];}
export function clusterMetrics(rows,start,end){
 const selected=rows.filter(r=>(!start||r.date>=start)&&(!end||r.date<=end)),m={};
 for(const key of ['spend','views','clicks','carts','orders','revenue'])m[key]=selected.length&&selected.every(r=>finite(r[key]))?selected.reduce((v,r)=>v+r[key],0):null;
 const ratio=(a,b,k=1)=>finite(a)&&finite(b)&&b>0?a/b*k:null;
 m.cpc=ratio(m.spend,m.clicks);m.cpl=ratio(m.spend,m.carts);m.cpo=ratio(m.spend,m.orders);m.drr=ratio(m.spend,m.revenue,100);m.ctr=ratio(m.clicks,m.views,100);
 return m;
}
export function clusterScope(c,nm,query){
 if(c.currency!=='RUB'||c.payment!=='cpm'||![9,11].includes(c.status)||!c.capabilities?.clusterBid)fail('cluster_not_editable');
 const product=c.products?.find(p=>p.nm_id===nm&&p.advertised!==false);
 if(!product?.clusters?.active_known||!product.clusters.minus_known||!product.clusters.bids_known)fail('cluster_control_unknown');
 const q=clusterRows(c,nm).find(q=>q.query===query);
 if(!q||q.state!=='active'||typeof query!=='string'||!query.trim()||query.length>500)fail('cluster_not_active');
 const b=q.bid;
 if(!b||!int(b.value,1)||!int(b.min,1)||!int(b.max,b.min)||!int(b.step,1)||typeof b.explicit!=='boolean')fail('cluster_limits_unknown');
 return q;
}
export function validateClusterStrategy(c,s){
 if(s?.mode==='cluster_position')return validatePositionStrategy(c,s);
 fields(s,['mode','enabled','nm_id','query','metric','threshold','minViews','minClicks','minOrders','windowDays','intervalMinutes','minBid','maxBid','step','above','below','timezone','description']);
 if(s.enabled&&c.write_access?.ready===false)fail('write_access_not_ready');
 if(s.mode!=='cluster_bid'||typeof s.enabled!=='boolean'||s.timezone!=='Asia/Yekaterinburg'||!['cpc','cpl','cpo'].includes(s.metric)||!finite(s.threshold)||s.threshold<=0)fail('invalid_cluster_strategy');
 if(!int(s.minViews,100)||!int(s.minClicks,1)||!int(s.minOrders,s.metric==='cpo'?1:0)||![1,3,7,14,30].includes(s.windowDays)||![15,30,60,120,360,1440].includes(s.intervalMinutes))fail('invalid_cluster_evidence');
 if(s.description!==undefined&&(typeof s.description!=='string'||s.description.length>500))fail('invalid_description');
 const qs=s.query==='*'?clusterRows(c,s.nm_id).filter(q=>q.state==='active'):[clusterScope(c,s.nm_id,s.query)];
 if(!qs.length)fail('no_active_clusters');
 for(const q of qs){const b=clusterScope(c,s.nm_id,q.query).bid;if(!int(s.minBid,b.min,b.max)||!int(s.maxBid,s.minBid,b.max)||!int(s.step,1,b.max)||s.minBid%b.step||s.maxBid%b.step||s.step%b.step)fail('invalid_cluster_bounds');}
 if(!['decrease','hold'].includes(s.above)||!['increase','hold'].includes(s.below))fail('invalid_cluster_direction');
 return structuredClone(s);
}
export function validateClusterAction(c,a){
 if(a.kind==='cluster_bid'){
  if(c.write_access?.ready===false)fail('write_access_not_ready');
  fields(a,['kind','nm_id','query','value']);const b=clusterScope(c,a.nm_id,a.query).bid;
  if(!int(a.value,b.min,b.max)||a.value%b.step||a.value===b.value)fail('invalid_cluster_bid');
  return {...a,old:b.value,old_override:b.explicit?b.value:null,payment:'cpm'};
 }
 if(a.kind==='cluster_strategy'){
  fields(a,['kind','strategy']);return {kind:a.kind,strategy:validateClusterStrategy(c,a.strategy),old_revision:c.cluster_bidder?.revision??0};
 }
 if(a.kind==='cluster_disable'){
  fields(a,['kind']);if(c.cluster_bidder?.managed_by!=='pult')fail('cluster_bidder_not_connected');
  return {kind:a.kind,old_revision:c.cluster_bidder.revision};
 }
 fail('invalid_cluster_action');
}
export function evaluateClusterStrategy(c,s,start,end){
 validateClusterStrategy(c,s);if(!s.enabled||c.status!==9)return [];
 const out=[];
 for(const q of clusterRows(c,s.nm_id)){
  if(q.state!=='active'||s.query!=='*'&&q.query!==s.query)continue;
  const m=clusterMetrics(q.daily??[],start,end),b=clusterScope(c,s.nm_id,q.query).bid;
  if(!['views','clicks','orders'].every(k=>finite(m[k]))||m.views<s.minViews||m.clicks<s.minClicks||m.orders<s.minOrders||!finite(m[s.metric])||b.value<s.minBid||b.value>s.maxBid)continue;
  const direction=m[s.metric]>s.threshold?s.above:m[s.metric]<s.threshold?s.below:'hold';
  if(direction==='hold')continue;
  const value=Math.max(s.minBid,Math.min(s.maxBid,b.value+(direction==='increase'?s.step:-s.step)));
  if(value!==b.value)out.push(validateClusterAction(c,{kind:'cluster_bid',nm_id:s.nm_id,query:q.query,value}));
 }
 return out;
}
export function clusterControl(c){
 if(!c.cluster_config)return null;
 return {config:c.cluster_config,bidder:{revision:c.cluster_bidder?.revision??0},products:(c.products??[]).filter(p=>p.advertised!==false).map(p=>({nm_id:p.nm_id,rows:(p.clusters?.rows??[]).filter(q=>['active','minus'].includes(q.state)).map(q=>({query:q.query,state:q.state,bid:q.bid})).sort((a,b)=>a.query<b.query?-1:a.query>b.query?1:0)})).sort((a,b)=>a.nm_id-b.nm_id)};
}

export function validatePositionStrategy(c,s){
 fields(s,['mode','enabled','nm_id','query','targetPosition','maxBid','step','intervalMinutes','region','timezone']);
 if(s.enabled&&c.write_access?.ready===false)fail('write_access_not_ready');
 if(s.mode!=='cluster_position'||typeof s.enabled!=='boolean'||s.region!=='Москва'||s.timezone!=='Asia/Yekaterinburg'||!int(s.targetPosition,1,100)||![5,10,15,30,60].includes(s.intervalMinutes))fail('invalid_position_strategy');
 const b=clusterScope(c,s.nm_id,s.query).bid;
 if(s.query.length>200||!int(s.maxBid,b.min,b.max)||s.maxBid<b.value||!int(s.step,b.step,b.max)||s.maxBid%b.step||s.step%b.step)fail('invalid_position_bounds');
 return structuredClone(s);
}
export function evaluatePositionStrategy(c,s,observation,now=Date.now()){
 const b=clusterScope(c,s.nm_id,s.query).bid;if(b.value>s.maxBid||b.value<b.min)return null;validatePositionStrategy(c,s);
 if(!s.enabled||c.status!==9)return null;
 const o=observation,age=now-Date.parse(o?.observed_at);
 if(!o||o.source!=='visible_search'||o.query!==s.query||o.item!==s.nm_id||o.region!==s.region||o.profile!=='server Chrome :47 · RANAN'||!Number.isFinite(age)||age< -10000||age>120000||!int(o.sampleSize,1,500)||b.value>s.maxBid)return null;
 let direction=0;
 if(o.status==='found'&&int(o.rank,1,o.sampleSize))direction=o.rank>s.targetPosition?1:o.rank<s.targetPosition?-1:0;
 else if(o.status==='not_found'&&o.rank===null&&o.sampleSize>=s.targetPosition)direction=1;
 else return null;
 if(!direction)return null;
 const value=Math.max(b.min,Math.min(s.maxBid,b.value+direction*s.step));
 return value===b.value?null:validateClusterAction(c,{kind:'cluster_bid',nm_id:s.nm_id,query:s.query,value});
}
