'use strict';
(() => {
  const names = {hq:'Штаб',audit:'Аудит системы',design:'Дизайн и А/Б',supply:'Поставки и Бишкек',
    marking:'Честный знак',finance:'Фин таблицы',site:'Сайт / Пульт',ads:'Бидеры WB и Ozon',
    buyers:'Покупатели',analytics:'Аналитика, акции и SEO'};
  const fmt = n => n == null ? '—' : n.toLocaleString('ru-RU');
  const total = r => r.measured ? r.input + r.cache + r.output : null;
  const stamp = ms => new Date(ms).toLocaleString('ru-RU', {timeZone:'Asia/Yekaterinburg',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  const dialog = document.getElementById('ai-usage');
  const launch = document.getElementById('show-ai-usage');
  const body = document.getElementById('ai-content');
  const refresh = document.getElementById('ai-refresh');
  const nav = () => new URL(location.href);
  let seq=0, timer, asOf=0, returnAfterLogin=false;
  const el = (tag,text,cls) => {
    const n = document.createElement(tag);
    if (cls) n.className=cls;
    if (text!=null) n.textContent=text;
    return n;
  };
  function clear(){
    seq++; clearTimeout(timer); asOf=0;
    body.replaceChildren(); refresh.disabled=false;
  }
  function render(doc){
    const all=Object.entries(names).map(([k,name])=>({...doc.rows[k],name}));
    if(!Number.isSafeInteger(doc.at)||all.some(r=>!Number.isSafeInteger(r.budget)||r.budget<=0))throw Error();
    asOf=doc.at*1000;
    all.sort((a,b)=>(total(b)??-1)-(total(a)??-1));
    const sum=k=>all.reduce((n,r)=>n+r[k],0);
    const lead=el('div',null,'ai-lead');
    const stat=el('div');
    stat.append(el('div','Учтено за 24 часа','ai-kicker'),el('strong',sum('measured')?fmt(sum('input')+sum('cache')+sum('output')):'—'),el('span',' токенов'));
    lead.append(stat,el('div',stamp(asOf-86400000)+' — '+stamp(asOf)+' ЕКБ · по времени обновления','ai-time'));
    body.append(lead);
    if(Date.now()-asOf>300000||Date.now()<asOf-60000)body.append(el('p','Срез устарел. Время последнего замера указано выше.','ai-warning'));
    const gaps=sum('gaps');
    body.append(el('p','Ходов с замерами — '+fmt(sum('measured'))+'. Без полной разбивки — '+fmt(gaps)+'.'+(gaps?' Суммы неполные.':''),gaps?'ai-warning':'ai-muted'));
    body.append(el('p','Вход без кеша, кеш и выход показаны отдельно. Дневной ориентир служит для предупреждений. Это не квота и не сумма списаний.','ai-muted'));
    const list=el('div',null,'ai-list');
    for(const r of all){
      const box=el('article',null,'ai-box');
      const top=el('div',null,'ai-row');
      top.append(el('h3',r.name),el('b',fmt(total(r))));
      box.append(top);
      const meta=el('div',null,'ai-row ai-budget');
      meta.append(el('span','Ориентир '+fmt(r.budget)));
      if (r.measured) {
        const percent=100*total(r)/r.budget;
        const warning=percent>=80;
        meta.append(el('span',(percent>=100?'Достигнут · ':warning?'Внимание · ':'')+fmt(Math.floor(percent))+'%',warning?'ai-high':''));
        const track=el('div',null,'ai-track');
        const bar=el('div',null,warning?'ai-hot':'ai-fill');
        bar.style.width=Math.min(100,percent)+'%';
        track.append(bar);
        box.append(meta,track);
      } else {
        meta.append(el('span','Нет замеров','ai-high'));box.append(meta);
      }
      const parts=el('div',null,'ai-parts');
      for(const [k,label] of [['input','Вход'],['cache','Кеш'],['output','Выход']]){
        const col=el('div');col.append(el('small',label),el('div',fmt(r[k])));parts.append(col);
      }
      box.append(parts,el('div','С замерами '+fmt(r.measured)+' · без разбивки '+fmt(r.gaps),'ai-muted'));
      list.append(box);
    }
    body.append(list);
  }
  async function load(){
    clear();
    if(!dialog.open)return;
    if(!readOwnerSession()){
      body.append(el('p','Статистика доступна только владельцу Пульта.'));
      const login=el('button','Войти в Пульт','button button-primary');
      login.onclick=()=>{returnAfterLogin=true;dialog.close();openOwnerDialog();};
      body.append(login);return;
    }
    if(!navigator.onLine){body.append(el('p','Без сети статистика недоступна.'));return;}
    const id=seq, valid=()=>dialog.open&&seq===id&&!!readOwnerSession();
    refresh.disabled=true;
    body.append(el('p','Загрузка данных…'));
    try{
      const doc=await requestOwnerQueue(undefined,valid,'pult-markets?view=ai-usage');
      if(!valid())return;
      body.replaceChildren();render(doc);
      timer=setTimeout(()=>{if(valid()&&!document.hidden)void load();},180000);
    }catch(e){
      if(seq===id)body.replaceChildren(el('p',e.status===403?'Доступ только для владельца.':'Не удалось получить подтверждённые данные.','ai-warning'));
    }finally{if(seq===id)refresh.disabled=false;}
  }
  function open(){
    const url=nav();url.searchParams.set('section','ai-usage');history.replaceState(history.state,'',url);
    if(!dialog.open)dialog.showModal();
    void load();
  }
  launch.onclick=open;
  refresh.onclick=load;
  document.getElementById('ai-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    clear();const url=nav();url.searchParams.delete('section');history.replaceState(history.state,'',url);
  });
  window.addEventListener('storage',e=>{if(!e.key||e.key===PULT_SESSION_KEY)void load();});
  document.getElementById('owner-dialog').addEventListener('close',()=>{
    if(!readOwnerSession())returnAfterLogin=false;
  });
  window.addEventListener('pult-session',e=>{
    if(returnAfterLogin&&readOwnerSession()){returnAfterLogin=false;open();return;}
    if(!e.detail?.dashboardOnly||!readOwnerSession())void load();
  });
  window.addEventListener('offline',()=>void load());
  window.addEventListener('online',()=>void load());
  window.addEventListener('pagehide',clear);
  window.addEventListener('pageshow',e=>{if(e.persisted&&dialog.open)void load();});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&dialog.open&&(!readOwnerSession()||Date.now()-asOf>180000))void load();
  });
  if(nav().searchParams.get('section')==='ai-usage'&&!document.querySelector('dialog[open]'))open();
})();
