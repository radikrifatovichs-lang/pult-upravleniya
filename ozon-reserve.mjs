import {modelArticle} from './article-finance.mjs';

const minute=60000,day=1440*minute;
const fresh=(stamp,now,limit)=>now-Date.parse(stamp)>=-minute&&now-Date.parse(stamp)<=limit;
const moscowDay=t=>new Date(t+10800000).toISOString().slice(0,10);
export function chooseSources({view,orders,ads,ready,archive,range,now=Date.now()}){
 const end=Date.parse(range.end+'T00:00:00+03:00')+day;
 function choose(valid,stamp,closedAt=stamp){
  if(!valid||!Number.isFinite(Date.parse(stamp))||Date.parse(stamp)>now+minute||
    Date.parse(closedAt)<end||!Number.isFinite(Date.parse(closedAt)))return 'sheet';
  return fresh(stamp,now,40*minute)?'api':'archive';
 }
 if(view==='sales')return {finance:ready?'api':archive&&Date.parse(archive.stamp)>=end&&Date.parse(archive.stamp)<=now?'archive':'sheet'};
 const order=choose(!!orders?.selection,orders?.snapshot?.observed_at,orders?.snapshot?.as_of);
 return {quantity:order,amount:Number.isSafeInteger(orders?.selection?.amount_minor)?order:'sheet',
  spend:choose(Number.isFinite(ads?.value),ads?.stamp)};
}
// Transient per-session read. No localStorage, background scheduler, or mutation of API snapshots.
export function reserveLoader(read){
 let generation=0,data=null,pending=null,next=0,failed=false;
 return {
  get data(){return data;},get failed(){return failed;},get busy(){return !!pending;},
  clear(){generation++;data=null;pending=null;next=0;failed=false;},
  load(now=Date.now()){
   if(pending||now<next)return null;
   const ticket=generation;next=now+15*minute;
   pending=Promise.resolve().then(read).then(result=>{
    if(ticket!==generation)return;
    const item=result?.reserve;
    if(result?.source!=='google_sheets_v21'||item?.source!=='Ozon2027'||item.version!==2||!fresh(item.observed_at,now,26*60*minute))throw Error('reserve_unavailable');
    if(!data||Date.parse(item.observed_at)>=Date.parse(data.observed_at))data=item;
    failed=false;
   }).catch(()=>{if(ticket===generation){failed=true;next=now+5*minute;}})
    .finally(()=>{if(ticket===generation)pending=null;});
   return pending;
  }
 };
}
function mappings(data,history){
 const map=new Map();
 function add(id,name){
  if(!id||!name)return;
  id=String(id);const key=modelArticle(name,'ozon');
  map.set(id,map.has(id)&&map.get(id)!==key?null:key);
 }
 for(const section of [data.orders,data.ads,data.finance])for(const r of section?.rows??[])add(r.id,r.article);
 for(const r of history?.rows??[])add(r.product_id,r.article);
 for(const [id,name] of Object.entries(history?.advertising?.catalog??{}))add(id,name);
 return map;
}
export function selectReserve(data,range,article='',history=null,now=Date.now()){
 if(data?.source!=='Ozon2027'||data.version!==2||!fresh(data.observed_at,now,26*60*minute))return null;
 const {start,end}=range,expected=(Date.parse(end)-Date.parse(start))/day+1;
 if(!Number.isInteger(expected)||expected<1||expected>31)return null;
 if(end>=moscowDay(now)||end>=moscowDay(Date.parse(data.observed_at)))return null;
 const map=mappings(data,history);
 function select(section,fields){
  const ok=new Set(section?.days??[]),rows=(section?.rows??[]).filter(r=>ok.has(r.date)),all=rows.filter(r=>start<=r.date&&r.date<=end);
  const days=new Set(all.map(r=>r.date)).size;
  const unresolved=all.some(r=>r.id&&!map.get(r.id)&&!(r.quantity===0&&r.amount===0));
  const matches=article?all.filter(r=>map.get(r.id)===article):all;
  const covered=days===expected&&(!article||!unresolved)&&matches.length>0;
  const last=rows.reduce((a,r)=>r.date>a?r.date:a,'');
  const result={days,last,unresolved,covered};
  for(const field of fields){
   const included=field==='cost'?matches.filter(r=>!(r.id===''&&r.article===''&&r.sales===0&&r.returns===0&&r.cost===null)):matches;
   const total=covered&&included.length>0&&included.every(r=>Number.isFinite(r[field]))?
    included.reduce((s,r)=>s+r[field],0):null;
   const value=field==='spend'&&total!==null?Math.round(total*100):total;
   result[field]=Number.isSafeInteger(value)?value:null;
  }
  return result;
 }
 return {expected,observed_at:data.observed_at,articles:[...new Set([...map.values()].filter(Boolean))],
  orders:select(data.orders,['quantity','amount']),ads:select(data.ads,['spend']),
  finance:select(data.finance,['sales','returns','before','buyer','commission','shipping','acquiring','promotion','accrual','cost'])};
}

