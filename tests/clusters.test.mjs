import test from 'node:test';
import assert from 'node:assert/strict';
import {validateAction,validateClusterStrategy,evaluateClusterStrategy,clusterMetrics} from '../campaigns-model.mjs';
import {controlHash} from '../supabase/functions/pult-campaigns/core.mjs';
const bid={value:48000,explicit:false,min:40000,max:4000000,step:100};
const row={date:'2026-12-12',spend:600,views:1000,clicks:30,carts:12,orders:6,revenue:null};
const c={id:1,status:9,payment:'cpm',currency:'RUB',placements:['search'],bids:[{nm_id:10,placement:'search',value:48000,min:40000,step:100}],capabilities:{bid:true,clusterBid:true},cluster_config:{currency:'RUB',max:4000000,step:100},products:[{nm_id:10,clusters:{active_known:true,minus_known:true,bids_known:true,rows:[{query:'фраза один',state:'active',bid:{...bid},daily:[row]},{query:'фраза два',state:'active',bid:{...bid,value:55000,explicit:true},daily:[row]},{query:'минус',state:'minus',bid:{...bid},daily:[row]}]}}]};
const strategy={mode:'cluster_bid',enabled:true,nm_id:10,query:'*',metric:'cpo',threshold:50,minViews:100,minClicks:10,minOrders:3,windowDays:7,intervalMinutes:15,minBid:40000,maxBid:60000,step:1000,above:'decrease',below:'hold',timezone:'Asia/Yekaterinburg',description:'Управление подтверждёнными кластерами'};
test('manual cluster bid binds exact item, phrase, current override and integer currency units',()=>{
 const a=validateAction(c,{kind:'cluster_bid',nm_id:10,query:'фраза один',value:50000});assert.equal(a.old,48000);assert.equal(a.old_override,null);
 assert.equal(validateAction(c,{kind:'cluster_bid',nm_id:10,query:'фраза два',value:50000}).old_override,55000);
 for(const change of [{payment:'cpc'},{currency:'USD'},{status:7},{capabilities:{clusterBid:false}}])assert.throws(()=>validateAction({...c,...change},{kind:'cluster_bid',nm_id:10,query:'фраза один',value:50000}));
 for(const action of [{nm_id:99,query:'фраза один',value:50000},{nm_id:10,query:'минус',value:50000},{nm_id:10,query:'неизвестная',value:50000},{nm_id:10,query:'фраза один',value:39900},{nm_id:10,query:'фраза один',value:50001},{nm_id:10,query:'фраза один',value:4000100}])assert.throws(()=>validateAction(c,{kind:'cluster_bid',...action}));
});
test('missing minus-list or bid coverage cannot authorize a cluster write',()=>{
 const changed=structuredClone(c);changed.products[0].clusters.minus_known=false;assert.throws(()=>validateAction(changed,{kind:'cluster_bid',nm_id:10,query:'фраза один',value:50000}));
});
test('cluster totals do not invent missing revenue, zero clicks or unseen rows',()=>{
 const m=clusterMetrics([row],'2026-12-01','2026-12-12');assert.equal(m.cpo,100);assert.equal(m.drr,null);assert.equal(clusterMetrics([]).spend,null);assert.equal(clusterMetrics([{...row,clicks:0}]).cpc,null);
});
test('cluster strategy validates scope, evidence and all bounds, keeping CPC and arbitrary scripts out',()=>{
 assert.equal(validateClusterStrategy(c,strategy).query,'*');
 for(const s of [{...strategy,minViews:99},{...strategy,minOrders:0},{...strategy,metric:'drr'},{...strategy,maxBid:4000100},{...strategy,query:'минус'},{...strategy,script:'execute'}])assert.throws(()=>validateClusterStrategy(c,s));
 assert.doesNotThrow(()=>validateClusterStrategy(c,{...strategy,metric:'cpc',minOrders:0,query:'фраза один'}));
});
test('automatic actions cover only the confirmed active scope and never reverse approved direction',()=>{
 const actions=evaluateClusterStrategy(c,strategy,'2026-12-06','2026-12-12');assert.equal(actions.length,2);assert.equal(actions[0].value,47000);assert.equal(actions[1].value,54000);
 assert.equal(evaluateClusterStrategy(c,{...strategy,query:'фраза два'},'2026-12-06','2026-12-12').length,1);
 assert.equal(evaluateClusterStrategy({...c,status:11},strategy,'2026-12-06','2026-12-12').length,0);
 const changed=structuredClone(c);changed.products[0].clusters.rows[0].bid.value=39000;changed.products[0].clusters.rows[1].daily=[{...row,orders:null}];assert.deepEqual(evaluateClusterStrategy(changed,strategy,'2026-12-06','2026-12-12'),[]);
});
test('control digest binds cluster membership, overrides and strategy revision, not statistics ordering',async()=>{
 const before=await controlHash(c),same=structuredClone(c);same.products[0].clusters.rows.reverse();same.products[0].clusters.rows[0].daily=[];assert.equal(await controlHash(same),before);
 for(const mutate of [x=>{x.products[0].clusters.rows[0].state='minus';},x=>{x.products[0].clusters.rows[0].bid.explicit=true;},x=>{x.cluster_bidder={revision:1};}]){const changed=structuredClone(c);mutate(changed);assert.notEqual(await controlHash(changed),before);}
});
