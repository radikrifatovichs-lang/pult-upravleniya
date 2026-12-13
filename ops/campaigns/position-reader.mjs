// Read-only public WB search measurement, invoked by an owner-confirmed Pult strategy.
const endpoint='http://127.0.0.1:19625';
let checking=false;
async function request(path,body){const r=await fetch(endpoint+path,{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(path==='/next'?25000:4000)});if(!r.ok)throw Error('Position listener unavailable');return r.json();}
export async function pollPositionRequests(){
 if(checking)return;checking=true;
 try{
  while(true){
  const job=await request('/next',{});if(job.done)break;if(job.idle)continue;
  if(!/^[a-f0-9]{32}$/.test(job.id??'')||typeof job.query!=='string'||!job.query.trim()||job.query.length>200||!Number.isSafeInteger(job.item)||job.item<=0||job.region!=='Москва')return;
  let windowId,result={status:'unavailable',reason:'Выдача не подтвердилась.'};
  try{
   const url=new URL('https://www.wildberries.ru/catalog/0/search.aspx');url.searchParams.set('search',job.query);url.searchParams.set('sort','popular');url.searchParams.set('page','1');
   const w=await chrome.windows.create({url:url.href,type:'popup',focused:false,width:1280,height:960});windowId=w.id;
   const tab=w.tabs?.[0]??(await chrome.tabs.query({windowId:w.id,active:true}))[0];let signature='',prefix=[],needMore=false;
   for(let attempt=0;attempt<28;attempt++){
    const r=await chrome.tabs.sendMessage(tab.id,{type:'ranan:read-position',query:job.query,item:job.item,scroll:needMore&&attempt>=4},{frameId:0}).catch(()=>undefined);
    if(r?.ready&&r.region===job.region&&Array.isArray(r.ids)&&r.ids.length&&r.ids.every(n=>Number.isSafeInteger(n)&&n>0)){
     if(prefix.length&&!prefix.every((id,i)=>r.ids[i]===id)){result={status:'unavailable',reason:'Состав начала выдачи изменился во время проверки.',code:'changed_prefix'};break;}
     if(!prefix.length)prefix=r.ids.slice();
     needMore=!r.ids.includes(job.item)&&r.ids.length<(job.minimumSample??100);
     if(needMore)result={status:'unavailable',reason:'Для целевого места загружено недостаточно карточек.',code:'partial_sample'};
     const current=r.ids.join(',');
     if(current===signature){const index=r.ids.indexOf(job.item);needMore=index<0&&r.ids.length<(job.minimumSample??100);if(needMore){await new Promise(resolve=>setTimeout(resolve,750));continue;}result={status:index>=0?'found':'not_found',rank:index>=0?index+1:null,sampleSize:r.ids.length,region:r.region,query:job.query,item:job.item,observed_at:new Date().toISOString(),profile:'server Chrome :47 · RANAN',source:'visible_search',heading:r.heading};break;}
     signature=current;
    }else{signature='';if(r?.problem)result={status:'unavailable',reason:r.problem,code:r.problemCode};}
    await new Promise(resolve=>setTimeout(resolve,750));
   }
  }catch{result={status:'unavailable',reason:'Chrome не подтвердил выдачу.',code:'chrome_error'};}
  finally{if(windowId)await chrome.windows.remove(windowId).catch(()=>{});}
  await request('/finish',{id:job.id,...result});
  }
 }catch{/* No local task means no browser work. */}
 finally{checking=false;}
}
