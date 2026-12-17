import test from 'node:test';
import assert from 'node:assert/strict';
import '../finance-completeness.js';
const check=(...a)=>globalThis.PultFinanceCompleteness.assess(...a);
const now=Date.parse('2026-12-17T04:30:00Z'),day='2026-12-16';
function fixture(sold=9,returned=0,net=3267600){
 const daily=Array.from({length:90},()=>[0]);daily[0]=[46372];daily[11]=[sold];daily[13]=[net/100];daily[16]=[returned];
 return {finance:{observed_at:'2026-12-17T04:01:00Z',daily,scope:['Все группы','','','','Итого'],profit:{items:{test:{usn:0,vat:0,tax_system:'УСН-доходы'}}}},buyouts:{version:1,market:'ozon',complete:true,price_basis:'seller_before_marketplace_discount',observed_at:'2026-12-17T04:18:00Z',period:{start:day,end:day,timezone:'Europe/Moscow'},days:[{date:day,complete:true,net_accrual_minor:net}],rows:[{date:day,product_id:'123',sold_quantity:sold,returned_quantity:returned,sales_minor:net>0?net:0,returns_minor:net<0?-net:0,net_minor:net}]}};
}
const range={start:day,end:day};
test('withholds result when reported sales are absent from table, even with numeric zero cells',()=>{
 const f=fixture();f.finance.daily[11]=[0];f.finance.daily[13]=[0];
 const r=check(f.finance,f.buyouts,range,now);assert.equal(r.ready,false);assert.deepEqual(r.incomplete_days,[day]);
});
test('matched sales and revenue allow calculation without substituting independent amounts',()=>{
 const f=fixture();const before=JSON.stringify(f);assert.equal(check(f.finance,f.buyouts,range,now).ready,true);assert.equal(JSON.stringify(f),before);
});
test('zero net revenue from equal sales and returns remains valid, with costs',()=>{
 const f=fixture(3,3,0);f.buyouts.rows[0].sales_minor=100000;f.buyouts.rows[0].returns_minor=100000;f.finance.daily[79]=[150];f.buyouts.days[0].net_accrual_minor=-15000;assert.equal(check(f.finance,f.buyouts,range,now).ready,true);
});
test('true day without sales permits expenses, not an invented missing-sales warning',()=>{
 const f=fixture(0,0,0);f.buyouts.rows=[];f.finance.daily[79]=[150];f.buyouts.days[0].net_accrual_minor=-15000;assert.equal(check(f.finance,f.buyouts,range,now).ready,true);
});
test('one incomplete day withholds a multi-day total',()=>{
 const f=fixture();for(const r of f.finance.daily)r.push(r[0]);f.finance.daily[0][1]=46371;f.finance.daily[11][0]=0;f.finance.daily[13][0]=0;
 f.buyouts.period.start='2026-12-15';f.buyouts.days.push({date:'2026-12-15',complete:true,net_accrual_minor:3267600});f.buyouts.rows.push({...f.buyouts.rows[0],date:'2026-12-15'});
 assert.equal(check(f.finance,f.buyouts,{start:'2026-12-15',end:day},now).ready,false);
});
test('missing coverage, stale source, duplicate rows and unknown amounts never confirm completeness',()=>{
 for(const change of [f=>{f.buyouts.days=[];},f=>{f.buyouts.observed_at='2026-12-17T01:00:00Z';},f=>{f.buyouts.rows.push({...f.buyouts.rows[0]});},f=>{f.buyouts.rows[0].net_minor=null;},f=>{f.finance.daily[13][0]='';},f=>{f.finance.scope[0]='Одна группа';}]){
  const f=fixture();change(f);assert.equal(check(f.finance,f.buyouts,range,now).ready,false);
 }
});
test('unconfirmed return amount and return count differences withhold the result',()=>{
 const f=fixture(0,1,-349300);assert.equal(check(f.finance,f.buyouts,range,now).ready,true);f.finance.daily[16][0]=0;assert.equal(check(f.finance,f.buyouts,range,now).ready,false);
});
test('matched sales do not hide missing costs; acquisition credits and advertising counted once',()=>{
 const f=fixture();f.finance.daily[104-25]=[120];f.finance.daily[103-25]=[100];f.finance.daily[106-25]=[30];f.buyouts.days[0].net_accrual_minor=3262600;
 assert.equal(check(f.finance,f.buyouts,range,now).ready,true);
 f.finance.daily[104-25]=[110];assert.equal(check(f.finance,f.buyouts,range,now).ready,false);
});
test('legacy day coverage without independent financial total cannot confirm profit',()=>{
 const f=fixture();delete f.buyouts.days[0].net_accrual_minor;assert.equal(check(f.finance,f.buyouts,range,now).ready,false);
});
test('different global tax settings cannot silently certify net profit',()=>{
 const f=fixture();f.finance.profit.items.test={usn:0.01,vat:0.05,tax_system:'УСН-доходы'};f.finance.daily[39-25]=[1000];f.finance.daily[105-25]=[70];
 assert.equal(check(f.finance,f.buyouts,range,now).ready,false);
 f.finance.daily[105-25]=[57.14];assert.equal(check(f.finance,f.buyouts,range,now).ready,true);
});
