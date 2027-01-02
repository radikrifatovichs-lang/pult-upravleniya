'use strict';
(() => {
  const names = {hq:'Штаб',audit:'Аудит системы',design:'Дизайн и А/Б',supply:'Поставки и Бишкек',
    marking:'Честный знак',finance:'Фин таблицы',site:'Сайт / Пульт',ads:'Бидеры WB и Ozon',
    buyers:'Покупатели',analytics:'Аналитика, акции и SEO'};
  const fmt = n => n == null ? '—' : n.toLocaleString('ru-RU');
  const total = r => r.measured ? r.input + r.output : null;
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
  const codes='hq audit analytics finance design buyers supply marking site ads'.split(' ');
  const jobs=['Новости Telegram','Сроки поставок WB','Rich-контент Ozon','Акции WB и Ozon','Штрафы WB','Согласования Пульта','Аналитика рекламы WB','Обновление рекламных знаний'];
  const groups=['Gemini','Claude и GPT','Codex'];
  let tab=new URL(location.href).searchParams.get('usage')==='ideas'?4:0, department=0;
  const note=(s,hot=false)=>el('p',s,hot?'ai-warning':'ai-muted');
  function item(title,value,detail,hot=false){
    const section=el('div',null,'ai-box');
    const row=el('div',null,'ai-row');
    row.append(el('h3',title),el('b',value,hot?'ai-high':''));
    section.append(row,el('div',detail,'ai-muted'));
    return section;
  }
  function charts(doc,pane){
    pane.append(note('Динамика с учётом кеша · последние 7 календарных дней'));
    const select=el('select');
    select.setAttribute('aria-label','Отдел для графика');
    for(const s of ['Все отделы',...codes.map(c=>names[c])])select.add(new Option(s));
    select.selectedIndex=department;
    const bars=el('div',null,'ai-bars');
    function draw(){
      department=select.selectedIndex;
      const samples=doc.days.map(day=>{
        const series=department?[day[department]]:day.slice(1);
        const sum=i=>series.reduce((s,row)=>s+row[i],0);
        return [stamp(day[0]*1000).slice(0,5),sum(1)?sum(0):null,sum(1),sum(2)];
      });
      const peak=Math.max(1,...samples.map(v=>v[1]));
      bars.replaceChildren();
      for(const [date,n,count,gap] of samples){
        const row=el('div',null,'ai-day'),bar=el('div',null,'ai-track'),fill=el('div');
        fill.style.width=(100*n/peak)+'%';bar.append(fill);
        row.append(el('b',date),bar,el('strong',fmt(n)),el('small','Замеры '+fmt(count)+' · пропуски '+fmt(gap)));
        bars.append(row);
      }
    }
    select.onchange=draw;draw();
    pane.append(select,bars,note('Здесь показан общий объём с кешем за календарные дни ЕКБ. Сегодняшний день ещё идёт. Прочерк означает отсутствие замеров. Полнота учёта менялась, особенно для Codex.'));
  }
  function quota(doc,pane){
    pane.append(note('Остаток по данным провайдера. Каждое окно действует отдельно. Время сброса указано по ЕКБ.'));
    const list=el('div',null,'ai-list');
    doc.limits.forEach(([at,left,reset,drop],i)=>{
      const fresh=quotaFresh(at,left,reset);
      const title=groups[Math.floor(i/2)]+' · '+(i%2?'5 часов':'неделя');
      const line=fresh?'Замер '+stamp(at*1000)+' · '+(reset?'сброс '+stamp(reset*1000):'срок сброса неизвестен')+(drop==null?'':' · снижение на '+fmt(drop/100)+' п.п.'):'Свежий лимит не подтверждён';
      list.append(item(title,fresh?fmt(left/100)+'%':'—',line,fresh&&(left===0||drop>=1000)));
    });
    pane.append(list,note('Ускоренный расход — снижение остатка минимум на 10 процентных пунктов в пределах часа при том же сроке сброса. Квоты общие для аккаунта.'));
  }
  function ranking(doc,pane){
    if(!doc.jobs){pane.append(note('Журнал Гермеса недоступен.',true));return;}
    const ranked=doc.jobs.map(([week,before,after,skips],i)=>({week,before,after,skips,name:jobs[i]})).sort((a,b)=>(b.week[0]??-1)-(a.week[0]??-1));
    pane.append(note('Гермес за последние 7 суток · токены по уникальным вызовам ИИ. Отдельно от суммы ББ. Число пропусков ИИ ограничено сохранившимися отчётами. Тихий ответ мог сопровождать полезную работу.'));
    const list=el('div',null,'ai-list');
    for(const {week:[n,r,s,g],name,skips} of ranked){
      list.append(item(name,fmt(n),'Вызовов '+fmt(r)+' · тихих '+fmt(s)+' · пробелов '+fmt(g)+(skips?' · подтверждено пропусков ИИ ≥ '+fmt(skips):'')));
    }
    pane.append(list,el('h3','Что изменилось после оптимизации'));
    const end=Date.parse('2027-01-03T00:00:00+05:00');
    if(asOf<end){pane.append(note('Сравнение 31 декабря и 2 января появится после окончания 2 января ЕКБ. Внедрение 1 января исключено.'));return;}
    const paired=ranked.filter(x=>x.before[0]&&x.after[0]&&!x.before[3]&&!x.after[3]&&x.before[1]===x.after[1]);
    if(!paired.length){pane.append(note('Нет сопоставимых заданий с полными замерами за оба дня.'));return;}
    const sum=field=>paired.reduce((n,x)=>n+x[field][0],0);
    const delta=sum('before')-sum('after');
    pane.append(item('31.12.2026 → 02.01.2027 ЕКБ',delta===0?'Без изменений':(delta>0?'Меньше на ':'Больше на ')+fmt(Math.abs(delta)),fmt(sum('before'))+' → '+fmt(sum('after'))+' токенов · '+paired.map(x=>x.name).join(', ')));
    pane.append(note('Только задания с одинаковым числом измеренных вызовов без известных пропусков. Разница зависит и от нагрузки. Экономию от пропущенных запусков в токенах установить нельзя.'));
  }
  function ideas(doc,pane){
    if(doc.periods?.length===4){
      const leaders=doc.periods[periodIndex][4].map(periodRow).filter(r=>total(r)>0).sort((a,b)=>total(b)-total(a));
      if(leaders.length){
        pane.append(el('h3','Где сократить расход · '+periodNames[periodIndex].toLowerCase()));
        const seen=new Set();
        for(const r of leaders){
          const tip=advice(r);
          if(seen.has(tip))continue;
          pane.append(item(r.name,fmt(total(r))+' без кеша',tip));
          seen.add(tip);
          if(seen.size===3)break;
        }
      }
    }
    pane.append(el('h3','Обзор процессов · по будням в 15:00 ЕКБ'));
    const ekb=new Date(asOf+18000000);
    ekb.setUTCHours(15,0,0,0);
    if(ekb.getTime()>asOf+18000000)ekb.setUTCDate(ekb.getUTCDate()-1);
    while([0,6].includes(ekb.getUTCDay()))ekb.setUTCDate(ekb.getUTCDate()-1);
    const expected=ekb.getTime()-18000000;
    if(expected>=Date.parse('2027-01-04T15:00:00+05:00')&&asOf>expected+1200000&&(!doc.review||doc.review[0][0]*1000<expected))
      pane.append(note('За последний будний день нет подтверждённого обзора. Ниже — только доступные данные.',true));
    if(!doc.review){
      if(asOf<Date.parse('2027-01-04T15:00:00+05:00'))pane.append(note('Первый плановый обзор — 4 января 2027 года. До него ниже показаны наблюдения по доступным замерам.'));
    }else{
      const [[at,start,logs,active,enabled,calls,ids,scripts,slots,duplicates,errors,failed,slow,gaps,other],byJob]=doc.review;
      pane.append(note(stamp(start*1000)+' — '+stamp(at*1000)+' ЕКБ · заданий '+active+' · допускают ИИ '+enabled+' · вызовов в журнале '+calls));
      pane.append(item('Дубли','Слоты '+slots+' · учёт '+duplicates,'Повторы идентификаторов '+ids+' · совпадения скрипта и расписания '+scripts+'. '+(logs?'Запуски доступны с '+stamp(logs*1000)+' ЕКБ.':'Журнал запусков недоступен.'),!!(slots+duplicates+ids+scripts)));
      pane.append(item('Надёжность','Ошибок на последнем запуске '+errors,'В доступном журнале неудачных запусков '+failed+' · дольше 5 минут '+slow+' · неполных замеров ИИ '+gaps+' · вне списка '+other,!!(errors+failed)));
      if(ids+slots+duplicates+scripts)pane.append(note('Сверка повторов по заданию и времени поможет убрать двойной учёт. Отключение по одному совпадению небезопасно.',true));
      if(errors+failed)pane.append(note('Приоритет — сверка ошибок с журналом доставки. Проверка исхода перед повтором снижает риск дублирования.',true));
      if(slow)pane.append(note('Для долгих процессов стоит сверить время ожидания и отделить его от полезной работы. Повторные запросы статуса можно заменить проверкой завершения.'));
      signals(byJob,pane);
    }
    pane.append(el('h3','По замерам за 24 часа и журналу Гермеса'));
    if(!doc.review&&doc.jobs)signals(doc.jobs.map(([[n,r,s,g]])=>[r,s,n,g]),pane,true);
    const largest=Object.entries(doc.rows).filter(([,r])=>r.measured).sort((a,b)=>b[1].input-a[1].input)[0];
    if(largest&&largest[1].input>0)pane.append(item(names[largest[0]],fmt(largest[1].input)+' входных без кеша','За сутки здесь больше всего измеренного нового ввода. Для повторных сверок достаточно изменений и причины, полный источник остаётся доступен для проверки.'));
    const worst=Object.entries(doc.rows).sort((a,b)=>b[1].gaps-a[1].gaps)[0];
    if(worst[1].gaps)pane.append(item(worst[0] in names?names[worst[0]]:'Учёт','Пропуски '+fmt(worst[1].gaps),'Приоритет — восстановить разбивку по ходам. До этого снижение суммы не доказывает экономию.'));
    pane.append(note('Предложения формируются локально. Рабочие задания, согласования и обязательные отчёты остаются без изменений.'));
  }
  function signals(rows,pane,week=false){
    const ranked=rows.map(([calls,silent,tokens,gaps],i)=>({calls,silent,tokens,gaps,name:jobs[i]})).filter(x=>x.tokens).sort((a,b)=>b.tokens-a.tokens);
    const top=ranked[0];
    if(!top){pane.append(note('Нет подтверждённых замеров для оценки нагрузки.'));return;}
    pane.append(item(top.name,fmt(top.tokens)+' токенов',(week?'За 7 суток. ':'')+'Наибольшая измеренная нагрузка. Сокращение повторно передаваемых данных до изменений может снизить расход без потери обязательного отчёта.'));
    const quiet=ranked.find(x=>x.calls>=2&&x.silent*2>=x.calls&&!x.gaps);
    if(quiet)pane.append(item(quiet.name,'Тихих ответов '+quiet.silent+' из '+quiet.calls,'Кандидат на сверку фильтра. При неизменном источнике достаточно локальной проверки, если нет решений, ошибок и обязательного отчёта.'));
  }
  const periodNames=['Сегодня','Вчера','7 дней','30 дней'];
  const taskTypes=['Работа в чате','Автопроверка','Межчатовый запрос','Отчёт Гермеса'];
  let periodIndex=0;
  const quotaFresh=(at,left,reset)=>{
    const t=Date.now()/1000;
    return at && left!=null && t-at>=-60 && t-at<900 && (!reset||reset>t);
  };
  function quotas(doc){
    const section=el('section',null,'ai-mini');
    section.append(el('h3','Остаток квоты · сброс по ЕКБ'));
    const grid=el('div',null,'ai-quotas');
    for(const [i,name] of groups.entries()){
      const card=el('div');
      card.append(el('b',name));
      for(const j of [0,1]){
        const [at,left,reset,drop]=doc.limits[i*2+j], fresh=quotaFresh(at,left,reset);
        const row=el('div',null,'ai-window');
        row.append(el('span',j?'5 часов':'Неделя'),el('b',fresh?fmt(left/100)+'%':'—',fresh&&(left===0||drop>=1000)?'ai-high':''),el('small',fresh?(reset?stamp(reset*1000):'Срок неизвестен'):'Нет замера'));
        card.append(row);
      }
      grid.append(card);
    }
    section.append(grid);
    return section;
  }
  function compare(value,prev,measured,gaps,prevCount,prevGaps){
    if(measured*10<7*(measured+gaps)||prevCount*10<7*(prevCount+prevGaps))return '—';
    if(value==null||prev==null)return '—';
    if(value===prev)return '0%';
    if(!prev)return 'с нуля';
    const pct=Math.abs((value-prev)/prev*100);
    return pct<0.1?'≈0%':(value>prev?'+':'−')+fmt(Math.round(pct*10)/10)+'%';
  }
  const periodRow=([input,cache,output,measured,gaps,prev,prevCount,prevGaps,top],i)=>({
    name:names[codes[i]],input,cache,output,measured,gaps,prev,prevCount,prevGaps,top
  });
  function advice(r){
    const kind=r.top?.[0]?.[2];
    if(kind===1)return 'Для автопроверок достаточно передавать ИИ только изменения и ошибки, сохраняя обязательные отчёты.';
    if(kind===2)return 'Между чатами достаточно передавать краткий итог и ссылку на источник вместо полной переписки.';
    if(kind===3)return 'В отчётах Гермеса повторяющиеся строки можно свести в итог по группам и отдельно перечислить отклонения.';
    if(r.output>r.input)return 'Для длинных ответов поможет краткая сводка с деталями в отдельном файле.';
    return 'Сократить повторный ввод помогут выборки из журналов за нужный период вместо полных файлов.';
  }
  function breakdown(r,sum,hasPeriods){
    const section=el('details',null,'ai-dept');
    const head=el('summary'),name=el('div',null,'ai-name');
    const value=total(r);
    const track=el('div',null,'ai-track'),fill=el('div');
    fill.style.width=(sum?100*value/sum:0)+'%';
    track.append(fill);name.append(el('b',r.name),track);
    const delta=el('span',hasPeriods?compare(value,r.prev,r.measured,r.gaps,r.prevCount,r.prevGaps):'—');
    head.append(name,el('b',fmt(value)),delta,el('span',fmt(r.measured)));
    section.append(head);
    const more=el('div',null,'ai-extra');
    const parts=el('div',null,'ai-parts');
    for(const [k,label] of [['input','Вход без кеша'],['output','Выход'],['cache','Кеш отдельно']]){
      const col=el('div');col.append(el('small',label),el('div',fmt(r[k])));parts.append(col);
    }
    more.append(parts);
    if(hasPeriods)more.append(note('Прошлый период · '+fmt(r.prev)+' токенов · ходов с замером '+fmt(r.prevCount)));
    if(r.gaps||r.prevGaps)more.append(note('Ходов без разбивки за выбранный период · '+fmt(r.gaps)+(hasPeriods?' · за прошлый · '+fmt(r.prevGaps):''),true));
    if(r.top?.length){
      more.append(el('h4','Самые затратные ходы · ЕКБ'));
      for(const [at,amount,type] of r.top){
        const row=el('div',null,'ai-task');
        row.append(el('span',taskTypes[type]),el('small',stamp(at*1000)),el('b',fmt(amount)));
        more.append(row);
      }
    }
    if(value>0)more.append(note(advice(r)));
    section.append(more);return section;
  }
  function overview(doc,pane){
    const hasPeriods=doc.periods?.length===4;
    const content=el('div',null,'ai-summary'), buttons=el('div',null,'ai-periods');
    function draw(){
      const [start,end,priorStart,priorEnd,rows]=hasPeriods?doc.periods[periodIndex]:[doc.at-86400,doc.at];
      const all=rows?rows.map(periodRow):codes.map(k=>({...doc.rows[k],name:names[k]}));
      all.sort((a,b)=>(total(b)??-1)-(total(a)??-1));
      const sum=k=>all.reduce((n,r)=>n+(r[k]??0),0);
      const value=sum('measured')?sum('input')+sum('output'):null;
      const prev=sum('prevCount')?sum('prev'):null;
      const lead=el('div',null,'ai-lead'), stat=el('div');
      const range=(from,to)=>periodIndex>0&&hasPeriods
        ?[stamp(from*1000).slice(0,5),stamp((to-1)*1000).slice(0,5)].filter((s,i,a)=>!i||a[0]!==s).join(' – ')
        :stamp(from*1000)+' – '+stamp((to-1)*1000);
      stat.append(el('div','Вход без кеша + выход · токены','ai-kicker'),el('strong',fmt(value)),el('div',range(start,end)+' ЕКБ','ai-time'));
      lead.append(stat);
      if(hasPeriods){
        const trend=el('div');
        trend.append(el('div','Прошлый период · '+fmt(prev),'ai-kicker'),el('strong',compare(value,prev,sum('measured'),sum('gaps'),sum('prevCount'),sum('prevGaps'))),el('div',range(priorStart,priorEnd)+' ЕКБ','ai-time'));
        lead.append(trend);
      }
      content.replaceChildren(lead);
      const gaps=sum('gaps'),prevGaps=sum('prevGaps');
      content.append(note('Ходов с замерами · '+fmt(sum('measured'))+(gaps||prevGaps?'. Без разбивки · '+fmt(gaps)+(hasPeriods?', в прошлом периоде · '+fmt(prevGaps):'')+'. Итоги по доступным замерам неполные.':''),!!(gaps||prevGaps)));
      if(hasPeriods&&prev!=null&&value!=null&&(sum('measured')*3<7*gaps||sum('prevCount')*3<7*prevGaps))content.append(note('Динамика скрыта · в одном из периодов измерено меньше 70% ходов.'));
      if(hasPeriods&&(periodIndex>=2||prev==null))content.append(note((periodIndex>=2?'Период включает только завершённые дни. ':'')+(prev==null?'Нет замеров за прошлый период.':'Журнал может охватывать только часть периода.')));
      if(!hasPeriods)content.append(note('Доступны только последние 24 часа. Сравнение периодов и отдельные ходы пока недоступны.'));
      if(doc.limits)content.append(quotas(doc));
      const table=el('div',null,'ai-depts'),columns=el('div',null,'ai-columns');
      for(const title of ['Чат и доля','Без кеша','Изм.','Ходы'])columns.append(el('span',title));
      table.append(columns);
      for(const r of all)table.append(breakdown(r,value,hasPeriods));
      content.append(table,note('В строке чата доступны подробности. Прочерк в динамике — нет замеров или в одном из периодов измерено меньше 70% ходов. Сравнение учитывает только измеренные токены. Охват журнала менялся, поэтому снижение объёма само по себе не подтверждает экономию.'));
      Array.from(buttons.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(periodIndex===i)));
    }
    if(hasPeriods){
      for(const [i,label] of periodNames.entries()){
        const b=el('button',label);b.type='button';b.onclick=()=>{periodIndex=i;draw();};buttons.append(b);
      }
      pane.append(buttons);
    }
    pane.append(content);draw();
  }
  function panels(doc){
    if(!doc.days){overview(doc,body);return;}
    const alerts=doc.limits.flatMap(([at,n,reset,drop],i)=>quotaFresh(at,n,reset)&&(n===0||drop>=1000)?[groups[Math.floor(i/2)]+' ('+(i%2?'5 ч':'неделя')+') '+(n===0?'остаток 0%':'быстрый расход, −'+fmt(drop/100)+' п.п.')]:[]);
    if(alerts.length)body.append(note(alerts.join(' · '),true));
    const nav=el('div',null,'ai-tabs'),pane=el('div',null,'ai-pane');
    const show=()=>{
      pane.replaceChildren();
      Array.from(nav.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(tab===i)));
      [overview,charts,quota,ranking,ideas][tab](doc,pane);
    };
    ['Отделы','По дням','Квоты','Задания','Предложения'].forEach((s,i)=>{
      const b=el('button',s);b.type='button';b.onclick=()=>{tab=i;show();};nav.append(b);
    });
    body.append(nav,pane);show();
  }
  function render(doc){
    if(!Number.isSafeInteger(doc.at)||codes.some(c=>!doc.rows[c]))throw Error();
    asOf=doc.at*1000;
    const stale=Date.now()-asOf>300000||Date.now()<asOf-60000;
    body.append(note((stale?'Срез устарел · ':'Обновлено · ')+stamp(asOf)+' ЕКБ',stale));
    panels(doc);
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
    clear();const url=nav();url.searchParams.delete('section');url.searchParams.delete('usage');history.replaceState(history.state,'',url);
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
