import test from 'node:test';
import assert from 'node:assert/strict';
import {metrics,combinedMetrics,validateAction,validateStrategy,evaluateStrategy} from '../campaigns-model.mjs';
const c={id:1,status:9,payment:'cpc',currency:'RUB',capabilities:{bid:true,clusterBid:false,minus:false},bids:[{nm_id:10,placement:'search',value:1000,min:500,step:1}],bidder:{revision:0}};
test('ratios, associated carts/orders; spend counted only once',()=>{
 const m=metrics([{conversion:'direct',spend:100,clicks:10,views:100,carts:2,orders:1,revenue:300},{conversion:'associated',spend:100,clicks:10,views:100,carts:1,orders:1,revenue:200}],{redeemed:6,settled:10,mature:true,source:'report',start:'2026-11-01',end:'2026-11-30'});
 assert.equal(m.spend,100);assert.equal(m.cpc,10);assert.equal(m.carts,3);assert.equal(m.cpo,50);assert.equal(m.drr,20);assert.equal(m.buyout,60);assert.ok(Math.abs(m.saleCost-83.333333)<0.001);
});
test('unknown != zero; missing direct spend; incomplete carts; immature buyout',()=>{
 assert.equal(metrics([]).spend,null);assert.equal(metrics([{conversion:'associated',orders:2,revenue:100}]).spend,null);
 const m=metrics([{conversion:'direct',spend:0,clicks:0,views:0,orders:0,revenue:0}],{redeemed:0,settled:10,mature:false});
 assert.equal(m.carts,null);assert.equal(m.cpc,null);assert.equal(m.saleCost,null);assert.equal(m.buyout,null);
});
test('aggregate sale cost uses order weights, not mean of percentages',()=>{
 const a={metrics:{spend:100,orders:10,buyout:50}},b={metrics:{spend:100,orders:2,buyout:100}};
 assert.equal(combinedMetrics([a,b]).saleCost,200/7);assert.equal(combinedMetrics([a,{metrics:{...b.metrics,buyout:null}}]).saleCost,null);
});
test('CPC and CPM bids use verified item/placement, never CPC phrase bids',()=>{
 assert.equal(validateAction(c,{kind:'bid',nm_id:10,placement:'search',value:1200}).old,1000);
 for(const a of [{kind:'bid',nm_id:10,placement:'search',value:100,query:'abc'},{kind:'bid',nm_id:10,placement:'recommendations',value:1200},{kind:'bid',nm_id:10,placement:'search',value:100},{kind:'bid',nm_id:10,placement:'search',value:1000}]) assert.throws(()=>validateAction(c,a));
 assert.equal(validateAction({...c,payment:'cpm'},{kind:'bid',nm_id:10,placement:'search',value:1200}).value,1200);
 assert.throws(()=>validateAction({...c,status:7},{kind:'bid',nm_id:10,placement:'search',value:1200}));
});
const s={mode:'bid',enabled:true,nm_id:10,placement:'search',metric:'cpo',threshold:100,minViews:100,minClicks:10,minOrders:3,windowDays:7,intervalMinutes:60,minBid:500,maxBid:2000,step:100,above:'decrease',below:'hold',timezone:'Asia/Yekaterinburg'};
test('typed strategies validate applicability, minimum samples and bounds',()=>{
 assert.equal(validateStrategy(c,s).mode,'bid');assert.throws(()=>validateStrategy(c,{...s,mode:'minus'}));assert.throws(()=>validateStrategy(c,{...s,step:0}));assert.throws(()=>validateStrategy(c,{...s,minBid:3000}));assert.throws(()=>validateStrategy(c,{...s,script:'run()'}));
});
test('strategy never acts on insufficient or missing evidence; bid stays bounded',()=>{
 const campaign={...c,bids:[{...c.bids[0],value:550}]};
 assert.equal(evaluateStrategy(campaign,s,{views:100,clicks:10,orders:2,cpo:200}),null);
 assert.equal(evaluateStrategy(campaign,s,{views:100,clicks:10,orders:3,cpo:null}),null);
 assert.equal(evaluateStrategy(campaign,s,{views:100,clicks:10,orders:3,cpo:200}).value,500);
});
test('product buyout remains visible without advertising orders',()=>{assert.equal(combinedMetrics([{metrics:{spend:null,orders:null,buyout:60}}]).buyout,60);});
test('manual bid outside strategy bounds never reverses approved direction',()=>{
 assert.equal(evaluateStrategy({...c,bids:[{...c.bids[0],value:400}]},s,{views:100,clicks:10,orders:3,cpo:200}),null);
 assert.equal(evaluateStrategy({...c,bids:[{...c.bids[0],value:2500}]},s,{views:100,clicks:10,orders:3,cpo:50}),null);
});
