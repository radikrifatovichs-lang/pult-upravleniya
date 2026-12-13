import {ozonOwnerAction,ozonWorkerAction,ozonHash} from './actions.mjs';
import {readFinance} from './finance.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
const FINANCE_REFRESH_INTERVAL_MS=24*60*60*1000;
async function digest(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))].map(x=>x.toString(16).padStart(2,'0')).join('');}
export function createHandler(env,request=fetch){return async req=>{
 const headers={'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, apikey, Content-Type'};
 const out=(v,s=200)=>Response.json(v,{status:s,headers});
 try{
  const origin=req.headers.get('origin');if(origin&&origin!==ORIGIN)return out({error:'origin_denied'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
  async function rest(path,method='GET',body){const r=await request(base+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=representation'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});if(!r.ok)throw Object.assign(new Error('state_unavailable'),{status:r.status===409||r.status===400?409:503,code:'state_conflict'});const text=await r.text();return text?JSON.parse(text):null;}
  const worker=req.headers.get('x-worker-token');
  if(worker){
   if(origin||req.method!=='POST'||worker.length<32||worker.length>512)return out({error:'denied'},403);
   const expected=(await rest('pult_campaign_snapshot?id=eq.1&select=worker_token_hash'))[0]?.worker_token_hash;
   if(!expected||await digest(worker)!==expected)return out({error:'denied'},403);
   const raw=await req.text();if(raw.length>4000000)return out({error:'too_large'},413);
   const data=JSON.parse(raw);
   if(data.operation?.startsWith('ozon_'))return out(await ozonWorkerAction(data,rest));
   if(data.operation==='stock_scope'){const payload=(await rest('pult_campaign_snapshot?id=eq.1&select=payload'))[0]?.payload;return out({observed_at:payload?.observed_at,campaigns:(payload?.items??[]).filter(c=>[9,11].includes(c.status)).map(c=>({id:c.id,name:c.name,products:c.products.filter(p=>p.advertised!==false).map(p=>({nm_id:p.nm_id}))}))});}
   if(!['wb','ozon'].includes(data.market)||!Array.isArray(data.snapshot?.controls)||data.snapshot.controls.length>100)return out({error:'invalid_snapshot'},400);
   const s=data.snapshot;
   if(Math.abs(Date.now()-Date.parse(s.observed_at))>300000||!Number.isFinite(Date.parse(s.observed_at)))return out({error:'stale_snapshot'},400);
   const previous=(await rest('pult_market_snapshot?market=eq.'+data.market+'&select=payload'))[0]?.payload;
   if(previous&&Date.parse(previous.observed_at)>=Date.parse(s.observed_at))return out({error:'snapshot_moved'},409);
   if(data.market==='wb'){
    const catalog=(await rest('pult_campaign_snapshot?id=eq.1&select=payload'))[0]?.payload?.items??[];
    for(const task of s.controls){
     if(['64554f1e7c02','6ccc0c75c9ff'].includes(task.id))task.campaign_ids=catalog.filter(c=>c.status===9).map(c=>String(c.id));
     task.campaign_names=catalog.filter(c=>(task.campaign_ids??[]).includes(String(c.id))).map(c=>c.name+' · '+c.id);
    }
   }
   if(data.market==='ozon'){
    if(!Array.isArray(s.campaigns)||s.campaigns.length>5000)return out({error:'invalid_campaigns'},400);
    for(const c of s.campaigns)c.control_hash=await ozonHash(c);
    // Preserve the previous good financial copy when Google is unavailable.
    s.finance=previous?.finance??null;
    if(data.finance_import && Array.isArray(data.finance_import.daily) && data.finance_import.source==='РР_WBOY_OZON-3.5' && Math.abs(Date.now()-Date.parse(data.finance_import.observed_at))<300000)s.finance=data.finance_import;s.finance_error=previous?.finance_error??null;
    if(data.refresh_finance===true||!s.finance||Date.now()-Date.parse(s.finance.observed_at)>FINANCE_REFRESH_INTERVAL_MS){try{s.finance=await readFinance(env,request);s.finance_error=null;}catch(e){s.finance_error=/^sheet_http_\d+$/.test(e.message)?e.message:'finance_unavailable';}}
   }
   if(s.selfcheck&&data.market==='ozon'){s.selfcheck.checks.finance=!!s.finance&&!s.finance_error;s.selfcheck.passed=Object.values(s.selfcheck.checks).every(x=>x===true);if(!s.selfcheck.checks.finance)s.selfcheck.issues.push('Автоматическое чтение финансов Ozon недоступно');}
   await rest('rpc/pult_market_write','POST',{p_market:data.market,p_payload:s});
   return out({ok:true,market:data.market,finance_ready:!!s.finance,finance_error:s.finance_error??null,campaign_count:s.campaigns?.length??0,finance_reader:JSON.parse(env('GOOGLE_SERVICE_ACCOUNT_JSON')??'{}').client_email??null});
  }
  if(!['GET','POST'].includes(req.method))return out({error:'method_not_allowed'},405);
  const auth=req.headers.get('authorization');if(!auth?.startsWith('Bearer '))return out({error:'sign_in_required'},401);
  if(!env('PULT_OWNER_ID'))return out({error:'unconfigured'},503);
  const r=await request(base+'/auth/v1/user',{headers:{Authorization:auth,apikey:env('SUPABASE_ANON_KEY')},signal:AbortSignal.timeout(10000)});
  if([401,403].includes(r.status))return out({error:'sign_in_required'},401);if(!r.ok)return out({error:'auth_unavailable'},503);
  if((await r.json()).id!==env('PULT_OWNER_ID'))return out({error:'account_denied'},403);
  if(req.method==='POST'){const raw=await req.text();if(raw.length>100000)return out({error:'too_large'},413);let b;try{b=JSON.parse(raw);}catch{return out({error:'invalid_json'},400);}return out(await ozonOwnerAction(b,rest));}
  const market=new URL(req.url).searchParams.get('market');if(!['wb','ozon'].includes(market))return out({error:'invalid_market'},400);
  const snapshot=(await rest('pult_market_snapshot?market=eq.'+market+'&select=payload'))[0]?.payload??null;
  const commands=market==='ozon'?(await rest('pult_ozon_commands?order=created_at.desc&limit=50')).map(({claim_id,...c})=>c):[];return out({market,snapshot,commands});
 }catch(e){return out({error:e.code??'service_unavailable'},e.status??503);}
};}
