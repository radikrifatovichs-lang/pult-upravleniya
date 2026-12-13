import test from 'node:test';import assert from 'node:assert/strict';
import {validateOzonAction,ozonControl,rublesToMicro,ozonBudgetKind} from '../ozon-actions-model.mjs';
import {ozonOwnerAction,ozonWorkerAction,ozonHash} from '../supabase/functions/pult-markets/actions.mjs';
export const c={id:'123',title:'Fictional Ozon',state:'CAMPAIGN_STATE_RUNNING',advObjectType:'SKU',PaymentType:'CPC',productCampaignMode:'PRODUCT_CAMPAIGN_MODE_AUTO',budget_config:{currency:'RUB',daily:'0',weekly:'2000000000',total:'0'},products_complete:true,products:[{sku:'100',title:'Fictional product'},{sku:'101',title:'Another product'}]};
test('Ozon uses exact millionths and preserves the existing budget type',()=>{
 assert.equal(rublesToMicro('2500,01'),'2500010000');assert.equal(ozonBudgetKind(c),'weekly');assert.equal(validateOzonAction(c,{kind:'ozon_budget',budget_type:'weekly',value:rublesToMicro('2500')}).old,'2000000000');
 for(const x of ['0','-5','Infinity','1e5','1.001','9007199255'])assert.throws(()=>rublesToMicro(x));
 for(const a of [{kind:'ozon_budget',budget_type:'daily',value:'2500000000'},{kind:'ozon_budget',budget_type:'weekly',value:'0'},{kind:'ozon_budget',budget_type:'weekly',value:'2500000001'}])assert.throws(()=>validateOzonAction(c,a));
});
test('removal is scoped to actual campaign SKUs and complete product coverage',()=>{
 assert.deepEqual(validateOzonAction(c,{kind:'ozon_remove_products',skus:['101']}).skus,['101']);assert.equal(validateOzonAction(c,{kind:'ozon_remove_products',skus:['100','101']}).removes_all,true);
 for(const skus of [[],['999'],['100','100']])assert.throws(()=>validateOzonAction(c,{kind:'ozon_remove_products',skus}));
 assert.throws(()=>validateOzonAction({...c,products_complete:false},{kind:'ozon_remove_products',skus:['100']}));assert.throws(()=>validateOzonAction({...c,advObjectType:'SEARCH_PROMO'},{kind:'ozon_budget',budget_type:'weekly',value:'3000000000'}));
});
test('control digest binds Ozon market, budget, campaign state and exact product set',async()=>{
 assert.equal(await ozonHash(c),await ozonHash({...c,products:c.products.toReversed(),daily:[{views:10}]}));
 for(const change of [{products:[]},{budget_config:{...c.budget_config,weekly:'3000000000'}},{state:'CAMPAIGN_STATE_ARCHIVED'}])assert.notEqual(await ozonHash({...c,...change}),await ozonHash(c));
});
test('preview is inert and confirmation binds exact version; stale commands are blocked',async()=>{
 const commands=[];let snapshot={observed_at:new Date().toISOString(),campaigns:[c]};
 const rest=async(path,method,body)=>{if(path.startsWith('pult_market_snapshot'))return [{payload:snapshot}];if(path==='pult_ozon_commands'){commands.push(body);return [body];}if(path==='rpc/pult_ozon_confirm'){assert.equal(body.p_hash,commands[0].content_hash);return {...commands[0],status:'queued'};}throw Error(path);};
 const {command}=await ozonOwnerAction({operation:'preview',campaign_id:'123',action:{kind:'ozon_remove_products',skus:['100']}},rest);assert.equal(command.status,'preview');assert.equal(command.action.products[0].sku,'100');assert.equal((await ozonOwnerAction({operation:'confirm',id:command.id,content_hash:command.content_hash},rest)).command.status,'queued');
 snapshot.observed_at='2020-01-01';await assert.rejects(ozonOwnerAction({operation:'preview',campaign_id:'123',action:{kind:'ozon_remove_products',skus:['100']}},rest),/stale/);
});
