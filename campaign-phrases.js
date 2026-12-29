"use strict";
window.PultClusterUI=(()=>{
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(text,fn,cls='button button-outline')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;};
 const number=x=>typeof x==='number'&&Number.isFinite(x)?new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(x):'—';
 const money=x=>number(x)+(typeof x==='number'?' ₽':'');
 const stamp=x=>x?new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Yekaterinburg'}).format(new Date(x)):'не получено';
 const labels={active:'Активная',minus:'В минусах',inactive:'Неактивная',observed:'Только статистика WB'};
 function positionCell(c,p,q){
  const td=el('td',undefined,'cluster-position'),candidates=[q.position,...(c?.cluster_bidder?.position_history??[]).map(x=>x.observation)].filter(o=>o&&o.item===p.nm_id&&o.query===q.query&&o.region==='Москва').sort((a,b)=>Date.parse(b.observed_at??b.checked_at)-Date.parse(a.observed_at??a.checked_at)),o=candidates[0],age=o?Date.now()-Date.parse(o.observed_at??o.checked_at):NaN;
  const valid=o&&Number.isFinite(Date.parse(o.observed_at))&&Number.isFinite(age)&&age>=-60000&&o.source==='visible_search'&&Number.isInteger(o.sampleSize)&&o.sampleSize>0&&o.sampleSize<=500;
  let value='—',detail=o?.reason||'Ещё не проверено';
  if(valid&&o.status==='found'&&Number.isInteger(o.rank)&&o.rank>0&&o.rank<=o.sampleSize){value=String(o.rank);detail='Москва · '+stamp(o.observed_at);}
  else if(valid&&o.status==='not_found'&&o.rank===null){value='>'+o.sampleSize;detail='Не найден в первых '+o.sampleSize+' · Москва · '+stamp(o.observed_at);}
  else if(o&&Number.isFinite(Date.parse(o.checked_at||o.observed_at)))detail+=' · '+stamp(o.checked_at||o.observed_at);
  if(valid&&age>600000)detail='Устарело · '+detail;
  const compact=valid&&(o.status==='found'||o.status==='not_found')?(age>600000?'Устарело · ':'')+stamp(o.observed_at):detail;td.append(el('strong',value),el('small',compact));td.title=detail;return td;
 }
 let dialog,ctx,product,tab='active',term='',sort='spend',limit=100,body,summary,status,empty,more,search,sortSelect,productSelect,tabs,strategy,stop;
 function close(){if(dialog?.open)dialog.close();if(dialog)dialog.replaceChildren();ctx=null;}
 function selected(){return ctx?.c.products.find(p=>p.nm_id===product&&p.advertised!==false);}
 function render(){
  if(!ctx||!dialog.open)return;
  const p=selected(),data=p?.clusters,period=ctx.options.period();body.replaceChildren();
  const all=data?.rows??[],counts={active:0,minus:0,all:all.length};for(const q of all)if(q.state in counts)counts[q.state]++;
  for(const b of tabs){b.textContent=({active:'Активные',minus:'В минусах',all:'Все'}[b.dataset.tab])+' · '+counts[b.dataset.tab];b.setAttribute('aria-pressed',String(tab===b.dataset.tab));}
  const s=ctx.c.cluster_bidder,state=({running:'Работает',paused:'На паузе',error:'Ошибка'}[s?.state]??'Не подключена');
  status.textContent='Стратегия ставок: '+state+(s?.strategy?' · '+s.strategy.query+' · '+(s.strategy.mode==='cluster_position'?'место '+s.strategy.targetPosition+' · Москва · максимум '+money(s.strategy.maxBid/100):s.strategy.metric.toUpperCase()+' '+s.strategy.threshold+' ₽')+' · проверка каждые '+s.strategy.intervalMinutes+' мин':'');
  if(ctx.c.write_access?.ready===false)status.textContent+=' · Запись ставок пока не подключена; стратегию можно сохранить выключенной.';
  if(s?.last_reason)status.textContent+=' · '+s.last_reason;
  if(s?.strategy?.description)status.textContent+=' · '+s.strategy.description;
  const history=dialog.querySelector('.cluster-position-history');if(history){history.replaceChildren();const rows=(s?.position_history??[]).slice(-5).toReversed();if(rows.length){history.append(el('h3','Последние проверки позиции'));for(const row of rows){const o=row.observation;history.append(el('p',stamp(row.checked_at)+' · '+(o.status==='found'?'Место '+o.rank+' из '+o.sampleSize:o.status==='not_found'?'Не найден в первых '+o.sampleSize:o.reason||'Выдача недоступна')+' · ставка '+money(row.bid_before/100)+(row.bid_after?' → '+money(row.bid_after/100):' · без изменения')));}}}
  const active=all.filter(q=>q.state==='active');strategy.disabled=!ctx.options.canAct()||!active.length||!ctx.c.capabilities.clusterBid;
  stop.hidden=!s?.strategy?.enabled;stop.disabled=!ctx.options.canAct();
  const rows=all.filter(q=>(tab==='all'||q.state===tab)&&(!term||q.query.toLocaleLowerCase('ru').includes(term))).map(q=>({q,m:ctx.options.model.clusterMetrics(q.daily??[],period.a,period.b)}));
  rows.sort((a,b)=>{if(sort==='query')return a.q.query.localeCompare(b.q.query,'ru');const aValue=sort==='bid'?a.q.bid?.value:a.m[sort],bValue=sort==='bid'?b.q.bid?.value:b.m[sort];return (bValue??-1)-(aValue??-1)||a.q.query.localeCompare(b.q.query,'ru');});
  summary.textContent='Показано '+Math.min(limit,rows.length)+' из '+rows.length+' · '+period.a+' — '+period.b+' · данные: '+stamp(data?.statistics_observed_at)+(data?.statistics_observed_at&&Date.now()-Date.parse(data.statistics_observed_at)>1800000?' · статистика устарела':'');
  empty.hidden=rows.length>0;empty.textContent=!data?'Данные кластеров пока не получены.':tab==='active'&&!data.active_known?'Список активных кластеров не подтверждён WB.':tab==='minus'&&!data.minus_known?'Список минус-фраз не подтверждён WB.':'По выбранным условиям фраз нет.';
  const cell=(main,sub)=>{const td=el('td');td.append(el('strong',main));if(sub)td.append(el('small',sub));return td;};
  for(const {q,m} of rows.slice(0,limit)){
   const tr=el('tr'),identity=el('td');identity.append(el('strong',q.query),el('small',labels[q.state]??'Статус не получен'));tr.append(positionCell(ctx.c,p,q),identity,cell(number(m.views)),cell(money(m.spend)),cell(number(m.clicks),money(m.cpc)+' за клик'),cell(number(m.carts),money(m.cpl)+' за корзину'),cell(number(m.orders),money(m.cpo)+' за заказ'),cell(m.drr===null?'—':number(m.drr)+' %'),cell(q.bid?money(q.bid.value/100):'—',q.bid?(q.bid.explicit?'Своя ставка':'По ставке товара'):'Ставка не подтверждена'));
   const actions=el('td'),edit=button('Изменить ставку',()=>ctx.options.editBid(ctx.c,p.nm_id,q)),configure=button('Стратегия',()=>ctx.options.editStrategy(ctx.c,p.nm_id,q.query));let allowed=ctx.options.canAct();
   try{ctx.options.model.clusterScope(ctx.c,p.nm_id,q.query);}catch{allowed=false;}
   configure.disabled=!allowed;edit.disabled=!allowed||ctx.c.write_access?.ready===false;if(!allowed)edit.title=configure.title=q.state!=='active'?'Изменения доступны для подтверждённых активных кластеров.':'Ожидаем свежие данные и допустимые границы ставки WB.';
   actions.append(edit,configure);tr.append(actions);body.append(tr);
  }
  more.hidden=rows.length<=limit;
 }
 function inline(p,options){
  const root=el('div',undefined,'cluster-inline'),data=p.clusters,merged=new Map(),key=q=>q.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru');
  for(const q of data?.rows??[])merged.set(key(q.query),q);
  for(const state of ['active','minus'])for(const value of Array.isArray(p.phrases?.[state])?p.phrases[state]:[]){const q=typeof value==='string'?{query:value}:value;if(!q.query)continue;const old=merged.get(key(q.query));merged.set(key(q.query),{...q,...old,state:old&&['active','minus'].includes(old.state)?old.state:state});}
  const all=[...merged.values()],period=options.period(),bar=el('div',undefined,'cluster-tabs'),search=el('input'),note=el('p',undefined,'campaign-note'),empty=el('p',undefined,'campaign-note'),scroll=el('div',undefined,'cluster-table-scroll'),table=el('table',undefined,'cluster-table cluster-inline-table'),head=el('thead'),heading=el('tr'),body=el('tbody');let tab='active',limit=100;
  search.type='search';search.placeholder='Поиск по ключам';search.setAttribute('aria-label','Поиск по ключам товара '+p.nm_id);scroll.tabIndex=0;scroll.setAttribute('aria-label','Статистика ключей WB '+p.nm_id);
  for(const title of ['Место · Москва','Фраза / кластер','Ставка CPM, ₽','Показы','Клики','CTR, %','Расход, ₽','CPC, ₽','Корзины','CPL, ₽','Заказы','CPO, ₽','ДРР, %']){const th=el('th',title);if(title==='Место · Москва')th.className='cluster-position';th.scope='col';heading.append(th);}head.append(heading);table.append(head,body);scroll.append(table);
  const more=button('Ещё 100 фраз',()=>{limit+=100;renderInline();});
  const tabs=['active','minus','all'].map(value=>{const b=button('',()=>{tab=value;limit=100;renderInline();});bar.append(b);return {b,value};});
  function renderInline(){
   for(const {b,value} of tabs){b.textContent=({active:'Активные',minus:'В минусах',all:'Все'}[value])+' · '+all.filter(q=>value==='all'||q.state===value).length;b.setAttribute('aria-pressed',String(tab===value));}
   const term=key(search.value),rows=all.filter(q=>(tab==='all'||q.state===tab)&&key(q.query).includes(term)).map(q=>({q,m:options.model.clusterMetrics(q.daily??[],period.a,period.b)}));rows.sort((a,b)=>(b.m.spend??-1)-(a.m.spend??-1)||a.q.query.localeCompare(b.q.query,'ru'));body.replaceChildren();
   for(const {q,m} of rows.slice(0,limit)){const tr=el('tr'),identity=el('td');identity.append(el('strong',q.query),el('small',labels[q.state]??'Статус не получен'));if(q.reason)identity.append(el('small',q.reason));tr.append(positionCell(options.campaign,p,q),identity);for(const value of [q.bid?q.bid.value/100:null,m.views,m.clicks,m.ctr,m.spend,m.cpc,m.carts,m.cpl,m.orders,m.cpo,m.drr])tr.append(el('td',number(value)));body.append(tr);}
   note.textContent=period.a+' — '+period.b+' · данные: '+stamp(data?.statistics_observed_at)+' · показано '+Math.min(limit,rows.length)+' из '+rows.length;
   const known=Array.isArray(p.phrases?.[tab])||data?.[tab+'_known'];empty.hidden=rows.length>0;empty.textContent=tab!=='all'&&!known?'Список фраз не подтверждён WB.':'По выбранным условиям фраз нет.';more.hidden=rows.length<=limit;
  }
  search.addEventListener('input',()=>{limit=100;renderInline();});root.append(bar,search,note,empty,scroll,more,el('p','Место — последний фактический замер поиска Москвы; оно не зависит от выбранного периода статистики. Прокрутите таблицу вправо, чтобы увидеть все показатели. Ставка CPM — за 1 000 показов. Статистика относится к кластеру WB; WB может скрывать кластеры с небольшим числом показов. Прочерк — нет данных WB за выбранный период, включая выручку для расчёта ДРР.','campaign-note'));renderInline();return root;
 }
 function open(c,options){
  close();ctx={c,options};product=c.products.find(p=>p.advertised!==false&&p.clusters)?.nm_id;tab='active';term='';sort='spend';limit=100;
  if(!dialog){dialog=el('dialog',undefined,'cluster-dialog');dialog.setAttribute('aria-labelledby','cluster-dialog-title');document.body.append(dialog);dialog.addEventListener('close',()=>{if(!dialog.open){ctx=null;dialog.replaceChildren();}});}
  const heading=el('div',undefined,'cluster-dialog-heading'),title=el('h2','Фразы · '+c.name);title.id='cluster-dialog-title';heading.append(title,button('Обновить позиции',async()=>{const result=await ctx.options.refreshPositions(c.id);if(ctx)status.textContent=result?'Новый обход позиций запрошен. Значения поступают постепенно.':'Не удалось запросить обход. Попробуйте ещё раз.';}),button('Закрыть',close,'button button-quiet'));dialog.append(heading);
  const controls=el('div',undefined,'cluster-filters'),productLabel=el('label','Товар'),searchLabel=el('label','Поиск по фразам'),sortLabel=el('label','Сортировать');
  productSelect=el('select');productSelect.setAttribute('aria-label','Товар фраз');for(const p of c.products.filter(p=>p.advertised!==false&&p.clusters)){const o=el('option',(p.vendor_code||'WB '+p.nm_id)+' · WB '+p.nm_id);o.value=p.nm_id;productSelect.append(o);}productSelect.value=String(product);productLabel.append(productSelect);productSelect.addEventListener('change',()=>{product=Number(productSelect.value);limit=100;render();});
  search=el('input');search.type='search';search.placeholder='Фраза или часть фразы';search.setAttribute('aria-label','Поиск по фразам');searchLabel.append(search);search.addEventListener('input',()=>{term=search.value.trim().toLocaleLowerCase('ru');limit=100;render();});
  sortSelect=el('select');sortSelect.setAttribute('aria-label','Сортировка фраз');for(const [value,text] of [['spend','Расход — сначала больше'],['views','Показы — сначала больше'],['orders','Заказы — сначала больше'],['cpo','Стоимость заказа — сначала больше'],['bid','Ставка — сначала больше'],['query','Фраза — по алфавиту']]){const o=el('option',text);o.value=value;sortSelect.append(o);}sortLabel.append(sortSelect);sortSelect.addEventListener('change',()=>{sort=sortSelect.value;render();});controls.append(productLabel,searchLabel,sortLabel);dialog.append(controls);
  const tabbar=el('div',undefined,'cluster-tabs');tabs=['active','minus','all'].map(key=>{const b=button('',()=>{tab=key;limit=100;render();});b.dataset.tab=key;tabbar.append(b);return b;});dialog.append(tabbar);
  status=el('p',undefined,'cluster-strategy-state');strategy=button('Настроить желаемое место',()=>ctx.options.editStrategy(ctx.c,product,'*'));stop=button('Остановить стратегию ставок',()=>ctx.options.disableStrategy(ctx.c));const toolbar=el('div',undefined,'cluster-strategy-toolbar');toolbar.append(strategy,stop);dialog.append(status,toolbar);
  dialog.append(el('p','Место — последний фактический замер поиска Москвы, независимо от периода статистики. >N — товар не найден среди первых N карточек. WB показывает в списке активных кластеры от 100 показов. ДРР недоступен, если WB не передаёт выручку по кластеру. Действующая минусовка работает отдельно от управления ставками.','campaign-note'));
  summary=el('p',undefined,'campaign-note');empty=el('p',undefined,'campaign-note');const scroll=el('div',undefined,'cluster-table-scroll');scroll.tabIndex=0;const table=el('table',undefined,'cluster-table'),head=el('thead'),tr=el('tr');for(const text of ['Место · Москва','Фраза / кластер','Показы','Расход','Клики / CPC','Корзины / цена','Заказы / CPO','ДРР','Ставка CPM','Действия']){const th=el('th',text);if(text==='Место · Москва')th.className='cluster-position';th.scope='col';tr.append(th);}head.append(tr);body=el('tbody');table.append(head,body);scroll.append(table);more=button('Показать ещё 100',()=>{limit+=100;render();});dialog.append(summary,empty,scroll,more,el('section',undefined,'cluster-position-history'));dialog.showModal();render();
 }
 return {open,close,inline,campaignId:()=>ctx?.c.id??null,update(c){if(!ctx)return;if(!c){close();return;}ctx.c=c;render();}};
})();
