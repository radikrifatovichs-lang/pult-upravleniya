// Only finished daily columns in the weekly mirror are eligible for regrouping.
const num=Number.isFinite, clean=x=>String(x??'').trim(), key=x=>clean(x).toLowerCase();
const size=/_(?:[3-7]\d|[1-6]?X{1,4}[SL]|S|M|L)$/i;
export function article(r,split){
 const a=clean(r.article);
 if(!a||a==='0')return r.id&&r.id!=='0'?'SKU '+r.id:'';
 return split?a:a.replace(size,'');
}
const day=n=>new Date((n-25569)*86400000);
const date=n=>day(n).toLocaleDateString('ru-RU',{timeZone:'UTC'});
export function periods(report,mode){
 const wb=report.id==='weekly',row=wb?9:7,groups=new Map();
 for(let i=wb?4:2;i<19;i++){
  const col=String.fromCharCode(65+i),n=report.cells[col+row]?.v;
  if(!num(n)||n!==report.cells[col+(row+1)]?.v)continue;
  const d=day(n),base=mode===1?n-(d.getUTCDay()+6)%7:mode===2?n-d.getUTCDate()+1:n;
  if(!groups.has(base))groups.set(base,{start:n,days:[],label:mode===2?d.toLocaleString('ru',{month:'long',timeZone:'UTC'}):mode===1?'Неделя '+(1+Math.floor(((day(base)-Date.UTC(day(base).getUTCFullYear(),0,1))/86400000+new Date(Date.UTC(day(base).getUTCFullYear(),0,1)).getUTCDay())/7)):['Вс','Пн','Вт','Ср','Чт','Пт','Сб'][d.getUTCDay()]});
  const p=groups.get(base);p.end=n;p.days.push(col);
 }
 return [...groups.values()];
}
const wbMap={11:'before',12:'buyer',13:'payout',14:'orders',15:'sales',16:'returns',21:'acquiring',22:'logistics',23:'storage',24:'accept',25:'fines',26:'extra',27:'loyalty',29:'cost',30:'defect'};
const ozMap={9:'before',10:'buyer',11:'payout',12:'sales',13:'returns',18:'refund',19:'logistics',21:'acquiring',22:'ads',23:'fbo',24:'services',25:'other',26:'cost'};
function sum(rows,k){
 let s=0;
 for(const r of rows){if(r[k]==null||r[k]==='')continue;if(!num(r[k]))return null;s+=r[k]}
 return s;
}
export function compute(report,input,p,filter='',split=false){
 const wb=report.id==='weekly',x={},raw=i=>p.days.map(c=>report.cells[c+i]?.v),rates=input?.rates;
 const total=i=>{const vals=raw(i);return vals.some(num)&&vals.every(v=>num(v)||v==null||v==='')?vals.reduce((a,b)=>a+(b||0),0):null};
 if(!filter&&p.days.length===1)return Object.fromEntries(Array.from({length:wb?96:43},(_,i)=>[i+1,total(i+1)]));
 const scoped=filter!=='';const matches=r=>r.date>=p.start&&r.date<=p.end&&(filter==='*'||!scoped||key(article(r,wb||split))===key(filter));
 const rows=input?.finance?.filter(matches)??[];
 if(scoped&&(!input?.sources?.finance?.available||input.market!==(wb?'wb':'ozon')))return x;
 const calc=(i,ids,fn)=>{x[i]=ids.every(j=>num(x[j]))?fn(...ids.map(j=>x[j])):null};
 const ratio=(i,a,b,sign=1,fallback=0)=>calc(i,[a,b],(n,d)=>d?sign*n/d:fallback);
 for(const [i,k] of Object.entries(wb?wbMap:ozMap))x[i]=scoped?sum(rows,k):total(i);
 if(wb){
  if(scoped){
   const aux=input.weekly;
   x[23]=filter==='*'?x[23]:aux?.storage?sum(aux.storage.filter(matches),'amount'):null;
   x[24]=filter==='*'?x[24]:aux?.accept?sum(aux.accept.filter(matches),'amount'):null;
   x[28]=input.sources.ads?.available?sum(input.ads.filter(matches),'spend'):null;
   x[31]=aux?.external?sum(aux.external.filter(matches),'amount'):null;
   for(const i of [23,24,28,31])if(report.cells['B'+i]?.v===false)x[i]=0;
   if(filter==='*')x[33]=total(33);if(!aux)x[26]=x[30]=null;
   const back=sum(rows,'cost_return');x[29]=num(x[29])&&num(back)?x[29]-back:null;
  }else for(const i of [17,28,31,33,...Array.from({length:24},(_,n)=>35+n),92,93,95])x[i]=total(i);
  for(const [i,a,b] of [[18,11,13],[19,12,13],[20,11,12]])calc(i,[a,b],(v,w)=>v-w);
  calc(32,[13,22,23,24,25,27,28,26],(a,b,c,d,e,f,g,h)=>a-b-c-d-e-f-g+h);
  calc(69,[32,29,30,31,...(scoped&&filter!=='*'?[]:[33])],(v,...costs)=>costs.reduce((s,c)=>s-c,v));
  calc(70,[15,16,14],(a,b,c)=>c?(a-b)/c:0);
  [11,22,69,29].forEach((a,i)=>ratio(71+i,a,15));
  [18,19,20,22,23,24,25,26,28,29,31].forEach((a,i)=>ratio(75+i,a,11,1,null));
  ratio(86,69,11);ratio(88,69,29);ratio(90,69,28);
  calc(89,[69,18,22,23,24,25,28,29],(v,...a)=>v/a.reduce((s,b)=>s+b,0));
  calc(94,[19,21,22,23,24,25,28,29,30],(...a)=>a.reduce((s,b)=>s+b,0));
 }else{
  if(scoped)calc(12,[12,13],(s,r)=>s-r);
  calc(15,[11,9],(a,b)=>a-b);x[17]=x[11];
  calc(27,[15,19,21,22,23,24,25],(...a)=>a.reduce((s,b)=>s+b,0));
  // The source IFERROR currently returns blank for compensation. Never allocate it to products.
  x[20]=scoped?null:total(20);
  calc(28,[9,27],(a,b)=>a+b+(x[20]??0));calc(29,[28,26],(a,b)=>a-b);
  [9,26,19,29].forEach((a,i)=>ratio(30+i,a,12,i===2?-1:1));
  ratio(34,22,9,-1,null);ratio(35,15,9,-1,null);ratio(36,29,9);ratio(38,29,26);
  calc(39,[29,27,26],(a,b,c)=>(Math.abs(b)+c)?a/(Math.abs(b)+c):0);
  calc(40,[29,22],(a,b)=>b?a/Math.abs(b):0);
  if(!scoped){x[41]=total(41);x[42]=total(42)}
 }
 if(scoped&&rates?.system==='Доходы'&&num(rates.vat)&&num(rates.usn)&&num(x[wb?12:10])){
  const base=x[wb?12:10]/(1+rates.vat);
  x[wb?92:41]=base*rates.usn;x[wb?93:42]=base*rates.vat;
  if(wb)calc(95,[94],a=>base-a);
 }
 if(wb){calc(91,[92,93],(a,b)=>a+b);calc(96,[69,91],(a,b)=>a-b);ratio(87,96,11)}
 else{calc(43,[29,41,42],(a,b,c)=>a-b-c);ratio(37,43,9)}
 return x;
}
function tag(name,txt,cls){
 const e=document.createElement(name);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e;
}
function btn(txt,fn){const b=tag('button',txt);b.type='button';b.onclick=fn;return b}
function spark(values){
 const graph=tag('div',null,'wk-spark'),max=Math.max(0,...values.filter(num)),min=Math.min(0,...values.filter(num));
 graph.setAttribute('aria-hidden','true');
 for(const v of values){
  const bar=tag('i');if(num(v)&&v){
   bar.style.height=Math.abs(v)*100/(max-min)+'%';bar.style.bottom=(Math.min(v,0)-min)*100/(max-min)+'%';
   if(v<0)bar.style.background='#c33c43';
  }graph.append(bar);
 }
 return graph;
}
export function renderWeekly(root,report,input,helpers){
 const wb=report.id==='weekly',end=wb?96:43,start=wb?11:9,box=tag('section',null,'wk');
 const stamp=s=>new Date(s).toLocaleString('ru',{timeZone:'Asia/Yekaterinburg',dateStyle:'short',timeStyle:'short'});
 const tools=tag('div',null,'wk-tools'),notice=tag('div',null,'wk-note'),wrap=tag('div',null,'wk-scroll');
 const days=periods(report,0),source=report.cells[wb?'D2':'C2']?.text;
 let mode=0,split=false,chosen='';
 const msg=[];
 if(days.length!==(wb?15:17)||days.some((p,i)=>i&&p.start!==days[i-1].start+1))throw Error('weekly_dates');
 const check=wb?[11,12,13,14,15,16,22,28,29,32,96]:[9,10,11,12,13,19,22,26,28,43];
 const valid=input?.market===(wb?'wb':'ozon')&&input.sources?.finance?.available&&(!wb||input.weekly)&&days.every(p=>{
  const full=compute(report,input,p,'*'),ref=compute(report,input,p);
  return check.every(i=>num(full[i])&&num(ref[i])&&Math.abs(full[i]-ref[i])<=((wb?[14,15,16]:[12,13]).includes(i)?0:1));
 });
 const details=tag('details'),summary=tag('summary',(source||report.title)+' · Обновлено '+stamp(report.observed_at)+' ЕКБ');
 details.append(summary,tag('p',report.book+' → Недельная динамика'+(input?' · Детализация от '+stamp(input.observed_at)+' ЕКБ':'')));
 if(!valid)msg.push('Детализация недоступна или расходится с таблицей. Показан общий отчёт, фильтр по товарам временно отключён.');
 if(!wb&&report.cells.C20?.formula?.includes('#REF!'))msg.push('Компенсации Ozon не подтверждены. В C20 повреждены ссылки. Итоги приведены по формулам таблицы.');
 const field=tag('label','Артикул продавца'),find=tag('input'),list=tag('datalist');list.id='weekly-list';
 find.setAttribute('list',list.id);find.placeholder='Все товары';find.type='search';find.disabled=!valid;
 field.append(find,list);tools.append(field);
 const rows=input?.finance??[],options=new Map();
 const sizes=tag('select');sizes.setAttribute('aria-label','Размер');sizes.hidden=true;
 sizes.onchange=()=>{find.value=chosen=sizes.value;draw()};
 function choices(){
  options.clear();list.replaceChildren();
  for(const r of [...(input?.catalog??[]),...rows,...(wb?[...(input?.ads??[]),...(input?.weekly?.storage??[])]:[])]){
   const a=article(r,wb||split);if(a&&!options.has(key(a)))options.set(key(a),a);
  }
  for(const a of [...options.values()].sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}))){const o=tag('option');o.value=a;list.append(o)}
 }
 function toggle(title,labels,fn){
  const section=tag('div',null,'wk-switch');section.setAttribute('role','group');section.setAttribute('aria-label',title);
  const buttons=labels.map((label,i)=>btn(label,()=>{buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));fn(i);draw()}));
  buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(!i)));section.append(...buttons);tools.append(section);return buttons;
 }
 tools.append(btn('Все товары',()=>{find.value=chosen='';draw()}));
 if(!wb)toggle('Размеры',['Без учёта размеров','По размерам'],i=>{
  split=!!i;
  if(!split)chosen=chosen.replace(size,'');
  else if(chosen)chosen=[...rows,...(input?.catalog??[])].find(r=>key(article(r,false))===key(chosen))?.article??'';
  choices();find.value=chosen;
 }).forEach(b=>b.disabled=!valid);
 if(!wb)tools.append(sizes);
 toggle('Период',['По дням','По неделям','По месяцам'],i=>mode=i);
 const groups=report.groups??[],closed=helpers.collapsed;
 function group(i){closed.has(i)?closed.delete(i):closed.add(i);helpers.saveGroups();draw(true)}
 if(groups.length)tools.append(btn('Группы ±',()=>{if(closed.size)closed.clear();else groups.forEach((_,i)=>closed.add(i));helpers.saveGroups();draw(true)}));
 choices();find.oninput=()=>{chosen=options.get(key(find.value))??'';draw()};
 box.append(details,tools,notice,wrap);root.append(box);
 function draw(keep=false){
  const scroll=wrap.scrollLeft,top=wrap.scrollTop;
  sizes.hidden=!split||!chosen;
  if(!sizes.hidden){
   sizes.replaceChildren();
   for(const a of [...options.values()].filter(a=>key(a.replace(size,''))===key(chosen.replace(size,''))).sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}))){
    const o=tag('option',size.test(a)?'Размер '+a.split('_').at(-1):'Размер не указан');o.value=a;o.selected=key(a)===key(chosen);sizes.append(o);
   }
  }
  wrap.replaceChildren();notice.textContent=msg.join(' ');
  if(clean(find.value)&&!chosen){notice.textContent='Выберите артикул из списка или нажмите «Все товары».';return}
  const ps=periods(report,mode),data=ps.map(p=>compute(report,input,p,chosen,split));
  if(split&&!chosen)notice.append(' Выберите артикул с размером в списке. Сейчас показаны все товары.');
  if(mode)notice.append(' В расчёте только дни из отчёта. Границы каждого периода показаны в шапке.');
  if(chosen)notice.append(wb?' По артикулу без общих операционных расходов.':' Без начислений, не привязанных к товару.');
  const table=tag('table'),head=table.createTHead(),body=table.createTBody();
  const hdr=head.insertRow();hdr.append(tag('th',chosen||'Показатель'),tag('th','Динамика'));
  for(const p of ps){const th=tag('th',p.label);th.append(tag('small',date(p.start)));if(p.start!==p.end)th.append(tag('small',date(p.end)));hdr.append(th)}
  function row(i,label,values,extra=false){
   const tr=body.insertRow(),name=tag('th',label);name.scope='row';
   if(!extra)groups.forEach((g,j)=>{if(i===g.start){const b=btn(closed.has(j)?'+':'−',()=>group(j));b.setAttribute('aria-label','Группа «'+label+'»');b.setAttribute('aria-expanded',String(!closed.has(j)));name.prepend(b)}});
   tr.append(name);tr.insertCell().append(spark(values));
   if(!extra&&(wb?[11,32,69,96]:[9,27,28,29,43]).includes(i))tr.className='wk-dark';
   else if(wb&&i>=18&&i<=31)name.className='wk-yellow';
   else if(extra)tr.className='wk-extra';
   const pct=wb?i===70||i>=75&&i<=90:i>=34&&i<=40,qty=(wb?[14,15,16,17]:[12,13]).includes(i);
   values.forEach((v,j)=>{
    const td=tr.insertCell(),a=ps[j].days[0]+i,c=report.cells[a];
    if(!extra&&!chosen&&!mode&&c){td.textContent=c.text||'—';td.onclick=()=>helpers.explain(a,c);td.tabIndex=0;td.onkeydown=e=>{if(e.key==='Enter')td.click()}}
    else td.textContent=num(v)?(pct?v*100:v).toLocaleString('ru',{maximumFractionDigits:pct?2:qty?0:2})+(pct?'%':qty?'':' ₽'):'—';
    if(v<0)td.className='wk-minus';
   });
  }
  for(let i=start;i<=end;i++){
   const label=report.cells['A'+i]?.text;
   if(!label||groups.some((g,j)=>closed.has(j)&&i>g.start&&i<=g.end))continue;
   row(i,label,data.map(x=>x[i]));
  }
  if(valid){
   const general=rows.filter(r=>!article(r,true));
   const common=ps.map(p=>wb?p.days.reduce((s,c)=>s+(report.cells[c+'33']?.v??0),0):sum(general.filter(r=>r.date>=p.start&&r.date<=p.end).map(r=>({value:['logistics','services','ads','fbo','acquiring','other'].reduce((s,k)=>s+(r[k]??0),0)})),'value'));
   row(0,(wb?'Общие операционные расходы':'Услуги без артикула')+' · '+(chosen?'отдельно':'уже в итоге'),common,true);
  }
  wrap.append(table);wrap.scrollLeft=keep?scroll:wrap.scrollWidth;wrap.scrollTop=keep?top:0;
 }
 draw();
}
