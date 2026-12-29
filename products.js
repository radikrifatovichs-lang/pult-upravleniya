"use strict";
window.PultProducts=(()=>{
 const source=import('./product-model.mjs');let model;const snapshots={},slots={},chosen={wb:'',ozon:''};
 const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const rub=v=>Number.isSafeInteger(v)?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(v/100):'—';
 const qty=v=>Number.isInteger(v)?String(v):'—';
 function updateOptions(slot){const {market}=slots[slot],box=document.getElementById(slot);if(!box||!model)return;const summary=window.PultOrders?.summary(market,'1'),catalog=model.articleCatalog(market,snapshots[market],summary?.snapshot),select=box.querySelector('select'),search=box.querySelector('input'),value=chosen[market],query=search.value.trim().toLocaleLowerCase('ru');select.replaceChildren();const all=node('option','Все товары');all.value='';select.append(all);const names=[...new Set([...catalog,...(slots[slot].reserve?.articles??[])])].sort((a,b)=>a.localeCompare(b,'ru')).filter(a=>!query||a.toLocaleLowerCase('ru').includes(query));if(value&&!names.includes(value))names.unshift(value);for(const a of names){const o=node('option',a);o.value=a;select.append(o);}select.value=value;}
 function draw(slot){
  const box=document.getElementById(slot),ctx=slots[slot];if(!box||!model)return;const {market,range,mode}=ctx,snapshot=snapshots[market],article=chosen[market];
  if(!box.firstChild){const controls=node('div');controls.className='product-controls';const label=node('label','Товар'),select=node('select');select.setAttribute('aria-label','Артикул товара');label.append(select);const search=node('input');search.type='search';search.placeholder='Найти артикул';search.setAttribute('aria-label','Поиск артикула');controls.append(label,search);box.append(controls,node('div'));search.oninput=()=>updateOptions(slot);select.onchange=()=>{chosen[market]=select.value;for(const key of Object.keys(slots))if(slots[key].market===market)draw(key);};}
  updateOptions(slot);const root=box.lastElementChild;root.className='product-result';root.replaceChildren();box.closest('#overview-panel,#sales-panel,#ozon-panel').dataset.productActive=String(Boolean(article));if(!article)return;
  if(ctx.waitProfit)root.append(node('p',ctx.waitProfit));
  const missing=market==='ozon'?ctx.reserve?.needs:null;
  if(missing?.finance==='sheet'||(missing?.amount==='sheet'&&missing?.quantity==='sheet'&&missing?.spend==='sheet')){
   ctx.reserve.draw(root,article);return;
  }
  const summary=window.PultOrders?.summary(market,'1'),orders=summary?.snapshot,isForecast=mode==='forecast'||mode==='order_forecast',o=model.selectArticleOrders(market,orders,article,range,market==='wb'&&isForecast&&mode!=='order_forecast'?'Asia/Yekaterinburg':'Europe/Moscow'),ads=model.articleAds(market,orders,article,range);
  const sales=mode==='order_forecast'?{shared:null}:isForecast&&market==='wb'?model.productWBForecast(snapshot,orders,article,range):model.productSales(market,snapshot,orders,article,range),forecast=mode==='order_forecast'?model.productWBOrderForecast(window.PultWBFinance?.state(),orders,article,range):isForecast&&market==='ozon'?model.productForecast(snapshot,orders,article,range):null;
  root.append(node('h2',article),node('p',range.start+' — '+range.end+' · '+(market==='wb'&&isForecast&&mode!=='order_forecast'?'Екатеринбург · расходы рекламы — Москва':'Москва')));
  root.append(node('p',summary?.note??'Заказы ещё не получены.'));
  const grid=node('div');grid.className='product-grid';const card=(title,value,note)=>{const a=node('article');a.append(node('h3',title),node('strong',value));if(note)a.append(node('small',note));grid.append(a);};
  if(missing?.amount!=='sheet')card('Заказано на сумму',rub(o.amount));if(missing?.quantity!=='sheet')card('Заказы, шт.',qty(o.quantity),o.cancelled===null?'Нет полного источника':'Отменено: '+o.cancelled);
  const blocked=missing&&Object.values(missing).includes('sheet');const profit=blocked||ctx.waitProfit?null:forecast?forecast.net:sales.totals?.net??null;card(forecast?'Прогноз прибыли товара':'Прибыль товара до общих расходов',rub(profit),'Общие расходы магазина не распределяются на товар.');
  card(forecast?'Себестоимость ожидаемых продаж':'Себестоимость продаж',rub(blocked?null:forecast?forecast.cost:sales.totals?.cost??null));
  if(missing?.spend!=='sheet')card(isForecast?'Реклама по товару':'Реклама по начислениям',rub(isForecast?ads:sales.totals?.ads??null));
  if(!forecast)for(const [key,title] of [['before','Выручка до СПП'],['buyer','Выручка после СПП'],['commission','Комиссия'],['logistics','Логистика'],['tax','Налоги']])card(title,rub(sales.totals?.[key]??null));
  if(!forecast){card('Продажи, шт.',qty(sales.sales));card('Возвраты, шт.',qty(sales.returns));}
  if(!ctx.forecastView)card('Общие расходы магазина',rub(sales.shared),'Справочно за период, без повторного вычитания из прибыли товара.');root.append(grid);
  const note=node('p',forecast?('Прогноз прибыли по параметрам выкупа, до общих расходов магазина. '+(forecast.reason||'')):(sales.reason||'Продажи и возвраты учтены со своими знаками. Комиссия и эквайринг повторно из выплаты не вычитаются.'));note.className='campaign-note';root.append(note);
  ctx.reserve?.draw(root,article);
  if(forecast?.lines){const details=node('details');details.append(node('summary','Расчёт прогноза прибыли по товару'));const dl=node('dl');for(const [key,title] of [['revenue','Ожидаемая выручка'],['cost','Себестоимость'],['commission','Комиссия'],['acquiring','Эквайринг'],['forward',forecast.basis==='wb_orders'?'Логистика с невыкупами и возвратами':'Доставка'],['reverse','Обратная доставка'],['cancelled_logistics','Логистика отмен'],['advertising','Реклама'],['taxes','Налоги']].filter(([k])=>forecast.basis!=='wb_orders'||!['reverse','cancelled_logistics'].includes(k))){dl.append(node('dt',title),node('dd',forecast.reason?'—':rub(Math.round(forecast.lines[key]*100))));}details.append(dl);root.append(details);}
  if(!forecast&&sales.rows?.length){const details=node('details');details.open=true;details.append(node('summary','По дням'));const scroll=node('div');scroll.className='product-table-scroll';const table=node('table'),head=table.createTHead().insertRow();for(const t of ['Дата','Продажи','Возвраты','Выручка до СПП','Себестоимость','Реклама','Прибыль до общих расходов'])head.append(node('th',t));const body=table.createTBody();for(const r of [...sales.rows].reverse()){const tr=body.insertRow();for(const value of [r.date,qty(r.sales),qty(r.returns),rub(r.fields.before),rub(r.fields.cost),rub(r.fields.ads),rub(ctx.waitProfit&&r.date===range.end?null:r.fields.net)])tr.append(node('td',value));}scroll.append(table);details.append(scroll);root.append(details);}
 }
 function redraw(){for(const slot of Object.keys(slots))draw(slot);}
 source.then(m=>{model=m;redraw();});window.addEventListener('pult-orders',redraw);window.addEventListener('pult-wb-finance',redraw);window.addEventListener('pult-session',()=>{for(const key of Object.keys(snapshots))delete snapshots[key];chosen.wb=chosen.ozon='';redraw();});
 return {configure(slot,context){slots[slot]=context;draw(slot);},snapshot(market,snapshot){snapshots[market]=snapshot;redraw();}};
})();