const when=value=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Yekaterinburg',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
const short=iso=>iso?iso.split('-').reverse().join('.'):'—';
function element(tag,text,cls){
 const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el;
}
export function reservePanel(cache,range,history,view,needs,live){
 const data=cache.data;
 const at=Date.now();
 const base=selectReserve(data,range,'',history,at);
 const sales=view==='sales';
 const sections=sales?['finance']:['orders','ads'];
 const names={finance:'НачисленияЛК',orders:'Аналитика',ads:'РекламаЛК'};
 const show=sections.filter(k=>k==='orders'?needs.amount==='sheet'||needs.quantity==='sheet':
  needs[k==='ads'?'spend':'finance']==='sheet');
 const any=show.length>0;
 const differences=[];
 if(base){
  for(const [key,field,label,tolerance] of [['orders','amount','сумма заказов',100],['orders','quantity','количество заказов',0],
   ['ads','spend','расход CPC',100],['finance','before','выручка до СПП',100],['finance','buyer','выручка после СПП',100],
   ['finance','sales','продажи',0],['finance','returns','возвраты',0]]){
   const n=base[key][field],m=live[field];
   if(sections.includes(key)&&needs[sales?key:field]==='api'&&Number.isSafeInteger(m)&&n!==null&&Math.abs(m-n)>tolerance)differences.push(label);
  }
 }
 if(!any&&!differences.length)return null;
 return {
  needs,
  articles:any?base?.articles??[]:[],
  draw(root,article=''){
   const out=element('section','','ozon-metric');out.dataset.ozonReserve='true';
   out.style.cssText='grid-column:1/-1;border-left:4px solid #c68b24;overflow-wrap:anywhere;margin-bottom:14px';
   const v=article?selectReserve(data,range,article,history,at):base;
   out.append(element('h2',any?'Данные из Google-таблицы (без сверки с API Ozon)':'Сверка после восстановления API'));
   out.append(element('small','Ozon2027 · '+short(range.start)+(range.start===range.end?'':' — '+short(range.end))+' · Москва'));
   if(!v){
    out.append(element('p',cache.busy?'Читаем таблицу…':'Резервный срез недоступен. Ниже — доступные данные API.'));
   }else{
    out.append(element('small','Проверено '+when(v.observed_at)+' ЕКБ. Данные предварительные и могут дополниться. Время загрузки строк неизвестно.'));
    if(cache.failed)out.append(element('p','Повторное чтение не удалось. Показана предыдущая копия.'));
    if(differences.length&&!article)out.append(element('p','Данные API имеют приоритет. С таблицей расходятся '+differences.join(', ')+'.'));
    for(const key of show){
     const s=v[key];
     out.append(element('small','«'+names[key]+'»'+(key==='finance'?' и «Недельная динамика»':'')+' · дней '+s.days+' из '+v.expected+' · последняя дата в источнике '+short(s.last)));
     if(!s.covered){
      const reason=s.days!==v.expected?'Пропущены дни. Итог этого блока недоступен.':
       s.unresolved?'Не все SKU связаны с артикулом.':'Нет подтверждённых строк по товару.';
      const gap=element('dl','');
      const labels=key==='ads'?['Расходы CPC']:key==='orders'?
       [needs.quantity==='sheet'?'Заказы':null,needs.amount==='sheet'?'Заказано на сумму':null]:
       ['Продажи','Возвраты','Выручка до СПП','Выручка после СПП','К перечислению'];
      for(const label of labels.filter(Boolean))gap.append(element('dt',label),element('dd','—'));
      gap.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px';
      out.append(gap,element('p',reason));continue;
     }
     const list=element('dl','');list.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin:12px 0';
     function metric(label,field,qty=false){
      if(!sales&&needs[field]!=='sheet')return;
      const x=s[field],text=x===null?'—':(qty?x.toLocaleString('ru-RU')+' шт.':(x/100).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽');
      const value=element('dd',text);value.style.cssText='margin:0;text-align:right;font-weight:700';
      list.append(element('dt',label),value);
     }
     if(key==='orders'){metric('Заказано на сумму','amount');metric('Заказы','quantity',true);}
     if(key==='ads')metric('Расходы CPC','spend');
     if(key==='finance'){
      metric('Продажи','sales',true);metric('Возвраты','returns',true);metric('Выручка до СПП','before');metric('Выручка после СПП','buyer');
      metric('Комиссия','commission');metric('Логистика','shipping');metric('Эквайринг','acquiring');metric('Продвижение по начислениям (отдельно от CPC)','promotion');
      metric('Себестоимость продаж','cost');metric('К перечислению','accrual');
     }
     out.append(list);
    }
    if(any)out.append(element('small','Учтены строки за завершённые московские дни. '+(sales?'К перечислению — после услуг Ozon, до себестоимости и налогов. Прибыль не рассчитана.'+(article?' Общие суммы без SKU не распределены.':''):'Показана сумма заказов по цене продавца. Отмены и прогноз прибыли не рассчитаны.')+' Ниже — данные API.'));
   }
   if(article&&!any)return;
   root.prepend(out);
  }
 };
}
