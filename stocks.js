"use strict";
window.PultStocks=(()=>{
 const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;};
 const known=q=>Number.isInteger(q)&&q>=0;
 function quantity(size){const q=size.quantity,state=!known(q)?'unknown':q<5?'low':q===5?'edge':'ok';const x=el(size.advertised===true?'strong':'span',size.size+' — '+(known(q)?q+' шт.':'нет данных'),'stock-size stock-'+state);x.dataset.stockState=state;if(typeof size.advertised==='boolean'){x.dataset.advertised=String(size.advertised);x.style.fontWeight=size.advertised?'800':'400';}return x;}
 function freshness(td,meta,error){
  const time=Date.parse(meta?.observed_at),valid=Number.isFinite(time),stale=valid&&Date.now()-time>93600000;
  const stamp=valid?new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Yekaterinburg'}).format(new Date(time)):null;
  const label=el('small',stamp?'Последнее успешное обновление: '+stamp+' · ЕКБ':'Последнее успешное обновление: нет данных','stock-time');
  if(valid)label.dataset.stockUpdatedAt=meta.observed_at;td.append(label);
  if(error)td.append(el('small','Сбой обновления. '+(valid?'Показаны прежние данные. ':'')+'Следующая попытка — ежедневно в 16:00 ЕКБ.','stock-time stock-unknown'));
  else if(stale)td.append(el('small','Данные старше суток','stock-time stock-unknown'));
  td.title=meta?.source??'Остатки по размерам';
 }
 function cell(groups,meta,error){const td=el('td',undefined,'campaign-stock');if(!Array.isArray(groups)||!groups.length){td.append(el('strong','Нет данных','stock-unknown'));freshness(td,meta,error);return td;}
  const sizes=groups.flatMap(g=>g.sizes??[]),low=sizes.filter(s=>known(s.quantity)&&s.quantity<5),edge=sizes.filter(s=>s.quantity===5),unknown=sizes.filter(s=>!known(s.quantity)),missing=groups.some(g=>!g.sizes?.length);
  td.append(el('strong',low.length?'Меньше 5: '+low.length+(low.length===1?' размер':' размеров'):edge.length?'На пороге: 5 шт.':unknown.length||missing?'Есть пробелы':'Все размеры >5',low.length?'stock-low':edge.length?'stock-edge':unknown.length||missing?'stock-unknown':'stock-ok'));
  const content=el('div',undefined,'stock-products');
  for(const g of groups){const box=el('div',undefined,'stock-product');box.append(el('b',g.article || 'Артикул не указан'));const all=g.sizes??[],complete=all.length>0&&all.every(s=>known(s.quantity)),total=all.reduce((sum,s)=>sum+(known(s.quantity)?s.quantity:0),0);const summary=el('div',complete?'Всего по артикулу: '+total+' шт.':all.some(s=>known(s.quantity))?'Известный остаток: '+total+' шт. · итог неполный':'Всего по артикулу: нет данных','stock-total');summary.dataset.stockTotal=complete?String(total):'incomplete';box.append(summary);const line=el('div',undefined,'stock-sizes');for(const s of g.sizes??[])line.append(quantity(s));if(!(g.sizes??[]).length)line.append(el('span',g.error||'Размеры не получены','stock-unknown'));box.append(line);content.append(box);}
  if(meta?.scope==='campaign_sizes_v3'||groups.length===1&&sizes.length<=8)td.append(content);else{
   if(low.length){const alerts=el('div',undefined,'stock-alerts');let shown=0;for(const g of groups)for(const s of g.sizes??[])if(known(s.quantity)&&s.quantity<5&&shown++<2)alerts.append(el('small',g.article+' · '+s.size+' — '+s.quantity+' шт.','stock-low'));td.append(alerts);}
   const detail=el('details');detail.append(el('summary',(groups.length===1 ? groups[0].article || 'Артикул не указан' : groups.length+' товаров')+' · все размеры'),content);td.append(detail);
  }
  freshness(td,meta,error);return td;
 }
 return {cell};
})();
