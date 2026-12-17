import {validateLedger,ledgerSummary} from '../../../wb-operations-model.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
export function createHandler(env,request=fetch){return async req=>{
 const headers={'Cache-Control':'no-store',Vary:'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, apikey, Content-Type'};const out=(b,s=200)=>Response.json(b,{status:s,headers});
 try{
  const origin=req.headers.get('origin');if(origin&&origin!==ORIGIN)return out({error:'origin_denied'},403);if(req.method==='OPTIONS')return new Response(null,{status:204,headers});const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
  async function rest(path,method='GET',body){const r=await request(base+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});if(!r.ok){const t=await r.text();throw Error(t.includes('revision_conflict')?'revision_conflict':'ledger_unavailable');}const t=await r.text();return t?JSON.parse(t):null;}
  const worker=req.headers.get('x-worker-token');let actor;
  if(worker){if(origin||req.method!=='POST'||worker.length<32||worker.length>512)return out({error:'worker_denied'},403);const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(worker))))].map(x=>x.toString(16).padStart(2,'0')).join('');if(hash!==(await rest('pult_campaign_snapshot?id=eq.1&select=worker_token_hash'))[0]?.worker_token_hash)return out({error:'worker_denied'},403);actor='approved_2026_table_import';}
  else{const authorization=req.headers.get('authorization');if(!authorization?.startsWith('Bearer '))return out({error:'sign_in_required'},401);if(!env('PULT_OWNER_ID'))return out({error:'unconfigured'},503);const a=await request(base+'/auth/v1/user',{headers:{Authorization:authorization,apikey:env('PULT_SUPABASE_PUBLIC_KEY')??env('SUPABASE_ANON_KEY')},signal:AbortSignal.timeout(10000)});if(!a.ok)return out({error:a.status===401?'sign_in_required':'auth_unavailable'},a.status===401?401:503);if((await a.json()).id!==env('PULT_OWNER_ID'))return out({error:'account_denied'},403);actor=env('PULT_OWNER_ID');}
  const state=(await rest('pult_wb_operations_state?id=eq.1&select=*'))[0];if(!state)return out({error:'unconfigured'},503);
  if(req.method==='POST'){
   const raw=await req.text();if(raw.length>4000000)return out({error:'too_large'},413);const b=JSON.parse(raw);
   if(b.operation==='save'){
    if(worker&&state.revision!==0)return out({error:'initial_import_only'},409);try{validateLedger(b.operations);}catch{return out({error:'invalid_operations'},400);}
    if(!Number.isInteger(b.expected_revision)||!/^[-a-f0-9]{36}$/i.test(b.request_id??''))return out({error:'invalid_request'},400);
    const revision=await rest('rpc/pult_wb_operations_save','POST',{p_operations:b.operations,p_expected:b.expected_revision,p_actor:actor,p_request_id:b.request_id});return out({ok:true,revision});
   }
   if(worker&&b.operation==='activate'){
    if(state.revision!==1||state.active||b.import_year!==2026||typeof b.source_audit!=='object')return out({error:'activation_scope'},409);
    await rest('pult_wb_operations_state?id=eq.1','PATCH',{active:true,import_year:2026,source_audit:b.source_audit});return out({ok:true});
   }
   if(worker&&b.operation==='state')return out(state);
   return out({error:'operation_denied'},403);
  }
  if(req.method!=='GET')return out({error:'method_not_allowed'},405);
  const url=new URL(req.url),year=url.searchParams.get('year')??String(state.import_year);if(!/^20\d\d$/.test(year))return out({error:'invalid_year'},400);
  const revision=url.searchParams.get('revision');const version=revision&&/^\d+$/.test(revision)?(await rest('pult_wb_operations_history?revision=eq.'+revision+'&select=revision,operations,changed_at'))[0]:null;
  const pending=url.searchParams.get('request_id');const receipt=pending&&/^[-a-f0-9]{36}$/i.test(pending)?(await rest('pult_wb_operations_history?request_id=eq.'+pending+'&select=request_id,revision'))[0]:null;
  const history=await rest('pult_wb_operations_history?select=revision,actor,changed_at&order=revision.desc&limit=100');return out({...state,summary:ledgerSummary(state,year),history,version,receipt});
 }catch(e){return out({error:e.message==='revision_conflict'?'revision_conflict':'operations_unavailable'},e.message==='revision_conflict'?409:503);}
};}
