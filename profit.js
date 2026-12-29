'use strict';
window.PultProfit=(()=>{
 let model,dialog;import('./profit-model.mjs').then(m=>{model=m;window.dispatchEvent(new Event('pult-profit'));});
 const n=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const money=x=>Number.isFinite(x)?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:0}).format(x):'—';
 const percent=x=>new Intl.NumberFormat('ru-RU',{style:'percent',maximumFractionDigits:1}).format(x);
 const labels={revenue:'Ожидаемая выручка до скидки площадки',cost:'Себестоимость с фулфилментом',commission:'Комиссия Ozon',acquiring:'Эквайринг',forward:'Доставка',reverse:'Обратная логистика и возвраты',cancelled_logistics:'Логистика уже отменённых — оценка',taxes:'НДС и УСН',advertising:'Реклама CPC по API',other:'Хранение, услуги FBO и прочие услуги — резерв',overhead:'Проценты по займам — доля месяца'};
 function calculate(inputs,orders,range,ads,history){return model?.forecastProfit(inputs,orders,range,ads,Date.now(),history)??{net:null,gaps:['Загружаем расчёт…'],rows:[],lines:{},warnings:[]};}
 function close(){if(dialog?.open)dialog.close();dialog?.replaceChildren();}
 function open(result,note){
  close();if(!dialog){dialog=n('dialog');dialog.id='profit-detail-dialog';dialog.className='order-dialog';document.body.append(dialog);dialog.addEventListener('close',()=>dialog.replaceChildren());}
  const header=n('div');header.className='order-dialog-head';const exit=n('button','Закрыть');exit.type='button';exit.className='button button-quiet';exit.onclick=close;header.append(n('h2','Прогноз прибыли до операционных расходов · Ozon'),exit);dialog.append(header,n('p',note));
  dialog.append(n('strong',result.net===null?'Прогноз прибыли пока недоступен':money(result.net)));if(result.observed_at)dialog.append(n('p','Параметры расчёта: '+new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Yekaterinburg'}).format(new Date(result.observed_at))+' · Екатеринбург'));
  for(const message of result.gaps)dialog.append(n('p',message));
  const planned=result.rows.find(r=>r.kind==='Плановый выкуп (допущение)');
  if(planned)dialog.append(n('p','Плановый выкуп: '+percent(planned.rate)+' — временное допущение Радика. Переход на фактический процент не раньше 13 января 2027 года, когда будет доступна полная история за 30 дней.'));
  if(result.window){const w=result.window;dialog.append(n('p','Выкуп: '+w.start+' — '+w.end+' (30 дней). Фактические данные: '+(w.available_start??'нет')+' — '+(w.available_end??'нет')+'. Параметры обновляются ежедневно, заказы — каждые 30 минут.'));
   if(!planned)dialog.append(n('p','Источник: рабочая таблица Ozon → «НачисленияЛК». Выкуп = (продажи − возвраты после продажи) / (продажи + отказы в ПВЗ). Незавершённые заказы не входят в знаменатель. Это оценка по завершённым операциям; поздние возвраты изменят процент.'));
  }
  const totals=n('dl');totals.className='profit-totals';for(const [key,label] of Object.entries(labels))totals.append(n('dt',label),n('dd',money(result.lines[key])));dialog.append(totals);
  const scroll=n('div');scroll.className='order-table-scroll';const table=n('table');table.className='order-table';const head=n('thead'),row=n('tr');for(const label of ['Артикул','Без отмен, шт.','Выкуп','Ожидается, шт.','Источник коэффициента'])row.append(n('th',label));head.append(row);table.append(head);const tb=n('tbody');
  for(const r of result.rows){const tr=n('tr');for(const value of [r.article,String(r.quantity),Number.isFinite(r.rate)?percent(r.rate):'—',Number.isFinite(r.expected)?r.expected.toFixed(1):'—',r.missing?.join(', ')||(r.sample===null?r.kind+' · задано владельцем':r.kind+' · '+r.sample+' завершённых')])tr.append(n('td',value));tb.append(tr);}table.append(tb);scroll.append(table);dialog.append(scroll);
  for(const warning of result.warnings)dialog.append(n('p',warning));
  dialog.append(n('p','Резерв прочих услуг: фактические начисления I/K/M за доступные дни месячного окна, в среднем на день. Логистика, реклама, комиссия и эквайринг в этот резерв повторно не входят. Операционные расходы в прогноз прибыли не включены. Проценты по займам учтены отдельно по календарным дням. Это предварительная оценка; фактическая чистая прибыль — в разделе «Продажи».'));
  dialog.showModal();
 }
 window.addEventListener('pult-session',close);
 return {calculate,open,close,money};
})();
