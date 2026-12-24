import {validateDocument,sha,canonical} from '../../../abtests-model.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
function plannedThreshold(d) {
 if (!d || !['draft','awaiting_owner'].includes(d.status) || d.simulated ||
     d.pilot_decision || d.final_decision || d.actual_start || d.actual_date ||
     d.events.length || d.statistics.length || d.plan.rotation_mode !== 'confirmed_ad_impressions') return false;
 const source = d.market === 'ozon' ? d.source_kind === 'site-plans' :
   d.market === 'wb' && d.source_kind === 'wb-test-register' && d.plan.rotation_source?.trim() &&
   (!d.wb_status || d.wb_status === 'Запланирован');
 return Boolean(source) && Object.values(d.plan.variants).every(v => !v.actual_start && !v.result);
}
function applyThreshold(d, limit) {
 d.plan.impression_limit_per_photo = limit;
 for (const variant of Object.values(d.plan.variants)) variant.min_impressions = limit;
}
export function createHandler(env,request=fetch){return async req=>{
 const origin=req.headers.get('origin');const headers={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin'};
 const out=(x,status=200)=>new Response(JSON.stringify(x),{status,headers});
 if(origin&&origin!==ORIGIN)return out({error:'origin_denied'},403);if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 const key=env('SUPABASE_SERVICE_ROLE_KEY'),base=env('SUPABASE_URL');
 async function rest(path,method='GET',body){const r=await request(base+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});if(r.status===409)throw Error('revision_conflict');if(!r.ok)throw Error('storage_unavailable');return r.json();}
 try{
  let worker=false;const token=req.headers.get('x-worker-token');
  if(token){if(origin||token.length<32||token.length>512)return out({error:'worker_denied'},403);let expected=env('PULT_CAMPAIGNS_WORKER_TOKEN');const actual=await sha(JSON.stringify(token));const configured=expected?await sha(JSON.stringify(expected)):(await rest('pult_campaign_snapshot?id=eq.1&select=worker_token_hash'))[0]?.worker_token_hash;if(actual!==configured)return out({error:'worker_denied'},403);worker=true;}
  else {const auth=req.headers.get('authorization');if(!auth?.startsWith('Bearer ')||!env('PULT_OWNER_ID'))return out({error:'sign_in_required'},401);const r=await request(base+'/auth/v1/user',{headers:{Authorization:auth,apikey:env('PULT_SUPABASE_PUBLIC_KEY')??env('SUPABASE_ANON_KEY')}});if(!r.ok)return out({error:'sign_in_required'},401);if((await r.json()).id!==env('PULT_OWNER_ID'))return out({error:'account_denied'},403);}
  const url=new URL(req.url);
  if(req.method==='GET'){
   if(worker)return out({error:'owner_read_only'},403);
   const file=url.searchParams.get('file');if(file){if(!/^[0-9a-f]{64}$/.test(file))return out({error:'invalid_file'},400);const row=(await rest('pult_ab_files?sha256=eq.'+file+'&select=sha256,name,mime,data_base64'))[0];return row?out(row):out({error:'not_found'},404);}
   const data=[];for(let offset=0;;offset+=500){const page=await rest('pult_ab_experiments?select=id,revision,document,document_sha256,created_at&order=id.asc,revision.desc&limit=500&offset='+offset);data.push(...page);if(page.length<500)break;if(offset>=49500)throw Error('storage_unavailable');}const latest=new Map();for(const row of data)if(!latest.has(row.id))latest.set(row.id,row);return out({experiments:[...latest.values()].map(row=>({...row,editable_threshold:plannedThreshold(row.document)})),history:data.map(({document,...row})=>({...row,status:document.status,plan_sha256:document.plan_sha256})),observed_at:new Date().toISOString()});
  }
  if(req.method!=='POST')return out({error:'read_only_site'},405);
  const raw=await req.text();if(raw.length>15000000)return out({error:'too_large'},413);const b=JSON.parse(raw);
  if (!worker) {
   if (b.operation !== 'set_threshold') return out({error:'owner_operation_required'},405);
   if (!/^[-a-zA-Z0-9_]{1,100}$/.test(b.id ?? '') || !Number.isSafeInteger(b.revision) ||
       !Number.isSafeInteger(b.limit) || b.limit < 1) return out({error:'invalid_threshold'},400);
   const path = 'pult_ab_experiments?id=eq.'+b.id;
   const latest = (await rest(path+'&order=revision.desc&limit=1&select=document,revision'))[0];
   if (!latest) return out({error:'not_found'},404);
   const d = latest.document;
   if (latest.revision !== b.revision || !plannedThreshold(d)) return out({error:'plan_changed'},409);
   applyThreshold(d,b.limit);
   d.owner_threshold = b.limit;
   d.revision++;
   d.plan_sha256 = await sha(JSON.stringify(canonical(d.plan)));
   const digest = await sha(JSON.stringify(canonical(validateDocument(d))));
   await rest('pult_ab_experiments','POST',{id:d.id,revision:d.revision,document:d,document_sha256:digest});
   const saved = (await rest(path+'&revision=eq.'+d.revision+'&select=document_sha256'))[0];
   if (saved?.document_sha256 !== digest) throw Error('storage_unavailable');
   return out({id:d.id,revision:d.revision,limit:b.limit});
  }
  if(b.operation==='inspect'){if(b.id&&!/^[-a-zA-Z0-9_]{1,100}$/.test(b.id))return out({error:'invalid_id'},400);const rows=b.id?await rest('pult_ab_experiments?id=eq.'+b.id+'&order=revision.desc&limit=1&select=id,revision,document_sha256,document'):[];return out({rows});}
  if(b.operation==='file'){
   if(!/^[0-9a-f]{64}$/.test(b.sha256??'')||!['image/jpeg','image/png','image/webp','application/json','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(b.mime)||typeof b.data_base64!=='string'||b.data_base64.length>14000000)return out({error:'invalid_file'},400);
   const bytes=Uint8Array.from(atob(b.data_base64),x=>x.charCodeAt(0));if(await sha(bytes)!==b.sha256)return out({error:'checksum_mismatch'},400);
   const old=(await rest('pult_ab_files?sha256=eq.'+b.sha256+'&select=sha256'))[0];if(!old)await rest('pult_ab_files','POST',{sha256:b.sha256,name:String(b.name).split(/[\\/]/).at(-1).slice(0,200),mime:b.mime,data_base64:b.data_base64});return out({ok:true,sha256:b.sha256});
  }
  if(b.operation!=='publish')return out({error:'invalid_operation'},400);
  const d=validateDocument(b.document);if(await sha(JSON.stringify(canonical(d.plan)))!==d.plan_sha256)return out({error:'plan_checksum_mismatch'},400);
  for(const [kind,decision] of [['pilot',d.pilot_decision],['final',d.final_decision]])if(decision){const row=(await rest('pult_approvals?id=eq.'+decision.approval_id+'&select=id,content_hash,status,decision,content,comment,decided_at'))[0];if(!row||row.content_hash!==decision.content_hash||row.decision!=='approve'||!['approved','executing','completed'].includes(row.status)||!JSON.stringify(row.content).includes(d.plan_sha256)||kind==='final'&&!JSON.stringify(row.content).includes(d.final_cover??'__missing__'))return out({error:'unverified_owner_decision'},409);decision.verified_record={decision:row.decision,decided_at:row.decided_at,comment:row.comment,content:row.content};}
  const hashes=new Set([d.plan.reference_asset_sha256,...(d.plan.original_gallery??[]).map(x=>typeof x==='object'?x.asset_sha256:null),...Object.values(d.plan.variants??{}).map(v=>v.asset_sha256),...d.statistics.map(s=>s.original_file_sha256)].filter(Boolean));
  for(const h of hashes)if(!(await rest('pult_ab_files?sha256=eq.'+h+'&select=sha256')).length)return out({error:'missing_asset'},409);
  // Preserve the owner's setting across subsequent plan imports. Actual results retain their source conditions.
  const previous = (await rest('pult_ab_experiments?id=eq.'+encodeURIComponent(d.id)+'&revision=eq.'+(d.revision-1)+'&select=document'))[0]?.document;
  if (previous?.owner_threshold && plannedThreshold(d)) {
   applyThreshold(d,previous.owner_threshold);
   d.owner_threshold = previous.owner_threshold;
   d.plan_sha256 = await sha(JSON.stringify(canonical(d.plan)));
  }
  const digest=await sha(JSON.stringify(canonical(d)));const old=(await rest('pult_ab_experiments?id=eq.'+encodeURIComponent(d.id)+'&revision=eq.'+d.revision+'&select=document_sha256'))[0];if(old)return old.document_sha256===digest?out({ok:true,id:d.id,revision:d.revision,reconciled:true}):out({error:'immutable_revision'},409);
  const latest=(await rest('pult_ab_experiments?id=eq.'+encodeURIComponent(d.id)+'&order=revision.desc&limit=1&select=revision'))[0];if(d.revision!==(latest?latest.revision+1:1))return out({error:'revision_conflict'},409);
  await rest('pult_ab_experiments','POST',{id:d.id,revision:d.revision,document:d,document_sha256:digest});return out({ok:true,id:d.id,revision:d.revision,document_sha256:digest});
 }catch(e){return out({error:['storage_unavailable','revision_conflict'].includes(e.message)?e.message:'invalid_ab_data'},e.message==='storage_unavailable'?503:e.message==='revision_conflict'?409:400);}
};}
