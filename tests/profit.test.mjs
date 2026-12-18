import test from 'node:test';import assert from 'node:assert/strict';
import {buildProfitInputs,forecastProfit,buyoutFor,excludeConfirmedDebtRepayment} from '../profit-model.mjs';
const now='2026-12-13T12:00:00Z',range={start:'2026-12-12',end:'2026-12-12'};
function fixture(){const u=[];u[1]='pants_42';u[21]=1000;u[28]=200;u[33]=.2;u[35]=20;u[42]=50;u[43]=50;u[52]='УСН-доходы';u[53]=.07;u[55]=.05;
 const l=[];l[0]='pants_44';l[11]=12;l[12]=2;l[14]=8;l[15]=46368;l[6]=-30;l[8]=-40;l[10]=-30;
 const cost=(label,v)=>[label,v];return buildProfitInputs([u],[l],[46357],[cost('Операционные расходы',3100),cost('(-) Оплата Ozon',0),cost('(-) Займ (Выплата процентов)',0)],now);}
const orders={rows:[{article:'pants_42',quantity:10,cancelled_quantity:0,price_minor:100000}]};
test('removed legacy payment category does not hide confirmed zero overheads',()=>{
 const i=buildProfitInputs([],[],[46357],[['Операционные расходы',0],['(-) Займ (Выплата процентов)',0],['(-) Оплата кредита',0]],now);
 assert.deepEqual(i.monthly['2026-12'],{operating:0,payment:0,interest:0,payment_treatment:'expense'});
 const f=fixture();f.monthly=i.monthly;assert.ok(Number.isFinite(forecastProfit(f,orders,range,100,Date.parse(now)).net));
});
test('absent legacy category does not hide real overheads or missing required cells',()=>{
 const input=rows=>buildProfitInputs([],[],[46357],rows,now).monthly['2026-12'];
 assert.equal(input([['Операционные расходы',500],['(-) Займ (Выплата процентов)',30]]).operating,500);
 for(const rows of [[['Операционные расходы',0]]]){
  const f=fixture();f.monthly={'2026-12':input(rows)};assert.equal(forecastProfit(f,orders,range,100,Date.parse(now)).net,null);
 }
});
test('30-day weighted coefficient from completed operations',()=>{const i=fixture(),b=buyoutFor(i,'pants_42');assert.equal(b.rate,.5);assert.equal(b.sample,20);assert.equal(b.kind,'Группа без размера');assert.deepEqual(i.window,{start:'2026-11-13',end:'2026-12-12',days:30,available_start:'2026-12-12',available_end:'2026-12-12'});});
test('all expense categories once, actual price, and correct VAT/USN base',()=>{const r=forecastProfit(fixture(),orders,range,100,Date.parse(now));assert.deepEqual(r.gaps,[]);assert.equal(r.expected,5);assert.equal(r.lines.revenue,5000);assert.equal(r.lines.cost,1000);assert.equal(r.lines.commission,1000);assert.equal(r.lines.acquiring,120);assert.equal(r.lines.forward,500);assert.equal(r.lines.reverse,250);assert.equal(r.lines.advertising,100);assert.equal(r.lines.other,100);assert.equal(r.lines.overhead,0);assert.ok(Math.abs(r.lines.taxes-(5000-5000/1.05+5000/1.05*.07))<1e-8);assert.ok(Math.abs(r.net-(5000-3070-r.lines.taxes))<1e-8);});
test('missing sources/taxes, stale data, ambiguous top-up prevent a false net',()=>{for(const mutate of [i=>i.items.pants_42.cost=null,i=>i.items.pants_42.tax_system='unknown',i=>i.observed_at='2026-12-01T00:00:00Z',i=>i.monthly['2026-12'].interest=null]){const i=fixture();mutate(i);assert.equal(forecastProfit(i,orders,range,100,Date.parse(now)).net,null);}assert.equal(forecastProfit(fixture(),orders,range,null,Date.parse(now)).net,null);});
test('top-up removed from overhead, actual ads retained, negative profits supported',()=>{const i=fixture();i.monthly['2026-12']={operating:31000,payment:31000,interest:0,payment_treatment:'topup'};const r=forecastProfit(i,orders,range,100000,Date.parse(now));assert.equal(r.lines.overhead,0);assert.ok(r.net<0);});
test('known cancellations generate no expected revenue or cost of goods',()=>{const r=forecastProfit(fixture(),{rows:[{...orders.rows[0],quantity:3,cancelled_quantity:3}]},range,100,Date.parse(now),{rows:[{date:range.end,cancelled_quantity:8}]} );assert.equal(r.expected,0);assert.equal(r.lines.revenue,0);assert.equal(r.lines.cost,0);assert.equal(r.lines.cancelled_logistics,300);assert.equal(r.net,-500);});

