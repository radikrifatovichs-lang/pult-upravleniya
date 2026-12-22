import {publishReserve,getReserve} from './reserve.mjs';
import {ALL_REPORTS as REPORTS,validateReport,compareReports} from '../../../finance-reports-model.mjs';
import {captureRnpInputs} from './rnp-source.mjs';
import {captureOzonReport} from './ozon-source.mjs';
import {validateFacts} from '../../../wb-financial-facts.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
export function createHandler(env,request=fetch){return async req=>{
 const headers={'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,apikey,Content-Type'};
 const out=(b,s=200)=>Response.json(b,{status:s,headers});
 try{
  const origin=req.headers.get('origin');if(origin&&origin!==ORIGIN)return out({error:'origin_denied'},403);if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
  async function rest(path,method='GET',body){const r=await request(base+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(25000)});if(!r.ok){const text=await r.text();throw Error(text.includes('revision_conflict')?'revision_conflict':text.includes('request_conflict')?'request_conflict':'reports_unavailable');}const t=await r.text();return t?JSON.parse(t):null;}
  const worker=req.headers.get('x-worker-token');let actor;
  if(worker){
   if(origin||req.method!=='POST'||worker.length<32||worker.length>512)return out({error:'worker_denied'},403);
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(worker))))].map(x=>x.toString(16).padStart(2,'0')).join('');
   if(hash!==(await rest('pult_campaign_snapshot?id=eq.1&select=worker_token_hash'))[0]?.worker_token_hash)return out({error:'worker_denied'},403);actor='approved_initial_import';
  }else{
   const authorization=req.headers.get('authorization');if(!authorization?.startsWith('Bearer '))return out({error:'sign_in_required'},401);
   const owner=env('PULT_OWNER_ID');if(!owner)return out({error:'unconfigured'},503);
   const r=await request(base+'/auth/v1/user',{headers:{Authorization:authorization,apikey:env('PULT_SUPABASE_PUBLIC_KEY')??env('SUPABASE_ANON_KEY')},signal:AbortSignal.timeout(10000)});
   if(!r.ok)return out({error:r.status===401?'sign_in_required':'auth_unavailable'},r.status===401?401:503);if((await r.json()).id!==owner)return out({error:'account_denied'},403);actor=owner;
  }
  const u=new URL(req.url),id=u.searchParams.get('report');
  if(id&&!REPORTS.some(([key])=>key===id))return out({error:'invalid_report'},400);
  if(req.method==='POST'){
   const text=await req.text();if(text.length>16000000)return out({error:'too_large'},413);const b=JSON.parse(text);
   if(worker&&b.operation==='ozon_sheet_v21_status')return out({observed_at:(await rest('pult_ozon_sheet_v21?id=eq.1&select=payload'))[0]?.payload?.observed_at??null});
   if(worker&&b.operation==='ozon_sheet_v21')return await publishReserve(b.reserve,rest,out,true);
   if(worker&&b.operation==='ozon_reserve_v2_status')return out({observed_at:(await rest('pult_ozon_reserve_v2?id=eq.1&select=payload'))[0]?.payload?.observed_at??null});
   if(worker&&b.operation==='ozon_reserve_v2')return await publishReserve(b.reserve,rest,out);
   if(worker&&b.operation==='rnp_capture')return out({inputs:await captureRnpInputs(b.market,env,request)});
   if(worker&&b.operation==='ozon_capture_report')return out({report:await captureOzonReport(b.id,env,request)});
   if(worker&&b.operation==='initial_import'){
    let p;try{p=validateReport(b.report);}catch{return out({error:'invalid_report'},400);}
    const existing=(await rest('pult_finance_reports?id=eq.'+p.id+'&select=id,source_audit'))[0];
    if(existing)return out({ok:false,error:'initial_import_exists',source_audit:existing.source_audit},409);
    if(!/^[a-f0-9]{64}$/.test(b.sha256??'')||!/^[-0-9a-f]{36}$/i.test(b.request_id??''))return out({error:'invalid_import'},400);
    await rest('rpc/pult_finance_report_import','POST',{p_id:p.id,p_title:p.title,p_payload:p,p_source:{sha256:b.sha256,observed_at:p.observed_at,book:p.book,source_sheet_id:p.source_sheet_id},p_request_id:b.request_id});return out({ok:true,id:p.id,revision:1});
   }
   if(worker&&b.operation==='state')return out({reports:await rest('pult_finance_reports?select=*')});
   if(worker&&b.operation==='facts_state')return out({facts:(await rest('pult_wb_financial_facts?id=eq.1&select=payload'))[0]?.payload??null});
   if(worker&&b.operation==='report'){
    if(!REPORTS.some(([id])=>id===b.id))return out({error:'invalid_report'},400);
    const state=(await rest('pult_finance_reports?id=eq.'+b.id+'&select=*'))[0];if(!state)return out({error:'not_imported'},409);
    return out({report:state.source_payload??state.payload,mode:'google_table_mirror',readonly:true,native_finance:[],revision:state.revision,comparison:state.comparison,source_audit:state.source_audit});
   }
   if(worker&&b.operation==='facts_publish'){
    try{validateFacts(b.facts);}catch{return out({error:'invalid_facts'},400);}
    if(Math.abs(Date.now()-Date.parse(b.facts.observed_at))>26*3600000)return out({error:'stale_facts'},400);
    const old=(await rest('pult_wb_financial_facts?id=eq.1&select=payload'))[0]?.payload;
    if(old&&old.observed_at>b.facts.observed_at)return out({error:'older_facts'},409);
    if(old)await rest('pult_wb_financial_facts?id=eq.1','PATCH',{payload:b.facts,updated_at:new Date().toISOString()});else await rest('pult_wb_financial_facts','POST',{id:1,payload:b.facts});return out({ok:true,observed_at:b.facts.observed_at});
   }
   if(worker&&b.operation==='reconcile'){
    let source;try{source=validateReport(b.report);}catch{return out({error:'invalid_report'},400);}
    const state=(await rest('pult_finance_reports?id=eq.'+source.id+'&select=*'))[0];if(!state)return out({error:'not_imported'},409);
    if(!/^[a-f0-9]{64}$/.test(b.report_sha256??''))return out({error:'missing_source_hash'},400);
    const comparison=compareReports(source,source);comparison.source_sha256=b.report_sha256;comparison.report_revision=state.revision;comparison.mode='google_table_mirror';
    const formula_changes=Object.keys(source.cells).filter(a=>(source.cells[a]?.formula??'')!==((state.source_payload??state.payload).cells[a]?.formula??''));comparison.formula_changes=formula_changes;
    await rest('pult_finance_reports?id=eq.'+source.id,'PATCH',{comparison,source_payload:source,source_audit:{...state.source_audit,sha256:b.report_sha256,observed_at:source.observed_at,mode:'google_table_mirror'}});return out({ok:true,comparison});
   }
   if(!worker&&['supplier_edit','supplier_add'].includes(b.operation))return out({error:'mirror_read_only'},403);
   return out({error:'operation_denied'},403);
  }
  if(req.method!=='GET')return out({error:'method_not_allowed'},405);
  if(!worker&&u.searchParams.size===1&&u.searchParams.get('reserve')==='ozon_sheet_v21')return await getReserve(rest,out,true);
  if(!worker&&u.searchParams.size===1&&u.searchParams.get('reserve')==='ozon')return await getReserve(rest,out);
  if(u.searchParams.has('request_id')){
   const rid=u.searchParams.get('request_id');if(!/^[-0-9a-f]{36}$/i.test(rid))return out({error:'invalid_request'},400);
   return out({receipt:(await rest('pult_finance_report_history?request_id=eq.'+rid+'&select=report_id,revision,changed_at'))[0]??null});
  }
  if(!id)return out({reports:await rest('pult_finance_reports?select=id,title,revision,source_audit,comparison,updated_at&order=id')});
  const state=(await rest('pult_finance_reports?id=eq.'+id+'&select=*'))[0];if(!state)return out({error:'not_imported'},409);
  return out({report:state.source_payload??state.payload,mode:'google_table_mirror',readonly:true,native_finance:[],revision:state.revision,comparison:state.comparison,source_audit:state.source_audit,history:[],version:null});
 }catch(e){return out({error:['revision_conflict','request_conflict'].includes(e.message)?e.message:'finance_reports_unavailable'},['revision_conflict','request_conflict'].includes(e.message)?409:503);}
};}
