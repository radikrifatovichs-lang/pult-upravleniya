import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, normalizeContent, contentHash } from '../supabase/functions/pult-approvals/core.mjs';

const origin = 'https://radikrifatovichs-lang.github.io';
const env = key => ({PULT_OWNER_ID: 'owner', SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'public', SUPABASE_SERVICE_ROLE_KEY: 'private-test',
  PULT_APPROVALS_WORKER_TOKEN: 'worker-test-token-long-enough-123456789'}[key]);
const draft = {category:'promotions', title:'Пробная акция', summary:'Проверить цену',
  action:'Установить 1200 ₽ для тестового размера 44', details:[{label:'Прибыль',value:'300 ₽'}]};
class Store {
  rows = [];
  async list(work) { return this.rows.filter(r => !work || ['approved','changes_requested'].includes(r.status)); }
  async get(id) { return structuredClone(this.rows.find(r => r.id === id) ?? null); }
  async publish(source_key, content, content_hash, expires_at) {
    const old = this.rows.filter(r => r.source_key === source_key).at(-1);
    if (old?.content_hash === content_hash && new Date(old.expires_at) > new Date()) return old;
    if (old?.status === 'executing') throw Object.assign(new Error('busy'), {status:409});
    if (old) old.status='superseded';
    const row={id:crypto.randomUUID(),source_key,content,content_hash,expires_at,status:'pending',
      revision:(old?.revision??0)+1,created_at:new Date().toISOString(),decision:null,comment:'',result:''};
    this.rows.push(row); return structuredClone(row);
  }
  async change(id, expected, patch) {
    const row=this.rows.find(r => r.id===id);
    if (!row || Object.entries(expected).some(([k,v])=>row[k]!==v)
      || (patch.status==='approved' && Date.parse(row.expires_at)<=Date.now())) return null;
    Object.assign(row,patch);return structuredClone(row);
  }
}
function setup() {
  const store=new Store();
  const fetch=async (_url,opts) => Response.json({id:opts.headers.Authorization==='Bearer owner-token'?'owner':'other'});
  const handle=createHandler(env,fetch,store);
  const call=(body,worker=false,token='owner-token',requestOrigin=origin)=>handle(new Request('https://example.supabase.co/functions/v1/pult-approvals',{
    method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(worker?{'x-worker-token':env('PULT_APPROVALS_WORKER_TOKEN')}:{Authorization:'Bearer '+token}),
      ...(!worker && requestOrigin?{Origin:requestOrigin}:{})},...(body?{body:JSON.stringify(body)}:{})}));
  const publish=async (content=draft)=>{
    const res=await call({operation:'publish',source_key:'test:1',content,expires_at:new Date(Date.now()+3600000).toISOString()},true);
    assert.equal(res.status,200);return (await res.json()).item;
  };
  return {store,call,publish,handle};
}

