import {googleAssertion} from '../pult-markets/finance.mjs';
import {calculateRnp} from '../../../rnp-model.mjs';
import {column} from '../../../finance-reports-model.mjs';
const BOOKS={wb:'1-xnHxUyAnkRzkqzA9MLZJZsgpkAHDJxsp4Nx0Ph6qAM',ozon:'1Lv-g-7DlOwwWItzruuyM_TChweMwKuVgOelvX53wOVA'};
// Fixed business tabs only. Never read Настройки, credentials, customer/order addresses.
export const RNP_SOURCES={
 wb:{catalog:['Порядок',2,5],unit:['ЮнитТехничкаРНП',1,20],orders:['ЗаказыWB',1,16],sales:['ПродажиWB',1,17],ads:['СтатистикаРК',1,29],funnel:['Воронка_продаж_api',1,20],finance:['Реализация_дейли',1,35],stock:['История_Остатков',18,97],comments:['Блокнотик',1,58]},
 ozon:{catalog:['Порядок',2,4],orders:['Аналитика',1,18],ads:['РекламаЛК',1,24],finance:['НачисленияЛК',1,27],comments:['Блокнотик',1,62],stock:['История_Остатков',18,97]}
};
const val=(r,i)=>r[i]??null,id=v=>v==null?'':String(v),num=v=>typeof v==='number'&&Number.isFinite(v),date=v=>num(v)?Math.floor(v):null;
export function packRnpInputs(market,sheets,observedAt,rates={}){
 if(!BOOKS[market])throw Error('invalid_rnp_market');const result={version:1,market,observed_at:observedAt,rates,sources:{},catalog:[],unit:[],orders:[],sales:[],ads:[],funnel:[],finance:[],stock:[],comments:[]};
 const record=(key,row)=>result[key].push(row);for(const [key,spec]of Object.entries(RNP_SOURCES[market])){
  const table=sheets[key];result.sources[key]={sheet:spec[0],available:Array.isArray(table),rows:table?.length??0};if(!Array.isArray(table))continue;
  if(key==='catalog'){for(const r of table.slice(1))if(r[1]&&r[2])record(key,{id:id(r[1]),article:id(r[2]),group:id(r[3])});continue;}
  if(key==='stock'){const dates=table[0]??[];for(const r of table.slice(2))if(r[2])for(let c=5;c<dates.length;c++)if(date(dates[c])&&num(r[c]))record(key,{article:id(r[2]),date:date(dates[c]),quantity:r[c]});continue;}
  if(key==='comments'){const dates=table[0]??[];for(const r of table.slice(1))if(r[1])for(let c=3;c<dates.length;c++)if(date(dates[c])&&r[c])record(key,{article:id(r[1]),date:date(dates[c]),text:String(r[c])});continue;}
  for(const r of table.slice(1)){
   if(market==='wb'){
    if(key==='unit'&&r[0]&&r[1])record(key,{id:id(r[0]),article:id(r[1]),group:id(r[19]),price:val(r,6),cost:val(r,7),commission:val(r,8),buyout:val(r,9),forward:val(r,10),logistics:val(r,11),acquiring:val(r,13),profit:val(r,3),margin:val(r,4)});
    if(key==='orders'&&date(r[7]))record(key,{article:id(r[1]),id:id(r[5]),cancelled:r[6]===true,date:date(r[7]),amount:val(r,8),spp:val(r,9),group:id(r[14])});
    if(key==='sales'&&date(r[8]))record(key,{article:id(r[1]),id:id(r[7]),date:date(r[8]),buyer:val(r,5),before:val(r,6),cost:val(r,11),group:id(r[14])});
    if(key==='ads'&&date(r[20]))record(key,{article:id(r[24]),id:id(r[5]),date:date(r[20]),kind:id(r[2]),views:val(r,7),clicks:val(r,8),spend:val(r,13),cart:val(r,14),orders:val(r,15),amount:val(r,18),group:id(r[27])});
    if(key==='funnel'&&date(r[17]))record(key,{article:id(r[1]),id:id(r[0]),date:date(r[17]),clicks:val(r,4),cart:val(r,5),orders:val(r,6),amount:val(r,7),buyouts:val(r,8),buyout_amount:val(r,9),cancelled:val(r,10),cancel_amount:val(r,11),local:val(r,16),group:id(r[19])});
    if(key==='finance'&&date(r[6]))record(key,{article:id(r[3]),id:id(r[2]),date:date(r[6]),group:id(r[7]),before:val(r,8),buyer:val(r,9),payout:val(r,10),refund:val(r,11),logistics:val(r,12),acquiring:val(r,14),fines:val(r,15),storage:val(r,17),other:val(r,19),sales:val(r,20),returns:val(r,21),orders:val(r,22),cost:val(r,25),cost_return:val(r,26),loyalty:val(r,30)});
   }else{
    if(key==='orders'&&date(r[2]))record(key,{article:id(r[0]),id:id(r[1]),date:date(r[2]),views:val(r,3),clicks:val(r,5),cart:val(r,6),quantity:val(r,7),cancelled:val(r,8),returns:val(r,9),amount:val(r,10),group:id(r[16])});
    if(key==='ads'&&date(r[19]))record(key,{article:id(r[20]),id:id(r[0]),date:date(r[19]),views:val(r,12),clicks:val(r,13),spend:val(r,5),cart:val(r,14),orders:val(r,8),amount:val(r,7),cost_per_order:val(r,17),group:id(r[21])});
    if(key==='finance'&&date(r[17]))record(key,{article:id(r[2]),id:id(r[3]),date:date(r[17]),before:val(r,4),buyer:val(r,5),payout:val(r,6),logistics:val(r,7),services:val(r,8),ads:val(r,9),fbo:val(r,10),acquiring:val(r,11),other:val(r,12),sales:val(r,13),returns:val(r,14),orders:val(r,15),cancelled:val(r,16),cost:val(r,18),refund:val(r,22),group:id(r[24])});
   }
  }
 }
 const articleKey=p=>p.article.toLocaleLowerCase('ru');const articles=new Map(result.catalog.map(p=>[articleKey(p),p]));for(const key of ['unit','orders','sales','finance','ads','funnel'])for(const r of result[key])if(r.article&&!articles.has(articleKey(r)))articles.set(articleKey(r),{article:r.article,id:r.id,group:r.group});result.catalog=[...articles.values()];
 return result;
}
export async function captureRnpInputs(market,env,request=fetch){
 if(!BOOKS[market])throw Error('invalid_rnp_market');const assertion=await googleAssertion(JSON.parse(env('GOOGLE_SERVICE_ACCOUNT_JSON')??''));
 const auth=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(15000)});if(!auth.ok)throw Error('rnp_source_auth');const token=(await auth.json()).access_token,base='https://sheets.googleapis.com/v4/spreadsheets/'+BOOKS[market];
 async function read(url){const r=await request(url,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('rnp_source_unavailable');return r.json();}
 const meta=await read(base+'?fields='+encodeURIComponent('sheets(properties(sheetId,title,gridProperties),rowGroups(range,depth,collapsed),merges),namedRanges(name,range)')),sheets={},plans=[];
 for(const [key,[title,start,cols]]of Object.entries(RNP_SOURCES[market])){const grid=meta.sheets.find(s=>s.properties.title===title)?.properties.gridProperties;if(!grid){sheets[key]=null;continue;}if(grid.rowCount>50000||cols>100)throw Error('rnp_source_bounds');sheets[key]=[];for(let first=start;first<=grid.rowCount;first+=Math.floor(100000/cols))plans.push({key,range:`'${title}'!A${first}:${column(Math.min(cols,grid.columnCount))}${Math.min(grid.rowCount,first+Math.floor(100000/cols)-1)}`});}
 for(let first=0;first<plans.length;first+=6){const batch=plans.slice(first,first+6),query=new URLSearchParams({valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'});for(const p of batch)query.append('ranges',p.range);const data=await read(base+'/values:batchGet?'+query);for(const [i,block]of data.valueRanges.entries()){const p=batch[i],count=Number(p.range.match(/(\d+):/)[1]);while(sheets[p.key].length<count-RNP_SOURCES[market][p.key][1])sheets[p.key].push([]);sheets[p.key].push(...(block.values??[]));}}
 // Read only three named tax inputs, never a settings rectangle or arbitrary caller range.
 const rates={};for(const [name,key]of [['СистНО','system'],['СтавкаНДС','vat'],['СтавкаНалогаН','usn']]){const n=meta.namedRanges?.find(r=>r.name===name);if(!n)continue;const g=n.range,sh=meta.sheets.find(s=>s.properties.sheetId===g.sheetId);if(!sh||g.endRowIndex-g.startRowIndex!==1||g.endColumnIndex-g.startColumnIndex!==1)continue;const range="'"+sh.properties.title.replace(/'/g,"''")+"'!"+column(g.startColumnIndex+1)+(g.startRowIndex+1);const v=await read(base+'/values/'+encodeURIComponent(range)+'?valueRenderOption=UNFORMATTED_VALUE');const value=v.values?.[0]?.[0];rates[key]=key==='system'?(['Доходы','Доходы-расходы','Доходы минус расходы'].includes(value)?value:null):(num(value)&&value>=0&&value<=1?value:null);}
 const packed=packRnpInputs(market,sheets,new Date().toISOString(),rates),cutoff=Math.floor(Date.now()/86400000)+25569-65;for(const key of ['orders','sales','ads','funnel','finance','stock','comments'])packed[key]=packed[key].filter(r=>r.date>=cutoff);
 const sh=meta.sheets.find(s=>s.properties.title==='Дневной (РНП)'),g=sh.properties.gridProperties;if(g.rowCount>200||g.columnCount>100)throw Error('rnp_template_bounds');
 const grid=await read(base+'?'+new URLSearchParams({ranges:`'Дневной (РНП)'!A1:${column(g.columnCount)}${g.rowCount}`,includeGridData:'true',fields:'sheets(data(startRow,startColumn,rowData(values(userEnteredValue,effectiveValue,formattedValue,effectiveFormat(numberFormat,textFormat(bold))))))'}));
 const cells={};for(const sheet of grid.sheets??[])for(const block of sheet.data??[])for(const [i,row]of (block.rowData??[]).entries())for(const [j,c]of (row.values??[]).entries()){const eff=c.effectiveValue??{},ent=c.userEnteredValue??{};if(!Object.keys(eff).length&&!Object.keys(ent).length&&!c.formattedValue)continue;const v={text:c.formattedValue??'',origin:'daily_table_fallback',format:c.effectiveFormat?.numberFormat?.type??'TEXT'};for(const k of ['numberValue','stringValue','boolValue'])if(k in eff)v.v=eff[k];if(eff.errorValue)v.error=eff.errorValue.type??'source_error';if(ent.formulaValue)v.formula=ent.formulaValue;if(c.effectiveFormat?.textFormat?.bold)v.bold=true;cells[column((block.startColumn??0)+j+1)+((block.startRow??0)+i+1)]=v;}
 packed.template={id:market==='wb'?'daily':'ozon_daily',title:'Дневной (РНП)',book:market==='wb'?'РР_WBOY_РНП+ФинУчет_6.0':'РР_WBOY_OZON-3.5',source_sheet_id:sh.properties.sheetId,observed_at:new Date().toISOString(),rows:g.rowCount,cols:g.columnCount,frozen_rows:25,frozen_cols:g.frozenColumnCount??0,groups:(sh.rowGroups??[]).map(x=>({start:x.range.startIndex,end:x.range.endIndex,depth:x.depth,collapsed:x.collapsed??false})),merges:sh.merges??[],cells};const audit=calculateRnp(packed.template,packed,{force:true});packed.reference_mismatches=audit.checks;packed.validation={checked_at:new Date().toISOString(),different:audit.checks.length,policy:'currency_1_rub_counts_exact_percent_1e-6'};return packed;
}

export async function encodeRnpInputs(inputs){const data=new TextEncoder().encode(JSON.stringify(inputs)),bytes=new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(binary);}
