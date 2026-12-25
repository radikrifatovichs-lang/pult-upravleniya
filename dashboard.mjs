const number = Number.isFinite;
const value = (cells,key) => !cells[key]?.error && number(cells[key]?.v) ? cells[key].v : null;
const format = (n,unit=' ₽') => number(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:2})+unit : '—';
const date = day => new Date((day-25569)*86400000).toLocaleDateString('ru-RU',{timeZone:'UTC'});
const short = day => date(day).slice(0,5);
const dayOf = stamp => Math.floor((Date.parse(stamp)+5*3600000)/86400000)+25569;

function daily(sheet,oz){
 const map=new Map(), row=oz?7:9, cells=sheet?.cells||{};
 for(const col of (oz?'CDEFGHIJKLMNOPQRS':'DEFGHIJKLMNOPQRS')){
  const day=value(cells,col+row);
  if(!Number.isInteger(day)||day!==value(cells,col+(row+1)))continue;
  const metrics=(oz?[9,43,36,22]:[11,96,86,28]).map(i=>value(cells,col+i));
  if(metrics[0]===0)metrics[2]=null; // IFERROR on a zero denominator
  map.set(day,map.has(day)?null:metrics);
 }
 return map;
}

export function build(state,{node,when,button,toggle}){
 const {report,series}=state, oz=report.id==='ozon_dashboard', cells=report.cells;
 const get=k=>value(cells,k), text=k=>cells[k]?.error?'':cells[k]?.text?.trim();
 const end=dayOf(report.observed_at)-1, prev=end-1;
 const days=daily(series,oz), metric=(day,i)=>days.get(day)?.[i]??null;
 const root=node('div');root.className='em-overview';
 function add(parent,tag,cls='',content){
  const el=node(tag,content);el.className=cls;parent.append(el);return el;
 }
 const group=(parent,cls)=>add(parent,'div',cls);
 function panel(parent,title,cls=''){
  const el=add(parent,'section','em-box '+cls);add(el,'h3','',title);return el;
 }
 const header=group(root,'em-line');
 add(header,'strong','','Итоги за '+date(end));
 header.append(button('Исходная таблица',toggle));
 for(const msg of report.notices||[])add(root,'div','em-note',msg);
 if(series&&dayOf(series.observed_at)!==dayOf(report.observed_at))add(root,'div','em-note','Вкладки обновлены в разные дни. Даты получения указаны ниже.');
 if(!days.get(end))add(root,'div','em-note','Нет однозначного дневного среза в «Недельной динамике». Прочерк означает отсутствие данных.');
 else if(metric(end,0)===0)add(root,'div','em-note','В источнике выручка за день равна нулю. Полнота начислений не подтверждена. Прибыль и выводы о продажах предварительные, маржинальность не определена.');
 const cards=group(root,'em-cards');
 const labels=[oz?'Выручка':'Выручка до СПП','Чистая прибыль','Маржинальность',oz?'Продвижение Ozon':'Реклама WB'];
 const show=(n,i)=>i===2&&number(n)?format(n*100,' %'):format(n);
 labels.forEach((title,i)=>{
  const box=group(cards,'em-box em-kpi'), n=metric(end,i);
  add(box,'span','',title);
  add(box,'strong',i===1&&number(n)?(n<0?'em-red':'em-green'):'',show(n,i));
  add(box,'small','',short(prev)+'  ·  '+show(metric(prev,i),i));
 });
 const plots=group(root,'em-pair em-plots');
 const chart=panel(plots,'Динамика по дням');
 const tabs=group(chart,'em-switch'), plot=group(chart,'');
 function draw(i){
  state.chart=i;
  [...tabs.children].forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
  plot.replaceChildren();
  const weeks=[0,7].map(offset=>Array.from({length:7},(_,j)=>end-offset-6+j));
  const values=weeks.flat().map(day=>metric(day,i)).filter(number);
  if(!values.length){add(plot,'small','','Нет дневных значений для графика');return;}
  const hi=Math.max(0,...values), lo=Math.min(0,...values);
  const y=n=>14+142*(hi-n)/(hi-lo||1);
  const legend=group(plot,'em-legend');
  const svg=(parent,tag,attrs)=>{
   const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
   for(const [key,v] of Object.entries(attrs))el.setAttribute(key,v);
   parent.append(el);return el;
  };
  const canvas=svg(plot,'svg',{viewBox:'0 0 500 190',role:'img','aria-label':labels[i]+', рубли. Значения доступны под графиком.'});
  for(const n of new Set([hi,0,lo])){
   if(n!==0&&Math.abs(y(n)-y(0))<19)continue;
   svg(canvas,'line',{x1:92,x2:487,y1:y(n),y2:y(n),stroke:n?'#e2ebe8':'#a6bdb6'});
   svg(canvas,'text',{x:84,y:y(n)+5,'text-anchor':'end'}).textContent=format(Math.round(n),'');
  }
  weeks.forEach((week,k)=>{
   const color=k?'#8296ad':'#08745b';
   add(legend,'small','',short(week[0])+' — '+short(week[6])+' · ₽').style.borderLeft='12px solid '+color;
   let last;
   week.forEach((day,j)=>{
    const n=metric(day,i),x=99+j*63;
    if(!k)svg(canvas,'text',{x,y:183,'text-anchor':'middle'}).textContent=short(day);
    if(number(n)){
     if(last)svg(canvas,'line',{x1:last.x,y1:last.y,x2:x,y2:y(n),stroke:color,'stroke-width':k?2:3,'stroke-dasharray':k?'5 4':'none'});
     svg(svg(canvas,'circle',{cx:x,cy:y(n),r:k?3:4,fill:color}),'title',{}).textContent=date(day)+' · '+format(n);
     last={x,y:y(n)};
    }else last=null;
   });
  });
  const details=add(plot,'details');add(details,'summary','','Суммы по дням · '+labels[i]);
  weeks[0].forEach(day=>{
   const row=group(details,'em-line');
   for(const d of [day,day-7])add(row,'small','',short(d)+' · '+format(metric(d,i)));
  });
 }
 tabs.append(button('Продажи',()=>draw(0)),button('Прибыль',()=>draw(1)));draw(state.chart||0);
 const orders=panel(plots,'Заказы');
 const bars=(box,rows)=>{
  const max=Math.max(1,...rows.map(r=>r[1]).filter(number));
  for(const [label,n,unit] of rows){
   const line=group(box,'em-line');add(line,'span','',label);add(line,'b','',format(n,unit));
   if(number(n)&&n>=0){const bar=add(box,'progress');bar.max=max;bar.value=n;bar.setAttribute('aria-label',label+' · '+format(n,unit));}
  }
 };
 bars(orders,[[short(end),get('X17')],[short(prev),get('X9')]]);
 bars(orders,[[short(end),get('X18'),' шт.'],[short(prev),get('X10'),' шт.']]);
 const insights=group(root,'em-pair');
 for(const [col,title,cls] of [['B','Что мешает зарабатывать','em-risk'],['H','Что приносит больше денег','em-gain']]){
  const lines=[16,18,20].map(r=>text(col+r)).filter(Boolean);
  if(!lines.length)continue;
  const box=panel(insights,title,cls);
  for(const line of lines)add(box,'p','',line.replace(/^[🔴🟢🟡]\s*/u,''));
 }
 const bottom=group(root,'em-pair');
 const plan=panel(bottom,'План заказов');
 add(plan,'small','',[text('AD6'),text('AE6')].filter(Boolean).join(' — '));
 const ratio=get('W43');
 add(plan,'strong','em-total',number(ratio)?format(ratio*100,' %'):'—');
 if(number(ratio)&&ratio>=0){
  const bar=add(plan,'progress');bar.max=1;bar.value=Math.min(1,ratio);bar.setAttribute('aria-label','Выполнение плана');
 }
 add(plan,'div','',format(get('W42'))+' из '+format(get('X41')));
 const ads=panel(bottom,'Эффективность рекламы');
 for(const [day,cost,drr] of [[end,'X22','X23'],[prev,'X14','X15']]){
  const line=group(ads,'em-line');
  add(line,'span','',short(day));add(line,'b','',format(get(cost)));add(line,'span','','ДРР '+(text(drr)||'—'));
 }
 add(ads,'small','','ДРР — расходы на рекламу к продажам. '+(oz?'Здесь расходы из кабинета, в верхней карточке — начисления со знаком из отчёта.':''));
 const items=[18,19,20].map(r=>text('R'+r)).filter(Boolean);
 if(items.length){
  const stock=panel(root,'Товары · запас по оценке таблицы');
  for(const item of items)add(stock,'div','em-item',item.replace(/\|\s*\|/g,'·').replaceAll('|',' · '));
 }
 add(root,'small','','«'+report.book+'» · «Дашборд» — '+when(report.observed_at)+' ЕКБ. Карточки и график продаж и прибыли — «Недельная динамика» · '+when(series?.observed_at)+' ЕКБ. Прочерк — нет значения.');
 return root;
}
