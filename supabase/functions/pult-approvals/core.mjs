const ORIGIN = 'https://radikrifatovichs-lang.github.io';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const GATE_MODE = 'gate-v1';
const GATE_LIMIT = 1000;
const GATE_STATUSES = ['pending','approved','changes_requested','executing','revising'];
const fail = (status, error) => { throw Object.assign(new Error(error), {status, code:error}); };
function text(value, max, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400,'invalid_content');
  return value;
}
export function normalizeContent(value) {
  if (!value || !['promotions','fines','other'].includes(value.category)) fail(400,'invalid_category');
  const content = {category:value.category, title:text(value.title,240), summary:text(value.summary,4000),
    action:text(value.action,40000)};
  if (value.details !== undefined) {
    if (!Array.isArray(value.details) || value.details.length > 50) fail(400,'invalid_details');
    content.details=value.details.map(d=>({label:text(d.label,240),value:text(d.value,4000)}));
  }
  if (value.table !== undefined) {
    const {columns,rows}=value.table;
    if (!Array.isArray(columns) || columns.length<1 || columns.length>12 || !Array.isArray(rows) || rows.length>500) fail(400,'invalid_table');
    content.table={columns:columns.map(c=>text(c,240)),rows:rows.map(row=>{
      if (!Array.isArray(row) || row.length!==columns.length) fail(400,'invalid_table');
      return row.map(c=>text(c,2000,false));
    })};
  }
  if (value.attachments !== undefined) {
    if (!Array.isArray(value.attachments) || value.attachments.length>20) fail(400,'invalid_attachments');
    content.attachments=value.attachments.map(a=>{
      const url=new URL(text(a.url,2000));
      if (url.protocol!=='https:' || url.username || url.password || !HASH.test(a.sha256)) fail(400,'invalid_attachment');
      return {name:text(a.name,240),url:url.href,sha256:a.sha256};
    });
  }
  return content;
}
export async function contentHash(content) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(content)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function visible(row) { const {claim_id,...item}=row; return item; }
function fresh(row) { return Date.parse(row.expires_at)>Date.now(); }

// Fields that can change under the queue API, plus immutable identity and content version.
const syncFields=['id','status','content_hash','revision','expires_at','created_at','decided_at','started_at','finished_at','decision','comment','result','source_key'];
const historyStates=new Set(['completed','rejected','superseded']);
async function snapshotTag(rows){
  const ordered=rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
  return contentHash(ordered.map(row=>syncFields.map(field=>row[field])));
}

