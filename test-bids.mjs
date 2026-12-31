import {validateAction} from './campaigns-model.mjs';
import {validateOzonAction,bidBlock,micro,rublesToMicro} from './ozon-actions-model.mjs';

const zones={recommendations:'Рекомендации',search:'Поиск',combined:'Поиск и рекомендации',PLACEMENT_SEARCH_AND_CATEGORY:'Поиск и категории',PLACEMENT_SEARCH:'Поиск'};
const money=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const exact=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Yekaterinburg',dateStyle:'short',timeStyle:'medium'});
const el=(tag,text,cls='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=text??'';return n};
function button(text,fn,cls=''){
 const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;
}
const statuses={queued:'В очереди',executing:'Выполняется',needs_review:'Нужна сверка. Повтор запрещён',failed:'Изменение не выполнено',completed:'Изменение проверено площадкой'};
const uncertain=new Map();
export function createBids(root,market,api,current,linked){
 const wb=market==='wb', rub=v=>money.format(Number(v)/(wb?100:1000000))+' ₽';
 const valid=v=>wb?Number.isSafeInteger(v)&&v>0:micro(v)&&BigInt(v)>0n;
 let data,loading=false,disposed=false,last=0,editing=false,failed=false;
 const live=()=>!disposed&&current();
 const slots=()=>[...root.querySelectorAll('.ab-bids')];
 function render(slot){
  const {doc,ad}=slot.context;
  const id=String(ad.id),key=market+':'+id;
  const list=wb?data?.snapshot?.items:data?.snapshot?.campaigns;
  const matches=list?.filter(c=>String(c.id)===id)??[];
  if(matches.length!==1){slot.textContent='Ставка не подтверждена · нет однозначной связи с кампанией';return}
  const c=matches[0],name=wb?c.name:c.title;
  slot.replaceChildren();
  if(wb?c.payment!=='cpc':!['CPC','PAYMENT_TYPE_CPC'].includes(c.PaymentType))return;
  if(!ad.name||name!==ad.name||doc.linked_ads.filter(a=>String(a.id)===id).length!==1){
   slot.textContent='Проверяется связь теста с кампанией';return;
  }
  const product=doc.plan.product,scope=doc.ad_scope||{},sizes=scope.sizes_by_sku||{};
  const rows=wb?(c.bids||[]).filter(b=>String(b.nm_id)===String(product.nm_id)):
    (c.products||[]).filter(p=>p.sku===String(product.sku)||Object.hasOwn(sizes,p.sku));
  const at=wb?data.snapshot.observed_at:c.management_observed_at??data.snapshot.campaigns_observed_at;
  const time=Date.parse(at);
  const commands=(data.commands||[]).filter(x=>String(x.campaign_id)===id&&x.status!=='preview');
  const pending=commands.find(x=>['queued','executing','needs_review'].includes(x.status));
  const tracked=commands.find(x=>x.id===uncertain.get(key));
  if(tracked&&['completed','failed'].includes(tracked.status))uncertain.delete(key);
  const history=commands.filter(x=>x.action?.kind===(wb?'bid':'ozon_bid')&&
    rows.some(b=>sameTarget(x.action,b)));
  function sameTarget(a,b){
   return wb?String(a.nm_id)===String(b.nm_id)&&a.placement===b.placement&&a.payment==='cpc':a.sku===b.sku;
  }
  const recent=history[0];
  const location=wb?'':(c.placement||[]).map(z=>zones[z]||'Размещение не подтверждено').join(', ');
  const auto=!wb&&c.productAutopilotStrategy!=='TARGET_BIDS';
  if(auto){
   const strategy={MAX_CLICKS:'Максимум кликов',TARGET_CIR:'Целевой расход'}[c.productAutopilotStrategy];
   slot.append(el('strong',strategy?'CPC · '+strategy+' · ставку назначает Ozon':'CPC · стратегия не подтверждена'));
  }
  if(!rows.length)slot.append(el('span','Ставка для товара не подтверждена'));
  for(const b of rows){
   const line=el('div','','bid-line');
   const label=wb?zones[b.placement]||'Зона не подтверждена':
     (sizes[b.sku]?'Размер '+sizes[b.sku]+' · ':'')+'SKU '+b.sku;
   line.append(el('span',label));
   // The command receipt and the campaign snapshot are published independently.
   const snapshotBid=wb?b.value:b.bid;
   const receipt=history.filter(x=>x.status==='completed'&&sameTarget(x.action,b)&&
     valid(x.action.value)&&Date.parse(x.finished_at)>time&&Date.parse(x.finished_at)<=Date.now()+60000)
     .sort((a,b)=>Date.parse(b.finished_at)-Date.parse(a.finished_at))[0];
   const shown=receipt?receipt.action.value:snapshotBid;
   if(!auto)line.append(el('strong','Ставка CPC · '+(valid(shown)?rub(shown)+' за клик':'нет данных')));
   if(!auto&&receipt)line.append(el('span','Подтверждено '+(wb?'WB':'Ozon')+' · '+exact.format(Date.parse(receipt.finished_at))+' ЕКБ'));
   const min=wb?b.min:b.min_bid;
   const minAge=Date.now()-Date.parse(b.min_at);
   if(valid(min)&&(wb||minAge>=-60000&&minAge<1800000))line.append(el('span',(auto?'Минимум ручной ставки ':'Мин. ')+rub(min)));
   slot.append(line);
   if(auto)continue;
   function block(){
    if(!live()||!slot.isConnected||!navigator.onLine||failed)return 'Требуется обновление данных';
    if(pending||uncertain.has(key))return pending?statuses[pending.status]:'Ожидается сверка предыдущей команды';
    if(receipt&&shown!==snapshotBid)return 'Повторное изменение после обновления кампании';
    const age=Date.now()-time;
    if(!Number.isFinite(age)||age< -60000||age>=(wb?900000:1800000))return 'Данные устарели';
    if(ad.state!==(wb?9:'CAMPAIGN_STATE_RUNNING')||ad.state!==(wb?c.status:c.state))return 'Кампания не подтверждена как активная';
    if(wb){
     const products=c.products?.filter(p=>p.nm_id===b.nm_id&&p.advertised!==false);
     if(c.currency!=='RUB'||!c.capabilities?.bid||c.write_access?.ready===false||!valid(b.value)||!valid(b.min)||!valid(b.step)||
       !zones[b.placement]||products?.length!==1||rows.filter(v=>v.placement===b.placement).length!==1)return 'Условия ставки WB не подтверждены';
    }else{
     if((scope.campaign&&String(scope.campaign)!==id)||rows.length!==c.products.length||rows.filter(p=>p.sku===b.sku).length!==1)return 'Требуется сверка состава SKU';
     return bidBlock(c,b);
    }
    return '';
   }
   const why=block();
   if(why)line.append(el('span',why,'bid-note'));
   else line.append(button('Изменить ставку',()=>edit(line,c,b,label,block,key)));
  }
  const stamp=Number.isFinite(time)?exact.format(time)+' ЕКБ':'время не подтверждено';
  slot.append(el('small',['Данные кампании',wb?'WB': 'Ozon Performance',location,stamp].filter(Boolean).join(' · ')));
  if(wb&&c.bidder?.state==='running')slot.append(el('small','Включён бидер. Он может изменить ставку при следующей проверке.','bid-note'));
  if(recent&&statuses[recent.status])slot.append(el('small',statuses[recent.status]+(Number.isFinite(Date.parse(recent.finished_at))?' · '+exact.format(Date.parse(recent.finished_at))+' ЕКБ':'')+' · '+(wb?zones[recent.action.placement]:'SKU '+recent.action.sku)+' · '+rub(recent.action.old)+' → '+rub(recent.action.value)));
  if(failed)slot.append(el('small','Обновление не удалось. Показана последняя сверка.','bid-note'));
 }
 function edit(line,c,b,label,block,key){
  if(editing||block()){if(!editing&&!loading)update(true);return}
  editing=true;
  for(const b of root.querySelectorAll('.ab-bids button'))b.disabled=true;
  const old=wb?b.value:b.bid;
  const form=el('form'),input=el('input'),note=el('output'),submit=el('button','Проверить','primary');
  const cancel=button('Отмена',()=>{editing=false;paint()});
  input.inputMode='decimal';input.placeholder='₽ за клик';input.autocomplete='off';input.setAttribute('aria-label','Новая ставка в рублях за клик');
  note.setAttribute('aria-live','polite');
  let command=null,busy=false;
  function action(){
   const raw=input.value.trim();
   if(!/^\d{1,7}([.,]\d{1,2})?$/.test(raw))throw Error();
   const value=wb?Math.round(Number(raw.replace(',','.'))*100):rublesToMicro(raw);
   if(wb&&value>100000000)throw Error();
   const a=wb?{kind:'bid',nm_id:b.nm_id,placement:b.placement,value}:
      {kind:'ozon_bid',sku:b.sku,old,minimum:b.min_bid,value};
   return [a,wb?validateAction(c,a):validateOzonAction(c,a)];
  }
  function check(){
   submit.disabled=true;
   try{
    const [a]=action();
    note.textContent=block()||rub(old)+' → '+rub(a.value)+' за клик';
    submit.disabled=!!block()||busy;
   }catch{note.textContent='Новая сумма должна отличаться от текущей. Минимум '+rub(wb?b.min:b.min_bid)+', шаг '+rub(wb?b.step:'10000')+'.'}
  }
  form.onsubmit=async e=>{
   e.preventDefault();
   if(busy||submit.disabled)return;
   if(block()){note.textContent=block();submit.disabled=true;return}
   busy=true;submit.disabled=cancel.disabled=input.disabled=true;
   const confirming=!!command;
   try{
    const [a,expected]=action();
    if(!confirming){
     const res=await api(market,{operation:'preview',campaign_id:c.id,action:a},live);
     if(!live())return;
     const v=res.command;
     if(block()||!v?.id||!v.content_hash||String(v.campaign_id)!==String(c.id)||v.status!=='preview'||
       v.campaign_name!==(wb?c.name:c.title)||!(Date.parse(v.expires_at)>Date.now())||
       !Object.entries(expected).every(([k,val])=>v.action?.[k]===val))throw Error();
     command=v;
     note.textContent=[wb?c.name:c.title,label,rub(old)+' → '+rub(a.value)+' за клик','Бюджет без изменений'].join(' · ');
     submit.textContent='Подтвердить ставку';submit.disabled=false;
    }else{
     const {doc,ad}=line.closest('.ab-bids').context;
     if(!await linked(doc,ad)||block()||!(Date.parse(command.expires_at)>Date.now()))throw Error();
     uncertain.set(key,command.id);
     await api(market,{operation:'confirm',id:command.id,content_hash:command.content_hash},live);
     if(!live())return;
     editing=false;paint();void update(true);
    }
   }catch{
    if(!live())return;
    note.textContent=uncertain.has(key)?'Итог не подтверждён. Повтор заблокирован до сверки.':'Изменение не подтверждено. Нужна новая сверка ставки и минимума.';
    cancel.textContent='Обновить данные';cancel.onclick=()=>{editing=false;paint();void update(true)};
   }finally{busy=false;cancel.disabled=false}
  };
  input.oninput=check;submit.type='submit';submit.disabled=true;
  form.append(input,submit,cancel,note);line.append(form);input.focus();
 }
 function paint(){if(live()&&!editing)for(const slot of slots())render(slot)}
 async function update(force=false){
  if(!live()||editing||loading||!slots().length)return;
  const awaiting=data?.commands?.some(x=>['queued','executing'].includes(x.status)&&
   slots().some(s=>String(s.context.ad.id)===String(x.campaign_id)));
  if(!force&&Date.now()-last<(failed||awaiting?30000:120000)){
   if(data)paint();
   else for(const slot of slots())slot.replaceChildren(button('Ставки недоступны · Обновить',()=>update(true)));
   return;
  }
  loading=true;
  try{
   const result=await api(market,undefined,live);
   if(!live()||editing)return;
   if(!Array.isArray(wb?result.snapshot?.items:result.snapshot?.campaigns)||!Array.isArray(result.commands))throw Error();
   data=result;failed=false;
  }catch{failed=true}
  finally{
   loading=false;last=Date.now();
   if(live()){
    if(data)paint();
    else for(const slot of slots())slot.replaceChildren(button('Ставки недоступны · Обновить',()=>update(true)));
   }
  }
 }
 return {update,editing:()=>editing,dispose(){disposed=true}};
}
