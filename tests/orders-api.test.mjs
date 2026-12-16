import test from 'node:test';import assert from 'node:assert/strict';import {createHandler} from '../supabase/functions/pult-orders/core.mjs';
const worker='fictional-worker-token-at-least-32-characters',owner='fictional-owner';
const env=k=>({SUPABASE_URL:'https://fixture.local',SUPABASE_SERVICE_ROLE_KEY:'isolated-service-fixture',PULT_SUPABASE_PUBLIC_KEY:'isolated-public-fixture',PULT_OWNER_ID:owner})[k];
const snapshot=()=>({market:'wb',complete:true,observed_at:new Date().toISOString(),as_of:new Date().toISOString(),period:{start:'2026-12-12',end:'2026-12-13',timezone:'Asia/Yekaterinburg'},source:'isolated fixture',price_basis:'seller_price_before_marketplace_subsidy',includes_cancelled:true,rows:[],totals:{quantity:0,cancelled_quantity:0,amount_minor:0,unpriced_quantity:0}});
const hash=async x=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x))))].map(x=>x.toString(16).padStart(2,'0')).join('');
test('private owner route rejects anonymous/foreign owners and never mutates with a browser session',async()=>{
 let mutations=0;const h=createHandler(env,async(url,options)=>{if(url.endsWith('/auth/v1/user'))return Response.json({id:options.headers.Authorization==='Bearer owner'?owner:'foreign'});mutations++;throw Error('unexpected mutation');});
 assert.equal((await h(new Request('https://api.local/?market=wb'))).status,401);assert.equal((await h(new Request('https://api.local/?market=wb',{headers:{Authorization:'Bearer foreign'}}))).status,403);assert.equal((await h(new Request('https://api.local/',{method:'POST',headers:{Authorization:'Bearer owner'},body:'{}'}))).status,405);assert.equal(mutations,0);
});
test('a successful empty PostgREST RPC response remains successful; bad totals cannot publish',async()=>{
 let writes=0;const h=createHandler(env,async(url,options)=>{if(url.includes('worker_token_hash'))return Response.json([{worker_token_hash:await hash(worker)}]);if(url.endsWith('/rpc/pult_order_publish')){writes++;return new Response(null,{status:204});}throw Error('unexpected route');});
 const send=body=>h(new Request('https://api.local/',{method:'POST',headers:{'x-worker-token':worker},body:JSON.stringify(body)}));
 const response=await send({operation:'publish',market:'wb',snapshot:snapshot()});assert.equal(response.status,200);assert.equal((await response.json()).ok,true);assert.equal(writes,1);const bad=snapshot();bad.totals.quantity=1;assert.equal((await send({operation:'publish',market:'wb',snapshot:bad})).status,503);assert.equal(writes,1);
 assert.equal((await h(new Request('https://api.local/',{method:'POST',headers:{'x-worker-token':worker,Origin:'https://untrusted.local'},body:'{}'}))).status,403);
});

test('private publisher preserves validated Moscow campaign orders and rejects a foreign market view',async()=>{
 let saved;const h=createHandler(env,async(url,options)=>{if(url.includes('worker_token_hash'))return Response.json([{worker_token_hash:await hash(worker)}]);if(url.endsWith('/rpc/pult_order_publish')){saved=JSON.parse(options.body);return new Response(null,{status:204});}throw Error('unexpected route');});
 const s=snapshot();s.campaign_orders={...structuredClone(s),period:{...s.period,timezone:'Europe/Moscow'}};const send=()=>h(new Request('https://api.local/',{method:'POST',headers:{'x-worker-token':worker},body:JSON.stringify({operation:'publish',market:'wb',snapshot:s})}));
 assert.equal((await send()).status,200);assert.equal(saved.p_payload.campaign_orders.period.timezone,'Europe/Moscow');s.campaign_orders.market='ozon';assert.equal((await send()).status,503);
});

test('WB sales worker publishes only a bounded preliminary aggregate; owner cannot invoke it',async()=>{
 let writes=0;const h=createHandler(env,async(url,opt)=>{if(url.includes('worker_token_hash'))return Response.json([{worker_token_hash:await hash(worker)}]);if(url.endsWith('/rpc/pult_order_sales_publish')){writes++;return Response.json(true);}throw Error('unexpected');});
 const fields=Object.fromEntries(['revenue-before','revenue','commission','cost','tax','acquiring','storage','logistics','operations','ads','penalties','margin','net'].map(k=>[k,null]));
 const s={date:'2026-12-14',timezone:'Asia/Yekaterinburg',observed_at:new Date().toISOString(),quantity:2,returns_quantity:0,preliminary:true,fields,gaps:['Цена дополняется'],basis:'Test'};
 const send=(snapshot,market='wb')=>h(new Request('https://api.local/',{method:'POST',headers:{'x-worker-token':worker},body:JSON.stringify({operation:'sales_publish',market,snapshot})}));
 assert.equal((await send(s)).status,200);assert.equal(writes,1);assert.equal((await send({...s,buyer_name:'private'})).status,400);assert.equal((await send(s,'ozon')).status,400);assert.equal(writes,1);
});

test('funnel publication uses existing worker authentication and rejects foreign scope/bad data',async()=>{
 let writes=0;const h=createHandler(env,async(url,opt)=>{if(url.includes('worker_token_hash'))return Response.json([{worker_token_hash:await hash(worker)}]);if(url.endsWith('/rpc/pult_funnel_publish')){writes++;return Response.json(true);}throw Error('unexpected');});
 const f={version:1,market:'wb',status:'ready',timezone:'Europe/Moscow',observed_at:new Date().toISOString(),source:'fictional funnel',reason:'',period:{start:'2026-12-15',end:'2026-12-15'},rows:[{date:'2026-12-15',product_id:'1',visits:100,carts:20,orders:10,amount:1000}]};
 const send=(value,market='wb')=>h(new Request('https://api.local/',{method:'POST',headers:{'x-worker-token':worker},body:JSON.stringify({operation:'funnel_publish',market,funnel:value})}));
 assert.equal((await send(f)).status,200);assert.equal(writes,1);assert.equal((await send(f,'ozon')).status,400);assert.equal((await send({...f,rows:[{...f.rows[0],visits:-1}]})).status,400);assert.equal(writes,1);
});
