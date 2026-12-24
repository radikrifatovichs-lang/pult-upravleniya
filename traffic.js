'use strict';
window.PultTraffic=(()=>{
  const listeners=new Set();
  let current={},bytes=0;
  function poll(){
    if(!document.hidden) for(const fn of listeners) fn(current);
  }
  function view(name,market){
    const orders=['overview','sales','campaigns'].includes(name);
    current={market,orders,marketData:orders||name==='controls',
      finance:market==='wb'&&['overview','sales','parameters'].includes(name)};
    poll();
  }
  setInterval(poll,60000);
  document.addEventListener('visibilitychange',poll);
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
  return {view,current:()=>current,subscribe:fn=>listeners.add(fn),record:n=>{
    const minute=Math.floor(Date.now()/60000);
    hourly.set(minute,(hourly.get(minute)||0)+n);
    bytes+=n;
    render();
  }};
})();
