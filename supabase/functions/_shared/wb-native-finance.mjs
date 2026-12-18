import {calculateFacts,overlayFinancialReport} from '../../../wb-financial-facts.mjs';
import {calculateWB} from '../../../wb-finance-model.mjs';
import {withLedger} from '../../../wb-operations-model.mjs';
export async function readWBNativeBundle(env,request=fetch){
 const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');if(!base||!key)return null;
 async function read(path){const r=await request(base+'/rest/v1/'+path,{headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(20000)});if([400,404].includes(r.status))return null;if(!r.ok)throw Error('native_finance_unavailable');return (await r.json())[0]??null;}
 const facts=(await read('pult_wb_financial_facts?id=eq.1&select=payload'))?.payload;if(!facts)return null;
 const finance=await read('pult_wb_finance_state?id=eq.1&select=parameters,inputs'),ledger=await read('pult_wb_operations_state?id=eq.1&select=*');if(!finance||!ledger?.active)return null;
 const ad=(await read('pult_order_snapshot?market=eq.wb&select=payload'))?.payload?.advertising,days=calculateFacts(facts,finance.parameters,ledger,ad);
 const records=days.slice(-63).map(d=>({date:d.date,net:d.fields.net,margin:d.fields.net!==null&&d.fields.tax!==null?d.fields.net+d.fields.tax:null,'revenue-before':d.fields.before,revenue:d.fields.buyer,commission:d.fields.commission,ads:d.fields.ads,cost:d.fields.cost,operations:d.fields.operations,penalties:d.fields.fines,quantity:d.sales,returns_quantity:d.returns,gaps:d.gaps}));
 const history={records,observed_at:new Date().toISOString(),source_observed_at:facts.observed_at,source:'WB Finance API · месячная себестоимость и операции сайта · перенесённая история',timezone:'Europe/Moscow',operations_included:true,operations_revision:ledger.revision,native_finance:true};
 const pnl=await read('pult_finance_reports?id=eq.pnl&select=payload');let month=null;
 if(pnl){const report=overlayFinancialReport(pnl.payload,days,ledger,finance.parameters),starts=[],profits=[];for(let c=3;c<=report.cols;c++){let n=c,col='';for(;n;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;const start=report.cells[col+'3']?.v;if(typeof start==='number'){starts.push(start);profits.push(report.cells[col+'175']?.v??null);}}month={valueRanges:[{values:[starts]},{values:[profits]}],notices:report.notices??[]};}
 const forecast=finance.inputs?calculateWB(withLedger(finance.parameters,ledger),finance.inputs,ad):null;
 const ranges=forecast?[{values:[forecast.records.map(d=>d.date)]},...['revenue','net','ads','costs','revenue-before','commission','cost'].map(k=>({values:[forecast.records.map(d=>d.fields[k]===null?null:d.fields[k]/100)]}))]:null;
 const rate=k=>finance.parameters.settings.filter(r=>r.key===k).sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]?.value,vat=rate('vat'),usn=rate('usn');
 const articleDays=days.slice(-63).map(d=>({...d,articles:d.articles.map(a=>({...a,tax:Number.isSafeInteger(a.buyer)&&Number.isFinite(vat)&&Number.isFinite(usn)?Math.round(a.buyer/(1+vat)*usn+(d.date>'2026-09-01'?a.buyer/(1+vat)*vat:0)):null}))}));
 return {history,article_finance:{version:1,observed_at:facts.observed_at,products:finance.parameters.products,days:articleDays},article_forecast:forecast,forecast:forecast?{valueRanges:ranges,source:forecast.source,observed_at:forecast.observed_at}:null,month};
}
