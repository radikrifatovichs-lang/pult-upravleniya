"use strict";
window.PultMarkets=(()=>{
 const $=id=>document.getElementById(id),KEY='pult-upravleniya:market:v1';
 let api,chosen='wb',view='overview',period='1',campaignStart='',campaignEnd='',bucket='active',snapshot=null,commands=[],loading=false,generation=0,message='',controlsBusy=false,controlsSeq=0,controlsMessage='';
 const n=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;};
 const rub=x=>Number.isFinite(x)?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2}).format(x):'—';
 const orderSum=x=>Number.isFinite(x)?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:2,maximumFractionDigits:2}).format(x):'нет данных';
 const num=x=>Number.isFinite(x)?new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(x):'—';
 const ratio=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&b>0?a/b:null;
 const when=x=>x?new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Yekaterinburg'}).format(new Date(x)):'ещё не было';
 const scheduleText=s=>{
  const interval=/^every (\d+)(m|h)$/.exec(s??''),cronMinutes=/^\*\/(\d+) \* \* \* \*$/.exec(s??'');if(interval)return 'каждые '+interval[1]+(interval[2]==='m'?' мин':' ч');if(cronMinutes)return 'каждые '+cronMinutes[1]+' мин';
  if(s==='0 * * * *')return 'каждый час';if(s==='0 8-22 * * *')return 'каждый час с 08:00 до 22:00';
  const f=String(s??'').split(' '),clock=(h,m)=>h.padStart(2,'0')+':'+m.padStart(2,'0');
  if(f.length===5&&/^\d+(,\d+)*$/.test(f[0])&&/^\d+$/.test(f[1])){
   const clocks=f[0].split(',').map(m=>clock(f[1],m)).join(', ');
   if(f[2]==='*'&&f[3]==='*'&&f[4]==='*')return 'ежедневно в '+clocks;
   if(f[2]==='*'&&f[3]==='*'&&/^[0-6]$/.test(f[4]))return ['по воскресеньям','по понедельникам','по вторникам','по средам','по четвергам','по пятницам','по субботам'][Number(f[4])]+' в '+clocks;
   if(/^\d+$/.test(f[2])&&/^\d+$/.test(f[3])&&Number(f[3])>=1&&Number(f[3])<=12)return f[2]+' '+['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'][Number(f[3])-1]+' в '+clocks;
  }
  return s;
 };
 const date=x=>{if(typeof x==='number'&&x>40000&&x<60000)return new Date(Math.round((x-25569)*86400000)).toISOString().slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(x??'')?x:null;};
 const yesterday=()=>{const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());return new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10);};
 function range(){if(view==='campaigns'){const end=campaignEnd||snapshot?.period?.end||yesterday(),start=campaignStart||[snapshot?.period?.start||'0000-01-01',new Date(Date.parse(end)-29*86400000).toISOString().slice(0,10)].sort().at(-1);return {start,end};}const end=view==='campaigns'&&snapshot?.period?.end?snapshot.period.end:period==='today'?new Date(Date.parse(yesterday()+'T12:00:00Z')+86400000).toISOString().slice(0,10):yesterday();if(period==='today')return {start:end,end};if(period==='month')return {start:end.slice(0,7)+'-01',end};return {start:new Date(Date.parse(end)-((Number(period)||1)-1)*86400000).toISOString().slice(0,10),end};}
 function available(){return api?.hasSession()&&snapshot;}
 let reserveModule,reserveCache,marketAttempted=false;
 import('./ozon-reserve.mjs').then(m=>{
  reserveModule=m;reserveCache=m.reserveLoader(()=>window.PultFinanceReports.readOzonReserve());
  if(api&&chosen==='ozon')render();
 }).catch(()=>{});
 function advertisingExpense(r){
  const current=snapshot?.advertising_today;
  if(r.start===r.end&&current?.date===r.start&&current.complete&&current.currency==='RUB'&&Number.isFinite(current.expense))return {value:current.expense,stamp:current.observed_at,note:'API Ozon · CPC-кампаний: '+current.campaign_count+' · обновлено '+when(current.observed_at)};
  const campaigns=(snapshot?.campaigns??[]).filter(c=>c.advObjectType==='SKU'&&payment(c)==='CPC');
  const unavailable={value:null,note:'Не удалось подтвердить расходы CPC за весь период. Ноль не подставляется.'};
  if(!campaigns.length||snapshot.statistics_error||!snapshot.period||r.start<snapshot.period.start||r.end>snapshot.period.end)return unavailable;
  const days=Math.round((Date.parse(r.end)-Date.parse(r.start))/86400000)+1;let cents=0;
  for(const c of campaigns){
   const rows=(c.daily??[]).filter(x=>r.start<=x.date&&x.date<=r.end);
   if(!c.statistics_available||new Set(rows.map(x=>x.date)).size!==days||rows.some(x=>!Number.isFinite(x.expense)||x.expense<0))return unavailable;
   cents+=rows.reduce((sum,x)=>sum+Math.round(x.expense*100),0);
  }
  return {value:cents/100,stamp:snapshot.statistics_observed_at||snapshot.observed_at,note:'API Ozon · CPC-кампаний: '+campaigns.length+' · обновлено '+when(snapshot.statistics_observed_at||snapshot.observed_at)};
 }
 function category(c){if(c.advObjectType==='SEARCH_PROMO'&&!c.activity)return 'other';if(c.activity?.state==='inactive'&&c.activity.reason==='no_promoted_products')return 'other';return c.state==='CAMPAIGN_STATE_RUNNING'?'active':c.state==='CAMPAIGN_STATE_INACTIVE'||c.state==='CAMPAIGN_STATE_STOPPED'?'paused':'other';}
 function payment(c){return String(c.PaymentType??'').replace('PAYMENT_TYPE_','').toUpperCase();}
 function placementsText(c){let ps=c.ProductAdvPlacements??c.placement;try{if(typeof ps==='string')ps=JSON.parse(ps);}catch{}return Array.isArray(ps)&&ps.length?ps.map(x=>({PLACEMENT_SEARCH_AND_CATEGORY:'Поиск и категории',PLACEMENT_PRODUCT_PAGE:'Карточки товаров',PLACEMENT_RECOMMENDATION:'Рекомендации'}[x]??x)).join(', '):'не получено';}
 function controlMatches(c,section){return view==='campaigns'?['Реклама','Остатки'].includes(section):view==='sales'?['Акции','Штрафы','Заявки на скидку'].includes(section):true;}
 function renderControls(){
  $('market-controls').hidden=view!=='controls';
  $('control-title').textContent='На контроле · '+(chosen==='wb'?'Wildberries':'Ozon');
  $('controls-status').textContent=!api?.hasSession()?'Войдите в Пульт, чтобы увидеть действующие задачи.':loading?'Обновляем сведения о контроле…':snapshot?'Последнее обновление: '+when(snapshot.controls_observed_at??snapshot.observed_at)+' · Екатеринбург'+(Date.now()-Date.parse(snapshot.controls_observed_at??snapshot.observed_at)>(snapshot.controls_observed_at?120000:900000)?' · Сведения устарели':''):message||'Сведения о задачах ещё не загружены.';
  if(controlsMessage&&api?.hasSession())$('controls-status').append(n('span',' '+controlsMessage));
  if(snapshot?.selfcheck){$('controls-status').append(n('span',' Самопроверка: '+(snapshot.selfcheck.passed?'пройдена':'обнаружена ошибка')+' · '+when(snapshot.selfcheck.checked_at)+'.'));if(!snapshot.selfcheck.passed)$('controls-status').append(n('strong',' '+(snapshot.selfcheck.issues??[]).join('; ')));}
  const root=$('controls-cards');root.replaceChildren();if(!available())return;
  const rows=(snapshot.controls??[]).map(c=>({scope_count:c.campaign_ids?.length??0,section:c.section,title:c.title,summary:c.summary,scope:c.campaign_ids?.length?'Кампании: '+(c.campaign_names?.length?c.campaign_names:c.campaign_ids).join('; '):c.scope_label||'Охват в задании не указан',schedule:scheduleText(c.schedule)||'Не указано',state:c.completed?'Завершено':!c.enabled?'На паузе':c.running?(c.last_status==='error'?'Сбой · идёт повторная проверка':'Выполняется'):c.last_status==='error'?'Сбой при последней проверке':c.last_status==='data_verified'?'Данные проверены':c.last_status==='recovered'?'Проверено после восстановления':c.last_status==='ok'?'Включено · успешно':'Запланировано',error:c.last_status==='error'&&c.enabled&&!c.completed,lastLabel:c.last_status==='data_verified'?'Плановый запуск (ошибка): ':'Проверено: ',last:c.last_run,next:c.enabled?c.next_run:null,paused:!c.enabled}));
  for(const b of snapshot.bidders??[])rows.push({section:'Реклама',title:b.kind==='clusters'?'Ставки поисковых кластеров':'Бидер WB',summary:b.strategy?.summary||(b.kind==='clusters'?'WB '+b.strategy.nm_id+' · '+(b.strategy.query==='*'?'все активные кластеры':b.strategy.query)+' · '+(b.strategy.mode==='cluster_position'?'место '+b.strategy.targetPosition+' · Москва · максимум '+rub(b.strategy.maxBid/100):b.strategy.metric.toUpperCase()+' '+b.strategy.threshold+' ₽'):'Стратегия: '+(b.strategy?.metric??'по согласованным правилам')),scope:'Кампания '+b.campaign_id,schedule:b.strategy?.intervalMinutes?'Каждые '+b.strategy.intervalMinutes+' мин':'По расписанию действующего бидера',state:({running:'Работает',paused:'На паузе',error:'Ошибка'}[b.state]??'Требует проверки'),error:b.state==='error',last:b.last_success,next:b.next_check,paused:b.state==='paused'});
  if(!rows.length){root.append(n('p','В этом разделе нет подтверждённых задач на контроле.','campaign-note'));return;}
  const table=n('div',undefined,'control-task-list'),other=n('div',undefined,'control-task-list'),rest=n('details');
  const count=rows.filter(r=>r.error).length;
  for(const r of rows){const task=n('article',undefined,'control-task'),top=n('div',undefined,'control-task-top'),info=n('div'),state=n('span',r.state,r.error?'form-error control-task-state':r.paused?'control-paused control-task-state':'control-state control-task-state');info.append(n('small',r.section),n('h3',r.title));top.append(info,state);task.append(top,n('p',r.summary,'control-task-summary'));
   if(r.scope&&r.scope!=='Охват в задании не указан'){if(r.scope.length>160){const details=n('details',undefined,'control-task-scope');details.append(n('summary',r.scope_count?'Кампании: '+r.scope_count:'Товары и охват'),n('p',r.scope));task.append(details);}else task.append(n('p',r.scope,'control-task-scope'));}
   const times=n('div',undefined,'control-task-times');times.append(n('span',r.schedule),n('span',(r.lastLabel||'Проверено: ')+when(r.last)),n('span','Следующая: '+(r.paused?'выключена':r.next?when(r.next):'не указана')));task.append(times);(r.error?table:other).append(task);
  }
  const checkedAt=Date.parse(snapshot.controls_observed_at??snapshot.observed_at);
  const stale=!Number.isFinite(checkedAt)||Date.now()-checkedAt>(snapshot.controls_observed_at?120000:900000)||!snapshot.controls||!navigator.onLine||controlsMessage.startsWith('Не удалось');
  root.append(n('p',stale?'Статус может быть устаревшим':snapshot.selfcheck?.passed===false&&!count?'Есть ошибка самопроверки раздела':count?'Ошибки без подтверждения восстановления · '+count+' · Екатеринбург':'По последней проверке открытых ошибок нет','control-table-note'),table);
  if(other.childElementCount){
   rest.open=!!root.dataset.expanded;
   rest.append(n('summary','Остальные задачи · '+other.childElementCount),other);
   rest.ontoggle=()=>{if(rest.isConnected)root.dataset.expanded=rest.open?'1':''};
   root.append(rest);
  }


 }
 function metric(root,label,value,hint,click){const d=n(click?'button':'article',undefined,'ozon-metric'+(click?' order-metric-button':''));if(click){d.type='button';d.addEventListener('click',click);}d.append(n('h2',label),n('strong',value));if(hint)d.append(n('small',hint));root.append(d);}
 function operatingExpenses(finance,range){
  const operationsReport=finance;
  if(finance?.generation!=='ozon-seller-2027-v1'||finance?.profit?.generation!=='ozon-seller-2027-v1'||finance.profit?.source!=='Ozon Seller API · Ozon2027 · Юнит')return {value:null,note:'Ожидаются данные по операциям Ozon2027.'};
  const age=Date.now()-Date.parse(operationsReport?.parameters_observed_at??operationsReport?.observed_at);
  if(!Number.isFinite(age)||age< -60000||age>26*3600000||!operationsReport?.operating_by_day)return {value:null,note:'Нет свежего журнала операций Ozon.'};
  let value=0;
  for(const [day,amount] of Object.entries(operationsReport.operating_by_day)){
   if(day>=range.start&&day<=range.end){if(!Number.isFinite(amount))return {value:null,note:'Нет суммы операции Ozon.'};value+=amount;}
  }
  return {value,note:'По дате платежа · «Ozon2027» → «Операции».'};
 }
 function salesProfit(finance,completeness,r,sum){
   const parts=[38,104,105,106].map(sum),margin=completeness.ready&&parts.every(Number.isFinite)?parts[0]-parts[1]-parts[2]-parts[3]:null;
   let net=null,overhead=0,netNote='Не получены выручка или расходы за весь выбранный период.';
   const operations=operatingExpenses(finance,r);
   if(Number.isFinite(margin)&&Number.isFinite(operations.value)){
    let interest=0;
    for(let at=Date.parse(r.start);at<=Date.parse(r.end);at+=86400000){
     const day=new Date(at).toISOString().slice(0,10),m=finance?.profit?.monthly?.[day.slice(0,7)];
     if(!Number.isFinite(m?.interest)){interest=null;break;}
     interest+=m.interest/new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).getUTCDate();
    }
    if(interest!==null){net=margin-interest-operations.value;netNote=operations.note;
    if(finance.daily_source==='ozon_accrual_api_v1'&&finance.profit?.source==='Ozon Seller API · Ozon2027 · Юнит'&&r.start>='2026-12-01'&&r.end<'2028-01-01')
     netNote+=' Налоги по дате продажи · УСН '+(r.end<'2027-01-01'?'1%':r.start>='2027-01-01'?'6%':'1% за декабрь и 6% с января')+' · НДС 5%.';
    }
    else netNote='Не подтверждена сумма процентов за период.';
   }else if(operations.value===null)netNote=operations.note;
   if(!completeness.ready)netNote=completeness.reason;
   if(finance?.debt_repayments?.[r.start.slice(0,7)])netNote+=' Погашение долга 40 000 ₽ исключено из расходов прибыли.';
   return {margin,net,netNote};
 }
 // Historical reference only. Never mark the live source as current.
 function archivedSales(snapshot,r,now=Date.now()){
  const b=snapshot?.buyouts,base=snapshot?.finance;
  if(snapshot?.finance_error||snapshot?.buyouts_error)return null;
  if(!['1','7','30','month'].includes(period)||b?.complete!==true)return null;
  const received=Date.parse(snapshot.observed_at),accrued=Date.parse(b.observed_at),parameters=Date.parse(base?.observed_at);
  const closed=Date.parse(r.end+'T00:00:00+03:00')+86400000;
  if(![received,accrued,parameters,closed].every(Number.isFinite)||received>now||accrued>received||
     accrued<closed||now-accrued<=90*60000||now-accrued>26*3600000||
     parameters>now||now-parameters>26*3600000)return null;
  const asOf=Math.max(received,parameters);
  const past=window.PultFinanceActual?.project(base,b,r,asOf)?.finance;
  if(!past)return null;
  const check=window.PultFinanceCompleteness?.assess(past,b,r,asOf);
  if(!check?.ready)return null;
  const total=row=>past.daily[row-25].reduce((a,v)=>a+v,0);
  const {net}=salesProfit(past,check,r,total);
  return {net:Number.isFinite(net)?net:null,stamp:b.observed_at,total};
 }
 function renderFinance(){
  window.PultProducts?.snapshot(chosen,snapshot);
  let reserve=null,waitProfit='';
  const root=$('ozon-metrics');root.replaceChildren();const r=range(),actual=view==='sales'?window.PultFinanceActual?.project(snapshot?.finance_error||snapshot?.buyouts_error?null:snapshot?.finance,snapshot?.buyouts,r):null,f=view==='sales'?actual?.finance:snapshot?.finance;$('ozon-period-label').textContent=r.start+' — '+r.end+' · Москва';
  const finance=available()?f:null;const rows=finance?.daily??[],columns=[];
  for(let i=0;i<(rows[0]?.length??0);i++){const day=date(rows[0][i]);if(day&&r.start<=day&&day<=r.end&&!columns.some(x=>x.day===day))columns.push({i,day});}
  const expected=Math.round((Date.parse(r.end)-Date.parse(r.start))/86400000)+1;
  const sum=row=>{const vs=columns.map(c=>rows[row-25]?.[c.i]);return vs.length===expected&&vs.every(x=>typeof x==='number'&&Number.isFinite(x))?vs.reduce((a,b)=>a+b,0):null;};
  const coverage=finance?'Дней в источнике: '+columns.length+' из '+expected:'Нет доступа к финансовому источнику';
  const operating=operatingExpenses(available()?snapshot?.finance:null,r);
  function backup(needs,live){
   if(window.PultOrders?.paused()||!reserveCache||!api.hasSession()||period==='today'||!['sales','overview'].includes(view))return null;
   if(Object.values(needs).includes('sheet')&&!loading&&navigator.onLine&&marketAttempted){
    reserveCache.load()?.then(()=>{if(api.hasSession()&&chosen==='ozon')render();});
   }
   return reserveModule.reservePanel(reserveCache,r,window.PultOrders.summary('ozon','1')?.snapshot,view,needs,live);
  }
  if(view==='overview'){
   const ads=advertisingExpense(r);
   const orders=window.PultOrders.summary('ozon',period);let o=orders.selection;
   if(reserveModule){
    const priority=reserveModule.chooseSources({view,orders,ads,range:r});
    if(period!=='today'&&priority.quantity==='sheet'&&o){o=null;orders.note='Снимок не подтверждает завершение дня.';}
    if(period!=='today'&&priority.spend==='sheet'&&ads.value!=null){ads.value=null;ads.note='Расход за закрытый день не подтверждён.';}
    if(period!=='today'&&priority.spend==='archive')ads.note='Архив Ozon API · '+when(ads.stamp)+' ЕКБ';
    if(period!=='today'&&priority.quantity==='archive')orders.note='Архив Ozon API · '+when(orders.snapshot.observed_at)+' ЕКБ';
    reserve=backup(priority,{quantity:o?.quantity,amount:o?.amount_minor,spend:ads.value==null?null:Math.round(100*ads.value)});
   }
   metric(root,'Заказано на сумму',o?rub(o.amount_minor===null?null:o.amount_minor/100):'—',orders.note,o?()=>window.PultOrders.open('ozon',period):null);metric(root,'Заказы, шт.',o?num(o.quantity):'—','По артикулам · отменено: '+(o?.cancelled_quantity??'—'),o?()=>window.PultOrders.open('ozon',period):null);metric(root,'Расходы на рекламу CPC',rub(ads.value),ads.note);const profit=window.PultProfit?.calculate(finance?.profit,o,r,ads.value,orders.history??orders.snapshot);metric(root,'Прогноз прибыли по заказам до операционных расходов и процентов',window.PultProfit?.money(profit?.net)??'—',profit?.net===null?profit.gaps[0]:profit?.rows.some(r=>r.kind==='Плановый выкуп (допущение)')?'В расчёте принят выкуп 25%. Нажмите, чтобы посмотреть расчёт прибыли.':'С учётом ожидаемого выкупа и расходов. Нажмите, чтобы посмотреть расчёт прибыли.',profit&&!profit.paused?()=>window.PultProfit.open(profit,orders.note):null);
   metric(root,'Себестоимость ожидаемых продаж',rub(profit?.net!=null?profit.lines.cost:null),'Себестоимость из расчёта прогноза прибыли.');
   $('ozon-note').textContent='Прогноз прибыли по заказам рассчитывается моделью сайта и не подменяет строку прибыли «Дневной (РНП)». Операционные расходы исключены. Фактическая прибыль по продажам с операционными расходами — в разделе «Продажи».';
  }else{
   let completeness=finance?window.PultFinanceCompleteness?.assess(finance,snapshot?.buyouts,r)??{ready:false,reason:'Полнота финансов ещё не подтверждена.'}:{ready:false,reason:actual?.reason??'Полнота финансов ещё не подтверждена.'};
   if(period!=='today'&&completeness.ready&&snapshot.buyouts?.complete!==true)completeness={ready:false,reason:'Нет полного отчёта за период.'};
   if(period!=='today'&&completeness.ready&&Date.parse(snapshot?.buyouts?.observed_at)<Date.parse(r.end+'T00:00:00+03:00')+86400000)completeness={ready:false,reason:'Снимок получен до окончания дня.'};
   const result=salesProfit(finance,completeness,r,sum);
   const direct=available()&&!snapshot.buyouts_error?sellerTotals(snapshot.buyouts,r):null;
   const label=period==='today'?'':reconciliation(snapshot,r,Number.isFinite(result.net)?Math.round(result.net*100):null);
   const diff=period==='today'?'':window.PultFinanceCompleteness.differences(snapshot?.profit_proofs?.ozon_diff,r,snapshot?.buyouts?.observed_at,'Ozon');
   const provisional=!!((diff||label&&label!=='Со сверкой')&&completeness.ready&&Number.isFinite(result.net));
   const sheetAt=r.start!==r.end&&!diff&&(label==='Со сверкой'||label.startsWith('Расхождение по чистой прибыли'))?snapshot.profit_proofs.ozon.week.sheet_at:null;
   const checkedAt=sheetAt?'Сверка · '+when(sheetAt)+' ЕКБ.'+
     (window.PultFinanceCompleteness.stale(sheetAt,60)?' С последней сверки прошло больше часа.':''):'';
   const notice=diff?'Ozon · Есть расхождения с таблицей. ':label?'Ozon · '+label+' · «Ozon2027» → «Недельная динамика». ':'';
   if(period!=='today'&&!Number.isFinite(result.net))waitProfit=result.netNote;
   const archive=!completeness.ready&&available()?archivedSales(snapshot,r):null;
   if(reserveModule)reserve=backup(reserveModule.chooseSources({view,range:r,ready:completeness.ready,archive}),completeness.ready?{sales:sum(36),returns:sum(41),before:Math.round(sum(38)*100),buyer:Math.round(sum(39)*100)}:{});
   const {margin,net,netNote}=provisional?{...result,netNote:notice+result.netNote}:waitProfit?{margin:null,net:null,netNote:waitProfit}:result;
   const salesRevenue = completeness.ready ? sum(38) : null;
   const share = amount => Number.isFinite(amount) && Number.isFinite(salesRevenue) && salesRevenue !== 0
     ? (amount/salesRevenue).toLocaleString('ru-RU',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
   metric(root,!Number.isFinite(net)?'⚠️ Чистая прибыль · данные неполные':
    provisional||period==='today'?'⚠️ Чистая прибыль · предварительно':label==='Со сверкой'&&r.start!==r.end?'Чистая прибыль · сверено с «Ozon2027» → «Недельная динамика»':'Чистая прибыль',rub(net),['Чистая маржа · '+share(net),!diff&&label!=='Со сверкой'&&window.PultFinanceCompleteness.confirmationTime(r),
    (completeness.ready&&!waitProfit?'Вычтены затраты продаж, налоги, реклама, общие расходы и проценты. ':'')+netNote,checkedAt].filter(Boolean).join(' '));
   if(archive){
    if(archive.net!==null){
     const prior=diff?'Есть расхождения с таблицей':reconciliation(snapshot,r,Math.round(archive.net*100));
     const note=prior==='Со сверкой'&&period==='7'?'Сверено с «Ozon2027» → «Недельная динамика» · '+when(snapshot.profit_proofs.ozon.week.sheet_at)+' ЕКБ':prior;
     metric(root,'Чистая прибыль · архив',rub(archive.net),'Данные устарели. Начисления на '+when(archive.stamp)+' ЕКБ. Сумма может измениться. '+note);
    }
    for(const [label,row] of [['Выручка до СПП',38],['Выручка после СПП',39],['Комиссия Ozon',98],['Логистика',96],['Реклама по начислениям',106],['Себестоимость продаж',103],['Налоги',105],['Продажи, шт.',36],['Возвраты, шт.',41]]){
     metric(root,label+' · архив',label.endsWith('шт.')?num(archive.total(row)):rub(archive.total(row)),'Архив Ozon API · '+when(archive.stamp)+' ЕКБ');
    }
   }
   for(const [label,row] of [['Маржа после рекламы и налогов',54],['Выручка до СПП',38],['Выручка после СПП',39],['Комиссия Ozon',98],['Логистика',96],['Реклама по начислениям',106],['Себестоимость продаж',103],['Налоги',105],['Продажи, шт.',36],['Возвраты, шт.',41]]){const value=!completeness.ready?direct?.[row]??null:row===54?margin:sum(row);metric(root,label,label.endsWith('шт.')?num(value):rub(value),label.startsWith('Маржа')?'Маржинальность · '+share(margin)+' · Вычтены: себестоимость, комиссия, логистика, эквайринг, услуги Ozon, реклама и налоги.':null);if(row===103)metric(root,'Операционные расходы',rub(operating.value),operating.note);}
   $('ozon-note').textContent='Продажи, возвраты и начисления — Ozon Seller API. Пульт рассчитывает прибыль самостоятельно по начислениям API, справочникам и исходным операциям Ozon2027. Прибыль предварительная: начисления могут уточняться. Для всех периодов используется один дневной расчёт, долг повторно не вычитается. «—» означает, что подтверждённых данных недостаточно.';
   if(direct){
    metric(root,'К перечислению по начислениям',rub(direct[100]),'Ozon Seller API · до себестоимости и налогов');
    $('ozon-note').prepend(n('strong','Ozon Seller API · '+when(snapshot.buyouts.observed_at)+' ЕКБ. '));
   }
   if(waitProfit&&completeness.ready)$('ozon-note').prepend(n('strong',waitProfit+' '));
   if(diff){const box=n('div',diff);box.style.cssText='white-space:pre-line;overflow-wrap:anywhere';$('ozon-note').prepend(box);}
   if(notice)$('ozon-note').prepend(n('strong',notice));
   if(!completeness.ready)$('ozon-note').prepend(n('strong',completeness.reason+' Итог прибыли пока не подтверждён. '));
  }
  reserve?.draw(root);
  window.PultProducts?.configure('ozon-products',{market:'ozon',waitProfit,forecastView:view==='overview',mode:view==='overview'?'forecast':'sales',range:r,reserve});
  if(view==='sales'&&period==='today')$('ozon-note').append(n('span',' Данные за сегодня предварительные: день ещё не завершён, продажи и начисления могут дополняться. Проверка каждые 30 минут с 09:00 до 23:00 ЕКБ.'));
  if(finance&&(finance.scope?.[0]!=='Все группы'||String(finance.scope?.[4]).toLowerCase()!=='итого'))$('ozon-note').append(n('strong',' Внимание: в исходной таблице выбран отдельный фильтр. Показатели относятся только к нему.'));
  if(finance)$('ozon-note').append(n('span',finance.daily_source==='ozon_accrual_api_v1'?' Начисления: '+when(finance.observed_at)+'; справочник и операции: '+when(finance.parameters_observed_at)+'.':' Последнее чтение таблицы: '+when(finance.observed_at)+'.'));
  if(snapshot?.finance_error)$('ozon-note').append(n('span',' Обновление исходных данных Ozon задерживается.'));
 }
 function strategyText(c){return {TARGET_CIR:'Целевой расход',TARGET_BIDS:'Средняя стоимость клика',MAX_CLICKS:'Автостратегия',NO_AUTO_STRATEGY:'Без автостратегии'}[c.productAutopilotStrategy]||'Стратегия не получена';}
 function campaignDayMetrics(c,rows){
  const m={};for(const key of ['expense','views','clicks','toCart','orders','sales'])m[key]=c.statistics_available&&rows.length&&rows.every(r=>Number.isFinite(r[key]))?rows.reduce((sum,r)=>sum+r[key],0):null;
  if(c.ad_order_version!==2){m.orders=null;m.sales=null;}return m;
 }
 function campaignDays(c,r){
  const wrap=n('section',undefined,'ozon-day-content');wrap.append(n('h3','Статистика по дням'));
  const scroll=n('div',undefined,'campaign-daily-scroll'),table=n('table',undefined,'campaign-daily-table');scroll.tabIndex=0;scroll.setAttribute('aria-label','Статистика Ozon по дням');
  const head=n('thead'),groups=n('tr'),dateHead=n('th','Дата');dateHead.rowSpan=2;groups.append(dateHead);for(const [label,cols] of [['Статистика рекламы',12],['Все заказы товара',4]]){const th=n('th',label);th.colSpan=cols;th.scope='colgroup';groups.append(th);}head.append(groups);
  const hr=n('tr');for(const label of ['Показы','Клики','CTR','Расход','Цена клика','Корзины','Оплаченные рекламные заказы','Сумма рекламных заказов','ДРР рекламы','Конверсия в заказ','Цена корзины','Расход на заказ','Все заказы','Сумма заказов','Средняя цена','ДРР по заказам'])hr.append(n('th',label));head.append(hr);table.append(head);
  const append=(root,label,m,start,end,total=false)=>{const tr=n('tr',undefined,total?'campaign-daily-total':undefined);if(total)tr.dataset.dailyTotal='true';const all=window.PultOrders?.campaignModel({start,end},c,snapshot.stocks,m.expense)??{};
   const percent=(a,b)=>ratio(a,b)===null?'—':num(ratio(a,b)*100)+' %';
   for(const value of [label,num(m.views),num(m.clicks),percent(m.clicks,m.views),rub(m.expense),rub(ratio(m.expense,m.clicks)),num(m.toCart),num(m.orders),orderSum(m.sales),percent(m.expense,m.sales),percent(m.orders,m.clicks),rub(ratio(m.expense,m.toCart)),rub(ratio(m.expense,m.orders)),num(all.quantity),orderSum(all.amount),rub(ratio(all.amount,all.quantity)),all.drr==null?'—':num(all.drr)+' %'])tr.append(n('td',value));root.append(tr);};
  const rows=(c.daily??[]).filter(d=>r.start<=d.date&&d.date<=r.end),body=n('tbody');append(body,'Итого за период',campaignDayMetrics(c,rows),r.start,r.end,true);
  for(let at=Date.parse(r.end);at>=Date.parse(r.start);at-=86400000){const day=new Date(at).toISOString().slice(0,10),weekday=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(new Date(at));append(body,day.slice(8)+'.'+day.slice(5,7)+'.'+day.slice(0,4)+' ('+weekday+')',campaignDayMetrics(c,rows.filter(x=>x.date===day)),day,day);}
  table.append(body);scroll.append(table);wrap.append(scroll);return wrap;
 }
 // ЕКБ = UTC+5. До конца 20-минутного окна публикации действует предыдущий срез.
 const bonusHours=[9,13,17,21]
 const bonusSchedule='каждые 4 часа · '+bonusHours.map(h=>String(h).padStart(2,'0')+':09').join(', ')+' ЕКБ'
 function bonusLate(stamp,now){
  const minute=60000, day=1440*minute, ekb=5*60*minute
  const cutoff=now-20*minute
  const midnight=Math.floor((cutoff+ekb)/day)*day-ekb
  let due=midnight-day+(bonusHours[bonusHours.length-1]*60+9)*minute
  for(const hour of bonusHours){
   const slot=midnight+(hour*60+9)*minute
   if(slot>cutoff)break
   due=slot
  }
  return stamp<due
 }
 function bonusInfo(c,history,now=Date.now()){
  const row=history?.[String(c.id)]
  const key=items=>items.map(String).sort().join(',')
  const scope=key((c.products??[]).map(p=>p.sku))
  const known=['55439260','56182219']
  if(!row&&!/бонус/i.test(c.title)&&!known.includes(String(c.id)))return null
  const stamp=Date.parse(row?.observed_at)
  if(!row||!scope||new Set(scope.split(',')).size!==scope.split(',').length||!scope.split(',').every(x=>/^[1-9]\d*$/.test(x))||!c.products_complete||!Array.isArray(row.skus)||scope!==key(row.skus)||!Number.isFinite(stamp)||stamp>now)
   return ['Бонусы · суммы не подтверждены','Performance API · список товаров без сумм']
  const note='Ozon Seller · бонусы на товар · '+when(row.observed_at)+' ЕКБ'
  const membership=Date.parse(row.scope_at)
  const outdated=row.scope_at!=null&&(!Number.isFinite(membership)||membership>now||now-membership>20*60000)
  const stale=row.error?'ошибка загрузки':row.skipped?'пропуск чтения':row.mismatch?'расхождение чтений':outdated?'состав устарел':bonusLate(stamp,now)?'данные устарели':''
  const date=row.expires_on
  const day=typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date?date:null
  const expiry=day?' · Дата сгорания '+day.split('-').reverse().join('.'):''
  if(row.complete===true&&!row.exhausted_confirmed&&!row.expired_confirmed&&Number.isFinite(row.remaining)&&row.remaining>0){
   if(row.initial!=null&&(!Number.isFinite(row.initial)||row.initial<row.remaining))return ['Бонусы · нужна сверка',note]
   const old=stale||(day&&day<=new Date(now+3*3600000).toISOString().slice(0,10)?'срок требует сверки':'')
   const amount=num(row.remaining)+(row.initial==null?' ₽ · начисление не подтверждено':' из '+num(row.initial)+' ₽')
   return [old?'Бонусы · '+old+' · было '+amount:'Осталось '+amount,note+expiry]
  }
  if(stale)return ['Бонусы · '+stale,note]
  if(row.complete===true&&row.expired_confirmed===true&&row.exhausted_confirmed!==true&&row.remaining===0)return ['Бонусы · срок истёк',note]
  if(row.complete===true&&row.exhausted_confirmed===true&&row.expired_confirmed!==true&&row.remaining===0)return ['Бонусы исчерпаны',note,true]
  if(row.exhausted_confirmed||row.expired_confirmed)return ['Бонусы · нужна сверка',note]
  return ['Бонусы · суммы не подтверждены',note]
 }
 function bonusStatus(s,now=Date.now()){
  const sync=s?.bonus_sync, stamp=Date.parse(sync?.observed_at)
  if(!sync)return 'бонусы по товарам — в отчёте Ozon Seller, автоматическая загрузка сумм не подключена'
  const source='Бонусы · Ozon Seller · кабинет и отчёт о списаниях'
  const reason={mismatch:'расхождение данных',skipped:'пропуск чтения',error:'ошибка чтения'}[sync.warning]
  const valid=Number.isFinite(stamp)&&stamp<=now
  const at=valid?' · '+when(sync.observed_at)+' ЕКБ':' · нет подтверждённого среза'
  const state=reason||(valid&&bonusLate(stamp,now)?'задержка':'')
  return source+' · '+bonusSchedule+at+(state?' · '+state:'')
 }
 function renderCampaigns(){
  const root=$('ozon-campaign-table'),expanded=new Set([...root.querySelectorAll('details[data-campaign-products][open]')].map(e=>e.dataset.campaignProducts)),expandedDays=new Set([...root.querySelectorAll('[data-campaign-days]:not([hidden])')].map(e=>e.dataset.campaignDays));root.replaceChildren();window.PultOzonActions?.update(chosen==='ozon'?snapshot:null,commands);const campaigns=available()?snapshot.campaigns??[]:[];
  for(const b of document.querySelectorAll('[data-ozon-list]')){b.setAttribute('aria-pressed',String(bucket===b.dataset.ozonList));b.querySelector('span').textContent=snapshot?String(campaigns.filter(c=>category(c)===b.dataset.ozonList).length):'—';}
  const q=$('ozon-search').value.trim().toLowerCase(),pay=$('ozon-payment').value;
  const selected=campaigns.filter(c=>category(c)===bucket&&(!pay||payment(c)===pay)&&(!q||[c.id,c.title,...(c.products??[]).flatMap(p=>[p.sku,p.title])].join(' ').toLowerCase().includes(q)));
  if(!selected.length){root.append(n('p',api.hasSession()?'Кампаний по выбранным условиям нет.':'Войдите в Пульт для просмотра кампаний.','campaign-note'));return;}
  $('ozon-drr-explanation')?.remove();const explanation=n('p','ДРР показывает, какая часть суммы ушла на рекламу. По заказам: расход на рекламу ÷ сумма заказов × 100%. По выкупам: расход на рекламу ÷ (сумма продаж − возвраты) × 100%. Общий ДРР учитывает все размеры, рекламу и обычные заказы. Это не расход на один заказ.','campaign-note drr-explanation');explanation.id='ozon-drr-explanation';root.before(explanation);
  const table=n('table',undefined,'ozon-campaign-table'),head=n('thead'),tr=n('tr');
  for(const label of ['Кампания','Расход на рекламу','Показы','Клики / цена клика','Корзины / цена корзины','Оплаченные заказы с рекламы / расход на заказ','ДРР по рекламным заказам','Все заказы / реклама на заказ','Общий ДРР по заказам','Общий ДРР по выкупам','Остатки по размерам','Контроль'])tr.append(n('th',label));head.append(tr);table.append(head);const body=n('tbody'),r=range();$('ozon-period-label').textContent=r.start+' — '+r.end+' · Москва';
  const metric=(value,sub)=>{const td=n('td',undefined,'campaign-number');td.append(n('strong',value));if(sub)td.append(n('small',sub));return td;};
  for(const c of selected){const row=n('tr'),ident=n('td'),daily=(c.daily??[]).filter(s=>r.start<=s.date&&s.date<=r.end),t={};
   for(const key of ['expense','views','clicks','toCart','orders','sales','direct_orders','model_orders','direct_sales','model_sales'])t[key]=c.statistics_available&&daily.length&&daily.every(s=>Number.isFinite(s[key]))?daily.reduce((a,s)=>a+s[key],0):null;
   if(c.ad_order_version!==2){t.orders=null;t.sales=null;}
   const dayRow=n('tr',undefined,'ozon-day-row');dayRow.dataset.campaignDays=String(c.id);dayRow.hidden=!expandedDays.has(String(c.id));dayRow.id='ozon-campaign-days-'+c.id;const dayCell=n('td');dayCell.colSpan=12;if(!dayRow.hidden)dayCell.append(campaignDays(c,r));dayRow.append(dayCell);const title=n('button',c.title,'campaign-name');title.type='button';title.setAttribute('aria-label',c.title);title.setAttribute('aria-expanded',String(!dayRow.hidden));title.setAttribute('aria-controls',dayRow.id);title.addEventListener('click',()=>{dayRow.hidden=!dayRow.hidden;if(!dayRow.hidden&&!dayCell.firstChild)dayCell.append(campaignDays(c,r));title.setAttribute('aria-expanded',String(!dayRow.hidden));});
   ident.append(title)
   const bonus=bonusInfo(c,snapshot.bonus_history)
   if(bonus){
    const label=n('strong',bonus[0])
    if(bonus[2])label.style.color='#b31e38'
    ident.append(label,n('small',bonus[1]))
   }
   ident.append(n('small','Стратегия: '+strategyText(c)),n('small','ID '+c.id));
   const tags=n('div',undefined,'campaign-tags');if(c.activity?.reason==='no_promoted_products')tags.append(n('span','Неактивна — нет товаров в продвижении','campaign-tag'));tags.append(n('span',({CPC:'Оплата за клик',CPM:'Оплата за показы',CPO:'Оплата за заказ'}[payment(c)]||payment(c)||c.advObjectType),'campaign-tag'),n('span',placementsText(c),'campaign-tag'));ident.append(tags);if(c.advObjectType==='SKU'){ident.append(n('small',window.PultOzonActions?.budget(c)||'Бюджет ещё не получен'));if(window.PultOzonActions){const actions=window.PultOzonActions.statusButtons(c);actions.prepend(window.PultOzonActions.button(c));ident.append(actions);}}
   const products=n('details');products.dataset.campaignProducts=c.id;products.open=expanded.has(c.id);products.append(n('summary','Товары и показатели'),n('p','Показы: '+num(t.views)+' · CTR: '+(ratio(t.clicks,t.views)===null?'—':num(ratio(t.clicks,t.views)*100)+' %')));
   const sizeIndex=new Map();for(const g of snapshot.stocks?.by_campaign?.[c.id]??[])for(const size of g.sizes??[])sizeIndex.set(String(size.sku),{size:String(size.size),article:g.article});
   const detailRows=c.product_daily??daily.filter(x=>x.sku!=='__campaign__'),coverage=c.product_period??(r.start===r.end&&daily.some(x=>x.sku!=='__campaign__')?r:null),ready=c.statistics_available&&coverage&&coverage.start<=r.start&&coverage.end>=r.end;
   const sizeTable=n('table',undefined,'ozon-size-table'),sh=n('thead'),shr=n('tr'),sizeBody=n('tbody');const sizeLabels=['Размер / артикул','Показы','Клики','Расход','Корзины','Оплаченные заказы','ДРР рекламы, %'];for(const label of sizeLabels)shr.append(n('th',label));sh.append(shr);sizeTable.append(sh);
   for(const p of c.products??[]){const sr=n('tr'),id=n('td'),info=sizeIndex.get(String(p.sku)),size=info?.size||p.article?.match(/_(\d{2}|XS|S|M|L|XL|XXL|[2345]XL)$/i)?.[1];id.append(n('strong',size?'Размер '+size:'Размер не сопоставлен'),n('small',p.article||info?.article||p.title),n('small','SKU '+p.sku));sr.append(id);
    const matches=detailRows.filter(x=>String(x.sku)===String(p.sku)&&r.start<=x.date&&x.date<=r.end),st={};for(const key of ['views','clicks','expense','toCart','orders','sales','direct_orders','model_orders','direct_sales','model_sales','total_orders','total_sales'])st[key]=ready&&matches.every(x=>Number.isFinite(x[key]))?matches.reduce((sum,x)=>sum+x[key],0):null;
    const drr=ratio(st.expense,st.total_sales),values=[num(st.views),num(st.clicks),rub(st.expense),num(st.toCart),num(st.total_orders),drr===null?'—':num(drr*100)+' %'];values.forEach((value,i)=>{const cell=n('td',value);cell.dataset.label=sizeLabels[i+1];if(i===4)cell.append(n('small','Прямые: '+num(st.direct_orders)+' · Другие варианты: '+num(st.model_orders)));sr.append(cell);});sizeBody.append(sr);
   }sizeTable.append(sizeBody);if(c.products?.length)products.append(sizeTable);else products.append(n('p','Состав не получен.'));
   if(!ready&&c.products?.length)products.append(n('p','Отчёт по размерам за выбранный период ещё не получен или не прошёл сверку. Подтверждённые данные за вчера доступны отдельно.','campaign-note'));
   products.append(n('small','Строка относится к продвигаемому SKU. Оплаченные заказы = прямые + покупки других вариантов/размеров, отнесённые Ozon к рекламе этого SKU. Сам купленный вариант API здесь не раскрывает. ДРР использует сумму обеих групп.'));

   if(!c.statistics_available)products.append(n('p',c.advObjectType==='SKU'?'Статистика временно недоступна.':'Для этого формата нужен отдельный отчёт Ozon.'));ident.append(products);row.append(ident);
   const paidOrders=metric(num(t.orders),rub(ratio(t.expense,t.orders))+' за оплаченный заказ');paidOrders.append(n('small','Сумма рекламных заказов: '+orderSum(t.sales)),n('small','Прямые: '+num(t.direct_orders)+' · Другие варианты: '+num(t.model_orders)));paidOrders.title='Ozon Performance: оплаченные рекламные заказы продвигаемого SKU и других вариантов. Не равно выкупам.';
   row.append(metric(rub(t.expense)),metric(num(t.views)),metric(num(t.clicks),rub(ratio(t.expense,t.clicks))+' за клик'),metric(num(t.toCart),rub(ratio(t.expense,t.toCart))+' за корзину'),paidOrders,metric(ratio(t.expense,t.sales)===null?'—':num(ratio(t.expense,t.sales)*100)+' %'));
   const total=window.PultOrders?.campaignModel(r,c,snapshot.stocks,t.expense)??{},allOrders=metric(num(total.quantity),rub(total.cost)+' за заказ'),allDrr=metric(total.drr==null?'—':num(total.drr)+' %',total.amount==null?'Нет суммы общих заказов':'Заказано: '+rub(total.amount));allOrders.append(n('small','Сумма всех заказов: '+orderSum(total.amount)));allOrders.dataset.allOrders='quantity';allDrr.dataset.allOrders='drr';if(total.cancelled_quantity>0)allOrders.append(n('small','Из них отменено: '+num(total.cancelled_quantity)));allOrders.title=allDrr.title=total.reason||'Ozon Seller: оформленные заказы всех размеров товара, включая органику и отмены. Данные: '+when(total.observed_at);row.append(allOrders,allDrr);const redeemed=window.PultOrders?.campaignBuyouts('ozon',r,c,t.expense,snapshot.buyouts,snapshot.stocks)??{},redeemedCell=metric(redeemed.drr==null?'—':num(redeemed.drr)+' %',redeemed.reason||(redeemed.net_minor==null?'Выкупы ещё не получены':'Выкупы − возвраты: '+rub(redeemed.net_minor/100)));if(snapshot.buyouts_error||redeemed.observed_at)redeemedCell.append(n('small',snapshot.buyouts_error||'Выкупы: '+when(redeemed.observed_at)+' · предварительно'));redeemedCell.dataset.buyoutDrr='true';redeemedCell.title='Все размеры, реклама и органика. По датам операций источника. Данные: '+when(redeemed.observed_at);row.append(redeemedCell);
   const skus=new Set((c.products??[]).map(p=>String(p.sku)));const stockGroups=(snapshot.stocks?.by_campaign?.[c.id]??[]).filter(g=>(g.sizes??[]).some(s=>skus.has(String(s.sku)))||g.error&&skus.has(String(g.sku))).map(g=>({...g,sizes:(g.sizes??[]).map(s=>({...s,advertised:skus.has(String(s.sku))}))}));row.append(window.PultStocks.cell(stockGroups,snapshot.stocks,snapshot.stocks_error));
   const last=n('td'),tasks=(snapshot.controls??[]).filter(x=>(x.campaign_ids??[]).includes(c.id)),details=n('details');details.append(n('summary','Контроль и стратегия'));last.append(n('strong',tasks.length?'На контроле':'Бидер не подключён'));
   if(tasks.some(t=>t.last_status==='error'))last.append(n('small','Ошибка проверки','form-error'));
   for(const task of tasks)details.append(n('small',task.summary+' · '+(task.enabled?'включён':'на паузе')+' · '+scheduleText(task.schedule)),n('small','Проверка: '+when(task.last_run)));
   details.append(n('small','Стратегия Ozon: '+strategyText(c)));last.append(details);row.append(last);body.append(row,dayRow);
  }table.append(body);root.append(table);if(window.PultOzonActions)root.append(window.PultOzonActions.history());
  $('ozon-note').textContent='';
  if(snapshot){
   const t=Date.parse(snapshot.campaigns_observed_at)
   const source=n('a','Бонусы в Ozon Seller ↗')
   source.href='https://seller.ozon.ru/app/advertisement/budget-details/bonuses?tab=spend'
   source.target='_blank';source.rel='noopener noreferrer'
   $('ozon-note').append(source)
   $('ozon-note').append(n('div','Ozon Performance API · каждые 15 мин · кампании '+(Number.isFinite(t)?when(snapshot.campaigns_observed_at)+' ЕКБ'+(Date.now()-t>1200000?' · задержка':''):'без подтверждения')+' · '+bonusStatus(snapshot)))
  }
  for(const error of [snapshot?.statistics_error,snapshot?.history_refresh_pending?snapshot?.history_error:null,snapshot?.stocks_error])if(error)$('ozon-note').append(n('strong',error+' '));
 }

 function render(){
  if(chosen==='wb')window.PultProducts?.snapshot('wb',snapshot);
  document.documentElement.dataset.marketTheme=chosen;
  const ozon=chosen==='ozon';$('show-overview').textContent='Прогноз прибыли по заказам';for(const b of document.querySelectorAll('[data-market]'))b.setAttribute('aria-pressed',String(view!=='total'&&chosen===b.dataset.market));
  renderControls();if(!ozon||view==='controls'||view==='prices'||view==='promotions'||view==='tests'||view==='booking'||view==='total')return;
  $('ozon-title').textContent=({overview:'Прогноз прибыли по заказам',sales:'Продажи',campaigns:'Кампании',approvals:'Согласования'}[view]??'Сводка')+' Ozon';
  $('ozon-subtitle').textContent=view==='campaigns'?'Результаты рекламы и действующий контроль кампаний.':'Показатели Ozon из отдельного источника.';
  $('ozon-status').textContent=!api.hasSession()?'Войдите в Пульт через кнопку в шапке сайта.':view==='campaigns'&&message?message:loading?'Загружаем Ozon…':snapshot?(view==='campaigns'?'Статусы кампаний: '+when(snapshot.campaigns_observed_at??snapshot.observed_at)+' · Статистика: '+when(snapshot.statistics_observed_at??snapshot.observed_at):view==='sales'?'Данные Ozon · '+when(snapshot.buyouts?.observed_at)+' ЕКБ · Публикация Пульта · '+when(snapshot.observed_at)+' ЕКБ':'Обновлено: '+when(snapshot.observed_at)):message||'Данные Ozon ещё не загружены.';
  if(view==='sales'&&snapshot&&!loading&&api.hasSession()){
   const stale=window.PultFinanceCompleteness.stale;
   if(window.PultOrders?.paused()){
    const b=snapshot.buyouts,end=b?.period?.end,day=b?.days?.find(d=>d.date===end);
    $('ozon-status').prepend(window.PultOrders.pauseNote()+' ');
    if(period==='today'&&day?.complete&&Array.isArray(b.rows)&&end!==range().end){
     const rows=b.rows.filter(row=>row.date===end);
     if(rows.length&&rows.every(row=>Number.isSafeInteger(row.sold_quantity)&&Number.isSafeInteger(row.returned_quantity)))
      $('ozon-status').append(' · Последний срез за '+end+' МСК · продажи '+rows.reduce((n,row)=>n+row.sold_quantity,0)+' шт., возвраты '+rows.reduce((n,row)=>n+row.returned_quantity,0)+' шт.');
    }
   }else{
   if(stale(snapshot.observed_at,30))$('ozon-status').textContent+=' · Публикация Пульта устарела или время не подтверждено.';
   if(stale(snapshot.buyouts?.observed_at,90))$('ozon-status').textContent+=' · Данные продаж Ozon устарели или время не подтверждено.';
   }
  }
  if(view==='campaigns'&&snapshot?.statistics_error)$('ozon-status').append(n('strong',' '+snapshot.statistics_error));
  $('ozon-campaigns').hidden=view!=='campaigns';$('ozon-metrics').hidden=view==='campaigns';
  for(const b of document.querySelectorAll('[data-ozon-period]')){b.hidden=b.dataset.ozonPeriod==='month'&&view!=='sales'||b.dataset.ozonPeriod==='today'&&!['overview','sales'].includes(view);b.setAttribute('aria-pressed',String(period===b.dataset.ozonPeriod));}
  $('ozon-periods').hidden=view==='campaigns';$('ozon-campaign-period').hidden=view!=='campaigns';
  if(view==='campaigns'){const r=range();for(const [id,value] of [['ozon-campaign-start',r.start],['ozon-campaign-end',r.end]]){const input=$(id);input.value=value;input.min=snapshot?.period?.start||'';input.max=snapshot?.period?.end||yesterday();}if(!r.start||!r.end||r.start>r.end||Date.parse(r.end)-Date.parse(r.start)>30*86400000||snapshot?.period&&(r.start<snapshot.period.start||r.end>snapshot.period.end)){$('ozon-campaign-table').replaceChildren();$('ozon-period-label').textContent='Выберите период до 31 дня в пределах '+(snapshot?.period?.start||'доступных дат')+' — '+(snapshot?.period?.end||yesterday());return;}renderCampaigns();}else renderFinance();
 }
 let pendingLoad=null;
 async function background(valid){
  if(loading||controlsBusy||!api.hasSession())return false;
  const target=chosen,seq=generation,control=controlsSeq;
  const current=()=>valid()&&api.hasSession()&&!loading&&!controlsBusy&&target===chosen&&seq===generation&&control===controlsSeq;
  const data=await api.request(target,current);
  if(!current()||!window.PultTraffic.idle()||!data.snapshot)return false;
  if(!window.PultTraffic.same([snapshot,commands],[data.snapshot,data.commands??[]])){
   snapshot=data.snapshot;commands=data.commands??[];message='';
   window.PultTraffic.stable(()=>{render();window.dispatchEvent(new Event('pult-stocks'));});
  }
  return true;
 }
 function load(){if(loading&&pendingLoad)return pendingLoad;const pending=performLoad();pendingLoad=pending;return pending.finally(()=>{if(pendingLoad===pending)pendingLoad=null;});}
 async function performLoad(){if(loading||!api.hasSession()||!navigator.onLine)return render();const attempt=++generation,target=chosen;loading=true;render();try{const marketRequest=api.request(target,()=>generation===attempt);
   const data=await marketRequest;
   if(attempt!==generation||chosen!==target||!api.hasSession())return;snapshot=data.snapshot;commands=data.commands??[];message=snapshot?'':'Сбор данных ещё не завершён.';return !!snapshot;}catch{if(attempt===generation)message=view==='controls'?'Не удалось обновить данные. Повторим автоматически.':'Не удалось обновить данные. Нажмите «Обновить».';return false;}finally{if(attempt===generation){if(target==='ozon')marketAttempted=true;loading=false;render();window.dispatchEvent(new Event('pult-stocks'));}}}
 async function refreshCampaigns(){
  if(loading&&pendingLoad)await pendingLoad.catch(()=>{});
  if(loading||!api.hasSession()||!navigator.onLine)return false;const attempt=++generation,target=chosen,current=()=>generation===attempt&&chosen===target&&api.hasSession();loading=true;message='Запрашиваем свежие статусы из Ozon…';render();
  try{const request=await api.action({operation:'ozon_campaigns_refresh'},current);if(!request.ok||!request.command_id)throw Error('request');const end=Date.now()+120000;
   while(current()&&Date.now()<end){const data=await api.request(target,current);if(!current())return false;snapshot=data.snapshot;commands=data.commands??[];render();
    if(snapshot?.campaigns_refresh_id===request.command_id){message='Статусы кампаний обновлены из Ozon: '+when(snapshot.campaigns_observed_at)+'.';return true;}
    const command=commands.find(c=>c.id===request.command_id);if(command?.status==='completed'&&(snapshot?.campaigns??[]).every(c=>Date.parse(c.management_observed_at)>=Date.parse(request.requested_at))){message='Статусы кампаний обновлены из Ozon.';return true;}if(command&&['failed','needs_review'].includes(command.status))throw Error('refresh_failed');await new Promise(r=>setTimeout(r,1500));
   }if(current())message='Запрос принят, сервер ещё перечитывает кампании. Статусы обновятся после подтверждения Ozon.';return false;
  }catch{if(current())message='Не удалось подтвердить обновление статусов Ozon. Показаны последние полученные данные.';return false;}
  finally{if(current()){loading=false;render();window.dispatchEvent(new Event('pult-stocks'));}}
 }
 async function refreshControls(){
  if(controlsBusy||!api.hasSession()||!navigator.onLine)return false;
  const attempt=++controlsSeq,target=chosen,current=()=>controlsSeq===attempt&&chosen===target&&api.hasSession()&&view==='controls';controlsBusy=true;controlsMessage='Запрашиваем свежий реестр задач Гермеса…';render();
  try{
   const request=await api.action({operation:'controls_refresh'},current);if(!current())return false;
   if(!Number.isFinite(Date.parse(request.requested_at)))throw Error('controls_request_unconfirmed');
   const deadline=Date.now()+120000;controlsMessage='Обновляем список и состояния задач из Гермеса…';
   while(current()&&Date.now()<deadline){
    const data=await api.request(target,current);if(!current())return false;snapshot=data.snapshot;commands=data.commands??[];render();
    if(Date.parse(snapshot?.controls_observed_at)>=Date.parse(request.requested_at)&&!snapshot?.controls_pending){controlsMessage='Все задачи обновлены из Гермеса.';return true;}
    await new Promise(resolve=>setTimeout(resolve,1500));
   }
   if(current())controlsMessage='Запрос принят. Гермес ещё обновляет реестр; последнее подтверждённое время указано выше.';return false;
  }catch(e){if(current())controlsMessage='Не удалось подтвердить обновление реестра. Последние полученные задачи сохранены.';return false;}
  finally{if(controlsSeq===attempt){controlsBusy=false;render();}}
 }
 function reset(){marketAttempted=false;reserveCache?.clear();controlsSeq++;controlsBusy=false;controlsMessage='';window.PultOzonActions?.update(null);commands=[];generation++;loading=false;snapshot=null;message='';render();if(api.hasSession()&&window.PultTraffic.current().marketData)void load();}
 function select(m, destination){if(!['wb','ozon'].includes(m))return;marketAttempted=false;controlsSeq++;controlsBusy=false;controlsMessage='';window.PultOzonActions?.update(null);commands=[];chosen=m;if(view==='total')view='sales';try{localStorage.setItem(KEY,m);}catch{}generation++;loading=false;snapshot=null;if(view==='approvals'&&m==='wb')view='overview';api.show(destination ?? view);}
 // Only independently reconciled Seller totals. No estimated unit cost, taxes or overhead.
 function sellerTotals(b,r,now=Date.now()){
  const age=now-Date.parse(b?.observed_at),start=Date.parse(r.start),end=Date.parse(r.end);
  if(b?.market!=='ozon'||b.version!==1||b.complete!==true||b.period?.timezone!=='Europe/Moscow'||b.price_basis!=='seller_before_marketplace_discount'||!Array.isArray(b.rows)||!Array.isArray(b.days)||!(age>=-60000&&age<5400000)||!(end>=start&&end-start<=30*86400000)||r.start<b.period.start||r.end>b.period.end)return null;
  const fields={38:'seller_minor',39:'buyer_minor',96:'logistics_minor',98:'commission_minor',106:'ads_minor',99:'acquiring_minor',100:'net_accrual_minor'};
  const out={36:0,41:0},seen=new Set();
  for(let t=start;t<=end;t+=86400000){
   const day=new Date(t).toISOString().slice(0,10),ds=b.days.filter(d=>d.date===day),d=ds[0],f=d?.finance;
   if(ds.length!==1||d.complete!==true||d.error||d.finance_error||f?.version!==1||f.net_accrual_minor!==d.net_accrual_minor||!Object.values(fields).every(k=>Number.isSafeInteger(f[k])))return null;
   if(day<new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(now)&&Date.parse(b.observed_at)<t+21*3600000)return null;
   let net=0;
   for(const row of b.rows.filter(x=>x.date===day)){
    const key=day+':'+row.product_id;
    if(seen.has(key)||!/^\d+$/.test(row.product_id)||![row.sold_quantity,row.returned_quantity,row.sales_minor,row.returns_minor].every(v=>Number.isSafeInteger(v)&&v>=0)||row.net_minor!==row.sales_minor-row.returns_minor)return null;
    seen.add(key);net+=row.net_minor;out[36]+=row.sold_quantity;out[41]+=row.returned_quantity;
   }
   if(net!==f.seller_minor)return null;
   for(const [key,name] of Object.entries(fields))out[key]=(out[key]??0)+f[name];
  }
  if(!Object.values(out).every(Number.isSafeInteger))return null;
  for(const key of Object.keys(fields))out[key]/=100;
  return out;
 }
 function profitWait(s,r,net){
   return window.PultFinanceCompleteness.pending('Ozon',r,s?.profit_proofs?.ozon,s?.buyouts?.observed_at,
     Number.isFinite(net)&&!s?.buyouts_error&&s?.buyouts?.complete===true&&s?.selfcheck?.checks?.ozon_weekly===true);
 }
 function reconciliation(s,r,net){
   if(s?.selfcheck?.issues?.some(x=>x.includes('Недельная динамика · расхождение')))return 'Есть расхождения с таблицей';
   const proof=s?.profit_proofs?.ozon;
   if(r.start!==r.end){
     const w=proof?.week,stamp=s?.buyouts?.observed_at;
     if(w&&w.start===r.start&&w.end===r.end&&proof.day===r.end&&proof.source===stamp&&
        Number.isSafeInteger(w.net_minor)&&Number.isSafeInteger(net)&&s?.selfcheck?.checks?.ozon_weekly===true&&
        !s.buyouts_error&&s.buyouts.complete===true&&Date.now()-Date.parse(w.sheet_at)>=0&&
        Date.parse(w.sheet_at)>=Date.parse(r.end+'T00:00:00+03:00')+86400000&&
        Date.parse(r.end)-Date.parse(r.start)===6*86400000&&!profitWait(s,r,net)){
       const delta=net-w.net_minor;
       return Math.abs(delta)<=100?'Со сверкой':'Расхождение по чистой прибыли · Пульт '+rub(net/100)+' · таблица '+rub(w.net_minor/100)+' · разница '+rub(delta/100);
     }
     return 'Без сверки с таблицей';
   }
   return proof?.day===r.end&&s?.selfcheck?.checks?.ozon_weekly===true&&
     Date.parse(proof.source)===Date.parse(s?.buyouts?.observed_at)&&!profitWait(s,r,net)
     ?'Со сверкой':'Без сверки с таблицей';
 }
 function totalSales(data,r){
   const s=data?.snapshot;
   const missing=reason=>({reason:'Ozon · '+reason});
   if(!s||s.buyouts_error||s.finance_error)return missing('Ozon · нет подтверждённого отчёта.');
   const actual=window.PultFinanceActual.project(s.finance,s.buyouts,r);
   if(!actual.finance)return missing(actual.reason);
   const f=actual.finance,check=window.PultFinanceCompleteness.assess(f,s.buyouts,r);
   if(!check.ready)return missing(check.reason);
   const sum=row=>{const vs=f.daily[row-25];return vs?.length===f.daily[0].length&&vs.every(Number.isFinite)?vs.reduce((a,b)=>a+b,0):null;};
   const cents=x=>Number.isFinite(x)?Math.round(x*100):null;
   const profit=salesProfit(f,check,r,sum);
   const closed=Date.parse(s.buyouts.observed_at)>=Date.parse(r.end+'T00:00:00+03:00')+86400000;
   const net=closed&&s.buyouts.complete===true?cents(profit.net):null;
   const label=reconciliation(s,r,net);
   return {values:[cents(sum(38)),cents(sum(39)),sum(36),sum(41),net],label,
     reason:window.PultFinanceCompleteness.differences(s.profit_proofs?.ozon_diff,r,s.buyouts.observed_at,'Ozon')||'Ozon · '+label+(net===null?' · '+(!closed||!s.buyouts.complete?'Нет полного отчёта за закрытый период.':profit.netNote):'')};

 }
 return {wbDiff:()=>chosen==='wb'?snapshot?.profit_proofs?.wb_diff:null,wbProof:()=>chosen==='wb'?snapshot?.profit_proofs?.wb:null,totalSales,globalApprovals(){chosen='wb';generation++;loading=false;snapshot=null;render();},stockState:()=>chosen==='wb'?{data:snapshot?.stocks,error:snapshot?.stocks_error,buyouts:snapshot?.buyouts,buyouts_error:snapshot?.buyouts_error}:{},refresh:()=>view==='controls'?refreshControls():chosen==='ozon'&&view==='campaigns'?refreshCampaigns():load(),market:()=>chosen,mount(options){api=options;window.PultOzonActions?.mount({request:(body,current)=>api.action(body,current),canAct:()=>chosen==='ozon'&&api.hasSession()&&navigator.onLine&&!loading,refresh:()=>load()});try{chosen=localStorage.getItem(KEY)==='ozon'?'ozon':'wb';}catch{}
  if(location.hash.startsWith('#ozon/'))chosen='ozon';else if(/^#(prices|promotions|tests|campaigns|approvals|sales|controls)/.test(location.hash))chosen='wb';
  window.addEventListener('hashchange',()=>{
    const pricingRoute=/^#(ozon[/])?(prices|promotions)$/.exec(location.hash);
    if(pricingRoute)return select(pricingRoute[1]?'ozon':'wb',pricingRoute[2]);
    if(location.hash!=='#tests' && location.hash!=='#ozon/tests')return;
    const market=location.hash==='#tests'?'wb':'ozon';
    if(chosen!==market)select(market,'tests');
    else api.show('tests');
  });
  for(const b of document.querySelectorAll('[data-market]'))b.addEventListener('click',()=>select(b.dataset.market));
  for(const id of ['ozon-campaign-start','ozon-campaign-end'])$(id).addEventListener('input',()=>{campaignStart=$('ozon-campaign-start').value;campaignEnd=$('ozon-campaign-end').value;render();});
  for(const b of document.querySelectorAll('[data-ozon-period]'))b.addEventListener('click',()=>{period=b.dataset.ozonPeriod;render();});
  for(const b of document.querySelectorAll('[data-ozon-list]'))b.addEventListener('click',()=>{bucket=b.dataset.ozonList;render();});
  for(const id of ['ozon-search','ozon-payment'])$(id).addEventListener('input',render);
  window.addEventListener('pult-session',reset);window.addEventListener('storage',e=>{if(window.PultTraffic.sameSession(e))return;if(e.key===null||e.key==='pult-upravleniya:owner-session:v1')reset();});window.addEventListener('pult-ozon-contract',render);window.addEventListener('pult-orders',()=>{if(view==='overview'||view==='campaigns'||view==='sales')render();});window.addEventListener('pult-profit',()=>{if(view==='overview'||view==='sales')render();});window.addEventListener('offline',render);window.PultTraffic.subscribe((v,quiet)=>{if(v.marketData){if(quiet)window.PultTraffic.live('markets',background);else void load();}});
 },show(v){if(chosen==='ozon'&&loading&&v!==view){generation++;loading=false;}if(v!=='controls'){controlsSeq++;controlsBusy=false;controlsMessage='';}view=v;if(period==='month'&&view!=='sales')period='7';if(period==='today'&&!['overview','sales'].includes(view))period='1';render();},start(pulledWeek){if(pulledWeek&&chosen==='ozon')period='7';const route=location.hash.slice(1).replace(/^ozon\//,'').split(/[/?&]/)[0];api.show(['total','overview','sales','campaigns','approvals','controls','parameters','financials','tests','booking','prices','promotions'].includes(route)?route:'sales');}};
})();
