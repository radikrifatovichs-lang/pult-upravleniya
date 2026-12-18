import {OZON_REPORTS,column,validateReport} from '../../../finance-reports-model.mjs';
import {captureRnpInputs,encodeRnpInputs} from './rnp-source.mjs';
import {googleAssertion} from '../pult-markets/finance.mjs';
const BOOK='1Lv-g-7DlOwwWItzruuyM_TChweMwKuVgOelvX53wOVA';
export async function captureOzonReport(id,env,request=fetch){
 const title=OZON_REPORTS.find(([key])=>key===id)?.[1];if(!title)throw Error('invalid_ozon_report');
 if(id==='ozon_daily'){const inputs=await captureRnpInputs('ozon',env,request),report=inputs.template;delete inputs.template;report.rnp_inputs_gzip=await encodeRnpInputs(inputs);return validateReport(report);}
 const assertion=await googleAssertion(JSON.parse(env('GOOGLE_SERVICE_ACCOUNT_JSON')??''));
 const auth=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(15000)});if(!auth.ok)throw Error('source_auth_unavailable');
 const token=(await auth.json()).access_token,base='https://sheets.googleapis.com/v4/spreadsheets/'+BOOK;
 async function read(query){const r=await request(base+'?'+new URLSearchParams(query),{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('ozon_report_source_unavailable');return r.json();}
 const meta=await read({fields:'properties(title),sheets(properties(sheetId,title,gridProperties),rowGroups(range,depth,collapsed),merges)'}),sh=meta.sheets.find(s=>s.properties.title===title);if(!sh)throw Error('ozon_report_tab_missing');
 const grid=sh.properties.gridProperties,N=grid.rowCount,M=grid.columnCount;if(N>5000||M>200||N*M>1000000)throw Error('ozon_report_bounds_changed');
 const report={id,title,book:meta.properties.title,source_sheet_id:sh.properties.sheetId,source_kind:'daily_table_fallback',observed_at:new Date().toISOString(),rows:N,cols:M,frozen_rows:grid.frozenRowCount??0,frozen_cols:grid.frozenColumnCount??0,merges:sh.merges??[],groups:(sh.rowGroups??[]).map(g=>({start:g.range.startIndex,end:g.range.endIndex,depth:g.depth,collapsed:g.collapsed??false})),cells:{}};
 for(let start=1;start<=N;start+=Math.max(1,Math.floor(50000/M))){const end=Math.min(N,start+Math.floor(50000/M)-1),data=await read({ranges:`'${title}'!A${start}:${column(M)}${end}`,includeGridData:'true',fields:'sheets(data(startRow,startColumn,rowData(values(userEnteredValue,effectiveValue,formattedValue,effectiveFormat(numberFormat,textFormat(bold))))))'});
  for(const sheet of data.sheets??[])for(const block of sheet.data??[])for(const [i,row] of (block.rowData??[]).entries())for(const [j,cell] of (row.values??[]).entries()){
   const effective=cell.effectiveValue??{},entered=cell.userEnteredValue??{},text=cell.formattedValue??'';if(!Object.keys(effective).length&&!Object.keys(entered).length&&!text)continue;
   const c={text,origin:'daily_table_fallback',format:cell.effectiveFormat?.numberFormat?.type??'TEXT'};
   for(const k of ['numberValue','stringValue','boolValue'])if(k in effective)c.v=effective[k];
   if(effective.errorValue)c.error=effective.errorValue.type??'source_error';if(entered.formulaValue)c.formula=entered.formulaValue;if(['numberValue','stringValue','boolValue'].some(k=>k in entered))c.literal=true;if(cell.effectiveFormat?.textFormat?.bold)c.bold=true;
   report.cells[column((block.startColumn??0)+j+1)+((block.startRow??0)+i+1)]=c;
  }
 }
 return validateReport(report);
}
