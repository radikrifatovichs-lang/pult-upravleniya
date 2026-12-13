import {validateAction,clusterControl} from '../../../campaigns-model.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
const UUID=/^[a-f0-9-]{36}$/i,HASH=/^[a-f0-9]{64}$/;
const fail=(status,code)=>{throw Object.assign(new Error(code),{status,code});};
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));return value;}
export async function hash(value){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(canonical(value))));return [...new Uint8Array(h)].map(n=>n.toString(16).padStart(2,'0')).join('');}
export const controlHash=c=>{const clusters=clusterControl(c);return hash({id:c.id,status:c.status,payment:c.payment,currency:c.currency,placements:[...(c.placements??[])].sort(),bids:[...(c.bids??[])].sort((a,b)=>a.nm_id-b.nm_id||(a.placement<b.placement?-1:a.placement>b.placement?1:0)),capabilities:c.capabilities,bidder:{revision:c.bidder?.revision??0,managed_by:c.bidder?.managed_by??null},...(clusters?{clusters}:{})});};
function fresh(s){const age=Date.now()-Date.parse(s?.observed_at);return Number.isFinite(age)&&age>=-60000&&age<900000;}
export function createRestStore(env,request=fetch){
 const key=env('SUPABASE_SERVICE_ROLE_KEY');
 async function rest(path,method='GET',body){const r=await request(env('SUPABASE_URL')+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});if(!r.ok)fail(r.status===409||r.status===400?409:503,'state_conflict');return r.json();}
 return {
  getSnapshot:async()=>{const payload=(await rest('pult_campaign_snapshot?id=eq.1&select=payload'))[0]?.payload;return Array.isArray(payload?.items)?payload:null;},
  workerHash:async()=>(await rest('pult_campaign_snapshot?id=eq.1&select=worker_token_hash'))[0]?.worker_token_hash??null,
  listCommands:()=>rest('pult_campaign_commands?order=created_at.desc&limit=200'),
  preview:async c=>(await rest('pult_campaign_commands','POST',c))[0],
  confirm:(id,content_hash)=>rest('rpc/pult_campaign_confirm','POST',{p_id:id,p_hash:content_hash}),
  publish:s=>rest('rpc/pult_campaign_publish','POST',{p_payload:s}),
  work:()=>rest('rpc/pult_campaign_work','POST',{}),
  claim:(id,claim_id)=>rest('rpc/pult_campaign_claim','POST',{p_id:id,p_claim:claim_id}),
  finish:(id,claim_id,status,result)=>rest('rpc/pult_campaign_finish','POST',{p_id:id,p_claim:claim_id,p_status:status,p_result:result})
 };
}
export function createHandler(env,request=fetch,suppliedStore){return async req=>{
 const headers={'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, apikey, Content-Type'};
 const json=(data,status=200)=>Response.json(data,{status,headers});
 try{
  const origin=req.headers.get('origin');if(origin&&origin!==ORIGIN)fail(403,'origin_denied');
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(!['GET','POST'].includes(req.method))fail(405,'method_not_allowed');
  const store=suppliedStore??createRestStore(env,request);
  const workerToken=req.headers.get('x-worker-token');let worker=false;
  if(workerToken){if(origin||workerToken.length<32||workerToken.length>512)fail(403,'worker_denied');const configured=env('PULT_CAMPAIGNS_WORKER_TOKEN');const expected=configured?await hash(configured):await store.workerHash();if(!HASH.test(expected??'')||await hash(workerToken)!==expected)fail(403,'worker_denied');worker=true;}
  else {const auth=req.headers.get('authorization');if(!auth?.startsWith('Bearer '))fail(401,'sign_in_required');if(!env('PULT_OWNER_ID'))fail(503,'unconfigured');const r=await request(env('SUPABASE_URL')+'/auth/v1/user',{headers:{Authorization:auth,apikey:env('PULT_SUPABASE_PUBLIC_KEY')??env('SUPABASE_ANON_KEY')},signal:AbortSignal.timeout(10000)});if([401,403].includes(r.status))fail(401,'sign_in_required');if(!r.ok)fail(503,'auth_unavailable');if((await r.json()).id!==env('PULT_OWNER_ID'))fail(403,'account_denied');}
  if(req.method==='GET'){
   if(worker)return json({commands:await store.work()});
   if(new URL(req.url).searchParams.get('session')==='1')return json({owner:true});
   const snapshot=await store.getSnapshot();if(!snapshot)fail(503,'no_snapshot');
   return json({snapshot,commands:(await store.listCommands()).map(({claim_id,...c})=>c),stale:!fresh(snapshot)});
  }
  const raw=await req.text();if(raw.length>8_000_000)fail(413,'too_large');let b;try{b=JSON.parse(raw);}catch{fail(400,'invalid_json');}
  if(worker){
   if(b.operation==='publish'){
    const s=b.snapshot;if(!s||!fresh(s)||!Array.isArray(s.items)||s.items.length>5000||!s.period?.start||!s.period?.end)fail(400,'invalid_snapshot');
    const ids=new Set();for(const c of s.items){if(!Number.isSafeInteger(c.id)||c.id<=0||ids.has(c.id)||!Array.isArray(c.products)||!Array.isArray(c.bids))fail(400,'invalid_campaign');ids.add(c.id);c.control_hash=await controlHash(c);}
    return json({snapshot:await store.publish(s)});
   }
   if(!UUID.test(b.id)||!UUID.test(b.claim_id))fail(400,'invalid_id');
   if(b.operation==='claim')return json({command:await store.claim(b.id,b.claim_id)});
   if(b.operation==='finish'&&['completed','failed','needs_review'].includes(b.status)&&typeof b.result==='string'&&b.result.trim()&&b.result.length<=8000)return json({command:await store.finish(b.id,b.claim_id,b.status,b.result)});
   fail(400,'invalid_worker_operation');
  }
  if(b.operation==='confirm'){
   if(!UUID.test(b.id)||!HASH.test(b.content_hash))fail(400,'invalid_version');
   return json({command:await store.confirm(b.id,b.content_hash)});
  }
  if(b.operation!=='preview')fail(400,'invalid_operation');
  const snapshot=await store.getSnapshot();if(!fresh(snapshot))fail(409,'stale_snapshot');
  const campaign=snapshot.items.find(c=>c.id===b.campaign_id);if(!campaign)fail(409,'campaign_changed');
  if(campaign.bidder?.managed_by&&campaign.bidder.managed_by!=='pult'&&!['bid','cluster_bid'].includes(b.action?.kind)&&!(campaign.bidder.managed_by==='wb-phrase-watch'&&['cluster_strategy','cluster_disable'].includes(b.action?.kind)))fail(409,'external_bidder');
  const needsWrite=['bid','cluster_bid'].includes(b.action?.kind)||(b.action?.kind==='cluster_strategy'&&b.action.strategy?.enabled)||(b.action?.kind==='strategy'&&b.action.strategy?.mode==='bid'&&b.action.strategy.enabled);
  if(needsWrite&&campaign.write_access?.ready!==true)fail(409,'write_access_not_ready');
  const action=validateAction(campaign,b.action),created_at=new Date().toISOString();
  const command={id:crypto.randomUUID(),campaign_id:campaign.id,campaign_name:campaign.name,expected_control_hash:await controlHash(campaign),action,status:'preview',created_at,expires_at:new Date(Date.now()+600000).toISOString()};
  command.content_hash=await hash({campaign_id:command.campaign_id,expected_control_hash:command.expected_control_hash,action,expires_at:command.expires_at});
  return json({command:await store.preview(command)});
 }catch(e){return json({error:e.code??'unavailable'},e.status??503);}
};}
