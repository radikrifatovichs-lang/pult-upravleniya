'use strict';
window.PultOrders=(()=>{
 const model=import('./orders-model.mjs'),funnelModel=import('./funnel-model.mjs').catch(()=>null);let funnelContract,contract,api,epoch=0,dialog,wbPeriod='1',wbZone='Asia/Yekaterinburg';
 const reports={wb:null,ozon:null},pending={wb:null,ozon:null},fault={wb:null,ozon:null};
 const n=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
 const money=v=>Number.isSafeInteger(v)?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(v/100):'—';
 const when=v=>new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Yekaterinburg'}).format(new Date(v));
 const today=(zone='Asia/Yekaterinburg')=>new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:zone}).format(new Date());
 const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Yekaterinburg',hour:'2-digit',hourCycle:'h23'});
 function paused(){const h=Number(clock.format(new Date()));return h<9||h>=23;}
 function pauseNote(){return paused()?'Ночная пауза · заказы и продажи обновляются с 09:00 до 23:00 ЕКБ.':'';}
 function lastSales(){return api?.hasSession()?reports.wb?.snapshot?.sales_today:null;}
 function summary(market,period){
  const report=reports[market];if(!contract||!report?.snapshot)return {selection:null,note:api?.hasSession()?(pending[market]?'Загружаем заказы…':fault[market]||'Данные заказов ещё не получены.'):'Войдите в Пульт для просмотра заказов.'};
  const timezone=market==='ozon'?'Europe/Moscow':wbZone,range=contract.orderRange(period,today(timezone));let selection,history;try{history=contract.orderView(report.snapshot,timezone);selection=contract.selectOrders(report.snapshot,range,timezone);}catch{return {selection:null,note:'Проверка данных заказов не пройдена.'};}
  const age=Date.now()-Date.parse(report.snapshot.observed_at),stale=age>40*60000||age< -60000;
  const notes=['Обновлено '+when(report.snapshot.observed_at)+' ЕКБ · каждые 30 минут днём'];if(market==='ozon')notes.push('День Ozon — Москва');else if(wbZone==='Europe/Moscow')notes.push('День WB — Москва');
  if(!navigator.onLine)notes.push('нет сети — показан сохранённый на экране срез');if(paused()){
   notes.push(pauseNote());
   if(!selection&&period==='today'&&history?.period.end){
    const end=history.period.end,last=contract.selectOrders(report.snapshot,{start:end,end},timezone);
    if(last)notes.push('Последний срез за '+end+' · '+last.quantity+' шт. · '+money(last.amount_minor));
   }
  }else if(stale)notes.push('данные устарели');if(fault[market]||report.last_error)notes.push('последнее обновление не удалось');
  if(!selection&&!paused()){const clock=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()).split(':').map(Number),yesterday=new Date(Date.parse(range.start)-86400000).toISOString().slice(0,10);const rollover=period==='today'&&!stale&&history?.period.end===yesterday&&clock[0]===0&&clock[1]<40;notes.push(rollover?'Данные за сегодня появятся после ближайшего обновления (каждые 30 минут).':'источник не покрывает выбранный период');}
  return {selection,range,timezone,history,snapshot:report.snapshot,stale,note:notes.join(' · ')};
 }
 function changed(){renderWB(wbPeriod);window.dispatchEvent(new Event('pult-orders'));}
 async function load(market,quiet=false){
  let redraw=!quiet;const view=window.PultTraffic.current();
  if(!api?.hasSession())return false;if(pending[market])return pending[market];const generation=epoch;
  const work=(async()=>{try{const r=await api.request(market,()=>generation===epoch);if(generation!==epoch)return false;if(r.market!==market)throw Error('market_mismatch');const s=await model;contract=s;if(r.snapshot){r.snapshot=s.validateOrders(r.snapshot);if(r.snapshot.market!==market)throw Error('market_mismatch');}funnelContract=await funnelModel;if(generation!==epoch||!api?.hasSession())return false;if(r.funnel&&funnelContract){try{r.funnel=funnelContract.validateFunnel(r.funnel);}catch{r.funnel=null;}}if(quiet){
    if(view!==window.PultTraffic.current()||!window.PultTraffic.idle()||!r.snapshot)return false;
    const stale=s=>s&&Date.now()-Date.parse(s.observed_at)>40*60000;
    redraw=!!fault[market]!==!!r.last_error||!window.PultTraffic.same(reports[market],r)||
      (!paused()&&stale(r.snapshot)&&!document.getElementById('wb-orders-summary')?.textContent.includes('устарели')&&market==='wb');
   }
   reports[market]=r;fault[market]=r.last_error?'Источник временно не обновился.':null;return !!r.snapshot&&!r.last_error;}catch{if(!quiet&&generation===epoch)fault[market]='Не удалось загрузить заказы. Последние подтверждённые данные сохранены на экране.';return false;}finally{if(generation===epoch){pending[market]=null;if(redraw){if(quiet)window.PultTraffic.stable(changed);else changed();}}}})();pending[market]=work;return work;
 }
 function close(){if(dialog?.open)dialog.close();if(dialog)dialog.replaceChildren();}
 function open(market,period){
  close();if(!api?.hasSession())return;const data=summary(market,period),s=data.selection;if(!s)return;
  if(!dialog){dialog=n('dialog',undefined,'order-dialog');dialog.id='order-detail-dialog';document.body.append(dialog);dialog.addEventListener('close',()=>{if(!dialog.open)dialog.replaceChildren();});}
  const header=n('div',undefined,'order-dialog-head'),title=n('h2','Заказы по артикулам · '+(market==='wb'?'Wildberries':'Ozon')),exit=n('button','Закрыть','button button-quiet');exit.type='button';exit.addEventListener('click',close);header.append(title,exit);dialog.append(header,n('p',data.range.start+' — '+data.range.end+' · '+(data.timezone==='Europe/Moscow'?'Москва':'Екатеринбург'),'campaign-note'),n('p',data.note,'campaign-note'));
  const report=contract.articleReport(data.snapshot,data.range,Date.now(),data.timezone);if(!report)return;
  dialog.append(n('p','Размеры объединены. Все суммы без СПП; заказы включают отменённые.','campaign-note'));

  const scroll=n('div',undefined,'order-table-scroll article-order-scroll'),table=n('table',undefined,'order-table article-order-table'),head=n('thead'),tr=n('tr');
  const labels=['Артикул','Заказы, шт.','Сумма без СПП, ₽','Расход на рекламу, ₽','ДРР рекламы, %','ДРР общий, %'];for(const label of labels)tr.append(n('th',label));head.append(tr);table.append(head);const body=n('tbody');
  const pct=v=>Number.isFinite(v)?new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(v)+' %':'—';
  function cells(row,r,total=false){const item=n('td');item.append(n('strong',total?'Итого':r.article));if(!total)item.append(n('small',r.cancelled_quantity?'Отменено: '+r.cancelled_quantity:'Размеры объединены'));
   row.append(item);const values=[String(r.quantity),money(r.seller_amount_minor),money(r.spend_minor),pct(r.drr_ad),pct(r.drr_total)];values.forEach((value,i)=>{const cell=n('td',value);cell.dataset.label=labels[i+1];row.append(cell);});
   if(!total&&r.spend_minor>0&&r.unallocated_minor>0){item.append(n('small','Есть выручка моделей без точной привязки; ДРР рекламы не подтверждён.','order-data-warning'));}
   if(!total&&r.spend_minor===0)item.append(n('small','Расходов на рекламу нет.'));
   else if(!total&&r.spend_minor>0&&r.drr_ad===null&&r.unallocated_minor===0)item.append(n('small',r.ad_revenue_minor===0?'Рекламные заказы в отчёте — 0; ДРР рекламы не рассчитывается.':'Ozon не передал сумму рекламных заказов.','order-data-warning'));
  }
  for(const r of report.rows){const row=n('tr');cells(row,r);body.append(row);}
  if(!report.rows.length){const row=n('tr'),cell=n('td','За выбранный период заказов и расходов нет.');cell.colSpan=6;row.append(cell);body.append(row);}
  table.append(body);const foot=n('tfoot'),total=n('tr');cells(total,report.totals,true);foot.append(total);table.append(foot);scroll.append(table);dialog.append(scroll);
  const details=n('details'),description=n('summary','Источники и расчёт');details.append(description,n('p','ДРР рекламы = расход / рекламная выручка артикула × 100%. ДРР общий = расход / все заказы артикула в ценах продавца до СПП × 100%. Рекламная и органическая выручка не складываются повторно. Итоговые проценты считаются из общих сумм. При подтверждённых нулевых расходах ДРР — 0%. При расходах без рекламной выручки ДРР рекламы не рассчитывается; причина указана у артикула.'));
  if(!report.ad_ready)details.append(n('p','Рекламный источник не покрывает весь период или временно недоступен. Расходы и ДРР не подменяются нулями.'));
  if(report.ad_source)details.append(n('p',report.ad_source));for(const note of report.notes)details.append(n('p',note));details.append(n('p','Все суммы заказов в карточке и таблице — в ценах продавца до СПП/скидки площадки.'));dialog.append(details);
  const bottom=n('button','Закрыть','button button-outline');bottom.type='button';bottom.addEventListener('click',close);dialog.append(bottom);dialog.showModal();
 }
 function card(market,period,label,value,hint){const b=n('button',undefined,'ozon-metric order-metric-button');b.type='button';b.append(n('h2',label),n('strong',value),n('small',hint));b.disabled=!summary(market,period).selection;b.addEventListener('click',()=>open(market,period));return b;}
 function renderWB(period,zone=wbZone){wbPeriod=period;wbZone=zone;const root=document.getElementById('wb-orders-summary');if(!root)return;root.replaceChildren();const data=summary('wb',period),s=data.selection;root.append(card('wb',period,'Заказано на сумму',money(s?.amount_minor),data.note),card('wb',period,'Заказы, шт.',s?String(s.quantity):'—','Нажмите, чтобы посмотреть артикулы · отменено: '+(s?.cancelled_quantity??'—')));}
 function reset(){epoch++;reports.wb=reports.ozon=null;pending.wb=pending.ozon=null;fault.wb=fault.ozon=null;close();changed();if(api?.hasSession())void refresh();}
 async function refresh(){const current=window.PultTraffic.current();return current.orders?load(current.market):true;}
 model.then(m=>{contract=m;changed();});
 function funnel(market,range,productIds){if(!api?.hasSession()||!funnelContract)return {reason:'Воронка продаж ещё не загружена.'};return funnelContract.funnelTotals(reports[market]?.funnel,market,range,productIds);}
 function campaignFunnel(market,range,campaign,stocks){const ids=market==='ozon'?contract?.ozonModelProductIds(campaign,stocks,reports.ozon?.snapshot):campaign.products?.filter(p=>p.advertised!==false).map(p=>p.nm_id);return funnel(market,range,ids);}
 function campaignBuyouts(market,range,campaign,spend,report,stocks){if(!contract||!api?.hasSession())return {};try{const ids=market==='ozon'?contract.ozonModelProductIds(campaign,stocks,reports.ozon?.snapshot):campaign.products?.filter(p=>p.advertised!==false).map(p=>p.nm_id);return contract.buyoutTotals(report,market,range,ids,spend);}catch{return {drr:null,reason:'Проверка выкупов не пройдена.'};}}
 function campaignModel(range,campaign,stocks,spend){if(!contract||!api?.hasSession())return {quantity:null,cost:null,drr:null,amount:null,reason:'Общие заказы ещё не загружены.'};try{return contract.ozonModelTotals(reports.ozon?.snapshot,range,campaign,stocks,spend);}catch{return {quantity:null,cost:null,drr:null,amount:null,reason:'Проверка всех размеров не пройдена.'};}}
 function campaign(market,range,productIds,spend){if(!contract||!api?.hasSession())return {quantity:null,cost:null,drr:null,amount:null,reason:'Общие заказы ещё не загружены.'};try{return contract.campaignTotals(reports[market]?.snapshot,range,productIds,spend);}catch{return {quantity:null,cost:null,drr:null,amount:null,reason:'Проверка общих заказов не пройдена.'};}}
 return {paused,pauseNote,lastSales,funnel,campaignFunnel,salesToday(){if(!api?.hasSession())return null;const s=reports.wb?.snapshot?.sales_today;return s?.date===today()?s:null;},summary,campaign,campaignModel,campaignBuyouts,open,renderWB,refresh,close,mount(options){api=options;window.addEventListener('pult-session',reset);window.addEventListener('storage',e=>{if(window.PultTraffic.sameSession(e))return;if(e.key===null||e.key==='pult-upravleniya:owner-session:v1')reset();});window.addEventListener('offline',changed);window.PultTraffic.subscribe((v,quiet)=>{if(v.orders)void load(v.market,quiet);});}};
})();
