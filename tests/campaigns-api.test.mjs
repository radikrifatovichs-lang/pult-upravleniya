import test from 'node:test';import assert from 'node:assert/strict';
import {createHandler,controlHash} from '../supabase/functions/pult-campaigns/core.mjs';
const campaign={write_access:{ready:true},id:1,name:'Test',status:9,currency:'RUB',payment:'cpc',bids:[{nm_id:10,placement:'search',value:1000,min:500,step:1}],capabilities:{bid:true},bidder:{revision:0}};
async function setup(){
 let snapshot={observed_at:new Date().toISOString(),items:[{...campaign,control_hash:await controlHash(campaign)}]},commands=[];
 const store={getSnapshot:async()=>snapshot,listCommands:async()=>commands,preview:async c=>(commands.push(c),c),confirm:async(id,hash)=>{const c=commands.find(c=>c.id===id&&c.content_hash===hash);if(!c||c.status!=='preview')throw Object.assign(new Error(),{status:409});c.status='queued';return c;}};
 const env=k=>({SUPABASE_URL:'https://test',PULT_OWNER_ID:'owner',PULT_SUPABASE_PUBLIC_KEY:'public',PULT_CAMPAIGNS_WORKER_TOKEN:'w'.repeat(40)})[k];
 const handler=createHandler(env,async()=>Response.json({id:'owner'}),store);
 const req=(body,headers={Authorization:'Bearer ok',Origin:'https://radikrifatovichs-lang.github.io'})=>handler(new Request('https://test/functions/v1/pult-campaigns',{method:body?'POST':'GET',headers:{...headers,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}));
 return {req,commands,setSnapshot:s=>snapshot=s};
}
test('owner-only, foreign origins and worker-browser separation',async()=>{const {req}=await setup();assert.equal((await req(null,{})).status,401);assert.equal((await req(null,{Origin:'https://evil',Authorization:'Bearer ok'})).status,403);assert.equal((await req(null,{'x-worker-token':'w'.repeat(40),Origin:'https://radikrifatovichs-lang.github.io'})).status,403);assert.equal((await req()).status,200);});
test('preview does not queue; confirmation uses exact hash; no-store',async()=>{const {req,commands}=await setup();const response=await req({operation:'preview',campaign_id:1,action:{kind:'bid',nm_id:10,placement:'search',value:1200}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const {command}=await response.json();assert.equal(commands[0].status,'preview');assert.equal((await req({operation:'confirm',id:command.id,content_hash:'0'.repeat(64)})).status,409);assert.equal((await req({operation:'confirm',id:command.id,content_hash:command.content_hash})).status,200);});
test('stale and unknown snapshots block mutations, never turn unknown into no campaigns',async()=>{const {req,setSnapshot}=await setup();setSnapshot(null);assert.equal((await req()).status,503);setSnapshot({observed_at:'2020-01-01T00:00:00Z',items:[campaign]});assert.equal((await req({operation:'preview',campaign_id:1,action:{kind:'bid',nm_id:10,placement:'search',value:1200}})).status,409);});
test('private digest authenticates the worker without exporting its credential',async()=>{
 const {hash}=await import('../supabase/functions/pult-campaigns/core.mjs');const credential='private-fictional-worker-key'.repeat(2),digest=await hash(credential);
 const env=k=>({SUPABASE_URL:'https://test',PULT_OWNER_ID:'owner'})[k];let authCalls=0;
 const handler=createHandler(env,async()=>{authCalls++;return Response.json({id:'owner'});},{workerHash:async()=>digest,work:async()=>[]});
 const req=(token,origin)=>handler(new Request('https://test/functions/v1/pult-campaigns',{headers:{'x-worker-token':token,...(origin?{Origin:origin}:{})}}));
 assert.equal((await req(credential)).status,200);assert.equal((await req('wrong')).status,403);assert.equal((await req(credential,'https://radikrifatovichs-lang.github.io')).status,403);assert.equal(authCalls,0);
});
test('control version survives PostgreSQL JSONB key ordering and WB item ordering',async()=>{
 const other={...campaign,bids:[...campaign.bids,{nm_id:20,placement:'recommendations',value:5000,min:1000,step:1}],capabilities:{bid:true,clusterBid:false,minus:false}};
 const roundtrip={...other,bids:other.bids.toReversed().map(b=>({step:b.step,min:b.min,value:b.value,placement:b.placement,nm_id:b.nm_id})),capabilities:{minus:false,clusterBid:false,bid:true}};
 assert.equal(await controlHash(other),await controlHash(roundtrip));
 assert.notEqual(await controlHash({...other,placements:['search']}),await controlHash({...other,placements:['recommendations']}));
});
test('owner session probe stays private and does not depend on metrics or campaign data',async()=>{
 const env=k=>({SUPABASE_URL:'https://test',PULT_OWNER_ID:'owner',PULT_SUPABASE_PUBLIC_KEY:'public'})[k];
 const req=()=>new Request('https://test/functions/v1/pult-campaigns?session=1',{headers:{Authorization:'Bearer fictional',Origin:'https://radikrifatovichs-lang.github.io'}});
 const store={getSnapshot:async()=>{throw Error('snapshot unavailable');}};
 const owner=createHandler(env,async()=>Response.json({id:'owner'}),store);const response=await owner(req());assert.equal(response.status,200);assert.deepEqual(await response.json(),{owner:true});
 const foreign=createHandler(env,async()=>Response.json({id:'someone-else'}),store);assert.equal((await foreign(req())).status,403);
 assert.equal((await owner(new Request('https://test/?session=1'))).status,401);
});
test('cluster preview binds the exact override and coexists with the existing minus controller',async()=>{
 const {req,setSnapshot,commands}=await setup();const c={...campaign,payment:'cpm',capabilities:{clusterBid:true},bidder:{managed_by:'wb-phrase-watch',revision:2},cluster_config:{currency:'RUB',step:100,max:4000000},products:[{nm_id:10,clusters:{active_known:true,minus_known:true,bids_known:true,rows:[{query:'exact phrase',state:'active',bid:{value:48000,explicit:false,min:40000,max:4000000,step:100}}]}}]};
 setSnapshot({observed_at:new Date().toISOString(),items:[c]});
 const response=await req({operation:'preview',campaign_id:1,action:{kind:'cluster_bid',nm_id:10,query:'exact phrase',value:50000}});assert.equal(response.status,200);const {command}=await response.json();assert.equal(command.action.old_override,null);assert.equal(command.action.value,50000);assert.equal(commands[0].status,'preview');
 c.products[0].clusters.rows[0].state='minus';assert.equal((await req({operation:'preview',campaign_id:1,action:{kind:'cluster_bid',nm_id:10,query:'exact phrase',value:50000}})).status,400);
});

test('owner preview cannot spend through a read-only or unconfigured WB connection',async()=>{
 const {req,setSnapshot}=await setup();for(const write_access of [undefined,{ready:false}]){setSnapshot({observed_at:new Date().toISOString(),items:[{...campaign,write_access}]});assert.equal((await req({operation:'preview',campaign_id:1,action:{kind:'bid',nm_id:10,placement:'search',value:1200}})).status,409);}
});
