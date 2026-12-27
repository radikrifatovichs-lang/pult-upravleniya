'use strict';
window.PultTraffic=(()=>{
  const listeners=new Set();
  let current={},bytes=0;
  let movingUntil=0, retry, wakeTimer;
  const idle=()=>!document.hidden && navigator.onLine && performance.now()>=movingUntil &&
    !document.querySelector('dialog[open],input:focus,textarea:focus,select:focus,[contenteditable]:focus,iframe:focus') &&
    !window.getSelection()?.toString();
  for(const event of ['wheel','touchmove','scroll']) window.addEventListener(event,()=>{movingUntil=performance.now()+650;},{passive:true,capture:true});
  function poll(quiet=true){
    clearTimeout(retry);
    if(document.hidden||!navigator.onLine)return;
    if(quiet&&!idle()){retry=setTimeout(()=>poll(),1500);return;}
    for(const fn of listeners)fn(current,quiet);
  }
  // Only for preserving UI on token rotation. Access is checked by the server.
  function sameSession(event) {
    if(event.key!=='pult-upravleniya:owner-session:v1')return false;
    function identity(raw) {
      const token=JSON.parse(raw)?.access_token;
      const {sub,session_id}=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
      if(!sub||!session_id)throw Error();
      return JSON.stringify([sub,session_id]);
    }
    try{return identity(event.oldValue)===identity(event.newValue);}catch{return false;}
  }
  function wake(){clearTimeout(wakeTimer);wakeTimer=setTimeout(()=>poll(),180);}
  // Restore the visible record, expanded groups and nested scroll offsets before paint.
  function stable(draw){
    const root=document.querySelector('main')||document.body;
    const key=n=>n.dataset.liveId||n.id||n.querySelector('summary strong,th,summary,h3,td,strong')?.textContent.trim().slice(0,90);
    const nodes=()=>Array.from(root.querySelectorAll('details,tr,article,[data-live-id]'));
    const before=nodes();
    const visible=before.filter(n=>n.offsetHeight&&key(n));
    const anchor=visible.find(n=>n.getBoundingClientRect().top>=0&&n.getBoundingClientRect().top<innerHeight)
      ||visible.find(n=>n.getBoundingClientRect().bottom>0&&n.getBoundingClientRect().top<0);
    const top=anchor?.getBoundingClientRect().top, y=scrollY, x=scrollX;
    function groupStates(nodes){
      const counts=new Map();
      return nodes.filter(n=>n.tagName==='DETAILS'&&key(n)).map(n=>{
        const title=key(n),index=counts.get(title)||0;
        counts.set(title,index+1);
        return [title+'#'+index,n];
      });
    }
    const groups=new Map(groupStates(before).map(([id,n])=>[id,n.open]));
    const offsets=Array.from(root.querySelectorAll('div,section,tbody')).filter(n=>n.scrollLeft||n.scrollTop).map(n=>[n,n.scrollLeft,n.scrollTop,n.id,n.className,n.className?Array.from(root.getElementsByClassName(n.className)).indexOf(n):0]);
    draw();
    const after=nodes();
    for(const [id,n] of groupStates(after))if(groups.has(id)&&n.open!==groups.get(id))n.open=groups.get(id);
    for(const [old,left,pos,id,cls,i] of offsets){
      const n=old.isConnected?old:id?document.getElementById(id):cls?root.getElementsByClassName(cls)[i]:null;
      if(n){n.scrollLeft=left;n.scrollTop=pos;}
    }
    const node=anchor&&(anchor.isConnected?anchor:after.find(n=>n.tagName===anchor.tagName&&key(n)===key(anchor)));
    const target=node?scrollY+node.getBoundingClientRect().top-top:y;
    if(Math.abs(target-scrollY)>0.5||x!==scrollX)window.scrollTo({left:x,top:target,behavior:'instant'});
  }
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const inflight=new Set();
  // One read per source, tied to the view that requested it.
  function live(name,read){
    if(inflight.has(name)||!idle())return;
    const view=current;
    const valid=()=>view===current&&navigator.onLine&&!document.hidden;
    inflight.add(name);
    Promise.resolve().then(()=>read(valid)).then(ok=>{
      if(!valid()||ok===false)return;
      const button=document.getElementById('update-app');
      if(button&&ok===true)button.title='Последняя проверка · '+new Date().toLocaleTimeString('ru-RU',{timeZone:'Asia/Yekaterinburg'})+' ЕКБ';
    }).catch(()=>{}).finally(()=>inflight.delete(name));
  }
  function view(name,market){
    const orders=['overview','sales','campaigns'].includes(name);
    current={name,market,orders,marketData:orders||name==='controls',
      finance:market==='wb'&&['overview','sales','parameters'].includes(name)};
    poll(false);
  }
  setInterval(poll,60000);
  document.addEventListener('visibilitychange',wake);
  window.addEventListener('focus',wake);
  window.addEventListener('pageshow',e=>{if(e.persisted)wake();});
  window.addEventListener('online',wake);
  const el=id=>document.getElementById('traffic-'+id);
  const number=id=>{
    const value=el(id).value.trim().replace(',','.');
    return /^\d{1,9}(\.\d{1,9})?$/.test(value)?Number(value):NaN;
  };
  let baseline=0;
  // Rolling estimate for this tab only. Never add it to an invoice as actual usage.
  const hourly=new Map();
  function pace(limit){
    const now=Math.floor(Date.now()/60000);
    let recent=0;
    for(const [minute,n] of hourly){
      if(minute<=now-60) hourly.delete(minute);
      else recent+=n;
    }
    const warn=el('alert');
    warn.hidden=!(limit>0 && recent>=0.8*limit*1e9/(30*24));
    warn.textContent=warn.hidden?'':'Высокий расход во вкладке за последний час · '+(recent/1e6).toFixed(1)+' МБ. Проверьте трафик в разделе «Аккаунт».';
  }
  setInterval(render,60000);
  function render(){
    el('local').textContent=(bytes/1e6).toFixed(2).replace('.',',')+' МБ во вкладке';
    const used=number('used'),limit=number('limit'),out=el('warning');
    pace(limit);
    if(!Number.isFinite(used)||!(limit>0)){
      out.textContent=el('used').value?'Проверьте расход и лимит.':'Расход организации не указан.';
      return;
    }
    const ratio=used/limit;
    const warning=ratio>=1?'Лимит исчерпан':ratio>=0.8?'Внимание, осталось не более 20%':'По введённым данным';
    out.style.color=ratio>=0.8?'#ab2727':'inherit';
    out.textContent=warning+' · '+(ratio*100).toFixed(2)+'% использовано.';
    if (ratio<0.8 && (used+(bytes-baseline)/1e9)/limit>=0.8)
      out.textContent+=' С учётом объёма ответов вкладки возможно достижение 80%. Сверьте Usage.';
  }
  for(const id of ['used','limit']) el(id).addEventListener('input',()=>{baseline=bytes;render();});
  render();
  return {sameSession,idle,stable,wake,same,live,view,current:()=>current,subscribe:fn=>listeners.add(fn),record:n=>{
    const minute=Math.floor(Date.now()/60000);
    hourly.set(minute,(hourly.get(minute)||0)+n);
    bytes+=n;
    render();
  }};
})();
