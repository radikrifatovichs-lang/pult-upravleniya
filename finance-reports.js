'use strict';
window.PultFinanceReports=(()=>{
 const model=import('./finance-reports-model.mjs');let market='wb',api,state=null,catalog=[],id='dashboard',epoch=0,visible=false,loading=false,collapsed=new Set(),search='',limit=100,version=null,pending=null,orderPeriod='today';
 const pendingKey='pult:finance-reports:pending:v1',root=()=>document.getElementById('finance-reports-panel');
 const origins={rnp_formula:'Расчёт РНП по исходным строкам с выбранным фильтром',site_formula:'Рассчитано на сайте',owner_site:'Ввод владельца',finance_api:'Начисления WB API',site_history_formula:'Расчёт по перенесённой истории',api_missing:'Источник ещё не подтвердил данные',initial_table_import:'Контрольный срез таблицы',daily_table_fallback:'Google Таблица · исходное значение',table_input:'Вводные из «Платное хранение»'};
 const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const when=v=>v?new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Yekaterinburg'}).format(new Date(v)):'нет данных';
 const button=(label,fn)=>{const b=node('button',label);b.type='button';b.className='button button-outline';b.onclick=fn;return b;};
 function saveGroups(){try{localStorage.setItem('pult:finance:groups:'+id,JSON.stringify([...collapsed].map(i=>{const g=state.report.groups[i];return g.start+':'+g.end+':'+g.depth;})));}catch{}}
 const message=text=>{const p=document.getElementById('finance-reports-status');if(p)p.textContent=text;};
 function display(c){if(!c)return '';if(state?.mode==='google_table_mirror'&&c.origin!=='rnp_formula'&&typeof c.text==='string')return c.text;if(c.error)return c.text||'нет данных';if(c.text&&c.origin!=='site_formula'&&c.origin!=='owner_site')return c.text;if(c.v==null)return '';if(typeof c.v==='boolean')return c.v?'Да':'Нет';if(typeof c.v==='number'){if(c.format==='DATE'||c.format==='DATE_TIME'){return new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC'}).format(new Date(Date.UTC(1899,11,30)+c.v*86400000));}if(c.format==='PERCENT')return new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2,style:'percent'}).format(c.v);return new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(c.v);}return c.v;}
 async function checkReport(valid){
  if(!visible||loading||pending||version||!api.hasSession())return false;
  const seq=epoch;
  const {reports}=await api.request(undefined,'');
  if(!visible||!valid()||seq!==epoch||!api.hasSession()||!window.PultTraffic.idle())return false;
  const latest=reports?.find(r=>r.id===id);
  if(!latest)return false;
  const hash=latest.comparison?.source_sha256;
  if(state?.report.id===id&&hash&&hash===state.comparison?.source_sha256&&latest.revision===state.revision)return true;
  return refresh(id,null,valid);
 }
 function assertMirror(result,id){
  if(result?.mode!=='google_table_mirror')return;
  const report=result.report;
  if(report?.id!==id||report.book!==(id.startsWith('ozon_')?'Ozon2027':'WB2027'))throw Error('awaiting_new_mirror');
 }
 async function refresh(next=id,revision=null,background=null){
  if(!api?.hasSession()){state=null;render();return;}const generation=++epoch;loading=true;id=next;version=revision;if(!background)render();
  try{const m=await model;catalog=market==='ozon'?m.OZON_REPORTS:m.REPORTS;const result=await api.request(undefined,'?report='+id+(revision?'&revision='+revision:''));if(generation!==epoch||!api.hasSession())return;assertMirror(result,id);if(['daily','ozon_daily'].includes(result.report.id)&&result.report.rnp_inputs_gzip&&window.PultRNP)result.report=await window.PultRNP.decode(result.report);if(generation!==epoch||!api.hasSession())return;if(['weekly','ozon_weekly'].includes(result.report.id)&&result.mode==='google_table_mirror'){
    result.weekly=await import('./weekly.mjs');
    try{
     const detail=await api.request(undefined,'?report='+(market==='ozon'?'ozon_daily':'daily'));
     assertMirror(detail,market==='ozon'?'ozon_daily':'daily');result.weeklyInputs=(await window.PultRNP.decode(detail.report)).rnp_inputs;
    }catch{result.weeklyInputs=null;}
    if(generation!==epoch||!api.hasSession())return;
   }
   if(['dashboard','ozon_dashboard'].includes(id)&&result.mode==='google_table_mirror'){
    const weeklyId=market==='ozon'?'ozon_weekly':'weekly';
    try{
     result.overview=await import('./dashboard.mjs');
     if(generation!==epoch||!api.hasSession())return;
     const weekly=await api.request(undefined,'?report='+weeklyId);
     assertMirror(weekly,weeklyId);if(weekly.mode==='google_table_mirror'&&weekly.report.id===weeklyId)result.series=weekly.report;
    }catch(e){if(e.status===401)throw e;}
    if(generation!==epoch||!api.hasSession())return;
   }
   if(background){
    loading=false;
    if(generation!==epoch||!visible||!background()||!api.hasSession()||!window.PultTraffic.idle()||pending)return false;
    if(result.report.id!==id)return false;
    result.raw=state?.raw;
    window.PultTraffic.stable(()=>{state=result;render();});
    return true;
   }
   state=result;let saved;try{saved=JSON.parse(localStorage.getItem('pult:finance:groups:'+id));}catch{}collapsed=new Set(result.report.groups.map((g,i)=>(Array.isArray(saved)?saved.includes(g.start+':'+g.end+':'+g.depth):g.collapsed)?i:null).filter(i=>i!==null));limit=100;loading=false;await reconcilePending(generation);if(generation===epoch)render();}
  catch(e){if(generation!==epoch)return;loading=false;if(background)return false;render();message('Не удалось прочитать отчёт. '+(e.status===401?'Войдите в аккаунт.':'Обновите раздел. Последний полученный отчёт сохранён на экране.'));}
 }
 async function reconcilePending(generation){
  if(!pending)return;const r=await api.request(undefined,'?request_id='+pending.request_id);if(generation!==epoch)return;
  if(r.receipt){pending=null;localStorage.removeItem(pendingKey);} // Absence is UNKNOWN, not permission to replay.
 }
 function explain(address,c){
  const d=node('dialog');d.className='wb-param-dialog finance-report-dialog';d.append(node('h2',state.report.title+' · '+address));
  d.append(node('p','Значение: '+display(c)),node('p',(origins[c.origin]??'Контрольный срез таблицы')+' · '+when(c.origin==='finance_api'?state.facts_observed_at:state.report.observed_at)));
  if(c.error)d.append(node('p','Источник не подтвердил значение: '+c.error+'. Ноль не подставлен.'));
  if(c.calculation||c.formula){const details=node('details');details.append(node('summary','Формула'));const pre=node('pre',c.calculation??c.formula);details.append(pre);d.append(details);}
  d.append(button('Закрыть',()=>d.close()));d.onclose=()=>d.remove();document.body.append(d);d.showModal();
 }
 async function edit(address,c){
  if(pending){message('Предыдущее сохранение ещё не подтверждено. Нажмите «Обновить отчёт»: повторная запись заблокирована.');return;}
  const m=await model;if(state?.readonly||!m.editableSupplierCell(state.report,address)||version)return;
  const generation=epoch,d=node('dialog');d.className='wb-param-dialog finance-report-dialog';const form=node('form'),label=node('label','Значение'),input=node('input');
  const date=c?.format==='DATE'||c?.format==='DATE_TIME',numeric=typeof c?.v==='number'||/^(?:F|N|O|P|Q|R|U|V|W|X|Y|Z)\d+$/.test(address);input.type=date?'date':'text';if(numeric&&!date)input.inputMode='decimal';input.value=date&&typeof c?.v==='number'?new Date(Date.UTC(1899,11,30)+c.v*86400000).toISOString().slice(0,10):c?.v??'';input.maxLength=2000;label.append(input);
  const status=node('p');status.setAttribute('role','status');const save=node('button','Сохранить');save.type='submit';save.className='button';
  form.append(node('h2','СС RANAN KGS · '+address),label);
  if(numeric&&!date){
   const sign=button('Сменить знак ±',()=>{if(pending||generation!==epoch)return;const v=input.value.trim();input.value=v.startsWith('-')?v.slice(1):'-'+v;syncSign();input.focus();});
   const syncSign=()=>sign.setAttribute('aria-pressed',String(input.value.trim().startsWith('-')));
   input.oninput=syncSign;syncSign();form.append(sign);
  }
  form.append(node('p','Изменится только запись на сайте. Исходная Google Таблица не изменяется.'),status,save,button('Отмена',()=>d.close()));d.append(form);d.onclose=()=>d.remove();document.body.append(d);d.showModal();
  form.onsubmit=async event=>{event.preventDefault();if(pending||generation!==epoch)return;const raw=input.value.trim().replace(',','.');
   if(numeric&&!date&&input.value!==''&&(!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)||!(Math.abs(Number(raw))<=1e12))){status.textContent='Нужно число с запятой или точкой в пределах ±1 трлн.';input.focus();return;}
   const value=date&&input.value?Math.round((Date.parse(input.value)-Date.UTC(1899,11,30))/86400000):numeric&&input.value!==''?Number(raw):input.value;if(typeof value==='number'&&!Number.isFinite(value))return;
   const intent={operation:'supplier_edit',address,value,expected_revision:state.revision,request_id:crypto.randomUUID()};pending={request_id:intent.request_id};localStorage.setItem(pendingKey,JSON.stringify(pending));save.disabled=true;
   try{const result=await api.request(intent);if(generation!==epoch)return;if(!result.ok)throw Error('not_confirmed');const receipt=await api.request(undefined,'?request_id='+intent.request_id);if(!receipt.receipt||receipt.receipt.revision!==result.revision)throw Error('not_verified');pending=null;localStorage.removeItem(pendingKey);d.close();void refresh(id);}
   catch(e){if(generation!==epoch)return;if(e.status===400||e.status===409){pending=null;localStorage.removeItem(pendingKey);status.textContent='Данные изменились или ввод не принят. Закройте форму и обновите отчёт.';}else status.textContent='Результат сохранения неизвестен. Повтор заблокирован; обновите отчёт для сверки квитанции.';}
  };
 }
 function addOrder(){
  if(state?.readonly)return;
  if(pending||version){message('Сначала проверьте предыдущее сохранение или вернитесь к текущей версии.');return;}
  const generation=epoch,d=node('dialog');d.className='wb-param-dialog finance-report-dialog';const form=node('form'),fields={};form.append(node('h2','Новый заказ · СС RANAN KGS'));
  for(const [key,title,type] of [['article','Артикул','text'],['supplier','Поставщик (необязательно)','text'],['quantity','Количество, шт.','number'],['unit_kgs','Цена за штуку, сом','number']]){const label=node('label',title),input=node('input');input.name=key;input.type=type;input.required=key!=='supplier';if(key==='quantity'){input.inputMode='numeric';input.min='1';input.max='1000000';input.step='1';}if(key==='unit_kgs'){input.type='text';input.inputMode='decimal';}input.maxLength=key==='supplier'?500:200;fields[key]=input;label.append(input);form.append(label);}
  const status=node('p');status.setAttribute('role','status');const save=node('button','Добавить заказ');save.type='submit';save.className='button';form.append(node('p','Это запись для расчёта. Заказ поставщику и платежи не отправляются. Фактическую себестоимость можно подтвердить после ввода платежей и расходов.'),status,save,button('Отмена',()=>d.close()));d.append(form);document.body.append(d);d.onclose=()=>d.remove();d.showModal();
  form.onsubmit=async e=>{e.preventDefault();if(pending||generation!==epoch)return;const raw=fields.unit_kgs.value.trim().replace(',','.');
   const price=node('input');price.type='number';price.required=true;price.min='0';price.max='1000000000';price.step='.01';price.value=raw;
   if(!price.validity.valid){status.textContent='Цена от 0 до 1 млрд сом. После запятой или точки — до двух цифр.';fields.unit_kgs.focus();return;}
   const entry={article:fields.article.value.trim(),supplier:fields.supplier.value.trim(),quantity:Number(fields.quantity.value),unit_kgs:Number(raw)},intent={operation:'supplier_add',entry,expected_revision:state.revision,request_id:crypto.randomUUID()};pending={request_id:intent.request_id};localStorage.setItem(pendingKey,JSON.stringify(pending));save.disabled=true;
   try{const result=await api.request(intent);if(generation!==epoch)return;if(!result.ok)throw Error('not_saved');const receipt=await api.request(undefined,'?request_id='+intent.request_id);if(receipt.receipt?.revision!==result.revision)throw Error('not_verified');pending=null;localStorage.removeItem(pendingKey);search=entry.article;d.close();void refresh(id);}
   catch(error){if(generation!==epoch)return;if([400,409].includes(error.status)){pending=null;localStorage.removeItem(pendingKey);status.textContent='Запись не принята или версия изменилась. Обновите отчёт.';}else status.textContent='Результат неизвестен. Повтор заблокирован до проверки квитанции.';}
  };
 }
 function render(){
  const r=root();if(!r)return;r.replaceChildren();r.className='finance-reports';
  const h=node('div');h.className='finance-reports-heading';h.append(node('h1','Финансы '+(market==='ozon'?'Ozon':'WB')),button('Обновить отчёт',()=>refresh()));r.append(h);
  if(!api?.hasSession()){r.append(node('p','Войдите в аккаунт, чтобы открыть финансовые отчёты.'));return;}
  const tabs=node('nav');tabs.className='finance-report-tabs';tabs.setAttribute('aria-label','Финансовые отчёты');
  for(const [key,title] of catalog){const b=button(title,()=>{search='';void refresh(key);});b.setAttribute('aria-pressed',String(id===key));tabs.append(b);}r.append(tabs);
  const p=node('p',loading?'Загружаем отчёт…':'');p.id='finance-reports-status';p.setAttribute('role','status');r.append(p);if(!state||state.report.id!==id)return;
  const report=state.report,mirrored=state.mode==='google_table_mirror';if(state.weekly){
   try{state.weekly.renderWeekly(r,report,state.weeklyInputs,{collapsed,saveGroups,explain});return;}
   catch{r.querySelector('.wk')?.remove();message('Не удалось собрать динамику. Показана исходная таблица.');}
  }
  if(state.overview){
   const toggle=()=>{state.raw=!state.raw;search='';render();};
   if(!state.raw){
    try{r.append(state.overview.build(state,{node,when,button,toggle}));return;}
    catch{message('Обзор недоступен. Показана исходная таблица.');}
   }else r.append(button('Вернуться к обзору',toggle));
  }
  r.append(node('h2',report.title));
  if(!mirrored&&['orders','dashboard'].includes(id)){
   const data=window.PultOrders?.summary('wb',orderPeriod),box=node('section');box.className='finance-native';box.append(node('h3','Заказы WB из API'));const periods=node('div');periods.className='finance-report-tools';for(const [value,label] of [['today','Сегодня'],['1','Вчера'],['7','7 дней'],['30','30 дней']]){const b=button(label,()=>{orderPeriod=value;render();});b.setAttribute('aria-pressed',String(orderPeriod===value));periods.append(b);}box.append(periods,node('p',data?.note??'Заказы ещё не получены.'));
   if(data?.selection){box.append(node('p',data.range.start+' — '+data.range.end+' · Екатеринбург'),node('strong','Всего: '+data.selection.quantity+' шт. · сумма '+(data.selection.amount_minor===null?'нет данных':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(data.selection.amount_minor/100)+' ₽')),button('По артикулам, рекламе и ДРР',()=>window.PultOrders.open('wb',orderPeriod)));}
   r.append(box);
  }
  if(!mirrored&&state.native_finance?.length&&['dashboard','daily','weekly','pnl','articles'].includes(id)){
   const last=state.native_finance.at(-1),box=node('section');box.className='finance-native';box.append(node('h3','Дневной финансовый расчёт WB · '+last.date),node('p','По отчётным датам WB, Москва. Начисления и история операций — отдельно от прогноза прибыли по заказам.'));
   const values=node('dl');values.className='finance-native-values';for(const [label,value] of [['Продажи, шт.',last.sales],['Возвраты, шт.',last.returns],['Себестоимость, ₽',last.fields.cost===null?null:last.fields.cost/100],['Чистая прибыль, ₽',last.fields.net===null?null:last.fields.net/100]]){const pair=node('div');pair.append(node('dt',label),node('dd',value===null?'нет данных':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value)));values.append(pair);}box.append(values);
   if(last.gaps.length)box.append(node('p',last.gaps.join('; ')));
   const detail=node('details');detail.append(node('summary','Расходы и данные по дням'));const table=node('table');table.className='finance-native-table';const head=table.createTHead().insertRow();for(const x of ['Дата','Продажи','Возвраты','Реклама, ₽','Операционные расходы, ₽','Прибыль, ₽'])head.append(node('th',x));const body=table.createTBody();for(const d of [...state.native_finance].reverse()){const tr=body.insertRow();for(const x of [d.date,d.sales,d.returns,...['ads','operations','net'].map(k=>d.fields[k]===null?'нет данных':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(d.fields[k]/100))])tr.insertCell().textContent=x;}const scroll=node('div');scroll.className='finance-report-scroll';scroll.append(table);detail.append(scroll);box.append(detail,node('small',last.source+' · получено '+when(state.facts_observed_at)));r.append(box);
  }
  for(const note of report.notices??[])r.append(node('p',note));
  const info=node('p',mirrored?'Копия Google-таблицы «'+report.book+'», вкладка «'+report.title+'». Значения и формулы перенесены из таблицы.':'Перенесённый отчёт');info.className='finance-report-source';r.append(info,node('p','Данные получены '+when(report.observed_at)));
  const comparison=state.comparison,check=node('details');check.append(node('summary',mirrored?'Обновление из Google-таблицы · ежедневно с 09:00 Екатеринбурга':'Ежедневная сверка с таблицей'));
  if(comparison?.mode==='google_table_mirror')check.append(node('p','Снимок от '+when(comparison.source_observed_at)+' · '+(comparison.mirror_cells??Object.keys(report.cells).length)+' ячеек. Независимая сверка проводится отдельно.'));
  else check.append(node('p','Первоначальная копия. Подтверждение обновления появится после следующего чтения источника.'));r.append(check);
  if(['daily','ozon_daily'].includes(id)&&window.PultRNP){const box=node('div');r.append(box);window.PultRNP.render(box,state,{display,explain,collapsed,saveGroups});return;}
  const tools=node('div');tools.className='finance-report-tools';const find=node('input');find.type='search';find.placeholder='Найти строку, артикул или статью';find.setAttribute('aria-label','Поиск в отчёте');find.value=search;let timer;find.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{search=find.value;limit=100;void drawTable(report);},180);};
  if(mirrored&&!id.endsWith('dashboard')&&!id.endsWith('weekly'))tools.append(button(state.cellsMode?'К отчёту':'Все ячейки',()=>{state.cellsMode=!state.cellsMode;render();}));
  if(mirrored&&id==='supplier'&&!state.cellsMode)tools.prepend(find);
  else if(mirrored&&!state.cellsMode&&['orders','ozon_orders','ozon_operations','articles','ozon_articles'].includes(id))tools.prepend(find);
  else tools.append(find,button('Раскрыть группы',()=>{collapsed.clear();saveGroups();void drawTable(report);}),button('Свернуть группы',()=>{collapsed=new Set(report.groups.map((_,i)=>i));saveGroups();void drawTable(report);}));r.append(tools);
  if(!mirrored&&id==='supplier'&&!version)tools.append(button('Добавить заказ',addOrder));
  if(pending)r.append(node('p','Есть сохранение с неизвестным исходом. Новые записи заблокированы до проверки квитанции.'));
  if(!mirrored&&id==='supplier'&&state.history?.length){if(version)r.append(button('К текущей версии',()=>refresh(id)));const history=node('details');history.append(node('summary','История изменений'));for(const h of state.history)history.append(button('Версия '+h.revision+' · '+when(h.changed_at),()=>refresh(id,h.revision)));r.append(history);}
  const box=node('div');box.id='finance-report-grid';r.append(box);void drawTable(report);
 }
 function supplierView(holder,report,m){
  const read=(c,i)=>String(display(report.cells[c+i])).trim();
  if(!/артикул/i.test(read('B',2))||!/итого/i.test(read('AA',2))||!/руб/i.test(read('T',2)))return false;
  const wrap=node('div');wrap.className='finance-report-scroll lots';wrap.tabIndex=0;
  const table=node('table');table.className='finance-report-table business-grid';
  const head=table.createTHead().insertRow();
  for(const h of ['Партия и товары','Количество, шт.','Себестоимость · ₽/шт.','Платежи, ₽','Отгрузка и документы']){
   const th=node('th',h);th.scope='col';head.append(th);
  }
  const body=table.createTBody(),query=search.trim().toLowerCase(),starts=[];
  for(let i=3;i<=report.rows;i++){
   if((read('Z',i)&&read('Z',i)!=='-')||(read('F',i)&&read('A',i))||(read('B',i)&&!read('B',i).includes('%')&&read('C',i)&&!read('A',i))){
    const last=starts.at(-1);
    if(last&&last.end===i-1&&!read('Z',last.end)&&!read('A',i)&&!read('B',i))last.end=i;
    else starts.push({start:i,end:i});
   }
  }
  if(!starts.length)return false;
  let count=0;
  const dataCols=Array.from({length:report.cols},(_,i)=>m.column(i+1));
  for(let j=starts.length-1;j>=0;j--){
   const {start,end}=starts[j],stop=starts[j+1]?.start??report.rows+1,all=[];
   for(let i=start;i<stop;i++)for(const c of dataCols){
    const value=read(c,i);
    if(value&&!(i>end&&['S','T','AA'].includes(c)&&/^(0|[-—])$/.test(value)))all.push({c,i,value});
   }
   if(query&&!all.some(x=>x.value.toLowerCase().includes(query)))continue;
   count++;
   const tr=body.insertRow();tr.dataset.row=start;
   const items=tr.insertCell(),status=node('div');status.className='lot-status';
   items.append(node('small','Партия · стр. '+start+(read('AC',end)?'  /  '+read('AC',end):'')));
   const article=read('B',start);
   if(article&&!article.includes('%'))items.append(node('strong',article));
   const unique=new Set();
   for(const {c,i,value} of all){
    if(!'ABCDE'.includes(c)||/^(инн|индивидуальн)/i.test(value))continue;
    const flag=/^(отгру|деклар|фтс|ндс|заявлен)/i.test(value);
    if(flag){
     for(const part of value.split(/[,;]?\s+(?=НДС\b|НДС\s|ФТС\s)/i)){
      if(unique.has(part))continue;unique.add(part);
      const badge=node('span',part.replace(/Декларарирования/i,'Декларирования'));
      badge.className=/не\s*оплачен/i.test(part)?'bad':/\?|не отгруж/i.test(part)?'warn':/^(отгруж|отгруз|ндс оплачен)/i.test(part)?'good':'neutral';
      status.append(badge);
     }
    }else if(i<=end&&'CDE'.includes(c)&&value!=='-'&&(!article||article.includes('%'))){
     const lines=value.split(/\n+/),total=value.match(/(?:всего|общ)\s*[:\-]?\s*(\d+)\s*(?:шт)?/i);
     const spec=node('details'),title=node('summary',lines[0].trim()+(total&&lines.length>1?' · '+total[1]+' шт.':''));
     spec.append(title,node('div',lines.length>1?lines.slice(1).join('\n'):value));items.append(spec);
    }
   }
   const detail=node('details');detail.className='lot-full';detail.append(node('summary','Размеры и расчёт'));
   for(const {c,i,value} of all){
    const b=button((i<=end&&read(c,2)||'Подробности')+' · '+c+i+'\n'+value,()=>explain(c+i,report.cells[c+i]));detail.append(b);
   }
   items.append(detail);
   for(const c of ['Z','AA','T']){
    const cell=tr.insertCell(),v=read(c,end);
    cell.className='is-number';cell.dataset.metric={Z:'Штук',AA:'₽ за штуку',T:'Платежи, ₽'}[c];
    if(v&&!/^[-—]$/.test(v)){
     const b=button(v.replace(/^(\d+)(?=,|$)/,x=>x.replace(/\B(?=(\d{3})+(?!\d))/g,' ')),()=>explain(c+end,report.cells[c+end]));
     cell.append(b);
    }else cell.textContent='Нет данных';
   }
   tr.insertCell().append(status.childNodes.length?status:node('span','Нет отметок'));
  }
  wrap.append(table);holder.append(node('p','Партий в списке · '+count+'  /  Сначала последние записи'),wrap);return true;
 }
 function layout(report,m){
  const type=report.id.replace(/^ozon_/,''),oz=report.id.startsWith('ozon_');
  const at=(c,r)=>String(display(report.cells[m.cellKey(r,c)])).trim().replace(/\s+/g,' ');
  const cols=[],add=(c,label)=>{if(c<=report.cols&&label&&!cols.some(x=>x.c===c))cols.push({c,label})};
  let first=1;
  if(type==='articles'){
   first=25;add(oz?10:6,'Артикул поставщика');
   for(let c=oz?6:2;c<=report.cols;c++){
    const parent=report.merges?.find(g=>g.startRowIndex===22&&g.startColumnIndex<c&&g.endColumnIndex>=c);
    const a=at(parent?parent.startColumnIndex+1:c,23),b=at(c,24);
    if(a||b)add(c,[a,b].filter(Boolean).join(' · '));
   }
  }else if(type==='orders'){
   first=20;add(3,at(3,18));add(2,at(2,19));add(4,at(4,18));
   if(!oz){add(5,at(5,18));add(6,at(6,18));add(7,at(7,17));}
   for(let c=oz?7:9;c<=report.cols;c++)add(c,at(c,18));
  }else if(type==='pnl'){
   first=5;add(2,'Показатель · '+at(2,2));
   for(let c=3;c<=27;c+=2)if(at(c,2)){add(c,at(c,2));add(c+1,at(c,2)+' · %');}
  }else if(type==='operations'){
   first=2;for(let c=1;c<=report.cols;c++)add(c,at(c,1));
  }
  return {cols,first,type};
 }
 async function drawTable(report){
  const generation=epoch,m=await model;if(generation!==epoch)return;const holder=document.getElementById('finance-report-grid');if(!holder)return;holder.replaceChildren();
  const wrap=node('div');wrap.className='finance-report-scroll';wrap.tabIndex=0;wrap.setAttribute('aria-label',report.title+' — таблица с горизонтальной прокруткой');const table=node('table');table.className='finance-report-table';
  const business=state.mode==='google_table_mirror'&&!state.cellsMode;
  if(business&&id==='supplier'&&supplierView(holder,report,m))return;
  const view=layout(report,m),compact=business&&view.cols.length>0;
  if(compact)table.classList.add('business-grid');
  const thead=table.createTHead(),head=thead.insertRow();if(!compact)head.append(node('th','Строка'));const columns=[];
  const label={pnl:2,weekly:1,daily:4,articles:11,orders:3,supplier:2,dashboard:3}[report.id]??1;
  if(compact)columns.push(...view.cols.map(x=>x.c));
  else {
   const used=new Set(Object.keys(report.cells).map(a=>a.replace(/\d+$/,'')));
   for(let c=1;c<=report.cols;c++)if(used.has(m.column(c)))columns.push(c);
  }
  let filtered=columns;if(state.mode==='google_table_mirror'){}else if(report.id==='pnl')filtered=columns.filter(c=>c===label||typeof report.cells[m.column(c)+'3']?.v==='number');else if(report.id==='weekly')filtered=columns.filter(c=>c===label||(c>=5&&c<=21));else if(report.id==='daily')filtered=columns.filter(c=>c===label||typeof report.cells[m.column(c)+'25']?.v==='number');else if(report.id==='articles')filtered=columns.filter(c=>c>=10);else if(report.id==='orders')filtered=columns.filter(c=>c>=2);if(state.mode!=='google_table_mirror')columns.splice(0,columns.length,label,...filtered.filter(c=>c!==label));
  for(const c of columns){let title=m.column(c);if(state.mode==='google_table_mirror'){}else if(c===label)title=report.id==='supplier'||report.id==='articles'||report.id==='orders'?'Артикул':'Показатель';else if(report.id==='supplier')title=display(report.cells[m.column(c)+'2'])||title;else if(report.id==='pnl')title=display(report.cells[m.column(c)+'2'])||title;else if(report.id==='daily')title=display(report.cells[m.column(c)+'25'])||title;else if(report.id==='weekly')title=display(report.cells[m.column(c)+'9'])||title;else if(report.id==='articles')title=display(report.cells[m.column(c)+'3'])||title;else if(report.id==='orders')title=display(report.cells[m.column(c)+'18'])||display(report.cells[m.column(c)+'19'])||title;const th=node('th',compact?view.cols.find(x=>x.c===c).label:title);th.scope='col';head.append(th);}const body=table.createTBody();
  const query=search.trim().toLowerCase();
  const matches=new Set();
  if(query)for(const [key,cell] of Object.entries(report.cells))if(String(display(cell)).toLowerCase().includes(query))matches.add(Number(key.match(/\d+$/)[0]));
  const rows=m.visibleRows(report,query||compact&&view.type!=='pnl'?new Set():collapsed,'').filter(row=>!query||matches.has(row)).filter(row=>{
   if(!compact)return report.id!=='supplier'||columns.some(c=>!['S','T','AA'].includes(m.column(c))&&String(display(report.cells[m.cellKey(row,c)])).trim());
   if(row<view.first)return false;
   if(view.type==='articles'&&row===25)return true;
   return !!String(display(report.cells[m.cellKey(row,columns[0])])).trim()||view.type==='operations'&&columns.some(c=>display(report.cells[m.cellKey(row,c)]))||['articles','orders'].includes(view.type)&&!!display(report.cells[(view.type==='orders'?'B':market==='ozon'?'H':'D')+row]);
  }).filter(row=>columns.some(col=>report.cells[m.cellKey(row,col)])||report.groups.some(g=>g.start===row));
  const displayedRows=state.mode==='google_table_mirror'?rows:rows.filter(row=>report.id==='articles'?row>=4&&Boolean(report.cells['K'+row]?.v):report.id==='orders'?row<20||Boolean(report.cells['B'+row]?.v):report.id==='supplier'?report.groups.some(g=>g.start===row)||columns.some(c=>!['S','T','AA'].includes(m.column(c))&&Boolean(report.cells[m.cellKey(row,c)]?.v)):true);
  for(const row of displayedRows.slice(0,limit)){
   const tr=body.insertRow(),number=node('th',String(row));tr.dataset.row=String(row);number.scope='row';if(!compact)tr.append(number);
   for(const col of columns){const a=m.cellKey(row,col),c=report.cells[a],td=tr.insertCell();td.dataset.cell=a;if(col===columns[0])td.classList.add('finance-report-label');if(c?.bold)td.classList.add('is-summary');if(c?.error)td.classList.add('is-missing');if(typeof c?.v==='number')td.classList.add('is-number');
    for(const [index,g] of report.groups.entries())if(g.start===row&&col===columns[0]&&(!compact||view.type==='pnl')){const b=button((collapsed.has(index)?'＋':'−')+' Группа '+g.depth,e=>{e.stopPropagation();collapsed.has(index)?collapsed.delete(index):collapsed.add(index);saveGroups();void drawTable(report);});b.className='finance-group-toggle';b.setAttribute('aria-expanded',String(!collapsed.has(index)));b.title='Строки '+(g.start+1)+'–'+g.end;td.append(b);}
    const value=node('span',compact&&view.type==='articles'&&row===25&&col===columns[0]&&!display(c)?'Итого':display(c));td.append(value);
    if(c){td.tabIndex=0;td.onclick=()=>explain(a,c);td.onkeydown=e=>{if(e.key==='Enter')explain(a,c);};td.title=(c.error?'Источник: '+c.error:origins[c.origin]??'Контрольный срез таблицы')+' · '+a;}
    if(!state.readonly&&m.editableSupplierCell(report,a)&&!version){const b=button('Изменить',e=>{void edit(a,c);});b.className='finance-cell-edit';b.onclick=e=>{e.stopPropagation();void edit(a,c);};td.append(b);}
   }
  }wrap.append(table);holder.append(wrap,node('p','Показано '+Math.min(limit,displayedRows.length)+' из '+displayedRows.length+' строк. «Нет данных» означает неподтверждённое значение.'));
  if(displayedRows.length>limit)holder.append(button('Показать ещё 100 строк',()=>{limit+=100;void drawTable(report);}));
 }
 return {readOzonOperations(){if(!api?.hasSession())throw Error('sign_in_required');return api.request(undefined,'?report=ozon_operations');},readOzonReserve(){if(!api?.hasSession())throw Error('sign_in_required');return api.request(undefined,'?reserve=ozon_sheet_v21');},show(value,nextMarket=market){if(nextMarket!==market){market=nextMarket;epoch++;state=null;search='';id=market==='ozon'?'ozon_dashboard':'dashboard';model.then(m=>{catalog=market==='ozon'?m.OZON_REPORTS:m.REPORTS;if(visible)render();});}visible=value;if(value){render();void refresh();}},refresh,mount(options){api=options;window.PultTraffic.subscribe((v,quiet)=>{if(quiet&&visible&&v.name==='financials')window.PultTraffic.live('report',checkReport);});try{pending=JSON.parse(localStorage.getItem(pendingKey));}catch{pending=null;}model.then(m=>{catalog=market==='ozon'?m.OZON_REPORTS:m.REPORTS;if(visible)render();});window.addEventListener('pult-orders',()=>{if(visible&&['orders','dashboard'].includes(id))render();});window.addEventListener('pult-session',()=>{epoch++;loading=false;state=null;document.querySelectorAll('.finance-report-dialog').forEach(x=>x.remove());if(visible){render();if(api.hasSession())void refresh();}});render();}};
})();