test('temporary assumption is explicit and switches only after date AND a full historical month',()=>{
 const i=fixture();i.buyout_policy={mode:'planned_until_month',rate:.25,actual_not_before:'2027-01-13'};
 let b=buyoutFor(i,'pants_42');assert.equal(b.rate,.25);assert.equal(b.sample,null);assert.equal(b.kind,'Плановый выкуп (допущение)');
 i.observed_at='2027-01-13T12:00:00Z';assert.equal(buyoutFor(i,'pants_42').rate,.25); // Short history never becomes a full month by waiting.
 i.history_start='2026-11-01';i.window.start='2026-12-14';i.window.end='2027-01-12';assert.equal(buyoutFor(i,'pants_42').rate,.25);i.window.available_end='2027-01-12';b=buyoutFor(i,'pants_42');assert.equal(b.rate,.5);assert.equal(b.sample,20);
 i.observed_at=now;assert.equal(buyoutFor(i,'pants_42').rate,.25);
 i.buyout_policy.rate=null;assert.equal(buyoutFor(i,'pants_42'),null);
});

test('confirmed December debt is excluded once from forecast and monthly net; other expenses stay',()=>{
 const i=fixture();i.monthly['2026-12']={operating:43100,payment:40000,interest:310,payment_treatment:'expense'};
 const f={profit:i,month_dates:[46357,46327],month_net:[-10000,500]};
 const corrected=excludeConfirmedDebtRepayment(f);
 assert.equal(corrected.profit.monthly['2026-12'].payment_treatment,'debt_repayment');
 assert.deepEqual(corrected.month_net,[30000,500]);assert.deepEqual(corrected.month_net_source,[-10000,500]);
 assert.equal(forecastProfit(corrected.profit,orders,range,100,Date.parse(now)).lines.overhead,10);
 assert.equal(forecastProfit(i,orders,range,100,Date.parse(now)).lines.overhead,10); // full original 43410/31
 assert.deepEqual(excludeConfirmedDebtRepayment(corrected),corrected);assert.equal(f.profit.monthly['2026-12'].payment_treatment,'expense');
});
test('debt decision does not apply to another month or silently classify a changed payment',()=>{
 const i=fixture();i.monthly={'2027-01':{operating:40000,payment:40000,interest:0,payment_treatment:'expense'}};
 const f={profit:i,month_dates:[46388],month_net:[100]};assert.equal(excludeConfirmedDebtRepayment(f),f);
 i.monthly['2026-12']={operating:50000,payment:50000,interest:0,payment_treatment:'expense'};
 assert.throws(()=>excludeConfirmedDebtRepayment(f),/source_changed/);
});

test("forecast ignores operating expenses and unresolved payments, retaining interest",()=>{const i=fixture();i.monthly["2026-12"]={interest:310,payment_treatment:"unresolved"};const r=forecastProfit(i,orders,range,100,Date.parse(now));assert.deepEqual(r.gaps,[]);assert.equal(r.lines.overhead,10);});