test('anonymous, other account and foreign origin cannot read or decide', async()=>{
  const {call,handle}=setup();
  assert.equal((await handle(new Request('https://example.com'))).status,401);
  assert.equal((await call(null,false,'other-token')).status,403);
  assert.equal((await call(null,false,'owner-token','https://evil.example')).status,403);
});
test('worker cannot use owner decision route, owner cannot publish',async()=>{
  const {call}=setup();
  assert.equal((await call({operation:'decide'},true)).status,403);
  assert.equal((await call({operation:'publish'})).status,403);
});
test('content hash ignores key order but covers exact action and attachments',async()=>{
  const a=normalizeContent(draft);
  assert.equal(await contentHash(a),await contentHash(normalizeContent({...draft,category:'promotions'})));
  assert.notEqual(await contentHash(a),await contentHash(normalizeContent({...draft,action:'Иная цена'})));
  assert.throws(()=>normalizeContent({...draft,attachments:[{name:'File',url:'javascript:alert(1)',sha256:'a'.repeat(64)}]}));
});
test('same publication is idempotent and changed content supersedes approved revision',async()=>{
  const {publish,store,call}=setup();const first=await publish();const again=await publish();assert.equal(first.id,again.id);
  assert.equal((await call({operation:'decide',id:first.id,content_hash:first.content_hash,decision:'approve'})).status,200);
  const next=await publish({...draft,action:'Установить 1300 ₽'});assert.equal(next.revision,2);assert.equal(next.status,'pending');
  assert.equal(store.rows[0].status,'superseded');
  assert.equal((await call({operation:'claim',id:first.id,content_hash:first.content_hash,claim_id:crypto.randomUUID()},true)).status,409);
});
test('repeat decision is idempotent; competing decision and hash mismatch conflict',async()=>{
  const {call,publish,store}=setup();const row=await publish();const body={operation:'decide',id:row.id,content_hash:row.content_hash,decision:'approve'};
  assert.equal((await call(body)).status,200);assert.equal((await call(body)).status,200);
  assert.equal((await call({...body,decision:'reject'})).status,409);
  assert.equal((await call({...body,content_hash:'a'.repeat(64)})).status,409);assert.equal(store.rows[0].status,'approved');
});
test('custom option needs nonempty comment and authorizes only revision',async()=>{
  const {call,publish}=setup();const row=await publish();const body={operation:'decide',id:row.id,content_hash:row.content_hash,decision:'revise'};
  assert.equal((await call({...body,comment:'  '})).status,400);
  const res=await call({...body,comment:'Цена 1400 ₽'});assert.equal((await res.json()).item.status,'changes_requested');
  const claim=await call({operation:'claim',id:row.id,content_hash:row.content_hash,claim_id:crypto.randomUUID()},true);
  assert.equal((await claim.json()).item.status,'revising');
});
test('a request to revise can never be reported as a completed external action via needs_review',async()=>{
  const {call,publish}=setup();const row=await publish();const claim_id=crypto.randomUUID();
  await call({operation:'decide',id:row.id,content_hash:row.content_hash,decision:'revise',comment:'Нужен новый текст'});
  await call({operation:'claim',id:row.id,content_hash:row.content_hash,claim_id},true);
  const finish={operation:'finish',id:row.id,content_hash:row.content_hash,claim_id,result:'Test'};
  assert.equal((await call({...finish,status:'needs_review'},true)).status,200);
  assert.equal((await call({...finish,status:'completed'},true)).status,409);
});
test('expired approval cannot be answered or claimed',async()=>{
  const {call,publish,store}=setup();const row=await publish();store.rows[0].expires_at='2020-01-01T00:00:00Z';
  assert.equal((await call({operation:'decide',id:row.id,content_hash:row.content_hash,decision:'approve'})).status,409);
  store.rows[0].status='approved';
  assert.equal((await call({operation:'claim',id:row.id,content_hash:row.content_hash,claim_id:crypto.randomUUID()},true)).status,409);
});
test('two worker claims acquire only once, repeated claim never authorizes a second run',async()=>{
  const {call,publish}=setup();const row=await publish();await call({operation:'decide',id:row.id,content_hash:row.content_hash,decision:'approve'});
  const body={operation:'claim',id:row.id,content_hash:row.content_hash,claim_id:crypto.randomUUID()};
  const responses=await Promise.all([call(body,true),call(body,true)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const visible=await (await call()).json();assert.equal(visible.items[0].claim_id,undefined);
});
test('execution finishes only with matching claim and exact receipt; unknown result not retried',async()=>{
  const {call,publish}=setup();const row=await publish();await call({operation:'decide',id:row.id,content_hash:row.content_hash,decision:'approve'});
  const claim_id=crypto.randomUUID();await call({operation:'claim',id:row.id,content_hash:row.content_hash,claim_id},true);
  const body={operation:'finish',id:row.id,content_hash:row.content_hash,claim_id,status:'needs_review',result:'Ответ API потерян, нужна сверка'};
  assert.equal((await call({...body,claim_id:crypto.randomUUID()},true)).status,409);
  assert.equal((await call(body,true)).status,200);assert.equal((await call(body,true)).status,200);
  assert.equal((await call({operation:'claim',id:row.id,content_hash:row.content_hash,claim_id},true)).status,409);
  assert.equal((await call({...body,status:'completed',result:'Проверено чтением: действие выполнено один раз'},true)).status,200);
});
test('closed queue unavailable is an error, never a successful empty queue',async()=>{
  const {call,store}=setup();store.list=async()=>{throw new Error('test-db-down');};
  assert.equal((await call()).status,503);
});

const compactPath = 'https://example.supabase.co/functions/v1/pult-approvals';
const compactStatuses = ['pending','approved','changes_requested','executing','revising'];
const gateRow = {
  details:null,
  id:'00000000-0000-4000-8000-000000000001', status:'pending',
  expires_at:'2027-01-01T00:00:00Z', started_at:null,
};
function compactFixture(rows, range, status=200) {
  const calls=[];
  const handler=createHandler(env,async (url,opts)=>{
    calls.push({url:new URL(url),headers:new Headers(opts.headers)});
    if (url.endsWith('/auth/v1/user')) return Response.json({id:'owner'});
    return Response.json(rows,{status,headers:range===null?{}:{'Content-Range':range}});
  });
  const worker=path=>handler(new Request(compactPath+path,{headers:{'x-worker-token':env('PULT_APPROVALS_WORKER_TOKEN')}}));
  return {calls, handler, worker};
}
test('gate-v1 requests only the wake fields and statuses; no history or card data',async()=>{
  const rows=compactStatuses.map((status,i)=>({...gateRow,id:gateRow.id.slice(0,-1)+(i+1),status}));
  const fixture=compactFixture(rows,'0-4/5');
  const answer=await fixture.worker('?mode=gate-v1');
  assert.equal(answer.status,200);
  assert.deepEqual(await answer.json(),{mode:'gate-v1',complete:true,total:5,items:rows.map(({details,...r})=>({...r,owner:"hermes"}))});
  assert.equal(fixture.calls.length,1);
  const {url,headers}=fixture.calls[0];
  assert.equal(url.searchParams.get('select'),'id,status,expires_at,started_at,details:content->details');
  assert.equal(url.searchParams.get('status'),'in.('+compactStatuses.join(',')+')');
  assert.equal(headers.get('prefer'),'count=exact');
});
test('gate-v1 accepts a verified empty list, rejects absent counts and truncation',async()=>{
  for (const [n,range,expected] of [[0,'*/0',200],[0,null,503],[0,'*/*',503],[1,'0-0/2',503],
    [999,'0-998/999',200],[1000,'0-999/1000',200],[1000,'0-999/1001',503],[1001,'0-1000/1001',503]]) {
    const rows=Array.from({length:n},(_,i)=>({...gateRow,id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0')}));
    const {worker}=compactFixture(rows,range);
    const answer=await worker('?mode=gate-v1');
    assert.equal(answer.status,expected,'range '+range);
  }
});
test('gate and exact-card modes are worker-only; owner default is unchanged',async()=>{
  const full={...gateRow,content:draft,claim_id:'hidden'};
  const {handler,calls,worker}=compactFixture([full]);
  for(const query of ['?mode=gate-v1','?item='+gateRow.id]){
    assert.equal((await handler(new Request(compactPath+query))).status,401);
    assert.equal((await handler(new Request(compactPath+query,{headers:{Authorization:'Bearer owner-token'}}))).status,403);
  }
  assert.ok(calls.every(({url})=>url.pathname==='/auth/v1/user'));
  calls.length=0;
  const owner=await handler(new Request(compactPath,{headers:{Authorization:'Bearer owner-token'}}));
  assert.equal((await owner.json()).history_limit,200);
  calls.length=0;
  const receipt=await worker('?item='+gateRow.id);
  const {claim_id,...visible}=full;
  assert.deepEqual(await receipt.json(),{item:visible});
  assert.equal(calls.length,1);
  assert.equal(calls[0].url.searchParams.get('id'),'eq.'+gateRow.id);
});

test('ownership uses the exact details label anywhere and omits private fields',async()=>{
  const details=[{label:'Approval chat',value:'not an origin'},{label:'Codex thread',value:'private'}];
  const rows=[{...gateRow,details,claim_id:'secret',content:{action:'private'}},
    {...gateRow,id:gateRow.id.slice(0,-1)+'2',details:details.slice(0,1)}];
  const {worker}=compactFixture(rows,'0-1/2');
  const result=await (await worker('?mode=gate-v1')).json();
  assert.deepEqual(result.items.map(r=>r.owner),['codex','hermes']);
  for (const row of result.items)
    assert.deepEqual(Object.keys(row).sort(),['expires_at','id','owner','started_at','status']);
});
test('missing ownership projection, invalid details and database errors fail closed',async()=>{
  for (const details of [undefined,{},[null],[{}]]) {
    const {worker}=compactFixture([{...gateRow,details}],'0-0/1');
    assert.equal((await worker('?mode=gate-v1')).status,503);
  }
  assert.equal((await compactFixture([], '*/0',500).worker('?mode=gate-v1')).status,503);
});

test('authenticated sync honours conditional reads, changed results and incomplete ranges',async()=>{
  const row={...gateRow,status:'needs_review',result:'old',content_hash:'a'.repeat(64)};
  let range='0-0/1', calls=0;
  const handler=createHandler(env,async(url,opts)=>{
    calls++;
    if (url.endsWith('/auth/v1/user')) return Response.json({id:'owner'});
    if (url.includes('select=')) return Response.json([row],{headers:{'Content-Range':range}});
    return Response.json(url.includes('not.in')?[row]:[]);
  });
  const read=(tag,headers={'x-worker-token':env('PULT_APPROVALS_WORKER_TOKEN')})=>handler(new Request(compactPath+'?mode=sync-v1',
    {headers:{...headers,...(tag?{'If-None-Match':tag}:{})}}));
  const full=await read(),tag=full.headers.get('etag');
  assert.equal((await full.json()).items[0].result,'old');
  const before=calls;
  const same=await read(tag);
  assert.equal(same.status,304);assert.equal(await same.text(),'');assert.equal(calls,before+1);
  assert.equal((await read(tag,{Authorization:'Bearer owner-token'})).status,403);
  row.result='new';
  const changed=await read(tag);assert.equal(changed.status,200);assert.notEqual(changed.headers.get('etag'),tag);
  range='0-0/12';assert.equal((await read(changed.headers.get('etag'))).status,200);
});

test('owner view checks account before 304 and exposes ETag through CORS',async()=>{
  let authId='owner';
  const row={...gateRow,status:'pending',content_hash:'b'.repeat(64),content:draft};
  const handler=createHandler(env,async url=>{
    if(url.endsWith('/auth/v1/user'))return Response.json({id:authId});
    return Response.json(url.includes('not.in')||url.includes('select=')?[row]:[],{headers:{'Content-Range':'0-0/1'}});
  });
  const req=(headers={},method='GET')=>handler(new Request(compactPath+'?mode=view-v1',{method,headers:{Origin:origin,Authorization:'Bearer fixture',...headers}}));
  const full=await req(),tag=full.headers.get('ETag');
  assert.equal((await full.json()).items[0].id,row.id);
  assert.match(full.headers.get('Access-Control-Expose-Headers'),/ETag/i);
  assert.match((await req({},'OPTIONS')).headers.get('Access-Control-Allow-Headers'),/if-none-match/i);
  const again=await req({'If-None-Match':'W/'+tag});assert.equal(again.status,304);assert.equal(await again.text(),'');
  row.status='approved';assert.equal((await req({'If-None-Match':tag})).status,200);
  authId='foreign';assert.equal((await req({'If-None-Match':tag})).status,403);
  assert.equal((await handler(new Request(compactPath+'?mode=view-v1',{headers:{'x-worker-token':env('PULT_APPROVALS_WORKER_TOKEN')}}))).status,403);
});
