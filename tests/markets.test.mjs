import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createHandler} from '../supabase/functions/pult-markets/core.mjs';
const token='fictional-worker-key-xxxxxxxxxxxxxxxxxxxxxxxx';
const env=k=>({SUPABASE_URL:'https://private.example',SUPABASE_SERVICE_ROLE_KEY:'server-key',SUPABASE_ANON_KEY:'public-key',PULT_OWNER_ID:'owner',GOOGLE_SERVICE_ACCOUNT_JSON:'{}'}[k]);
function fixture(user='owner',old,catalog=[]){const saved=[];const request=async(url,opt={})=>{url=String(url);if(url.endsWith('/auth/v1/user'))return Response.json({id:user});if(url.includes('pult_campaign_snapshot')&&!url.includes('worker_token_hash'))return Response.json([{payload:{items:catalog}}]);if(url.includes('worker_token_hash'))return Response.json([{worker_token_hash:createHash('sha256').update(JSON.stringify(token)).digest('hex')}]);if(url.includes('pult_ozon_commands'))return Response.json([]);if(url.includes('rpc/pult_market_write')){const b=JSON.parse(opt.body);saved.push({market:b.p_market,payload:b.p_payload});return Response.json({ok:true});}if(url.includes('/rest/v1/pult_market_snapshot')){if(opt.method==='POST'){saved.push(JSON.parse(opt.body));return Response.json(saved);}return Response.json(old?[{payload:old}]:[]);}throw Error('Unexpected external request');};return {handler:createHandler(env,request),saved};}
test('market snapshot is available only to the real owner; origin and methods are checked',async()=>{
 const f=fixture('foreign');assert.equal((await f.handler(new Request('https://api.example?market=ozon'))).status,401);
 assert.equal((await f.handler(new Request('https://api.example?market=ozon',{headers:{Authorization:'Bearer fake'}}))).status,403);
 assert.equal((await f.handler(new Request('https://api.example?market=ozon',{headers:{Origin:'https://foreign.example'}}))).status,403);
 const own=fixture();assert.equal((await own.handler(new Request('https://api.example?market=unknown',{headers:{Authorization:'Bearer fake'}}))).status,400);
 assert.equal((await own.handler(new Request('https://api.example?market=ozon',{method:'POST',headers:{Authorization:'Bearer fake'},body:'{}'}))).status,400);
 assert.equal(f.saved.length,0);
});
test('verified worker publishes a separate market; browser worker header is rejected',async()=>{
 const f=fixture();const snapshot={observed_at:new Date().toISOString(),controls:[]};
 const options={method:'POST',headers:{'x-worker-token':token},body:JSON.stringify({market:'wb',snapshot})};
 assert.equal((await f.handler(new Request('https://api.example',options))).status,200);assert.equal(f.saved[0].market,'wb');
 assert.equal((await f.handler(new Request('https://api.example',{...options,headers:{...options.headers,Origin:'https://radikrifatovichs-lang.github.io'}}))).status,403);
 assert.equal((await f.handler(new Request('https://api.example',{...options,headers:{'x-worker-token':'invalid-key-xxxxxxxxxxxxxxxxxxxxxxxx'}}))).status,403);
});
test('a failed financial refresh preserves the previous private financial copy',async()=>{
 const old={observed_at:new Date(Date.now()-90000000).toISOString(),finance:{observed_at:new Date(Date.now()-90000000).toISOString(),daily:[[40000]],source:'private'},controls:[]};
 const f=fixture('owner',old);const r=await f.handler(new Request('https://api.example',{method:'POST',headers:{'x-worker-token':token},body:JSON.stringify({market:'ozon',snapshot:{observed_at:new Date().toISOString(),controls:[],campaigns:[]}})}));
 assert.equal(r.status,200);assert.deepEqual(f.saved[0].payload.finance,old.finance);assert.equal(f.saved[0].payload.finance_error,'finance_unavailable');
});

test('routine campaign updates retain financial data that is less than 24 hours old',async()=>{
 const old={observed_at:new Date(Date.now()-7200000).toISOString(),finance:{observed_at:new Date(Date.now()-7200000).toISOString(),daily:[[40000]],source:'private'},controls:[]};
 const f=fixture('owner',old);const r=await f.handler(new Request('https://api.example',{method:'POST',headers:{'x-worker-token':token},body:JSON.stringify({market:'ozon',snapshot:{observed_at:new Date().toISOString(),controls:[],campaigns:[]}})}));
 assert.equal(r.status,200);assert.deepEqual(f.saved[0].payload.finance,old.finance);assert.equal(f.saved[0].payload.finance_error,null);
});

test('stock scope excludes attribution-only WB products and inactive archive campaigns',async()=>{
 const f=fixture('owner',null,[{id:7,name:'Active',status:9,products:[{nm_id:10},{nm_id:99,advertised:false}]},{id:8,name:'Archive',status:7,products:[{nm_id:44}]}]);
 const response=await f.handler(new Request('https://api.example',{method:'POST',headers:{'x-worker-token':token},body:JSON.stringify({operation:'stock_scope'})}));
 assert.equal(response.status,200);assert.deepEqual((await response.json()).campaigns,[{id:7,name:'Active',products:[{nm_id:10}]}]);assert.equal(f.saved.length,0);
});
