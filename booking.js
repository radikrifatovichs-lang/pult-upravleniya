window.PultBooking=(()=>{
  const $=id=>document.getElementById('bk-'+id);
  const states={unchanged:'Уже стоит подходящий интервал',search:'Идёт поиск',sending:'Запрос в Ozon · идёт сверка',booked:'✓ Забронировано · подтверждено Ozon',expired:'Срок поиска истёк',stopped:'Поиск остановлен',review:'Нужна сверка с Ozon',changed:'Поставка изменилась · поиск остановлен'};
  const notes={limit:'На последней проверке Ozon ограничил запросы. Поиск продолжится автоматически.',read:'Нет ответа от Ozon',permission:'Нет права на изменение интервала',empty:'Подходящих интервалов пока нет'};
  const delivery={pending:'Уведомление ожидает отправки',intent:'Доставка проверяется',sent:'Уведомление принято в чате Пульта'};
  const date=(v,z='Asia/Yekaterinburg')=>new Date(v).toLocaleString('ru-RU',{timeZone:z,dateStyle:'short',timeStyle:'short'});
  const day=z=>new Date().toLocaleDateString('sv-SE',{timeZone:z});
  const slot=(v,z)=>v?date(v.from,z)+' — '+date(v.to,z):'Нет брони';
  let req,session,data,active=false,seq=0,timer,busy=false;
  const selected=()=>data?.orders.find(o=>o.id===$('id').value);
  const stamp=v=>new Date(v).toLocaleTimeString('ru-RU',{timeZone:'Asia/Yekaterinburg'});
  function routes(root,o,legs=[]){
    const add=(tag,parent,t)=>{const node=document.createElement(tag);node.textContent=t;parent.append(node);return node};
    if(!legs.length)add('p',root,o.name+' → назначение и состав пока неизвестны');
    const total=rows=>rows.reduce((a,x)=>a+x.qty,0);
    if(legs.length>1&&legs.every(l=>l.items))add('strong',root,'Всего по поставке · '+legs.reduce((a,l)=>a+total(l.items),0)+' шт.');
    for(const l of legs){
      const dest=l.warehouse||((l.region?'Кластер '+l.region+' · ':'')+'точный склад не указан Ozon');
      add('p',root,'Сдача · '+o.name+' → '+dest).className='bk-route';
      if(!l.items){add('p',root,'Состав не подтверждён Ozon');continue}
      const box=add('details',root,'');box.dataset.leg=o.id+'-'+l.id;
      add('summary',box,'Состав · '+l.items.length+' поз. · '+total(l.items)+' шт.');
      for(const item of l.items){
        const row=add('div',box,'');row.className='bk-item';
        const title=add('div',row,item.offer||item.name);
        add('small',title,(item.offer?item.name+' · ':'')+'SKU '+item.sku);
        add('strong',row,item.qty+' шт.');
      }
    }
  }
  function defaultDeadline(){
    const last=$('last').value||$('day').value;
    $('end').value=last?last+'T21:00':'';
  }
  function select(reset){
    const o=selected();
    const root=$('routes');
    root.replaceChildren();
    if(!o)return;
    routes(root,o,data.cargo?.[o.id]);
    $('current').textContent=o.name+' · '+o.zone+' · Текущая бронь · '+slot(o.slot,o.zone);
    $('consent').hidden=!o.slot;
    $('move').required=!!o.slot;
    $('day').min=day(o.zone);
    if(reset){$('move').checked=false;$('day').value=$('day').min;$('last').value='';defaultDeadline();}
    $('last').min=$('day').value||$('day').min;
  }
  const statusOf=o=>({DATA_FILLING:'Заполнение данных',READY_TO_SUPPLY:'Готово к отгрузке'})[o.supplyState]||'Статус уточняется';
  function showOrders(choices){
    const root=$('list');
    if(!root)return;
    root.replaceChildren();
    for(const o of data.orders){
      const row=document.createElement('article');
      const title=document.createElement('strong');
      title.textContent='№ '+o.number+' · '+statusOf(o);
      const route=document.createElement('p');
      route.textContent=o.name+' · '+slot(o.slot,o.zone)+' · '+o.zone;
      const btn=document.createElement('button');
      btn.type='button';btn.className='button';
      btn.disabled=!!editing||!choices.includes(o);
      btn.textContent=editing?'Идёт редактирование':btn.disabled?'Поиск или сверка уже идут':'Выбрать поставку';
      btn.onclick=()=>{
        if($('id').value!==o.id){$('id').value=o.id;select(true)}
        $('id').focus();
      };
      row.append(title,route,btn);root.append(row);
    }
  }
  let editing=null;
  const signature=j=>JSON.stringify([j.id,j.order,j.day,j.lastDay,j.from,j.to,j.end]);
  const editable=j=>j.state==='search'&&j.own!==false&&Date.parse(j.end)>Date.now()&&
    new Date().toLocaleString('sv-SE',{timeZone:j.order.zone}).slice(0,16)<(j.lastDay||j.day)+' '+j.to&&
    data.orders.some(o=>JSON.stringify(o)===JSON.stringify(j.order));
  function edit(j){
    if(busy||editing)return;
    editing={id:j.id,key:signature(j)};
    draw(data);
    if(!editing)return;
    const first=j.day<day(j.order.zone)?day(j.order.zone):j.day;
    $('day').value=$('last').min=first;
    $('last').value=j.lastDay>first?j.lastDay:'';
    $('from').value=j.from;$('to').value=j.to;
    $('end').value=j.end.slice(0,16);
    $('move').checked=false;
    $('form').scrollIntoView({block:'start'});
    $('day').focus({preventScroll:true});
  }
  function draw(next){
    const expanded=new Set([...document.querySelectorAll('#booking-panel details[open]')].map(x=>x.dataset.leg));
    const old=selected();
    data=next;
    const job=editing&&data.jobs.find(j=>signature(j)===editing.key&&editable(j));
    const lost=editing&&!job;
    if(!job)editing=null;
    $('id').disabled=!!job;
    $('cancel').hidden=!job;
    $('start').textContent=job?'Сохранить изменения':'Начать поиск и бронирование';
    const choices=job?data.orders.filter(o=>o.id===job.order.id):data.orders.filter(o=>!data.jobs.some(j=>j.order.id===o.id&&['search','sending','review'].includes(j.state)));
    showOrders(choices);
    $('id').replaceChildren(...choices.map(o=>new Option('№ '+o.number+' · '+statusOf(o)+' · '+o.name,o.id)));
    if(choices.some(o=>o.id===old?.id))$('id').value=old.id;
    $('form').hidden=!choices.length;
    select(JSON.stringify(old)!==JSON.stringify(selected()));
    $('msg').textContent=!data.ready?'Запуск недоступен. '+(data.problem||'Ждём сверки с Ozon.'):!choices.length?'Нет доступных поставок для нового поиска.':'Список обновлён '+date(data.sync)+' ЕКБ';
    if(job&&data.ready)$('msg').textContent='Редактирование поиска № '+job.order.number+'. До сохранения поиск продолжается по прежним условиям.';
    if(lost){$('move').checked=false;$('msg').textContent='Статус или условия изменились. Правки не сохранены. Текущий статус указан в карточке поиска.';}
    $('jobs').replaceChildren();
    if(!data.jobs.length)$('jobs').textContent='Поисков пока нет';
    for(const j of data.jobs){
      const card=document.createElement('article'),o=j.order;
      const line=(tag,t)=>{const x=document.createElement(tag);x.textContent=t;card.append(x);return x};
      const state=j.state==='search'&&Date.parse(j.end)<=Date.now()?'expired':j.state;
      card.dataset.state=state;
      line('strong',states[state]+' · № '+o.number);
      line('p',o.name+' · '+[...new Set([j.day,j.lastDay||j.day])].map(d=>d.split('-').reverse().join('.')).join(' — ')+' · '+j.from+'–'+j.to+' · '+o.zone);
      line('p','Искать до '+date(j.end)+' ЕКБ'+(j.checked?' · Проверено '+date(j.checked)+' ЕКБ':''));
      routes(card,o,j.cargo);
      if(state==='booked'){
        line('strong',slot(j.target,o.zone)+' · по складу');
        line('p',slot(j.target,'Asia/Yekaterinburg')+' ЕКБ · '+delivery[j.notice]);
      }
      if(state==='search'){
        const left=Math.max(0,Math.ceil((Date.parse(j.end)-Date.now())/60000));
        line('p','Автоматический режим'+(j.next?' · Пауза '+j.interval+' сек.':'')+' · Попыток · '+(j.attempts||0)+' · До срока · '+left+' мин.');
        if(j.next&&Date.parse(j.next)<Date.parse(j.end))line('p','Следующая проверка не раньше '+new Date(j.next).toLocaleDateString('ru-RU',{timeZone:'Asia/Yekaterinburg'})+' '+stamp(j.next)+' ЕКБ');
        if(j.next&&Date.parse(j.next)>=Date.parse(j.end))line('p','До окончания поиска новых проверок не запланировано.');
        else if(j.note==='limit'){
          const remaining=Date.parse(j.next)-Date.now();
          if(remaining>0&&remaining<=900000){
            const notice=line('p',notes.limit);
            setTimeout(()=>notice.remove(),remaining);
          }
        }else if(notes[j.note])line('p',notes[j.note]);
        if(!editing&&data.ready&&editable(j)){
          const change=line('button','Редактировать');
          change.type='button';change.className='button';change.onclick=()=>edit(j);
        }
        const stop=line('button','Остановить');stop.className='button';
        stop.onclick=()=>load({action:'stop',id:j.id});
      }
      if(!editing&&j.state==='expired'&&data.ready&&choices.some(x=>x.id===o.id)&&
         data.jobs.find(x=>x.order.id===o.id)===j){
        const nextDay=new Date(Date.parse(j.lastDay||j.day)+86400000).toISOString().slice(0,10);
        const current=choices.find(x=>x.id===o.id);
        if(nextDay>=day(current.zone)){
          const extend=line('button','Продлить на день · '+nextDay.split('-').reverse().join('.'));
          extend.type='button';extend.className='button';
          extend.onclick=()=>{
            if(busy)return;
            $('id').value=o.id;
            select(true);
            $('day').value=$('last').min=nextDay;
            $('from').value=j.from;$('to').value=j.to;
            defaultDeadline();
            $('form').scrollIntoView({block:'start'});
            $('day').focus({preventScroll:true});
          };
          line('p','Откроется форма с прежними часами приёмки. Поиск начнётся после подтверждения.');
        }
      }
      $('jobs').append(card);
    }
    document.querySelectorAll('#booking-panel details').forEach(x=>x.open=expanded.has(x.dataset.leg));
  }
  async function load(body,quiet=false){
    if(!active||busy)return;
    const n=seq,current=()=>active&&n===seq&&session();
    if(!current()){$('msg').textContent='Требуется вход в Пульт';return}
    busy=true;$('start').disabled=true;
    $('jobs').querySelectorAll('button').forEach(x=>x.disabled=true);
    try{
      const next=await req(body,current);
      if(current()){
        if(quiet&&(editing||!window.PultTraffic.idle()))return false;
        if(body)editing=null;
        draw(next);
        if(body?.action==='edit')$('msg').textContent='Изменения сохранены. Поиск продолжается.';
        if(body)$('move').checked=false;
        return true;}
    }catch(e){
      if(quiet&&n===seq&&data){
        $('msg').textContent='Не удалось обновить поставки. Показан предыдущий срез.';
        return false;
      }
      if(n===seq){editing=null;data=null;$('list')?.replaceChildren();$('form').hidden=true;$('jobs').replaceChildren();
        $('msg').textContent=e.status===409?'Данные изменились. Нужна новая сверка.':body?'Результат запроса неизвестен. Сверяем статус.':'Не удалось обновить данные.';}
    }finally{if(n===seq){busy=false;$('start').disabled=!data?.ready;}}
  }
  function show(on){
    clearInterval(timer);seq++;active=on;editing=null;busy=false;data=null;
    $('list')?.replaceChildren();
    $('routes').replaceChildren();$('form').hidden=true;$('id').replaceChildren();$('jobs').replaceChildren();$('current').textContent='';$('msg').textContent='';
    if(on){load();timer=setInterval(()=>{if(!document.hidden)load()},30000)}
  }
  function mount(request,signed){
    req=request;session=signed;
    const cancel=document.createElement('button');
    cancel.id='bk-cancel';cancel.type='button';cancel.className='button';cancel.hidden=true;
    cancel.textContent='Отменить правки';
    cancel.onclick=()=>{if(!busy){editing=null;draw(data)}};
    $('start').after(cancel);
    document.addEventListener('visibilitychange',()=>{if(active&&!document.hidden)load()});
    $('refresh').onclick=()=>load();
    $('id').onchange=()=>select(true);
    $('day').oninput=()=>{$('last').min=$('day').value||$('day').min;defaultDeadline()};
    $('last').oninput=defaultDeadline;
    function dates(pair){
      const first=day(selected().zone);
      $('day').min=$('day').value=$('last').min=first;
      $('last').value=pair?new Date(Date.parse(first)+86400000).toISOString().slice(0,10):'';
      defaultDeadline();
    }
    $('today').onclick=()=>dates(false);
    $('pair').onclick=()=>dates(true);
    $('form').onsubmit=e=>{
      e.preventDefault();
      const o=selected();
      if(!o||busy||!data.ready)return;
      const end=$('end').value+':00+05:00';
      if(!(Date.parse(end)>Date.now())||$('from').value>=$('to').value){
        $('msg').textContent='Нужны будущий срок поиска и корректные часы приёмки.';return;
      }
      if(editing&&!data.jobs.some(j=>signature(j)===editing.key&&editable(j))){draw(data);return}
      load({...(editing?{action:'edit',id:editing.id}:{action:'start'}),version:data.version,order:o.id,move:$('move').checked,day:$('day').value,lastDay:$('last').value||$('day').value,from:$('from').value,to:$('to').value,end});
    };
    window.addEventListener('pult-session',()=>{if(active)show(true)});
    window.addEventListener('storage',e=>{if(active&&(!e.key||e.key==='pult-upravleniya:owner-session:v1'))show(true)});
  }
  return {mount,show,sync:()=>active&&!busy&&!editing&&window.PultTraffic.idle()&&load(undefined,true)};
})();
