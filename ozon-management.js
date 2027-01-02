'use strict';
window.PultOzonActions=(()=>{
 const model=import('./ozon-actions-model.mjs'),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(text,fn,cls='button button-outline')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;};
 const rub=x=>x===null?'—':new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(Number(x)/1000000);
 let api,snapshot,commands=[],contract,dialog,version=0,busy=false;
 model.then(m=>{contract=m;window.dispatchEvent(new Event('pult-ozon-contract'));},()=>{contract=null;window.dispatchEvent(new Event('pult-ozon-contract'));});
 function close(){version++;busy=false;if(dialog?.open)dialog.close();dialog?.replaceChildren();}
 function blocked(c){
  if(!navigator.onLine)return 'Нет сети. Подключитесь к интернету.';
  if(!api?.canAct())return 'Проверяем доступ и статус кампании…';
  if(contract===null)return 'Не загрузилось управление. Перезагрузите страницу.';
  if(!contract)return 'Загружаем управление…';
  if(!contract.bidBlock)return 'Обновите страницу для загрузки новой версии управления.';
  const pending=commands.find(x=>String(x.campaign_id)===String(c.id)&&['queued','executing','needs_review'].includes(x.status));
  if(pending)return pending.status==='needs_review'?'Нужна сверка предыдущей команды. Повтор запрещён.':'Предыдущая команда ещё выполняется.';
  const age=Date.now()-Date.parse(c.management_observed_at??snapshot?.observed_at);
  if(age< -60000)return 'Проверьте дату и время устройства.';
  if(!Number.isFinite(age)||age>=1800000)return 'Статус устарел. Нажмите «Обновить» в разделе кампаний.';
  if(!contract.ozonEditable(c))return 'Управление недоступно для этого типа или статуса кампании.';
  return '';
 }
 function editable(c){return !blocked(c);}
 function base(title){if(!dialog){dialog=el('dialog',undefined,'ozon-action-dialog');dialog.setAttribute('aria-labelledby','ozon-action-title');document.body.append(dialog);dialog.addEventListener('cancel',e=>{e.preventDefault();close();});}dialog.replaceChildren();const h=el('h2',title),head=el('div',undefined,'campaign-dialog-header');h.id='ozon-action-title';head.append(h,button('Закрыть',close,'button button-quiet'));dialog.append(head);if(!dialog.open)dialog.showModal();dialog.scrollTop=0;return dialog;}
 function error(text){
  dialog?.querySelector('[role=alert]')?.remove();
  const msg=el('p',text,'form-error');msg.setAttribute('role','alert');dialog?.append(msg);msg.scrollIntoView({block:'nearest'});
 }
 function description(c,a){if(a.kind==='ozon_bid')return c.title+' · ID '+c.id+' · '+(c.products.find(p=>p.sku===a.sku)?.article||'Товар')+' · SKU '+a.sku+' · Средняя стоимость клика · '+rub(a.old)+' → '+rub(a.value)+' за клик. Минимум '+rub(a.minimum)+'. Бюджет сохраняется. Метод Ozon может перезаписать стоп-слова и фразы со ставками. Если они настроены, отмените изменение.';if(a.kind==='ozon_pause')return `${c.title} · Ozon ${c.id}. Приостановить показ рекламы сейчас. Бюджет и товары сохраняются.`;if(a.kind==='ozon_end')return `${c.title} · Ozon ${c.id}. Дата завершения: ${a.old_to_date||'не задана'} → ${a.to_date}. Кампания завершится в конце выбранного дня по Москве. Для немедленной остановки — «Приостановить».`;if(a.kind==='ozon_budget')return `${c.title} · Ozon ${c.id}. ${a.budget_type==='weekly'?'Недельный':'Дневной'} бюджет: ${rub(a.old)} → ${rub(a.value)}. Тип бюджета сохраняется.`;return `${c.title} · Ozon ${c.id}. Убрать из кампании ${a.skus.length} товаров:`;}
 async function preview(c,a){if(busy)return;if(!editable(c))return error(blocked(c));try{contract.validateOzonAction(c,a);}catch{return error(a.kind==='ozon_budget'?(a.value===c.budget_config?.[a.budget_type]?'Бюджет не изменился. Введите другую сумму.':'Проверьте сумму бюджета.'):a.kind==='ozon_remove_products'?'Выберите от 1 до 100 товаров для удаления.':a.kind==='ozon_end'?'Проверьте дату завершения.':a.kind==='ozon_bid'?'Проверьте ставку и обновите минимум Ozon.':'Обновите статус кампании.');}const ticket=version;busy=true;try{const {command}=await api.request({operation:'preview',campaign_id:c.id,action:a},()=>ticket===version);if(ticket!==version)return;if(!editable(c))return error(blocked(c)+' Повторите просмотр после проверки.');const d=base('Подтвердить изменение Ozon');d.append(el('p',description(c,command.action)));for(const p of command.action.products??[])d.append(el('p',(p.article||p.title)+' · SKU '+p.sku));if(command.action.removes_all)d.append(el('strong','Будут убраны все товары из этой кампании.','form-error'));d.append(el('p','Выполнение в ближайшем цикле сервера (каждые 5 минут). Результат появится в истории.','campaign-note'),button('Подтверждаю изменение',()=>confirm(command)),button('Закрыть без изменения',close));}catch(e){if(ticket===version)error(e.status===400&&a.kind==='ozon_bid'?'Ставка или минимум изменились. Обновите кампании.':e.status===409?'Данные изменились или устарели. Обновите кампании.':'Не удалось подготовить изменение. Ничего не подтверждено.');}finally{if(ticket===version)busy=false;}}
 async function confirm(c){if(busy)return;if(!api.canAct())return error('Для подтверждения требуется подключение и доступ к кампании.');if(!(Date.parse(c.expires_at)>Date.now()))return error('Срок подтверждения истёк. Изменение не отправлено.');const ticket=version;busy=true;try{await api.request({operation:'confirm',id:c.id,content_hash:c.content_hash},()=>ticket===version);if(ticket===version)close();await api.refresh();}catch(e){if(ticket===version)error(e.status===409?'Версия устарела или кампания ожидает сверки. Обновите данные.':'Ответ не получен. Проверьте историю: повторно команду не отправляем.');await api.refresh();}finally{if(ticket===version)busy=false;}}
 const strategies={MAX_CLICKS:'Автостратегия',TARGET_BIDS:'Средняя стоимость клика',TARGET_CIR:'Целевой расход'};
 function bidForm(c,d){
  const current=c.productAutopilotStrategy;
  const area=el('section',undefined,'campaign-action-form');
  d.append(area);
  area.append(el('h3','Стратегия и ставки'),el('strong','Сейчас · '+(strategies[current]||'Стратегия не подтверждена')));
  if(!strategies[current]||!c.products_complete||c.products_error||!c.products?.length||!c.products.every(p=>p.standard_cpc)){
   area.append(el('p','Уточните размещение, стратегию и состав кампании через «Обновить».','campaign-note'));return;
  }
  const label=el('label','Стратегия'),select=el('select'),panel=el('div',undefined,'campaign-action-form');
  for(const [code,title] of Object.entries(strategies))select.add(new Option(title,code));
  select.value=current;label.append(select);area.append(label,panel);
  function draw(){
   d.querySelector('[role=alert]')?.remove();
   panel.replaceChildren();
   const target=select.value;
   if(target!==current){
    panel.append(el('strong',strategies[current]+' → '+strategies[target]),
     el('p','Смена стратегии выполняется в Ozon. Откройте «Продвижение товаров» → «Оплата за клик», найдите кампанию '+c.id+' и проверьте доступные варианты. После сохранения нажмите «Обновить» в Пульте.','campaign-note'));
    const link=el('a','Открыть кабинет Ozon','button button-outline');
    link.href='https://seller.ozon.ru/app/advertisement/product/cpc';link.target='_blank';link.rel='noopener noreferrer';
    const copy=button('Скопировать ID кампании',async()=>{
     try{await navigator.clipboard.writeText(String(c.id));copy.textContent='ID скопирован';}
     catch{copy.textContent='ID для поиска · '+c.id;}
    });
    panel.append(copy,link);
    const verify=button('Сверить стратегию с Пультом',async()=>{
     const ticket=version;verify.disabled=true;
     try{
      const ok=await api.refresh();
      if(ticket!==version||target!==select.value)return;
      const fresh=snapshot?.campaigns?.find(x=>x.id===c.id);
      if(!ok||!fresh||!Number.isFinite(Date.parse(fresh.management_observed_at))||
         Date.parse(fresh.management_observed_at)<=Date.parse(c.management_observed_at)){
       error('Нового статуса пока нет. Закройте окно и нажмите «Обновить» в кампаниях.');return;
      }
      if(fresh.productAutopilotStrategy!==target){error('По данным Пульта выбранная стратегия пока не подтверждена.');return;}
      if(!editable(fresh)){error(blocked(fresh));return;}
      open(fresh);
     }catch{if(ticket===version)error('Не удалось сверить стратегию.');}
     finally{verify.disabled=false;}
    });
    panel.append(verify);
   }
   if(target!=='TARGET_BIDS')panel.append(el('small',target==='MAX_CLICKS'?'Ставку определяет Ozon.':'Ozon управляет ставками по целевой доле рекламных расходов.'));
   for(const p of c.products){
    const row=el('div',undefined,'campaign-action-form');
    row.style.cssText='padding:12px;background:#f5f6fa;border-radius:12px;min-width:0;overflow-wrap:anywhere;gap:8px';
    const reason=contract.bidBlock(c,p);
    row.append(el('strong',(p.article||p.title||'Товар')+' · SKU '+p.sku));
    const manual=current==='TARGET_BIDS';
    const known=contract.micro(p.bid)&&BigInt(p.bid)>0n;
    row.append(el('span','Текущая ставка · '+(manual?(known?rub(p.bid):'не получена'):'определяет Ozon')));
    const age=Date.now()-Date.parse(p.min_at);
    const fresh=contract.micro(p.min_bid)&&BigInt(p.min_bid)>0n&&age>=-60000&&age<1800000;
    row.append(el('strong','Минимум для «Средней стоимости клика» · '+(fresh?rub(p.min_bid)+' за клик':'не подтверждён')));
    if(fresh)row.append(el('small','Проверено '+new Date(p.min_at).toLocaleString('ru-RU',{timeZone:'Asia/Yekaterinburg'})+' ЕКБ'));
    panel.append(row);
    if(target!==current||target!=='TARGET_BIDS'||reason){
     if(!fresh||(manual&&reason))row.append(el('small',reason||'Обновите кампании.'));
     continue;
    }
    const form=el('form',undefined,'campaign-action-form'),label=el('label','Новая ставка, ₽ за клик'),input=el('input');
    input.inputMode='decimal';input.autocomplete='off';input.placeholder='От '+rub(p.min_bid);
    const note=el('small');note.setAttribute('aria-live','polite');
    const submit=el('button','Показать изменение ставки','button button-primary');submit.type='submit';
    function check(){
     let value;
     try{value=contract.rublesToMicro(input.value.trim());}catch{}
     const why=contract.bidBlock(c,p)||(!value?'Введите сумму в рублях с точностью до копейки.':
      BigInt(value)<BigInt(p.min_bid)?'Минимальная ставка — '+rub(p.min_bid)+'.':
      BigInt(value)===BigInt(p.bid)?'Ставка не изменилась.':'');
     submit.disabled=!!why;note.textContent=why||rub(p.bid)+' → '+rub(value);
     note.className=why&&input.value?'form-error':'campaign-note';
     return why?null:value;
    }
    input.addEventListener('input',check);check();
    form.addEventListener('submit',e=>{
     e.preventDefault();const value=check();
     if(value)void preview(c,{kind:'ozon_bid',sku:p.sku,old:p.bid,minimum:p.min_bid,value});
    });
    label.append(input);form.append(label,note,submit);row.append(form);
   }
  }
  select.addEventListener('change',draw);draw();
 }
 function open(c){if(!editable(c))return;close();const d=base('Управление кампанией Ozon');d.append(el('p',c.title+' · ID '+c.id));const kind=contract.ozonBudgetKind(c);
  bidForm(c,d);
  if(kind){const form=el('form',undefined,'campaign-action-form'),label=el('label',(kind==='weekly'?'Недельный':'Дневной')+' бюджет, ₽'),input=el('input');input.name='budget';input.type='text';input.inputMode='decimal';input.autocomplete='off';input.maxLength=14;input.required=true;input.value=String(Number(c.budget_config[kind])/1000000);label.append(input);const submit=el('button','Показать изменение бюджета','button button-primary');submit.type='submit';form.append(label,submit);form.addEventListener('submit',e=>{e.preventDefault();try{void preview(c,{kind:'ozon_budget',budget_type:kind,value:contract.rublesToMicro(input.value)});}catch{error('Введите положительную сумму с точностью до копейки.');}});d.append(form);}else d.append(el('p','Тип или размер бюджета не подтверждён. Изменение пока недоступно.','campaign-note'));
  const form=el('form',undefined,'ozon-product-form');form.append(el('h3','Убрать товары из кампании'));const search=el('input');search.type='search';search.setAttribute('aria-label','Поиск товаров кампании');search.placeholder='Артикул, название или SKU';form.append(search);const list=el('div',undefined,'ozon-product-list');
  for(const p of c.products??[]){const label=el('label'),input=el('input');input.type='checkbox';input.name='sku';input.value=p.sku;label.append(input,el('span',(p.article?p.article+' · ':'')+p.title+' · SKU '+p.sku));list.append(label);}form.append(list);
  search.addEventListener('input',()=>{const q=search.value.toLocaleLowerCase('ru');for(const row of list.children)row.hidden=!row.textContent.toLocaleLowerCase('ru').includes(q);});
  const submit=el('button','Показать выбранные товары','button button-outline');submit.type='submit';submit.disabled=!c.products_complete||!c.products?.length;form.append(submit);form.addEventListener('submit',e=>{e.preventDefault();void preview(c,{kind:'ozon_remove_products',skus:[...new FormData(form).getAll('sku')]});});d.append(form,button('Закрыть без сохранения',close));
 }
  function statusButtons(c){const box=el('div',undefined,'campaign-status-actions'),pause=button('Приостановить',()=>{close();base('Приостановить кампанию Ozon');void preview(c,{kind:'ozon_pause'});},'button button-quiet');pause.disabled=!editable(c)||c.state!=='CAMPAIGN_STATE_RUNNING';box.append(pause);
  const finish=button('Завершить',()=>{if(!editable(c))return;close();const d=base('Завершить кампанию Ozon'),form=el('form',undefined,'campaign-action-form'),label=el('label','Дата завершения (Москва)'),input=el('input');input.type='date';input.required=true;input.min=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());input.value=input.min;label.append(input);form.append(label);const submit=el('button','Показать завершение','button button-primary');submit.type='submit';form.append(submit);form.addEventListener('submit',e=>{e.preventDefault();void preview(c,{kind:'ozon_end',to_date:input.value});});d.append(el('p',c.title+' · ID '+c.id),el('p','Реклама продолжит работать до конца выбранного дня. Чтобы остановить её сразу, выберите «Приостановить».'),form);},'button button-quiet');finish.disabled=!editable(c);box.append(finish);
  const reason=blocked(c);
  if(reason)box.append(el('small',reason,'campaign-note'));
  return box;
 }
 return {statusButtons,mount(options){api=options;window.addEventListener('offline',close);},update(s,history=[]){snapshot=s;commands=history;if(!s)close();},button(c){const b=button(c.productAutopilotStrategy==='TARGET_BIDS'?'Ставки и бюджет':'Управление',()=>{if(!editable(c)){base('Управление Ozon');error(blocked(c));return;}open(c);},'button button-outline ozon-manage');b.disabled=!editable(c);return b;},budget(c){const b=c.budget_config;if(!b)return '';if(b.weekly&&b.weekly!=='0')return 'Бюджет: '+rub(b.weekly)+' / нед.';if(b.daily&&b.daily!=='0')return 'Бюджет: '+rub(b.daily)+' / день';return 'Бюджет: тип не подтверждён';},history(){const box=el('div',undefined,'ozon-command-history');if(!commands.length)return box;box.append(el('h3','Последние изменения Ozon'));for(const c of commands.filter(c=>c.status!=='preview'&&c.action.kind!=='ozon_refresh').slice(0,10)){const states={queued:'Ожидает выполнения',executing:'Выполняется',completed:'Проверено в Ozon',failed:'Не выполнено',needs_review:'Нужна сверка, повтор запрещён'};box.append(el('p',(c.campaign_name??c.campaign_id)+' · '+(c.action.kind==='ozon_bid'?'Ставка SKU '+c.action.sku+' · '+rub(c.action.old)+' → '+rub(c.action.value):c.action.kind==='ozon_budget'?'Бюджет '+rub(c.action.value):c.action.kind==='ozon_pause'?'Приостановить':c.action.kind==='ozon_end'?'Завершить '+c.action.to_date:'Убрать товары: '+c.action.skus.join(', '))+' · '+states[c.status]+(c.result?' · '+c.result:'')));}return box;}};
})();
