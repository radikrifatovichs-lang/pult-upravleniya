import test from 'node:test';import assert from 'node:assert/strict';
import {ledgerArticleFinance,wbArticleFinance,modelArticle} from '../article-finance.mjs';
import {productSales,articleCatalog,selectArticleOrders,articleAds,productForecast} from '../product-model.mjs';
const now=Date.parse('2026-12-18T12:00:00Z'),stamp=new Date(now).toISOString(),range={start:'2026-12-17',end:'2026-12-17'};
function ledger(article='pants_42',seller=1000,buyer=800,payout=700,quantity=1){const r=[];Object.assign(r,{0:article,2:seller,3:buyer,4:payout,5:-50,6:-10,7:-20,8:0,9:-2,10:0,11:quantity,12:0,15:46373,16:200});return r;}
const items={pants_42:{cost:200,tax_system:'УСН-доходы',usn:.01,vat:.05},pants_44:{cost:200,tax_system:'УСН-доходы',usn:.01,vat:.05}};
test('Ozon item calculation preserves refunds and subtracts each expense once',()=>{
 const raw=ledger();const data=ledgerArticleFinance([raw],items,stamp),f=data.rows[0].fields;
 assert.equal(f.net,70000-5000-1000-2000-200-20000-Math.round(80000/1.05*.06));assert.equal(data.days[0].accrual,61800);
 const refund=ledger('pants_42',-1000,-800,-700,0);refund[12]=1;refund[16]=-200;refund[5]=50;refund[6]=10;refund[7]=20;refund[9]=2;
 const net=ledgerArticleFinance([raw,refund],items,stamp).rows[0].fields;assert.equal(net.net,0);assert.equal(net.cost,0);
});
test('Ozon models group sizes, never similar colors; hidden source difference blocks profit',()=>{
 const source=ledgerArticleFinance([ledger(),ledger('pants_44')],items,stamp),snapshot={finance:{profit:{article_finance:source,monthly:{'2026-12':{operating:0,payment:0,interest:0}}}},buyouts:{observed_at:stamp,days:[{date:range.start,complete:true,finance:{seller_minor:200000,buyer_minor:160000,net_accrual_minor:123600}}]}};
 let result=productSales('ozon',snapshot,null,'pants',range,now);assert.equal(result.sales,2);assert.equal(result.totals.cost,40000);assert.equal(result.shared,0);assert.equal(result.reason,null);
 snapshot.buyouts.days[0].finance.net_accrual_minor+=101;result=productSales('ozon',snapshot,null,'pants',range,now);assert.equal(result.totals.net,null);assert.match(result.reason,/API/);
 assert.equal(modelArticle('pants_black_42','ozon'),'pants_black');assert.equal(modelArticle('pants_white_44','ozon'),'pants_white');
});
test('WB acquiring already in payout, shared fees are reconciled separately',()=>{
 const d={date:range.start,gaps:[],fields:{buyer:80000,tax:4571,net:30000},articles:[{article:'A',product_id:'1',sales:1,returns:0,before:100000,buyer:80000,payout:70000,logistics:5000,acquiring:200,storage:0,acceptance:0,fines:0,supplements:0,cost:20000,loss:0,tax:4571}]};
 const ads={complete:true,observed_at:stamp,period:range,rows:[{date:range.start,product_id:'1',spend_minor:2000}]};
 const day=wbArticleFinance([d],[{product_id:'1',article:'A'}],ads)[0];assert.equal(day.rows[0].fields.net,38429);assert.equal(day.rows[0].fields.commission,30000);
 const s={article_finance:{observed_at:stamp,products:[{product_id:'1',article:'A'}],days:[d]}};const r=productSales('wb',s,{advertising:ads},'A',range,now);assert.equal(r.totals.net,38429);assert.equal(r.shared,8429);assert.equal(r.totals.net-r.shared,30000);
});
test('Missing costs, advertising or financial days cannot turn into a zero profit',()=>{
 const s={article_finance:{observed_at:stamp,products:[{product_id:'1',article:'A'}],days:[{date:range.start,gaps:[],fields:{net:null},articles:[{product_id:'1',sales:1,returns:0,cost:null}]}]}};
 assert.equal(productSales('wb',s,null,'A',range,now).totals.net,null);assert.equal(productSales('wb',s,null,'A',{start:'2026-12-16',end:'2026-12-17'},now).totals.net,null);
 const noSales={article_finance:{observed_at:stamp,products:[{product_id:'1',article:'A'}],days:[{date:range.start,gaps:[],fields:{net:0},articles:[]}]}};
 assert.equal(productSales('wb',noSales,null,'A',range,now).totals.net,null);
 assert.equal(productSales('wb',noSales,{advertising:{complete:true,observed_at:stamp,period:range,rows:[]}},'A',range,now).totals.net,0);
});
test('Orders and advertising use exact model scope, currencies and periods',()=>{
 const rows=[{date:range.start,article:'pants_42',product_id:'1',quantity:2,cancelled_quantity:1,price_minor:100000},{date:range.start,article:'pants_44',product_id:'2',quantity:1,cancelled_quantity:0,price_minor:120000},{date:range.start,article:'other_42',product_id:'3',quantity:5,cancelled_quantity:0,price_minor:100000}];
 const s={market:'ozon',rows,campaign_orders:{period:range,rows},advertising:{observed_at:stamp,complete:true,period:range,catalog:{1:'pants_42',2:'pants_44',3:'other_42'},rows:[{date:range.start,product_id:'1',spend_minor:100},{date:range.start,product_id:'2',spend_minor:200},{date:range.start,product_id:'3',spend_minor:700}]}};
 assert.equal(selectArticleOrders('ozon',s,'pants',range).quantity,3);assert.equal(selectArticleOrders('ozon',s,'pants',range).amount,320000);assert.equal(articleAds('ozon',s,'pants',range,now),300);assert.equal(articleAds('ozon',s,'pants',range,now+41*60000),null);assert.deepEqual(articleCatalog('ozon',null,s),['other','pants']);
});
