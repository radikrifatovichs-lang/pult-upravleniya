import {REPORTS,validateReport,calculateSupplier,editSupplier,addSupplier,compareReports} from '../../../finance-reports-model.mjs';
import {validateFacts,calculateFacts,overlayFinancialReport} from '../../../wb-financial-facts.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
export function createHandler(env,request=fetch){return async req=>{
 const headers={'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,apikey,Content-Type'};
 const out=(b,s=200)=>Response.json(b,{status:s,headers});
 try{
  const origin=req.headers.get('origin');if(origin&&origin!==ORIGIN)return out({error:'origin_denied'},403);if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
  async function rest(path,method='GET',body){const r=await request(base+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(25000)});if(!r.ok){const text=await r.text();throw Error(text.includes('revision_conflict')?'revision_conflict':text.includes('request_conflict')?'request_conflict':'reports_unavailable');}const t=await r.text();return t?JSON.parse(t):null;}
  async function nativeContext(){
   const facts=(await rest('pult_wb_financial_facts?id=eq.1&select=payload'))[0]?.payload;
   const finance=(await rest('pult_wb_finance_state?id=eq.1&select=parameters,revision'))[0];
   const ledger=(await rest('pult_wb_operations_state?id=eq.1&select=*'))[0];
   const advertising=(await rest('pult_order_snapshot?market=eq.wb&select=payload'))[0]?.payload?.advertising;
   return {facts,finance,ledger,days:facts&&finance?calculateFacts(facts,finance.parameters,ledger,advertising):[]};
  }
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
    const context=b.id==='supplier'?null:await nativeContext();return out({report:b.id==='supplier'?calculateSupplier(state.payload):overlayFinancialReport(state.payload,context.days,context.ledger,context.finance?.parameters),native_finance:context?.days.slice(-63)??[],revision:state.revision,comparison:state.comparison,source_audit:state.source_audit});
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
    const context=source.id==='supplier'?null:await nativeContext();
    const site=source.id==='supplier'?calculateSupplier(state.payload):overlayFinancialReport(source,context.days,context.ledger,context.finance?.parameters);
    if(!/^[a-f0-9]{64}$/.test(b.report_sha256??''))return out({error:'missing_source_hash'},400);
    const comparison=compareReports(site,source);comparison.source_sha256=b.report_sha256;comparison.report_revision=state.revision;comparison.parameter_revision=context?.finance?.revision??null;comparison.operations_revision=context?.ledger?.revision??null;
    const formula_changes=Object.keys(source.cells).filter(a=>(source.cells[a]?.formula??'')!==(state.payload.cells[a]?.formula??''));comparison.formula_changes=formula_changes;
    await rest('pult_finance_reports?id=eq.'+source.id,'PATCH',{comparison,...(source.id==='supplier'?{}:{payload:source})});return out({ok:true,comparison});
   }
   if(!worker&&['supplier_edit','supplier_add'].includes(b.operation)){
    if(!/^[-0-9a-f]{36}$/i.test(b.request_id??'')||!Number.isInteger(b.expected_revision))return out({error:'invalid_request'},400);
    const prior=(await rest('pult_finance_report_history?request_id=eq.'+b.request_id+'&select=report_id,revision,payload,actor'))[0];
    const intent=b.operation==='supplier_edit'?{operation:b.operation,address:b.address,value:b.value}:{operation:b.operation,entry:b.entry};
    if(prior){const old=prior.payload?.last_edit;if(prior.report_id!=='supplier'||prior.actor!==actor||old?.operation!==intent.operation||JSON.stringify(intent.operation==='supplier_edit'?{address:old.address,value:old.value}:old.entry)!==JSON.stringify(intent.operation==='supplier_edit'?{address:intent.address,value:intent.value}:intent.entry))return out({error:'request_conflict'},409);return out({ok:true,revision:prior.revision,already_recorded:true});}
    const state=(await rest('pult_finance_reports?id=eq.supplier&select=*'))[0];if(!state)return out({error:'not_imported'},409);
    let payload;try{payload=b.operation==='supplier_edit'?editSupplier(state.payload,b.address,b.value):addSupplier(state.payload,b.entry).report;payload.last_edit={...intent,request_id:b.request_id};}catch{return out({error:'invalid_edit'},400);}
    const revision=await rest('rpc/pult_finance_report_save','POST',{p_id:'supplier',p_payload:payload,p_expected:b.expected_revision,p_actor:actor,p_request_id:b.request_id});return out({ok:true,revision});
   }
   return out({error:'operation_denied'},403);
  }
  if(req.method!=='GET')return out({error:'method_not_allowed'},405);
  if(u.searchParams.has('request_id')){
   const rid=u.searchParams.get('request_id');if(!/^[-0-9a-f]{36}$/i.test(rid))return out({error:'invalid_request'},400);
   return out({receipt:(await rest('pult_finance_report_history?request_id=eq.'+rid+'&select=report_id,revision,changed_at'))[0]??null});
  }
  if(!id)return out({reports:await rest('pult_finance_reports?select=id,title,revision,source_audit,comparison,updated_at&order=id')});
  const state=(await rest('pult_finance_reports?id=eq.'+id+'&select=*'))[0];if(!state)return out({error:'not_imported'},409);
  const revision=u.searchParams.get('revision');if(revision&&!/^\d+$/.test(revision))return out({error:'invalid_revision'},400);
  const version=revision?(await rest('pult_finance_report_history?report_id=eq.'+id+'&revision=eq.'+revision+'&select=payload,revision,changed_at'))[0]:null;
  const raw=version?.payload??state.payload;
  const context=id==='supplier'?null:await nativeContext(),native=context?.days??[];
  const report=id==='supplier'?calculateSupplier(raw):overlayFinancialReport(raw,native,context.ledger,context.finance?.parameters);
  const history=id==='supplier'?await rest('pult_finance_report_history?report_id=eq.supplier&select=revision,changed_at&order=revision.desc&limit=100'):[];
  const comparison=version?null:state.comparison?{...state.comparison,stale:state.comparison.report_revision!==state.revision||(context&&((state.comparison.parameter_revision??null)!==(context.finance?.revision??null)||(state.comparison.operations_revision??null)!==(context.ledger?.revision??null)))}:null;
  return out({report,native_finance:native.slice(-63),facts_observed_at:context?.facts?.observed_at??null,revision:state.revision,comparison,source_audit:state.source_audit,history,version:version?{revision:version.revision,changed_at:version.changed_at}:null});
 }catch(e){return out({error:['revision_conflict','request_conflict'].includes(e.message)?e.message:'finance_reports_unavailable'},['revision_conflict','request_conflict'].includes(e.message)?409:503);}
};}
