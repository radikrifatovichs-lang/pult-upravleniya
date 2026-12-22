// Strict allowlist for the private, single-row cache. No Sheet credentials in the caller.
const legacy='pult_ozon_reserve_v2', sheets='pult_ozon_sheet_v21';
const fields={orders:['amount','quantity'],ads:['spend'],finance:['sales','returns','before','buyer','commission','shipping','acquiring','promotion','cost','accrual']};
const keys=(v,names)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
function valid(data){
 if(!keys(data,['observed_at','version',...Object.keys(fields)])||data.version!==2||typeof data.observed_at!=='string')return false;
 const t=Date.parse(data.observed_at),age=Date.now()-t;
 if(!Number.isFinite(t)||age>600000||age< -60000)return false;
 const today=Math.floor((t+10800000)/86400000);
 for(const [k,props] of Object.entries(fields)){
  const s=data[k];if(!keys(s,['days','rows'])||!Array.isArray(s.days)||s.days.length>30||!Array.isArray(s.rows)||s.rows.length>40000)return false;
  const days=new Set(s.days),present=new Set(),seen=new Set();
  if(days.size!==s.days.length||s.days.some(d=>typeof d!=='string'||!/^\d{4}-\d\d-\d\d$/.test(d)||!(today-Date.parse(d)/86400000>=1&&today-Date.parse(d)/86400000<=30)))return false;
  for(const r of s.rows){
   if(!keys(r,['id','article','date',...props])||!days.has(r.date)||typeof r.article!=='string'||r.article.length>300||
     typeof r.id!=='string'||(!/^[1-9]\d{0,18}$/.test(r.id)&&!(k==='finance'&&!r.id&&!r.article&&!r.sales&&!r.returns)))return false;
   const key=r.date+'/'+r.id;if(k!=='ads'&&seen.has(key))return false;seen.add(key);present.add(r.date);
   for(const field of props){
    const x=r[field];if(field==='cost'&&x===null)continue;
    if(!Number.isFinite(x)||Math.abs(x)>1e14||field!=='spend'&&!Number.isSafeInteger(x))return false;
    if(['amount','quantity','sales','returns','spend'].includes(field)&&x<0)return false;
   }
  }
  if(present.size!==days.size)return false;
 }
 return true;
}
export async function publishReserve(payload,rest,out,sheetOnly=false){
 const table=sheetOnly?sheets:legacy;
 if(!valid(payload)||JSON.stringify(payload).length>3000000)return out({error:'invalid_reserve'},400);
 const observed_at=new Date(payload.observed_at).toISOString();
 const result=await rest(table+'?id=eq.1&observed_at=lt.'+encodeURIComponent(observed_at)+'&select=observed_at','PATCH',{payload,observed_at});
 if(result?.length!==1||Date.parse(result[0].observed_at)!==Date.parse(observed_at))return out({error:'reserve_conflict'},409);
 return out({ok:true,observed_at:payload.observed_at});
}
export async function getReserve(rest,out,sheetOnly=false){
 const table=sheetOnly?sheets:legacy;
 const r=await rest(table+'?id=eq.1&select=payload');
 return out({reserve:r[0]?.payload??null,...(sheetOnly?{source:'google_sheets_v21'}:{})});
}
