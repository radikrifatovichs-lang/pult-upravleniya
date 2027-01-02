'use strict';
window.PultCampaigns=(()=>{
 const model=import('./campaigns-model.mjs');
 const $=id=>document.getElementById(id),node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const btn=(label,fn,cls='button button-outline')=>{const n=node('button',cls,label);n.type='button';n.addEventListener('click',fn);return n;};
 const num=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}),dt=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Yekaterinburg'});
 const fmt=x=>typeof x==='number'&&Number.isFinite(x)?num.format(x):'—',rub=x=>typeof x==='number'&&Number.isFinite(x)?new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2,roundingMode:'halfExpand'}).format(x)+' ₽':'—',pct=x=>fmt(x)+(typeof x==='number'?' %':'');
 const time=x=>{try{return x?dt.format(new Date(x)):'—';}catch{return '—';}};
 const placements={search:'Поиск',recommendations:'Рекомендации',combined:'Поиск + рекомендации'};
 const wbStates={4:'Готова к запуску',7:'Завершена',9:'Активна',11:'Приостановлена'};
 const states={preview:'Ожидает подтверждения',queued:'Ожидает выполнения',executing:'Выполняется',completed:'Проверено',failed:'Не выполнено',needs_review:'Нужна проверка'};
 let modalVersion=0;
 let api,contract,active=false,loading=false,busy=false,ready=false,generation=0,snapshot=null,commands=[],positionRequests=[],message='',list='active';
 const expanded=new Set(),expandedPhrases=new Set();
 const bucket=c=>c.status===9?'active':c.status===11?'paused':'other';
 const fresh=()=>snapshot&&Date.now()-Date.parse(snapshot.observed_at)<900000&&Date.now()-Date.parse(snapshot.observed_at)>=-60000;
 const canAct=()=>ready&&!loading&&!busy&&fresh()&&navigator.onLine&&api.hasSession();
 const zone=c=>c.placements?.includes('combined')||(c.placements?.includes('search')&&c.placements?.includes('recommendations'))?'mixed':c.placements?.[0]??'unknown';
 function bidderLabel(c){const b=c.bidder;if(!b||b.state==='unknown')return 'Нет сведений';if(b.state==='disconnected')return 'Не подключён';if(b.state==='paused')return 'Приостановлен';if(b.state==='error')return 'Ошибка';const interval=b.strategy?.intervalMinutes??60;if(!b.last_success||Date.now()-Date.parse(b.last_success)>interval*120000)return 'Нет связи';return 'Работает';}
 function strategyText(s){if(!s)return 'Стратегия не получена';if(s.summary)return s.summary;const unit=s.metric==='drr'?'%':'₽';return `${s.mode==='observe'?'Наблюдение':s.mode==='minus'?'Минусовка':'Ставки'} · ${s.metric?.toUpperCase()} ${s.threshold} ${unit} · ${s.windowDays} дн.`;}
 function chosenPeriod(){const a=$('campaigns-start').value,b=$('campaigns-end').value;return {a,b,valid:a&&b&&a<=b&&a>=snapshot?.period?.start&&b<=snapshot?.period?.end&&(Date.parse(b)-Date.parse(a))/86400000<31};}
 function productMetrics(p){const {a,b}=chosenPeriod();return contract.metrics((p.rows??[]).filter(r=>r.date>=a&&r.date<=b),p.buyouts);}
 function computed(c){const {a,b}=chosenPeriod(),m=contract.attributionMetrics(c.products.flatMap(p=>(p.rows??[]).filter(r=>r.date>=a&&r.date<=b)));m.buyout=contract.combinedMetrics(c.products.filter(p=>p.advertised!==false).map(p=>({metrics:productMetrics(p)}))).buyout;m.saleCost=typeof m.directCpo==='number'&&m.buyout>0?m.directCpo/m.buyout*100:null;return m;}
 function filtered(){const term=$('campaigns-search').value.trim().toLocaleLowerCase('ru');return (snapshot?.items??[]).filter(c=>bucket(c)===list&&($('campaigns-payment').value==='all'||c.payment===$('campaigns-payment').value)&&($('campaigns-placement').value==='all'||zone(c)===$('campaigns-placement').value)&&(!term||[c.name,c.id,...c.products.filter(p=>p.advertised!==false).map(p=>[p.nm_id,p.vendor_code,p.name].join(' '))].join(' ').toLocaleLowerCase('ru').includes(term)));}
 function cell(main,sub){const td=node('td','campaign-number');td.append(node('strong','',main));if(sub)td.append(node('small','',sub));return td;}
 function bidDisabled(c,b){return !canAct()||c.write_access?.ready===false||!c.capabilities?.bid||!b.min||!b.step||![4,9,11].includes(c.status);}
 const compact=window.matchMedia('(max-width:1100px), (pointer:coarse)');
 function unavailable(){
  if(!navigator.onLine)return 'Нет подключения к сети.';
  if(!api.hasSession())return 'Для управления нужен вход в аккаунт.';
  if(loading||!ready)return 'Идёт проверка данных кампании.';
  if(!fresh())return 'Данные устарели. Для изменения нужна свежая версия кампании.';
  return '';
 }
 function dialogNotice(text){
  const d=$('campaign-action-dialog');
  d.querySelector('[role=alert]')?.remove();
  const note=node('p','form-error',text);note.setAttribute('role','alert');d.append(note);note.scrollIntoView({block:'nearest'});
 }
 function quickBid(c){
  const box=node('div','campaign-quick');
  const bids=c.bids.filter(b=>c.products.some(p=>p.nm_id===b.nm_id&&p.advertised!==false));
  if(!bids.length)return box;
  const single=bids.length===1;
  const button=btn(single?'Ставка '+rub(bids[0].value/100):'Ставки · '+bids.length,()=>{
   if(single)return openBid(c,bids[0]);
   const d=dialogBase('Ставки WB');
   d.append(node('p','',c.name));
   for(const b of bids){
    const p=c.products.find(p=>p.nm_id===b.nm_id&&p.advertised!==false);
    const edit=btn((p.vendor_code||'WB '+b.nm_id)+' · '+(placements[b.placement]||b.placement)+' · '+rub(b.value/100),()=>openBid(c,b));
    edit.disabled=bidDisabled(c,b);d.append(edit);
   }
  },'button button-outline');
  button.setAttribute('aria-label','Изменить '+(single?'ставку':'ставки')+' '+c.payment.toUpperCase()+' · '+c.name);
  button.disabled=bids.every(b=>bidDisabled(c,b));
  box.append(button);
  if(button.disabled&&!busy)box.append(node('small','',unavailable()||(!c.capabilities?.bid||c.write_access?.ready===false?'Изменение недоступно':'Допустимые ставки уточняются')));
  return box;
 }
 function bidCell(c){
  if(compact.matches||c.payment!=='cpc'||!c.bids.length)return cell(c.bids.map(x=>rub(x.value/100)).join(' / ')||'—',c.payment==='cpc'?'за клик':'за 1 000 показов');
  const td=node('td','campaign-number');
  for(const b of c.bids){
   const p=c.products.find(x=>x.nm_id===b.nm_id);
   const label=(p?.vendor_code||'WB '+b.nm_id)+' · '+(placements[b.placement]||b.placement);
   const block=node('div','campaign-cpc');
   if(c.bids.length>1)block.append(node('small','',label));
   block.append(node('strong','',rub(b.value/100)),node('small','','за клик'));
   const edit=btn('Изменить',()=>openBid(c,b),'button button-quiet campaign-phrases-button');
   edit.setAttribute('aria-label','Изменить ставку CPC · '+c.name+' · '+label);
   edit.disabled=bidDisabled(c,b)||!p||p.advertised===false;
   block.append(edit,node('small','',b.min?'Мин. '+rub(b.min/100):'Минимум WB уточняется'));
   if(edit.disabled&&(!p||p.advertised===false||!b.step||c.write_access?.ready===false||!c.capabilities?.bid))block.append(node('small','','Изменение недоступно'));
   td.append(block);
  }
  return td;
 }
 function identity(c){const current=c.products.filter(p=>p.advertised!==false);const td=node('td','campaign-identity');const b=btn(c.name,()=>{expanded.has(c.id)?expanded.delete(c.id):expanded.add(c.id);render();},'campaign-name');b.setAttribute('aria-label',c.name);b.setAttribute('aria-expanded',String(expanded.has(c.id)));b.setAttribute('aria-controls','campaign-detail-'+c.id);td.append(b,node('small','',`ID ${c.id} · ${current.length===1?'WB '+current[0].nm_id:current.length+' товаров'}`));const tags=node('div','campaign-tags');tags.append(node('span','campaign-tag campaign-wb-'+c.status,wbStates[c.status]??'Статус '+c.status),node('span','campaign-tag',c.payment?.toUpperCase()??'Тип неизвестен'),node('span','campaign-tag',(c.placements??[]).map(x=>placements[x]??x).join(' + ')||'Зона неизвестна'));td.append(tags);if(compact.matches&&['cpc','cpm'].includes(c.payment)&&[4,9,11].includes(c.status))td.append(quickBid(c));if(c.payment==='cpm'&&c.placements?.includes('search'))td.append(btn('Фразы',()=>openPhrases(c),'button button-quiet campaign-phrases-button'));return td;}
 function stockCell(c){const state=api.stocks?.()??{};return window.PultStocks.cell(c.products.filter(p=>p.advertised!==false).map(p=>state.data?.by_product?.[String(p.nm_id)]??{article:p.vendor_code||String(p.nm_id),sizes:[],error:'Размеры не получены'}),state.data,state.error);}
 function bidderCell(c){const td=node('td','campaign-bidder');td.append(node('strong','',bidderLabel(c)),node('small','',strategyText(c.bidder?.strategy)));if(c.cluster_bidder)td.append(node('small','','Ставки кластеров: '+({running:'работает',paused:'на паузе',error:'ошибка'}[c.cluster_bidder.state]??'нет сведений')));return td;}
 function dailyStatistics(c){
  const section=node('section','campaign-product campaign-daily');section.append(node('h3','','Статистика по дням'));
  const {a,b}=chosenPeriod(),rows=c.products.flatMap(p=>(p.rows??[]).filter(r=>r.date>=a&&r.date<=b)),ids=c.products.filter(p=>p.advertised!==false).map(p=>p.nm_id);
  const scroll=node('div','campaign-daily-scroll'),table=node('table','campaign-daily-table');scroll.tabIndex=0;scroll.setAttribute('aria-label','Статистика кампании по дням');
  const head=node('thead'),groups=node('tr'),dateHead=node('th','','Дата');dateHead.rowSpan=2;groups.append(dateHead);for(const [label,cols] of [['Статистика рекламы',12],['Воронка продаж',5],['Все заказы товара',4]]){const th=node('th','',label);th.colSpan=cols;th.scope='colgroup';groups.append(th);}head.append(groups);
  const hr=node('tr');for(const label of ['Показы','Клики','CTR','Расход','Цена клика','Корзины','Рекламные заказы','Сумма рекламных заказов','ДРР рекламы','Конверсия в заказ','Цена корзины','Расход на заказ','Переходы в карточку','Добавления в корзину','Из переходов в корзину, %','Заказы по воронке','Из корзины в заказ, %','Все заказы','Сумма заказов','Средняя цена','ДРР по заказам'])hr.append(node('th','',label));head.append(hr);table.append(head);
  const body=node('tbody');const append=(label,m,start,end,total=false)=>{const tr=node('tr',total?'campaign-daily-total':'');if(total)tr.dataset.dailyTotal='true';const all=window.PultOrders?.campaign('wb',{start,end},ids,m.spend)??{},f=window.PultOrders?.funnel?.('wb',{start,end},ids)??{},fnum=x=>x==null?'нет данных':fmt(x),fpct=x=>x==null?'нет данных':pct(x);
   const cr=typeof m.orders==='number'&&m.clicks>0?m.orders/m.clicks*100:null,price=typeof all.amount==='number'&&all.quantity>0?all.amount/all.quantity:null;
   for(const value of [label,fmt(m.views),fmt(m.clicks),pct(m.ctr),rub(m.spend),rub(m.cpc),fmt(m.carts),fmt(m.orders),rub(m.revenue),pct(m.drr),pct(cr),rub(m.cpl),rub(m.cpo),fnum(f.visits),fnum(f.carts),fpct(f.to_cart),fnum(f.orders),fpct(f.to_order),fmt(all.quantity),rub(all.amount),rub(price),pct(all.drr)])tr.append(node('td','',value));body.append(tr);};
  append('Итого за период',contract.attributionMetrics(rows),a,b,true);
  for(let at=Date.parse(b);at>=Date.parse(a);at-=86400000){const date=new Date(at).toISOString().slice(0,10),weekday=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(new Date(at));append(date.slice(8,10)+'.'+date.slice(5,7)+'.'+date.slice(0,4)+' ('+weekday+')',contract.attributionMetrics(rows.filter(r=>r.date===date)),date,date);}
  table.append(body);scroll.append(table);const info=window.PultOrders?.funnel?.('wb',{start:a,end:b},ids)??{};section.append(scroll,node('p','campaign-note','Воронка: все переходы и корзины, реклама и органика. Конверсии — из одной воронки. '+(info.reason||'Дни по Москве.')+(info.observed_at?' Обновлено: '+time(info.observed_at)+'.':'')));return section;
 }
 function details(c){const wrap=node('div','campaign-details');wrap.id='campaign-detail-'+c.id;const metrics=computed(c),top=node('div','campaign-detail-metrics');for(const [label,value] of [['Показы',fmt(metrics.views)],['CTR',pct(metrics.ctr)],['Всего рекламных заказов',fmt(metrics.orders)],['CPO товара',rub(metrics.directCpo)],['CPO всего',rub(metrics.cpo)],['Сумма всех рекламных заказов',rub(metrics.revenue)],['ДРР всего',pct(metrics.drr)],['Остаток бюджета',rub(c.budget)],['Чистая прибыль','Нет подтверждённой экономики']]){const d=node('div');d.append(node('small','',label),node('strong','',value));top.append(d);}wrap.append(top);
  wrap.append(node('p','campaign-note','Всего (продвигаемый товар + другие варианты карточки + другие товары): '+fmt(metrics.directOrders)+' + '+fmt(metrics.multicardOrders)+' + '+fmt(metrics.associatedOrders)+' = '+fmt(metrics.orders)+'. CPO товара = расход / прямые заказы; CPO всего = тот же расход / все рекламные заказы. Общий CPO не используется для прибыли отдельного артикула.'));
  wrap.append(node('p','campaign-note','Статистика WB: '+chosenPeriod().a+' — '+chosenPeriod().b+' · Москва. Источник: fullstats WB, получен '+time(snapshot.statistics_observed_at||snapshot.observed_at)+'. Последние дни могут пересчитываться. Рекламные заказы не равны выкупам или прибыли. Статистика фраз normquery не складывается с fullstats; итог по фразам не распределяется.'));
  if(c.payment==='cpc')wrap.append(dailyStatistics(c));
  for(const p of c.products.filter(p=>p.advertised!==false)){const section=node('section','campaign-product'),m=productMetrics(p);section.append(node('h3','',p.name||p.vendor_code||'Товар WB '+p.nm_id),node('p','campaign-note',(p.advertised===false?'Связанный товар · ':'Продвигаемый товар · ')+'Артикул WB '+p.nm_id+' · '+(p.vendor_code??'Артикул продавца не получен')));
   const stats=node('p','',`Расход: ${rub(m.spend)} · Клики: ${fmt(m.clicks)} · CPC: ${rub(m.cpc)} · ДРР: ${pct(m.drr)} · Корзины: ${fmt(m.carts)} (${rub(m.cpl)}) · Заказы: ${fmt(m.orders)} · Общий выкуп (реклама и органика): ${pct(m.buyout)} · Реклама на продажу ≈ ${rub(m.saleCost)}`);section.append(stats);
   if(p.buyouts)section.append(node('p','campaign-note',`Выкуп всех заказов (реклама и органика): ${p.buyouts.source}, ${p.buyouts.start} — ${p.buyouts.end}. Выкуплено ${fmt(p.buyouts.redeemed)} из ${fmt(p.buyouts.settled)} завершённых заказов. ${p.buyouts.mature?'По завершённым исходам. В пути не входят; поздние возвраты могут изменить оценку.':'Данные ещё не созрели; оценка не рассчитывается.'}`));
   else section.append(node('p','campaign-note','Выкуп: источник с завершёнными заказами ещё не подключён. Оценка стоимости продажи недоступна.'));
   for(const b of c.bids.filter(b=>b.nm_id===p.nm_id)){const line=node('div','campaign-bid-line');line.append(node('span','',`${placements[b.placement]??b.placement}: ${rub(b.value/100)} ${c.payment==='cpc'?'за клик':'за 1 000 показов'}`));const edit=btn('Изменить ставку',()=>openBid(c,b));edit.disabled=bidDisabled(c,b);line.append(edit);if(!b.min||!b.step)line.append(node('small','','Ожидаем проверку допустимых ставок WB'));section.append(line);}
   const ph=node('details','campaign-phrases'),phraseKey=c.id+':'+p.nm_id;ph.append(node('summary','','Активные и минус-фразы · статистика'));ph.open=expandedPhrases.has(phraseKey);ph.addEventListener('toggle',()=>{ph.open?expandedPhrases.add(phraseKey):expandedPhrases.delete(phraseKey);});
   if(window.PultClusterUI)ph.append(window.PultClusterUI.inline(p,{campaign:c,model:contract,period:chosenPeriod}));else ph.append(node('p','campaign-note','Не удалось загрузить таблицу фраз. Обновите страницу.'));section.append(ph);wrap.append(section);
  }
  const automation=node('section','campaign-product');automation.append(node('h3','','Бидер ВБ · '+bidderLabel(c)),node('p','',strategyText(c.bidder?.strategy)));
  const b=c.bidder??{};automation.append(node('p','campaign-note',`Последняя успешная проверка: ${time(b.last_success)} · Следующая: ${time(b.next_check)} · Последнее изменение: ${time(b.last_action)} · Екатеринбург`));
  if(b.strategy&&!b.strategy.summary){const s=b.strategy;automation.append(node('p','campaign-note',`WB ${s.nm_id} · ${placements[s.placement]??s.placement} · Не менее ${s.minViews} показов, ${s.minClicks} кликов и ${s.minOrders} заказов за ${s.windowDays} дн.${s.mode==='bid'?` Ставка ${rub(s.minBid/100)} — ${rub(s.maxBid/100)}, шаг ${rub(s.step/100)}.`:''}`));}
  const setup=btn('Настроить стратегию',()=>openStrategy(c));setup.disabled=!canAct()||!!b.managed_by&&b.managed_by!=='pult'||![4,9,11].includes(c.status);automation.append(setup);
  if(b.managed_by&&b.managed_by!=='pult')automation.append(node('p','campaign-note','Эта кампания управляется отдельным действующим исполнителем. Его правила показаны для просмотра; перенос управления требует отдельной проверки.'));
  if(b.managed_by==='pult'&&b.state!=='paused'){const stop=btn('Выключить бидер',()=>preview(c,{kind:'disable'}));stop.disabled=!canAct();automation.append(stop);}
  automation.append(node('p','campaign-note','Включение бидера не запускает рекламу WB. Ручная ставка не меняет стратегию робота.'));
  const history=commands.filter(x=>x.campaign_id===c.id);if(history.length){automation.append(node('h4','','История действий'));for(const x of history)automation.append(node('p','',`${time(x.created_at)} · ${states[x.status]??x.status} · ${x.action.kind==='bid'?rub(x.action.old/100)+' → '+rub(x.action.value/100):x.action.kind==='disable'?'Отключение бидера':'Стратегия'}${x.result?' · '+x.result:''}`));}
  for(const event of b.history??[])automation.append(node('p','',`${time(event.at)} · ${event.reason??''} · ${event.result??''}`));
  wrap.append(automation);return wrap;
 }
 function render(){if(!api)return;const signed=api.hasSession();if(!signed){snapshot=null;commands=[];ready=false;}
  $('campaigns-refresh').disabled=loading||busy||!signed||!navigator.onLine;
  $('campaigns-status').textContent=!signed?'Для просмотра кампаний войдите через кнопку в шапке сайта.':!navigator.onLine?'Нет интернета. Изменения недоступны.':message;
  const pr=positionRequests[0];if(pr&&signed)$('campaigns-status').append(node('span','campaign-note',' · '+({queued:'Новый обход позиций в очереди',executing:'Запускаем новый обход позиций',completed:'Запрос нового обхода принят; позиции поступают постепенно',failed:'Не удалось запустить обход позиций',needs_review:'Нужна проверка запроса позиций'}[pr.status]??'Проверка позиций')+' · '+time(pr.created_at)));
  $('campaigns-table').setAttribute('aria-busy',String(loading));
  for(const b of document.querySelectorAll('[data-campaign-list]')){b.setAttribute('aria-pressed',String(list===b.dataset.campaignList));b.querySelector('span').textContent=snapshot?String(snapshot.items.filter(c=>bucket(c)===b.dataset.campaignList).length):'—';}
  const root=$('campaigns-table');root.replaceChildren();$('campaigns-summary').textContent='';
  if(!snapshot||!contract){window.PultClusterUI?.update(null);return;}
  if(snapshot.items.some(c=>c.write_access?.ready===false))$('campaigns-status').append(node('span','campaign-note',' Изменение ставок WB пока не подключено. Стратегию можно сохранить выключенной.'));
  if(!chosenPeriod().valid){root.append(node('p','campaign-empty',`Доступен период ${snapshot.period.start} — ${snapshot.period.end}, до 31 дня. Выберите даты в этом диапазоне.`));return;}
  if(window.PultClusterUI?.campaignId())window.PultClusterUI.update(snapshot.items.find(c=>c.id===window.PultClusterUI.campaignId()));
  const rows=filtered().sort((a,b)=>(computed(b).spend??-1)-(computed(a).spend??-1));$('campaigns-summary').textContent=`${rows.length} кампаний · ${rub(rows.length?contract.combinedMetrics(rows.map(c=>({metrics:computed(c)}))).spend:null)} расход`;
  if(!rows.length){root.append(node('p','campaign-empty','В этом списке нет кампаний по выбранным условиям.'));return;}
  root.append(node('p','campaign-note drr-explanation','ДРР показывает, какая часть суммы ушла на рекламу. По заказам: расход на рекламу ÷ сумма заказов × 100%. По выкупам: расход на рекламу ÷ (сумма продаж − возвраты) × 100%. Общий ДРР учитывает все размеры, рекламу и обычные заказы. Это не расход на один заказ.'));
  const scroll=node('div','campaign-table-scroll');scroll.tabIndex=0;scroll.setAttribute('role','region');scroll.setAttribute('aria-label','Рекламные кампании');const table=node('table','campaign-table campaign-view-unified'),head=node('thead'),tr=node('tr');
  const headings=['Кампания','Расход','Клики / цена клика','Корзины / цена корзины','Заказы с рекламы / расход на заказ','ДРР по рекламным заказам','Все заказы / реклама на заказ','Общий ДРР по заказам','Общий ДРР по выкупам','Выкуп товара / ≈ реклама на продажу','Ставки','Бидер ВБ','Остатки по размерам'];
  for(const h of headings){const th=node('th','',h);th.scope='col';tr.append(th);}head.append(tr);table.append(head);const tbody=node('tbody');
  for(const c of rows){const row=node('tr');row.append(identity(c));const m=computed(c),b=c.bidder??{},period=chosenPeriod(),total=window.PultOrders?.campaign('wb',{start:period.a,end:period.b},c.products.filter(p=>p.advertised!==false).map(p=>p.nm_id),m.spend)??{};
   row.append(cell(rub(m.spend)),cell(fmt(m.clicks),rub(m.cpc)+' за клик'),cell(fmt(m.carts),rub(m.cpl)+' за корзину'),attributionCell(m),cell(pct(m.drr),'Все рекламные товары · ДРР товара: '+pct(m.directDrr)),allOrdersCell(total),allDrrCell(total),buyoutDrrCell(window.PultOrders?.campaignBuyouts('wb',{start:period.a,end:period.b},c,m.spend,api.stocks?.()?.buyouts)??{},api.stocks?.()?.buyouts_error),cell(pct(m.buyout),'Выкуп товара: реклама и органика · ≈ '+rub(m.saleCost)+' рекламы на продажу товара'),bidCell(c),bidderCell(c),stockCell(c));
   tbody.append(row);if(expanded.has(c.id)){const detail=node('tr','campaign-detail-row'),td=node('td');td.colSpan=headings.length;td.append(details(c));detail.append(td);tbody.append(detail);}}
  table.append(tbody);scroll.append(table);root.append(scroll);
 }
 function attributionCell(m){const td=cell(fmt(m.orders),rub(m.cpo)+' рекламы на заказ всего');td.append(node('small','','Основной товар: '+fmt(m.directOrders)+' · Другие варианты карточки: '+fmt(m.multicardOrders)+' · Другие товары: '+fmt(m.associatedOrders)),node('small','','Реклама на прямой заказ товара: '+rub(m.directCpo)));td.title='Всего (продвигаемый товар + другие варианты карточки + другие товары). Расход только direct, один раз.';return td;}
 function buyoutDrrCell(t,error){const td=cell(pct(t.drr),t.reason||(t.net_minor==null?'Выкупы ещё не получены':'Выкупы − возвраты: '+rub(t.net_minor/100)));if(error||t.observed_at)td.append(node('small','',error||'Выкупы: '+time(t.observed_at)+' · предварительно'));td.dataset.buyoutDrr='true';td.title='Все размеры, реклама и органика. По датам продаж/возвратов WB. Данные: '+time(t.observed_at);return td;}
 function orderStatus(td,t){
  if(t.delayed || (t.quantity==null && t.reason)){
   const note=node('small','',t.delayed?'⚠️ Предварительно · заказы на '+time(t.observed_at)+' ЕКБ':t.reason);
   note.style.color='#904500';
   td.append(note);
  }
  return td;
 }
 function allOrdersCell(t){const td=cell(fmt(t.quantity),rub(t.cost)+' за заказ');td.dataset.allOrders='quantity';if(t.cancelled_quantity>0)td.append(node('small','','Из них отменено: '+fmt(t.cancelled_quantity)));td.title=t.reason||'Все полученные заказы товаров кампании, рекламные и обычные. Расход этой кампании / все заказы. Данные: '+time(t.observed_at);return orderStatus(td,t);}
 function allDrrCell(t){const td=cell(pct(t.drr),t.amount==null?'Нет суммы общих заказов':'Заказано: '+rub(t.amount));td.dataset.allOrders='drr';td.title=t.reason||'Расход этой кампании / сумма всех заказов её товаров до СПП × 100%. Москва. Заказы: '+time(t.observed_at);return orderStatus(td,t);}
 function closeActionDialog(){modalVersion++;$('campaign-action-dialog').close();}
 function dialogBase(title){const d=$('campaign-action-dialog');modalVersion++;const header=node('div','campaign-dialog-header'),heading=node('h2','',title),close=btn('Закрыть',closeActionDialog,'button button-quiet');heading.id='campaign-action-title';close.setAttribute('aria-label','Закрыть окно');header.append(heading,close);d.replaceChildren(header);if(!d.open)d.showModal();d.scrollTop=0;return d;}

 function field(form,label,name,value,type='number',attrs={}){const l=node('label','',label),input=node('input');input.type=type;if(type==='number')input.inputMode=['targetPosition','minViews','minClicks','minOrders'].includes(name)?'numeric':'decimal';input.name=name;input.value=value;input.required=true;for(const [k,v] of Object.entries(attrs))input.setAttribute(k,v);l.append(input);form.append(l);return input;}
 function select(form,label,name,value,options){const l=node('label','',label),input=node('select');input.name=name;input.setAttribute('aria-label',label);for(const [v,t] of options){const o=node('option','',t);o.value=v;input.append(o);}input.value=value;l.append(input);form.append(l);return input;}
 function openPhrases(c){window.PultClusterUI.open(c,{model:contract,period:chosenPeriod,canAct,refreshPositions,editBid:openClusterBid,editStrategy:openClusterStrategy,disableStrategy:campaign=>preview(campaign,{kind:'cluster_disable'})});}
 function bidInput(c,d,form,b,action){
  const input=field(form,'Новая ставка, ₽','bid',(b.value/100).toFixed(2).replace('.',','),'text',{inputmode:'decimal',autocomplete:'off',maxlength:12});
  const hint=node('small','campaign-note');hint.setAttribute('aria-live','polite');
  const submit=node('button','button button-primary','Показать изменение');submit.type='submit';
  function check(){
   const match=/^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.value.trim());
   const value=match?Number(match[1])*100+Number((match[2]||'').padEnd(2,'0')):NaN;
   const max=action.kind==='cluster_bid'?b.max:100000000;
   const why=!Number.isSafeInteger(value)?'Нужна сумма с точностью до копейки.':
    value<b.min?'Минимум WB · '+rub(b.min/100):
    value>max?'Максимум WB · '+rub(max/100):
    value%b.step?'Шаг ставки · '+rub(b.step/100):
    value===b.value?'Ставка не изменилась.':'';
   hint.textContent=why||rub(b.value/100)+' → '+rub(value/100);
   submit.disabled=!!why;
   return why?null:value;
  }
  input.addEventListener('input',check);
  input.addEventListener('focus',()=>input.select());
  form.append(hint,submit,btn('Закрыть без сохранения',closeActionDialog));d.append(form);check();
  form.addEventListener('submit',e=>{
   e.preventDefault();if(busy)return;
   const value=check();if(value!==null)void preview(c,{...action,value});
  });
 }
 function openClusterBid(c,nm,q){if(!canAct())return;const b=contract.clusterScope(c,nm,q.query).bid,d=dialogBase('Изменить ставку кластера'),form=node('form','campaign-action-form');d.append(node('p','',c.name+' · WB '+nm),node('p','','Кластер: '+q.query),node('p','',`Сейчас ${rub(b.value/100)} ${b.explicit?'— своя ставка':'— ставка товара'}. Минимум WB ${rub(b.min/100)}, максимум ${rub(b.max/100)}.`));
  if(c.cluster_bidder?.strategy?.enabled)d.append(node('p','campaign-note','Стратегия ставок включена и при следующей проверке может изменить ставку по своим правилам.'));
  bidInput(c,d,form,b,{kind:'cluster_bid',nm_id:nm,query:q.query});
 }
 function openClusterStrategy(c,nm,query){if(!canAct())return;const active=contract.clusterRows(c,nm).filter(q=>q.state==='active');if(!active.length)return;const current=c.cluster_bidder?.strategy,old=current?.mode==='cluster_position'&&current.nm_id===nm?current:{},first=active.find(q=>q.query===query)??active[0],bid=contract.clusterScope(c,nm,first.query).bid;
  const d=dialogBase('Желаемое место в поиске WB'),form=node('form','campaign-action-form'),grid=node('div','form-grid');d.append(node('p','',c.name+' · WB '+nm),node('p','campaign-note','Москва · фактическая выдача серверного Chrome. Бидер повышает ставку, если товар ниже цели, и понижает, если выше. Минимум ставки берётся из WB.'));form.append(grid);
  const scope=select(grid,'Поисковая фраза','query',first.query,active.map(q=>[q.query,q.query]));field(grid,'Желаемое место','targetPosition',old.targetPosition??10,'number',{min:1,max:100,step:1});const max=field(grid,'Максимальная ставка, ₽','maxBid',(old.maxBid??Math.max(bid.value,bid.min))/100,'number',{min:bid.min/100,max:bid.max/100,step:bid.step/100});field(grid,'Шаг повышения и понижения, ₽','step',(old.step??Math.max(1000,bid.step))/100,'number',{min:bid.step/100,max:bid.max/100,step:bid.step/100});select(grid,'Проверять и регулировать каждые','intervalMinutes',String(old.intervalMinutes??15),[5,10,15,30,60].map(n=>[String(n),n+' мин']));scope.parentElement.classList.add('position-query');const enabledLabel=node('label','position-enable','Включить после подтверждения'),enabled=node('input');enabled.type='checkbox';enabled.name='enabled';enabled.value='true';enabled.checked=old.enabled!==false&&c.write_access?.ready!==false;enabled.disabled=c.write_access?.ready===false;enabledLabel.prepend(enabled);form.append(enabledLabel);if(c.write_access?.ready===false)d.append(node('p','campaign-note','Изменение ставок WB пока не подключено. Можно сохранить стратегию выключенной.'));
  scope.addEventListener('change',()=>{const b=contract.clusterScope(c,nm,scope.value).bid;max.min=b.min/100;max.max=b.max/100;max.step=b.step/100;if(Number(max.value)*100<b.value)max.value=b.value/100;});
  form.append(node('p','campaign-note','Проверяется общее место карточки в выдаче Москвы. Если товар не найден в загруженной части выдачи, ставка повышается на один шаг, когда загружено не меньше целевого места. Если выдача, город или точная фраза не подтверждены — ставка не меняется. Изменения ограничены максимумом и минимумом WB; действующая минусовка сохраняется.'));
  const submit=node('button','button button-primary','Показать стратегию');submit.type='submit';form.append(submit);form.addEventListener('submit',e=>{e.preventDefault();const f=new FormData(form);void preview(c,{kind:'cluster_strategy',strategy:{mode:'cluster_position',enabled:f.get('enabled')==='true',nm_id:nm,query:f.get('query'),targetPosition:Number(f.get('targetPosition')),maxBid:Math.round(Number(f.get('maxBid'))*100),step:Math.round(Number(f.get('step'))*100),intervalMinutes:Number(f.get('intervalMinutes')),region:'Москва',timezone:'Asia/Yekaterinburg'}});});form.append(btn('Закрыть без сохранения',closeActionDialog));d.append(form);
 }

 function openBid(c,b){
  if(busy)return;
  if(bidDisabled(c,b)){
   dialogBase('Ставка WB');dialogNotice(unavailable()||'Изменение сейчас недоступно.');return;
  }
  const d=dialogBase('Изменить ставку'),form=node('form','campaign-action-form');d.append(node('p','',`${c.name} · WB ${b.nm_id} · ${placements[b.placement]} · ${c.payment.toUpperCase()}`),node('p','',`Сейчас ${rub(b.value/100)}. Минимум WB ${rub(b.min/100)}.`));
  if(c.bidder?.state==='running'&&c.bidder.strategy?.mode==='bid')d.append(node('p','campaign-note',`Бидер включён. Его следующая проверка ${time(c.bidder.next_check)} может изменить ставку по действующей стратегии.`));
  bidInput(c,d,form,b,{kind:'bid',nm_id:b.nm_id,placement:b.placement});
 }
 function openStrategy(c){if(!canAct())return;if(c.payment==='cpm'&&c.placements?.includes('search')){const p=c.products.find(p=>p.advertised!==false&&p.clusters?.rows?.some(q=>q.state==='active'));if(p)return openClusterStrategy(c,p.nm_id,p.clusters.rows.find(q=>q.state==='active').query);}const d=dialogBase('Стратегия Бидера ВБ'),s=c.bidder?.strategy??{},form=node('form','campaign-action-form'),grid=node('div','form-grid');form.append(grid);d.append(node('p','',c.name),node('p','campaign-note','Правило действует только на выбранный товар и зону. Оценка по завершённым дням WB. Наблюдение не меняет рекламу.'));
  const scope=select(grid,'Товар и зона','scope',s.nm_id+':'+s.placement,c.bids.map(b=>[b.nm_id+':'+b.placement,'WB '+b.nm_id+' · '+placements[b.placement]]));if(!scope.value&&scope.options.length)scope.selectedIndex=0;
  const mode=select(grid,'Действие','mode',s.mode??'observe',[['observe','Наблюдать'],['bid','Управлять ставкой товара']]);
  select(grid,'Показатель','metric',s.metric??'cpo',[['cpc','Стоимость клика, ₽'],['cpl','Стоимость корзины, ₽'],['cpo','Стоимость заказа, ₽'],['drr','ДРР рекламных заказов, %']]);
  field(grid,'Целевое значение','threshold',s.threshold??100,'number',{min:0.01,step:0.01});
  for(const [name,label,fallback] of [['minViews','Минимум показов',100],['minClicks','Минимум кликов',10],['minOrders','Минимум заказов',3]])field(grid,label,name,s[name]??fallback,'number',{min:1,step:1});
  select(grid,'Период оценки','windowDays',String(s.windowDays??7),[1,3,7,14,30].map(n=>[String(n),n+' дн.']));select(grid,'Проверять каждые','intervalMinutes',String(s.intervalMinutes??60),[15,30,60,120,360,1440].map(n=>[String(n),n+' мин']));
  const first=c.bids.find(b=>b.nm_id+':'+b.placement===scope.value)??c.bids[0];
  field(grid,'Минимальная ставка, ₽','minBid',(s.minBid??first?.min??100)/100,'number',{min:0.01,step:0.01});field(grid,'Максимальная ставка, ₽','maxBid',(s.maxBid??first?.value??1000)/100,'number',{min:0.01,step:0.01});field(grid,'Шаг изменения, ₽','step',(s.step??100)/100,'number',{min:0.01,step:0.01});
  select(grid,'Если показатель выше цели','above',s.above??'decrease',[['decrease','Снизить ставку на шаг'],['hold','Сохранить ставку']]);select(grid,'Если показатель ниже цели','below',s.below??'hold',[['hold','Сохранить ставку'],['increase','Повысить ставку на шаг']]);
  select(grid,'Состояние после сохранения','enabled',s.enabled===false?'false':'true',[['true','Включить по этому правилу'],['false','Сохранить выключенным']]);
  const hint=node('p','campaign-note');const update=()=>{hint.textContent=mode.value==='observe'?'Режим наблюдения: ставки и реклама не меняются.':'Изменение ограничено минимумом и максимумом ставки; без минимальной статистики робот пропускает действие.';};mode.addEventListener('change',update);update();form.append(hint);const submit=node('button','button button-primary','Проверить и показать стратегию');submit.type='submit';submit.disabled=!c.bids.length;form.append(submit);
  form.addEventListener('submit',e=>{e.preventDefault();const f=new FormData(form),[nm,placement]=String(f.get('scope')).split(':'),strategy={mode:f.get('mode'),enabled:f.get('enabled')==='true',nm_id:Number(nm),placement,metric:f.get('metric'),threshold:Number(f.get('threshold')),timezone:'Asia/Yekaterinburg',above:f.get('above'),below:f.get('below')};for(const k of ['minViews','minClicks','minOrders','windowDays','intervalMinutes'])strategy[k]=Number(f.get(k));for(const k of ['minBid','maxBid','step'])strategy[k]=Math.round(Number(f.get(k))*100);void preview(c,{kind:'strategy',strategy});});form.append(btn('Закрыть без сохранения',closeActionDialog));d.append(form);
 }
 function actionDescription(c,action){if(action.kind==='cluster_bid')return `${c.name} · WB ${action.nm_id} · кластер «${action.query}»: ${rub(action.old/100)} → ${rub(action.value/100)} за 1 000 показов. ${action.old_override===null?'До изменения использовалась ставка товара.':''}`;
  if(action.kind==='cluster_disable')return 'Остановить только автоматическое управление ставками кластеров в кампании '+c.name+'.';
  if(action.kind==='cluster_strategy'){const s=action.strategy;if(s.mode==='cluster_position')return `${c.name} · WB ${s.nm_id} · «${s.query}» · Москва. ${s.enabled?'Включить':'Сохранить выключенной'} стратегию: желаемое место ${s.targetPosition}, максимум ${rub(s.maxBid/100)}, шаг вверх/вниз ${rub(s.step/100)}, проверка каждые ${s.intervalMinutes} мин. Ниже цели — повысить, выше — понизить. Не найден в первых N при N ≥ ${s.targetPosition} — повысить на шаг. Без подтверждённой выдачи ставка сохраняется. Минимум WB, минусовка без изменений.`;return `${c.name} · WB ${s.nm_id} · ${s.query==='*'?'все активные кластеры':'кластер «'+s.query+'»'}. ${s.enabled?'Включить':'Сохранить выключенной'} стратегию ставок: ${s.metric.toUpperCase()} ${s.threshold} ₽ за ${s.windowDays} дн. Минимум ${s.minViews} показов, ${s.minClicks} кликов, ${s.minOrders} заказов. Ставка ${rub(s.minBid/100)} — ${rub(s.maxBid/100)}, шаг ${rub(s.step/100)}. Выше цели: ${s.above==='decrease'?'снизить':'сохранить'}, ниже цели: ${s.below==='increase'?'повысить':'сохранить'}. Проверка каждые ${s.intervalMinutes} мин, до 5 изменений за цикл. Действующая минусовка сохраняется отдельно.`;}
  if(action.kind==='bid')return `${c.name} · WB ${action.nm_id} · ${placements[action.placement]} · ${action.payment.toUpperCase()}: ${rub(action.old/100)} → ${rub(action.value/100)} ${action.payment==='cpc'?'за клик':'за 1 000 показов'}.`;
  if(action.kind==='disable')return 'Выключить автоматическое управление Бидера ВБ в кампании '+c.name+'. Реклама WB продолжит работать.';
  const s=action.strategy;return `${c.name} · WB ${s.nm_id} · ${placements[s.placement]}. ${s.enabled?'Включить':'Сохранить выключенным'}: ${strategyText(s)}. Не менее ${s.minViews} показов, ${s.minClicks} кликов, ${s.minOrders} заказов. Проверка каждые ${s.intervalMinutes} мин. ${s.mode==='bid'?`Ставка ${rub(s.minBid/100)} — ${rub(s.maxBid/100)}, шаг ${rub(s.step/100)}. Выше цели: ${s.above==='decrease'?'снизить':'сохранить'}, ниже цели: ${s.below==='increase'?'повысить':'сохранить'}.`:''} Екатеринбург.`;}
 async function preview(c,action){if(busy)return;if(!canAct())return dialogNotice(unavailable());try{contract.validateAction(c,action);}catch{const d=$('campaign-action-dialog');d.append(node('p','form-error','Проверьте поля, допустимые ставки WB и границы стратегии.'));return;}const attempt=generation,version=modalVersion;busy=true;setDialogBusy(true);render();try{const {command}=await api.request({operation:'preview',campaign_id:c.id,action},()=>generation===attempt);if(generation!==attempt||version!==modalVersion||!api.hasSession())return;const d=dialogBase('Подтвердить точное изменение');d.append(node('p','',actionDescription(c,command.action)),node('p','campaign-note','Версия '+command.content_hash.slice(0,12)+' · Срок '+time(command.expires_at)+' · Екатеринбург'));const b=btn('Подтверждаю изменение',()=>confirm(command));d.append(b);}catch(e){if(generation===attempt&&version===modalVersion)$('campaign-action-dialog').append(node('p','form-error',e.status===409?'Данные изменились или устарели. Обновите кампании.':'Не удалось подготовить изменение. Ничего не подтверждено.'));}finally{if(generation===attempt){busy=false;setDialogBusy(false);render();}}}
 function setDialogBusy(value){for(const b of $('campaign-action-dialog').querySelectorAll('button,input,select'))if(!b.textContent.startsWith('Закрыть'))b.disabled=value;}
 async function confirm(command){if(busy)return;if(!canAct())return dialogNotice(unavailable());if(!(Date.parse(command.expires_at)>Date.now()))return dialogNotice('Срок подтверждения истёк. Ставка не отправлена.');const attempt=generation;busy=true;setDialogBusy(true);render();try{const {command:result}=await api.request({operation:'confirm',id:command.id,content_hash:command.content_hash},()=>generation===attempt);if(generation!==attempt||!api.hasSession())return;$('campaign-action-dialog').close();message=states[result.status]+' · '+(result.status==='queued'?'Гермес перепроверит текущие значения перед действием.':result.result??'');}catch(e){if(generation===attempt){$('campaign-action-dialog').close();message=e.status===409?'Изменение устарело или кампания занята другим действием. Обновите данные.':'Ответ не получен. Обновите историю и проверьте статус; повторно изменение не отправляем.';}}finally{if(generation===attempt){busy=false;ready=false;render();void load(message);}}}
 let pendingLoad=null;
 async function background(valid){
  if(!active||loading||busy||!api.hasSession())return false;
  const seq=generation,current=()=>valid()&&active&&!loading&&!busy&&seq===generation&&api.hasSession();
  const data=await api.request(undefined,current);
  if(!current()||!window.PultTraffic.idle()||!Array.isArray(data.snapshot?.items))return false;
  const incoming=[data.snapshot,data.commands??[],data.positions_requests??[]];
  if(!window.PultTraffic.same([snapshot,commands,positionRequests],incoming)||!ready||(!fresh()&&!message.includes('Данные устарели'))){
   [snapshot,commands,positionRequests]=incoming;ready=true;
   const p=snapshot.period;
   $('campaigns-start').min=$('campaigns-end').min=p.start;$('campaigns-start').max=$('campaigns-end').max=p.end;
   message=`Кампании: ${time(snapshot.observed_at)} · Статистика: ${time(snapshot.statistics_observed_at??snapshot.observed_at)} · Екатеринбург${fresh()?'':' · Данные устарели, изменения недоступны'}`;
   window.PultTraffic.stable(render);
  }
  return true;
 }
 function load(keep){if(loading&&pendingLoad)return pendingLoad;const pending=performLoad(keep);pendingLoad=pending;return pending.finally(()=>{if(pendingLoad===pending)pendingLoad=null;});}
 async function performLoad(keep){if(!active||loading||busy||!api.hasSession()||!navigator.onLine)return render();const attempt=++generation;loading=true;ready=false;message='Загружаем кампании…';render();try{contract=await model;const data=await api.request(undefined,()=>generation===attempt);if(generation!==attempt||!api.hasSession())return;if(!data.snapshot||!Array.isArray(data.snapshot.items))throw Error('invalid_snapshot');snapshot=data.snapshot;commands=data.commands??[];positionRequests=data.positions_requests??[];ready=true;const p=snapshot.period;$('campaigns-start').min=$('campaigns-end').min=p.start;$('campaigns-start').max=$('campaigns-end').max=p.end;if(!$('campaigns-start').value){$('campaigns-end').value=p.end;$('campaigns-start').value=[p.start,new Date(Date.parse(p.end)-29*86400000).toISOString().slice(0,10)].sort().at(-1);}message=keep??`Кампании: ${time(snapshot.observed_at)} · Статистика: ${time(snapshot.statistics_observed_at??snapshot.observed_at)} · Екатеринбург${fresh()?'':' · Данные устарели, изменения недоступны'}`;return true;}catch(e){if(generation!==attempt)return;snapshot=null;commands=[];message=[401,403].includes(e.status)?'Войдите в Пульт заново через кнопку в шапке.':'Не удалось получить кампании. Нажмите «Обновить».';return false;}finally{if(generation===attempt){loading=false;render();}}}
 async function refreshPositions(campaignId){
  if(!active||!api.hasSession()||!navigator.onLine)return false;
  if(loading)await load();if(busy)return false;busy=true;render();
  try{const data=await api.request({operation:'positions_refresh',...(campaignId?{campaign_id:campaignId}:{})});message='Запрошен новый обход фактических позиций WB · Москва.';if(data.positions_request)positionRequests=[{...data.positions_request,created_at:new Date().toISOString()}];return true;}
  catch{message='Не удалось запросить новый обход позиций. Нажмите «Обновить» ещё раз.';return false;}
  finally{busy=false;await load(message);}
 }
 function reset(){window.PultClusterUI?.close();generation++;loading=false;busy=false;ready=false;snapshot=null;commands=[];positionRequests=[];expanded.clear();expandedPhrases.clear();$('campaign-action-dialog').close();render();if(active&&api.hasSession())void load();}
 return {refresh:()=>active?refreshPositions():load(),mount(options){api=options;compact.addEventListener('change',()=>{if(active)render();});window.PultTraffic.subscribe((v,quiet)=>{if(quiet&&active&&v.name==='campaigns'&&v.market==='wb')window.PultTraffic.live('campaigns',background);});for(const b of document.querySelectorAll('[data-campaign-list]'))b.addEventListener('click',()=>{list=b.dataset.campaignList;render();});for(const id of ['campaigns-search','campaigns-payment','campaigns-placement','campaigns-start','campaigns-end'])$(id).addEventListener('input',render);$('campaigns-refresh').addEventListener('click',()=>refreshPositions());window.addEventListener('pult-stocks',render);window.addEventListener('pult-orders',()=>{if(active)render();});window.addEventListener('pult-session',reset);window.addEventListener('storage',e=>{if(window.PultTraffic.sameSession(e))return;if(e.key===null||e.key==='pult-upravleniya:owner-session:v1')reset();});window.addEventListener('offline',()=>{ready=false;$('campaign-action-dialog').close();render();});$('campaign-action-dialog').addEventListener('cancel',e=>{e.preventDefault();closeActionDialog();});render();},open(){active=true;void load();},close(){window.PultClusterUI?.close();active=false;$('campaign-action-dialog').close();}};
})();