export function createRestStore(env, request=fetch) {
  const base=env('SUPABASE_URL')+'/rest/v1/';
  const key=env('SUPABASE_SERVICE_ROLE_KEY');
  async function rest(path, method='GET', body) {
    const response=await request(base+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,
      'Content-Type':'application/json',Prefer:'return=representation'},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
    if (!response.ok) {
      if (response.status===409) fail(409,'publication_conflict');
      fail(503,'queue_unavailable');
    }
    return response.json();
  }
  return {
    async gate() {
      const select='id,status,expires_at,started_at,details:content->details';
      const selection='pult_approvals?select='+select+'&status=in.('+GATE_STATUSES.join(',')
        +')&order=created_at.desc,id.asc&limit='+GATE_LIMIT;
      const response=await request(base+selection,{headers:{apikey:key,Authorization:'Bearer '+key,
        Prefer:'count=exact'},signal:AbortSignal.timeout(20000)});
      if (!response.ok) fail(503,'queue_unavailable');
      const rows=await response.json();
      const range=response.headers.get('content-range')?.match(/^(\*|0-([0-9]+))\/([0-9]+)$/);
      if (!Array.isArray(rows) || !range) fail(503,'queue_incomplete');
      const total=Number(range[3]);
      if (total>GATE_LIMIT) fail(503,'queue_limit');
      const covered=range[1]==='*'?0:Number(range[2])+1;
      if (rows.length!==total || covered!==total) fail(503,'queue_incomplete');
      return rows.map(({id,status,expires_at,started_at,details})=>{
        // A missing projection must never silently turn a Codex card into Hermes work.
        if (details!==null && (!Array.isArray(details) ||
            details.some(d=>typeof d?.label!=='string' || !d.label.trim()))) fail(503,'invalid_owner');
        const owner=details?.some(d=>d.label==='Codex thread')?'codex':'hermes';
        return {id,status,expires_at,started_at,owner};
      });
    },
    async syncRows() {
      const path='pult_approvals?select='+syncFields.join(',')+'&order=created_at.desc,id.asc&limit=1000';
      const response=await request(base+path,{headers:{apikey:key,Authorization:'Bearer '+key,
        Prefer:'count=exact'},signal:AbortSignal.timeout(20000)});
      if (!response.ok) fail(503,'queue_unavailable');
      const rows=await response.json();
      const range=response.headers.get('content-range');
      if (!Array.isArray(rows)) fail(503,'queue_incomplete');
      if (range!==(rows.length?'0-'+(rows.length-1)+'/'+rows.length:'*/0')) return null;
      let history=0;
      return rows.filter(row=>!historyStates.has(row.status)||++history<=200);
    },
    async list(work=false) {
      if (work) return rest('pult_approvals?status=in.(approved,changes_requested)&order=created_at.asc&limit=1000');
      const active=await rest('pult_approvals?status=not.in.(completed,rejected,superseded)&order=created_at.desc&limit=1001');
      if (active.length>1000) fail(503,'queue_limit');
      const history=await rest('pult_approvals?status=in.(completed,rejected,superseded)&order=created_at.desc&limit=200');
      return [...active,...history];
    },
    async get(id) { return (await rest('pult_approvals?id=eq.'+encodeURIComponent(id)))[0]??null; },
    async publish(key,content,hash,expires) {
      return rest('rpc/pult_publish_approval','POST',{p_key:key,p_content:content,p_hash:hash,p_expires_at:expires});
    },
    async change(id,expected,patch,checkExpiry=false) {
      const query=new URLSearchParams({id:'eq.'+id});
      for (const [k,v] of Object.entries(expected)) query.set(k,v===null?'is.null':'eq.'+v);
      if (checkExpiry) query.set('expires_at','gt.now');
      return (await rest('pult_approvals?'+query,'PATCH',patch))[0]??null;
    },
  };
}

