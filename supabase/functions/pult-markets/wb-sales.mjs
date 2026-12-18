import {applyHistoryOperations,yearTotals} from '../../../wb-operations-model.mjs';
import {readWBSalesHistory} from '../pult-metrics/wb-history.mjs';
import {googleAssertion} from './finance.mjs';
import {readWBNativeBundle} from '../_shared/wb-native-finance.mjs';
async function readLedger(env,request){
 const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');if(!base||!key)return null;
 const r=await request(base+'/rest/v1/pult_wb_operations_state?id=eq.1&select=*',{headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('wb_operations_unavailable');return (await r.json())[0]??null;
}
export async function wbSalesBasis(env,request){
 const book=env('GOOGLE_SHEET_ID');if(!/^[\w-]{20,128}$/.test(book??''))throw Error('wb_finance_unconfigured');
 const assertion=await googleAssertion(JSON.parse(env('GOOGLE_SERVICE_ACCOUNT_JSON')??''));
 const auth=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(15000)});if(!auth.ok)throw Error('google_auth_unavailable');
 const url=new URL('https://sheets.googleapis.com/v4/spreadsheets/'+book+'/values:batchGet');url.searchParams.append('ranges',"'P&L26'!B1:Y180");url.searchParams.set('valueRenderOption','UNFORMATTED_VALUE');const r=await request(url,{headers:{Authorization:'Bearer '+(await auth.json()).access_token},signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('wb_sheet_unavailable');
 const rows=(await r.json()).valueRanges?.[0]?.values??[];
 const ledger=await readLedger(env,request),dates=rows[2]?.slice(1)??[],monthlies=ledger?.active?yearTotals(ledger.operations,ledger.import_year):[];
 const projected=rows.map((r,i)=>({row:i+1,label:String(r[0]??''),values:r.slice(1)})).filter(r=>/операц|процент|чистая прибыль|внесен|кредит/i.test(r.label));
 const ops=projected.find(r=>r.label==='Операционные расходы'),old=ops?[...ops.values]:[];
 if(ledger?.active)for(let i=0;i<dates.length;i++){if(typeof dates[i]!=='number')continue;const month=new Date(Date.UTC(1899,11,30)+dates[i]*86400000).toISOString().slice(0,7),m=monthlies.find(x=>x.month===month);if(!m)continue;if(ops)ops.values[i]=m.operating_minor/100;const net=projected.find(r=>r.row===175);if(net&&typeof net.values[i]==='number'&&typeof old[i]==='number')net.values[i]+=(Math.round(old[i]*100)-m.operating_minor)/100;}
 return {observed_at:new Date().toISOString(),source:'P&L26 WB'+(ledger?.active?' · операции из журнала сайта':''),month_dates:dates,rows:projected,operations_revision:ledger?.active?ledger.revision:null};
}
export async function wbSalesHistory(env,request){
 const native=await readWBNativeBundle(env,request);if(native)return native.history;
 const book=env('GOOGLE_SHEET_ID');if(!/^[\w-]{20,128}$/.test(book??''))throw Error('wb_finance_unconfigured');
 const assertion=await googleAssertion(JSON.parse(env('GOOGLE_SERVICE_ACCOUNT_JSON')??''));
 const auth=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(15000)});if(!auth.ok)throw Error('google_auth_unavailable');
 try{const history=await readWBSalesHistory(request,(await auth.json()).access_token,book);return applyHistoryOperations(history,await readLedger(env,request));}catch(e){return {error:/^history_[a-z_]+$/.test(e.message)?e.message:'history_unavailable'};}
}
