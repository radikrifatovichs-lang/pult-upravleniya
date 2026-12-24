import {test} from 'node:test';import assert from 'node:assert/strict';
import {validateDocument,canonical,sha,photoTotals,resultByCTR} from '../abtests-model.mjs';
import {createHandler} from '../supabase/functions/pult-abtests/core.mjs';
const plan={product:{sku:'123'},affected_cards:[],original_gallery:[],variants:{A:{},B:{}},requested_interval_minutes:30,impression_limit_per_photo:100};
const doc=()=>({schema_version:1,id:'test-1',revision:1,market:'ozon',status:'draft',plan:structuredClone(plan),plan_sha256:'a'.repeat(64),events:[],statistics:[]});
const report=()=>({source:'fixture',timezone:'Europe/Moscow',loaded_at:'2026-12-16T00:00:00Z',period:{start:'2026-12-15',end:'2026-12-15'},photo_attribution_verified:true,granularity:'INTERVAL',rows:[{variant:'A',start:'2026-12-15T10:00:00Z',end:'2026-12-15T10:30:00Z',views:100,clicks:10},{variant:'B',start:'2026-12-15T10:30:00Z',end:'2026-12-15T11:00:00Z',views:100,clicks:20}]});
test('two to five photos, configured positive impression threshold',()=>{validateDocument(doc());for(const n of [0,1,6]){const d=doc();d.plan.variants=Object.fromEntries('ABCDEF'.slice(0,n).split('').map(k=>[k,{}]));assert.throws(()=>validateDocument(d));}for(const n of [0,-1,1.1]){const d=doc();d.plan.impression_limit_per_photo=n;assert.throws(()=>validateDocument(d));}});
test('missing counts remain unknown and zero views have undefined CTR',()=>{const d=doc();assert.equal(photoTotals(d,null)[0].views,null);const s=report();s.rows[0].views=0;s.rows[0].clicks=0;assert.equal(photoTotals(d,s)[0].ctr,null);s.rows[0].views=null;assert.equal(photoTotals(d,s)[0].views,null);});
test('weighted CTR, threshold per every photo, ties',()=>{const d=doc(),s=report();let t=photoTotals(d,s);assert.deepEqual(resultByCTR(d,t).leaders,['B']);s.rows.push({...s.rows[0],start:'2026-12-15T12:00:00Z',end:'2026-12-15T12:30:00Z',views:900,clicks:10});t=photoTotals(d,s);assert.equal(t[0].ctr,2);s.rows[1].views=99;assert.equal(resultByCTR(d,photoTotals(d,s)).status,'collecting');s.rows[1].views=100;s.rows[1].clicks=2;assert.deepEqual(resultByCTR(d,photoTotals(d,s)).leaders,['A','B']);});
test('overlapping intervals are never double-counted',()=>{const s=report();s.rows.push({...s.rows[0]});assert.equal(photoTotals(doc(),s)[0].views,null);});
test('daily totals and snapshot deltas cannot become per-photo performance',()=>{for(const granularity of ['DAY','CUMULATIVE_DELTA']){const d=doc(),s=report();s.granularity=granularity;d.statistics=[s];assert.throws(()=>validateDocument(d));assert.equal(photoTotals(d,s)[0].views,null);}const d=doc(),s=report();s.granularity='CUMULATIVE_DELTA';s.photo_attribution_verified=false;s.rows.forEach(r=>r.variant=null);d.statistics=[s];validateDocument(d);});
test('no simulated confirmation, no invented owner decision',()=>{let d=doc();d.status='approved';assert.throws(()=>validateDocument(d));d=doc();d.events=[{simulated:true,display_confirmed:true}];assert.throws(()=>validateDocument(d));});
const env=k=>({SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture-private',SUPABASE_ANON_KEY:'public',PULT_OWNER_ID:'owner',PULT_CAMPAIGNS_WORKER_TOKEN:'w'.repeat(40)})[k];
const req=(body,owner=false)=>new Request('https://fixture.test',{method:'POST',headers:owner?{Authorization:'Bearer owner'}:{'x-worker-token':'w'.repeat(40)},body:JSON.stringify(body)});
test('unauthenticated users and other accounts denied, owner cannot write',async()=>{const h=createHandler(env,async()=>Response.json({id:'other'}));assert.equal((await h(new Request('https://fixture.test'))).status,401);assert.equal((await h(new Request('https://fixture.test',{headers:{Authorization:'Bearer x'}}))).status,403);const own=createHandler(env,async()=>Response.json({id:'owner'}));assert.equal((await own(req({operation:'publish'},true))).status,405);});
test('worker uploads verify actual bytes, reject browser worker access',async()=>{const h=createHandler(env,async()=>Response.json([]));let r=await h(req({operation:'file',sha256:'a'.repeat(64),mime:'image/png',data_base64:btoa('invalid')}));assert.equal(r.status,400);r=await h(new Request('https://fixture.test',{headers:{'x-worker-token':'w'.repeat(40),Origin:'https://radikrifatovichs-lang.github.io'}}));assert.equal(r.status,403);});
test('draft publication is immutable, cannot skip revisions',async()=>{const d=doc();d.plan_sha256=await sha(JSON.stringify(canonical(d.plan)));let stored;const h=createHandler(env,async(url,opts)=>{if(url.includes('revision=eq.'))return Response.json(stored?[{document_sha256:stored.document_sha256}]:[]);if(url.includes('order=revision.desc'))return Response.json([]);if(opts.method==='POST'){stored=JSON.parse(opts.body);return Response.json([stored]);}return Response.json([]);});assert.equal((await h(req({operation:'publish',document:d}))).status,200);assert.equal((await h(req({operation:'publish',document:d}))).status,200);d.title='changed';assert.equal((await h(req({operation:'publish',document:d}))).status,409);});
test('a valid-looking approval reference without actual queue decision is denied',async()=>{const d=doc();d.plan_sha256=await sha(JSON.stringify(canonical(d.plan)));d.status='approved';d.pilot_decision={approval_id:'12345678-1234-1234-1234-123456789012',content_hash:'a'.repeat(64),plan_sha256:d.plan_sha256};const h=createHandler(env,async()=>Response.json([]));assert.equal((await h(req({operation:'publish',document:d}))).status,409);});
for (const market of ['ozon','wb']) test(market+' owner threshold is versioned, read back and locked on start',async()=>{
 const d=doc(); d.market=market; d.source_kind=market==='wb'?'wb-test-register':'site-plans';
 Object.assign(d.plan,{rotation_mode:'confirmed_ad_impressions',rotation_source:'plan'});
 const rows=[{revision:1,document:d}];
 const handler=createHandler(env,async(url,opts)=>{
   if(url.includes('/auth/'))return Response.json({id:'owner'});
   if(opts.method==='POST'){rows.push(JSON.parse(opts.body));return Response.json([]);}
   return Response.json([rows.at(-1)]);
 });
 const save=(revision,limit)=>handler(req({operation:'set_threshold',id:d.id,revision,limit},true));
 assert.equal((await save(1,0)).status,400);
 assert.equal((await save(1,2.5)).status,400);
 assert.equal((await save(1,750)).status,200);
 assert.equal(rows.length,2);
 assert.equal(rows[0].document.plan.impression_limit_per_photo,100);
 assert.deepEqual(Object.values(rows[1].document.plan.variants).map(v=>v.min_impressions),[750,750]);
 assert.equal((await save(1,800)).status,409);
 rows[1].document.events.push({type:'measurement_start'});
 assert.equal((await save(2,800)).status,409);
});
