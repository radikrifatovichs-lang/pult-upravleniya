const EPOCH=Date.UTC(1899,11,30);
const day=v=>Number.isInteger(v)?new Date(EPOCH+v*86400000).toISOString().slice(0,10):/^\d{4}-\d{2}-\d{2}$/.test(v??'')?v:null;
function num(v){if(v==null||v==='')return 0;if(typeof v!=='number'||!Number.isFinite(v))throw Error('history_unknown_amount');return v;}
const cents=v=>Math.round((v+Number.EPSILON)*100);
export function projectWBHistory(real,operations,ads,settings,tax){
 if(real[0]?.[6]!=='Дата'||!String(real[0]?.[8]).startsWith('Выручка до СПП')||real.length>=50000||operations.length>=50000||ads.length>=50000)throw Error('history_source_schema');
 const val=(row,col)=>settings[row-1]?.[col];
 const flags={storage:val(23,1)===true,acceptance:val(24,1)===true,ads:val(27,1)===true,apiAds:val(27,20)===true,operations:val(32,1)===true,externalAds:val(30,1)===false};
 if(flags.externalAds)throw Error('history_external_ads_enabled');
 if(typeof tax.vat!=='number'||typeof tax.rate!=='number')throw Error('history_tax_unknown');
 const system=tax.system,vat=num(tax.vat),rate=num(tax.rate);if(system!=='Доходы'||vat<0||vat>1||rate<0||rate>1)throw Error('history_tax_unknown');
 const categories=new Set(settings.slice(32,57).filter((r,i)=>!(flags.apiAds&&i===1)).map(r=>r[0]).filter(x=>typeof x==='string'&&x));
 const last=Math.max(...real.slice(1).map(r=>Number.isInteger(r[6])?r[6]:0));
 const totals=new Map();
 for(const r of real.slice(1)){
  const d=day(r[6]);if(!d||r[6]<last-62)continue;
  if(!totals.has(d))totals.set(d,{date:d,raw:Array(35).fill(0),ads:0,operations:0});const s=totals.get(d);
  for(const i of [8,9,10,12,15,16,17,18,19,25,26,27])s.raw[i]+=num(r[i]);
 }
 for(const r of operations.slice(1)){const s=totals.get(day(r[0]));if(s&&categories.has(r[2]))s.operations+=num(r[4]);}
 for(const r of ads.slice(1)){const s=totals.get(day(r[7]));if(s)s.ads+=num(r[0]);} // N amount, U date in N:Y
 const records=[];
 for(const s of totals.values()){
  const r=s.raw,ad=flags.ads?(flags.apiAds?s.ads:r[19]):0,op=flags.operations?s.operations:0;
  const cost=r[25]-r[26],commission=r[8]-r[10],margin=r[10]-r[12]-(flags.storage?r[17]:0)-(flags.acceptance?r[18]:0)-r[15]-ad+r[16]-cost-r[27]-op;
  const taxBase=r[9]/(1+vat),nds=s.date>'2026-09-01'?taxBase*vat:0;
  const income=system==='Доходы'?taxBase*rate:system==='ОСНО'?(margin-nds)*0.2:(margin-nds)*rate;
  records.push({date:s.date,net:cents(margin-income-nds),margin:cents(margin),'revenue-before':cents(r[8]),revenue:cents(r[9]),commission:cents(commission),ads:cents(ad),cost:cents(cost),operations:cents(op),penalties:cents(r[15])});
 }
 return records.sort((a,b)=>a.date.localeCompare(b.date));
}
let cache;
export async function readWBSalesHistory(request,token,book){
 if(cache?.book===book&&Date.now()-cache.at<60000)return cache.result;
 const u=new URL('https://sheets.googleapis.com/v4/spreadsheets/'+book+'/values:batchGet');
 for(const r of ["'Реализация_дейли'!A1:AI50000","'Операции'!A1:E50000","'СтатистикаРК'!N1:Y50000","'Недельная динамика'!A1:U94",'СистНО','СтавкаНДС','СтавкаНалогаН'])u.searchParams.append('ranges',r);
 u.searchParams.set('valueRenderOption','UNFORMATTED_VALUE');u.searchParams.set('dateTimeRenderOption','SERIAL_NUMBER');
 const r=await request(u,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('history_source_unavailable');
 const v=(await r.json()).valueRanges;if(v?.length!==7)throw Error('history_source_incomplete');
 const grids=v.map(r=>r.values??[]);const records=projectWBHistory(grids[0],grids[1],grids[2],grids[3],{system:grids[4][0]?.[0],vat:grids[5][0]?.[0],rate:grids[6][0]?.[0]});
 const result={records,observed_at:new Date().toISOString(),source:'Дневные отчёты реализации WB',timezone:'Europe/Moscow',operations_included:grids[3][31]?.[1]===true};cache={book,at:Date.now(),result};return result;
}
