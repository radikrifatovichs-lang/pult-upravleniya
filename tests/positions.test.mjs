import test from 'node:test';import assert from 'node:assert/strict';
import {validatePositionStrategy,evaluatePositionStrategy,validateClusterStrategy} from '../campaigns-model.mjs';
const c={id:1,status:9,payment:'cpm',currency:'RUB',capabilities:{clusterBid:true},products:[{nm_id:10,clusters:{active_known:true,minus_known:true,bids_known:true,rows:[{query:'брюки',state:'active',bid:{value:48000,explicit:false,min:40000,max:4000000,step:100}}]}}]};
const s={mode:'cluster_position',enabled:true,nm_id:10,query:'брюки',targetPosition:10,maxBid:60000,step:1000,intervalMinutes:5,region:'Москва',timezone:'Asia/Yekaterinburg'};
const obs={source:'visible_search',region:'Москва',profile:'server Chrome :47 · RANAN',query:'брюки',item:10,status:'found',rank:15,sampleSize:40,observed_at:new Date().toISOString()};
test('simple position strategy binds exact active CPM cluster, Moscow, target and rate bounds',()=>{
 assert.deepEqual(validateClusterStrategy(c,s),s);
 for(const a of [{...s,query:'*'},{...s,region:'Екатеринбург'},{...s,maxBid:47000},{...s,step:99},{...s,targetPosition:0},{...s,intervalMinutes:1},{...s,minimumClicks:1}])assert.throws(()=>validatePositionStrategy(c,a));
 assert.throws(()=>validatePositionStrategy({...c,payment:'cpc'},s));
});
test('actual rank raises or lowers by one step and respects exact target and bounds',()=>{
 assert.equal(evaluatePositionStrategy(c,s,obs).value,49000);assert.equal(evaluatePositionStrategy(c,s,{...obs,rank:4}).value,47000);assert.equal(evaluatePositionStrategy(c,s,{...obs,rank:10}),null);
 assert.equal(evaluatePositionStrategy(c,{...s,maxBid:48000},obs),null);
 assert.equal(evaluatePositionStrategy(c,s,{...obs,status:'not_found',rank:null}).value,49000);assert.equal(evaluatePositionStrategy(c,s,{...obs,status:'not_found',rank:null,sampleSize:5}),null);
});
test('unavailable, stale, wrong region/query/item/profile or aggregate position never changes rates',()=>{
 for(const o of [{...obs,status:'unavailable'},{...obs,source:'daily_average'},{...obs,region:'Казань'},{...obs,item:11},{...obs,query:'другое'},{...obs,profile:'other'},{...obs,observed_at:'2020-01-01'},{...obs,rank:0},{...obs,sampleSize:0}])assert.equal(evaluatePositionStrategy(c,s,o),null);
 assert.equal(evaluatePositionStrategy({...c,status:11},s,obs),null);assert.equal(evaluatePositionStrategy(c,{...s,enabled:false},obs),null);
});
test('read-only connection may save an inactive position plan but cannot enable it',()=>{
 const readonly={...c,write_access:{ready:false}};assert.throws(()=>validatePositionStrategy(readonly,s));assert.doesNotThrow(()=>validatePositionStrategy(readonly,{...s,enabled:false}));
});
