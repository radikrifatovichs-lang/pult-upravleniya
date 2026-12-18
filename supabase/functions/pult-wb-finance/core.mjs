import {validateWBOrderSource} from '../../../wb-order-forecast.mjs';
import {withLedger,ledgerSummary} from '../../../wb-operations-model.mjs';
import {validateParams,calculateWB,compareWB} from '../../../wb-finance-model.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
export function createHandler(env,request=fetch){return async req=>{
 const headers={'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, apikey, Content-Type'};
 const out=(b,s=200)=>Response.json(b,{status:s,headers});
 try{
  const origin=req.headers.get('origin');if(origin&&origin!==ORIGIN)return out({error:'origin_denied'},403);if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
  async function rest(path,method='GET',body){const r=await request(base+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});if(!r.ok){const text=await r.text();throw Error(text.includes('revision_conflict')?'revision_conflict':'finance_state_unavailable');}const t=await r.text();return t?JSON.parse(t):null;}
  const worker=req.headers.get('x-worker-token');let actor;
  if(worker){
   if(origin||req.method!=='POST'||worker.length<32||worker.length>512)return out({error:'worker_denied'},403);
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(worker))))].map(x=>x.toString(16).padStart(2,'0')).join('');
   if(hash!==(await rest('pult_campaign_snapshot?id=eq.1&select=worker_token_hash'))[0]?.worker_token_hash)return out({error:'worker_denied'},403);actor='initial_table_import';
  }else{
   const authorization=req.headers.get('authorization');if(!authorization?.startsWith('Bearer '))return out({error:'sign_in_required'},401);
   const owner=env('PULT_OWNER_ID');if(!owner)return out({error:'unconfigured'},503);
   const r=await request(base+'/auth/v1/user',{headers:{Authorization:authorization,apikey:env('PULT_SUPABASE_PUBLIC_KEY')??env('SUPABASE_ANON_KEY')},signal:AbortSignal.timeout(10000)});
   if(!r.ok)return out({error:r.status===401?'sign_in_required':'auth_unavailable'},r.status===401?401:503);if((await r.json()).id!==owner)return out({error:'account_denied'},403);actor=owner;
  }
  const state=(await rest('pult_wb_finance_state?id=eq.1&select=*'))[0];if(!state)return out({error:'unconfigured'},503);
  const ledger=(await rest('pult_wb_operations_state?id=eq.1&select=*'))[0]??null;
  const calculationParams=withLedger(state.parameters,ledger);
  if(req.method==='POST'){
   const raw=await req.text();if(raw.length>4000000)return out({error:'too_large'},413);const b=JSON.parse(raw);
   if(b.operation==='parameters_save'){
    if(worker&&state.revision!==0)return out({error:'initial_import_only'},409);
    if(ledger?.active&&JSON.stringify(b.parameters?.settings?.filter(x=>x.key==='monthly_operations'))!==JSON.stringify(state.parameters.settings.filter(x=>x.key==='monthly_operations')))return out({error:'operations_from_ledger'},409);
    let p;try{p=validateParams(b.parameters);}catch{return out({error:'invalid_parameters'},400);}
    if(!Number.isSafeInteger(b.expected_revision)||!/^[-0-9a-f]{36}$/i.test(b.request_id??''))return out({error:'invalid_request'},400);
    const revision=await rest('rpc/pult_wb_parameters_save','POST',{p_parameters:p,p_expected:b.expected_revision,p_actor:actor,p_request_id:b.request_id});return out({ok:true,revision});
   }
   if(worker&&b.operation==='order_source_publish'){
    try{validateWBOrderSource(b.source);}catch{return out({error:'invalid_forecast_source'},400);}
    if(Math.abs(Date.now()-Date.parse(b.source.observed_at))>26*3600000||!state.inputs)return out({error:'stale_forecast_source'},400);
    const prior=state.inputs.order_forecast_source??state.inputs.comparison?.order_forecast_source;
    if(prior?.observed_at>b.source.observed_at)return out({error:'older_forecast_source'},409);
    const changed=await rest('pult_wb_finance_state?id=eq.1&inputs->>observed_at=eq.'+encodeURIComponent(state.inputs.observed_at),'PATCH',{inputs:{...state.inputs,order_forecast_source:b.source}});
    return changed?.length?out({ok:true,observed_at:b.source.observed_at}):out({error:'inputs_changed_no_write'},409);
   }
   if(worker&&b.operation==='inputs_publish'){
    if(!b.inputs||b.inputs.timezone!=='Asia/Yekaterinburg'||!Number.isFinite(Date.parse(b.inputs.observed_at))||Math.abs(Date.now()-Date.parse(b.inputs.observed_at))>600000)return out({error:'stale_inputs'},400);
    const priorSource=state.inputs?.order_forecast_source??state.inputs?.comparison?.order_forecast_source;
    if(priorSource&&(!b.inputs.order_forecast_source||priorSource.observed_at>b.inputs.order_forecast_source.observed_at))b.inputs.order_forecast_source=priorSource;
    if(b.inputs.order_forecast_source){try{validateWBOrderSource(b.inputs.order_forecast_source);}catch{return out({error:'invalid_forecast_source'},400);}}
    try{calculateWB(calculationParams,b.inputs,null);}catch{return out({error:'invalid_inputs'},400);}
    if(state.inputs&&state.inputs.observed_at>b.inputs.observed_at)return out({error:'older_inputs'},409);
    await rest('pult_wb_finance_state?id=eq.1','PATCH',{inputs:b.inputs});return out({ok:true,observed_at:b.inputs.observed_at});
   }
   if(worker&&b.operation==='report'){const ad=(await rest('pult_order_snapshot?market=eq.wb&select=payload'))[0]?.payload?.advertising;return out({calculation:state.inputs?calculateWB(calculationParams,state.inputs,ad):null});}
   if(worker&&b.operation==='state')return out({revision:state.revision,parameters:state.parameters,inputs:state.inputs});
   return out({error:'operation_denied'},403);
  }
  if(req.method!=='GET')return out({error:'method_not_allowed'},405);
  const ad=(await rest('pult_order_snapshot?market=eq.wb&select=payload'))[0]?.payload?.advertising;
  const calculation=state.inputs?calculateWB(calculationParams,state.inputs,ad):null;
  const history=await rest('pult_wb_parameter_history?select=revision,actor,changed_at&order=revision.desc&limit=100');
  const revision=new URL(req.url).searchParams.get('revision');
  const version=revision&&/^\d+$/.test(revision)?(await rest('pult_wb_parameter_history?revision=eq.'+revision+'&select=parameters,revision,changed_at'))[0]:null;
  return out({revision:state.revision,parameters:state.parameters,order_forecast_source:state.inputs?.order_forecast_source??state.inputs?.comparison?.order_forecast_source??null,operations_ledger:ledger?.active?ledgerSummary(ledger,ledger.import_year):null,history,version,calculation,comparison:calculation?compareWB(calculation,state.inputs.comparison):[],comparison_observed_at:state.inputs?.comparison?.observed_at??null});
 }catch(e){return out({error:e.message==='revision_conflict'?'revision_conflict':'wb_finance_unavailable'},e.message==='revision_conflict'?409:503);}
};}