export function createHandler(env, request=fetch, suppliedStore) {
  return async req=>{
    const headers={'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,
      'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers':'Authorization, apikey, Content-Type, If-None-Match',
      'Access-Control-Expose-Headers':'ETag'};
    const json=(body,status=200)=>Response.json(body,{status,headers});
    try {
      const origin=req.headers.get('origin');
      if (origin && origin!==ORIGIN) fail(403,'origin_denied');
      if (req.method==='OPTIONS') return new Response(null,{status:204,headers});
      if (!['GET','POST'].includes(req.method)) fail(405,'method_not_allowed');
      const secret=env('PULT_APPROVALS_WORKER_TOKEN');
      const workerHeader=req.headers.get('x-worker-token');
      let worker=false;
      if (workerHeader) {
        if (origin || !secret || secret.length<32 || workerHeader.length>512
          || await contentHash(workerHeader)!==await contentHash(secret)) fail(403,'worker_denied');
        worker=true;
      } else {
        const authorization=req.headers.get('authorization');
        if (!authorization?.startsWith('Bearer ')) fail(401,'sign_in_required');
        if (!env('PULT_OWNER_ID')) fail(503,'service_unconfigured');
        const response=await request(env('SUPABASE_URL')+'/auth/v1/user',{
          headers:{Authorization:authorization,apikey:env('PULT_SUPABASE_PUBLIC_KEY')??env('SUPABASE_ANON_KEY')},
          signal:AbortSignal.timeout(10000)});
        if ([401,403].includes(response.status)) fail(401,'sign_in_required');
        if (!response.ok) fail(503,'auth_unavailable');
        if ((await response.json()).id!==env('PULT_OWNER_ID')) fail(403,'account_denied');
      }
      if (!suppliedStore && !env('SUPABASE_SERVICE_ROLE_KEY')) fail(503,'service_unconfigured');
      const store=suppliedStore??createRestStore(env,request);
      if (req.method==='GET') {
        const query=new URL(req.url).searchParams;
        const mode=query.get('mode');
        if (mode==='sync-v1' || mode==='view-v1') {
          if (mode==='sync-v1' && !worker) fail(403,'worker_denied');
          if (mode==='view-v1' && worker) fail(403,'owner_required');
          const previous=req.headers.get('If-None-Match')?.replace(/^W\//,'');
          if (previous && /^"[a-f0-9]{64}"$/.test(previous)) {
            const rows=await store.syncRows();
            if (rows && previous==='"'+await snapshotTag(rows)+'"')
              return new Response(null,{status:304,headers:{...headers,ETag:previous}});
          }
          const items=(await store.list(false)).map(visible);
          const tag='"'+await snapshotTag(items)+'"';
          return Response.json({mode,items,history_limit:200},{headers:{...headers,ETag:tag}});
        }
        const compact=query.get('mode')===GATE_MODE;
        if (compact || query.has('item')) {
          if (!worker) fail(403,'worker_denied');
          if (compact) {
            if (query.has('item') || query.has('work')) fail(400,'invalid_read_mode');
            const items=await store.gate();
            return json({mode:GATE_MODE,complete:true,total:items.length,items});
          }
          const id=query.get('item');
          if (!UUID.test(id) || query.has('work')) fail(400,'invalid_read_mode');
          const item=await store.get(id);
          if (!item || item.id!==id) fail(404,'item_not_found');
          return json({item:visible(item)});
        }
        const work=worker && query.get('work')==='1';
        return json({items:(await store.list(work)).map(visible),history_limit:200});
      }
      const raw=await req.text();
      if (new TextEncoder().encode(raw).length>256000) fail(413,'request_too_large');
      let body;
      try {body=JSON.parse(raw);} catch {fail(400,'invalid_json');}
      const {operation}=body??{};
      if ((!worker && operation!=='decide') || (worker && !['publish','claim','finish'].includes(operation))) fail(403,'operation_denied');
      if (operation==='publish') {
        if (!/^[A-Za-z0-9._:-]{1,180}$/.test(body.source_key)) fail(400,'invalid_source_key');
        const content=normalizeContent(body.content);
        const expires=Date.parse(body.expires_at);
        if (!Number.isFinite(expires) || expires<=Date.now() || expires>Date.now()+7*86400000) fail(400,'invalid_expiry');
        const item=await store.publish(body.source_key,content,await contentHash(content),new Date(expires).toISOString());
        return json({item:visible(item)});
      }
      if (!UUID.test(body.id) || !HASH.test(body.content_hash)) fail(400,'invalid_version');
      const row=await store.get(body.id);
      if (!row || row.content_hash!==body.content_hash) fail(409,'version_conflict');
      const now=new Date().toISOString();
      let patch, expected={status:row.status,content_hash:body.content_hash}, checkExpiry=false;
      if (operation==='decide') {
        const status={approve:'approved',reject:'rejected',revise:'changes_requested'}[body.decision];
        if (!status) fail(400,'invalid_decision');
        const comment=text(body.comment??'',4000,false).trim();
        if (body.decision==='revise' && !comment) fail(400,'comment_required');
        if (row.decision===body.decision && row.comment===comment && row.status!=='superseded') return json({item:visible(row)});
        if (row.status!=='pending' || !fresh(row)) fail(409,'decision_conflict');
        patch={status,decision:body.decision,comment,decided_at:now};checkExpiry=true;
      } else if (operation==='claim') {
        if (!UUID.test(body.claim_id)) fail(400,'invalid_claim');
        if (!['approved','changes_requested'].includes(row.status) || (row.status==='approved' && !fresh(row))) fail(409,'claim_conflict');
        patch={status:row.status==='approved'?'executing':'revising',claim_id:body.claim_id,started_at:now};
        checkExpiry=row.status==='approved';
      } else {
        if (!UUID.test(body.claim_id) || row.claim_id!==body.claim_id) fail(409,'claim_conflict');
        if (!['completed','failed','needs_review'].includes(body.status)) fail(400,'invalid_result_status');
        const result=text(body.result,20000);
        if (row.status===body.status && row.result===result) return json({item:visible(row)});
        // A request for changes can only be closed by publishing a new proposal, never by claiming execution.
        if (!['executing','revising','needs_review'].includes(row.status) || (row.decision==='revise' && body.status==='completed')) fail(409,'finish_conflict');
        expected.claim_id=body.claim_id;
        patch={status:body.status,result,finished_at:now};
      }
      const changed=await store.change(row.id,expected,patch,checkExpiry);
      if (!changed) fail(409,'state_conflict');
      return json({item:visible(changed)});
    } catch (error) {
      return json({error:error.code??'queue_unavailable'},error.status??503);
    }
  };
}
