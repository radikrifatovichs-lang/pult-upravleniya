window.PriceView=(()=>{
 const {names,calc,color,growth}=Pricing
 const esc=x=>String(x??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const fmt=x=>Number.isFinite(x)?x.toLocaleString('ru-RU',{maximumFractionDigits:2}):'—'
 const cash=x=>Number.isFinite(x)?fmt(x)+' ₽':'—'
 const pct=x=>Number.isFinite(x)?fmt(x*100)+'%':'—'
 const button=(action,label,attr='')=>`<button type="button" data-do="${action}" ${attr}>${esc(label)}</button>`
 const filters=promos=>['Только в наличии','Маржа < 10%','Убыточные','В рекламе',...(promos?[]:['Расхождения остатков'])]
 const fields={base:'Розничная, ₽',discount:'Скидка, %',cost:'Себестоимость, ₽',handling:'Обработка, ₽',tax:'Налог и НДС, %',logistics:'Логистика, ₽',fee:'Комиссия и др., %'}
 function wbAds(rows,snapshot){
  const age=Date.now()-Date.parse(snapshot?.observed_at)
  const items=snapshot?.items,byProduct=new Map()
  let complete=Array.isArray(items)&&items.length>0&&age>=-60000&&age<900000
  if(complete)for(const c of items){
   if(!Number.isInteger(c?.status)){complete=false;continue}
   if(c.status!==9)continue
   if(!c.id||!c.name||!Array.isArray(c.products)||!c.products.length){complete=false;continue}
   const type=String(c.payment||'').toUpperCase()
   const name=String(c.name).replace(/\s*\|\s*(?:200|400)\s*[:：].*$/su,'').replace(/\s+/g,' ').trim()
    .replace(/(^|\s)[СC][РP][СCМM](?=\s|$)/giu,' ').trim().replace(/\s+/g,' ').replace(/^./u,x=>x.toUpperCase()).replace(/^БВБ\s*\|\s*Поиск(?:\s*\|.*)?$/iu,'Поиск БВБ')
   const label=(['CPC','CPM'].includes(type)?type+' · ':'')+name+' (№'+c.id+')'
   for(const p of c.products){
    if(p?.advertised===false)continue
    if(!p?.nm_id){complete=false;continue}
    const key=String(p.nm_id)
    if(!byProduct.has(key))byProduct.set(key,new Map())
    byProduct.get(key).set(String(c.id),label)
   }
  }
  for(const r of rows){
   const ads=byProduct.get(String(r.id))
   r.ad=ads?.size?true:complete&&r.id?false:null
   r.adLabel=ads?[...ads.values()].join('\n'):r.ad===false?'Рекламы нет':'Нет данных'
  }
  const time=Number.isFinite(age)?new Date(snapshot.observed_at).toLocaleString('ru-RU',{timeZone:'Asia/Yekaterinburg'})+' ЕКБ':''
  return ' · Реклама WB · Кампании '+time+(complete?'':' · нет полных актуальных данных')
 }
 let generation=0,stop=()=>{}
 function show(view,market,api){
  stop()
  const n=++generation,root=document.getElementById('pricing-panel'),promos=view==='promotions'
  root.hidden=!promos&&view!=='prices'
  root.replaceChildren()
  if(root.hidden)return
  const $=s=>root.querySelector(s),active=()=>n===generation
  let data,group='main',q='',page=0,open=new Set(),flags=new Set(),timer,watch,busy=false,warning='',seq=0
  const title=promos?'Акции':'Цены'
  root.innerHTML=`<h1>${title} · ${names[market]}</h1><p id="origin">Загрузка…</p>
   <div class="bar"><input aria-label="Поиск" placeholder="Поиск по артикулу или акции" type="search">
   <select aria-label="Блок">${Object.entries(promos?{main:'Текущие',plan:'Мой план',all:'Все с архивом'}:{main:'Цены и маржа',cost:'Структура затрат',stock:'Остатки и заказы',slots:'Акции А1–А5'}).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>${button('refresh','Обновить')}</div>
   <div class="bar">${filters(promos).map((x,i)=>button('filter',x,`data-id="${i}" aria-pressed="false"`)).join('')}</div>
   <div role="status"></div><div class="sheet"></div><div class="bar" id="pages"></div><dialog></dialog>`
  const dialog=$('dialog')
  stop=()=>{clearInterval(timer);watch?.();dialog.close()}
  async function refresh(){
   const serial=++seq
   try{
    const result=await api({action:'list',market},active)
    if(!active()||serial!==seq)return
    if(!result.readonly||result.market!==market||!result.rows||!result.actions)throw Error()
    let adStamp=''
    if(market==='wb'&&!promos){
     let snapshot
     try{snapshot=(await api({action:'ads',market},active)).snapshot}catch{}
     if(!active()||serial!==seq)return
     adStamp=wbAds(result.rows,snapshot)
    }
    if(data?.at!==result.at)open.clear();data=result;page=Math.min(page,Math.max(0,Math.ceil((promos?data.actions:data.rows).length/40)-1))
    $('#origin').textContent=(data.demo?'Учебный режим · Изменения остаются в примере · ':'')+(market==='wb'?'U РР ВБ':'U РР ОЗОН')+' → '+title+' · '+data.stamp+(promos?'':' · Витрина по данным книги, без проверки на площадке')+adStamp
    render()
   }catch{if(active()&&serial===seq){data=null;dialog.close();$('.sheet').replaceChildren();$('#pages').replaceChildren();$('#origin').textContent='Нет связи с источником. Правки недоступны.'}}
  }
  const countDown=()=>{
   root.querySelectorAll('time[data-end]').forEach(t=>{
    const diff=Number(t.dataset.end)-Date.now()
    t.textContent=diff<=0?'Срок истёк, нужна сверка':Math.floor(diff/86400000)+' д '+Math.floor(diff/3600000)%24+' ч '+Math.floor(diff/60000)%60+' мин'
   })
  }
  const good=a=>a.status==='Текущая'&&a.eligible===true&&a.nextProfit>0&&a.profit>0&&a.nextProfit>=a.profit&&a.stock>0
  const edit=i=>button('edit','Расчёт',`data-id="${i}"`)
  function render(){
   if(!data)return
   const {actions,rows}=data
   const byArticle=new Map(rows.map(r=>[r.article,r]))
   const offers=new Map()
   for(const a of actions)if(a.status==='Текущая'){
    if(!offers.has(a.article))offers.set(a.article,[])
    offers.get(a.article).push(a)
   }
   const list=(promos?actions:rows).map((r,i)=>[r,i]).filter(([r])=>{
    if(promos&&(group!=='all'&&r.status!=='Текущая'||group==='plan'&&!r.plan))return false
    const m=promos?r.nextMargin:r.verified?calc(r)?.margin:null
    return (r.article+' '+(r.name||'')+' '+(r.sku||r.id||'')).toLowerCase().includes(q)&&
     (!flags.has(0)||r.stock>0)&&(!flags.has(1)||Number.isFinite(m)&&m<.1)&&(!flags.has(2)||Number.isFinite(m)&&m<0)&&
     (!flags.has(3)||byArticle.get(r.article)?.ad)&&(!flags.has(4)||r.conflict)
   })
   const headers=promos?['Артикул / размер','План','Сейчас','В акции','Прибыль за шт.','Маржа','Рост заказов¹','Акция','Остаток / всего','Порог / лимит','Начало и конец · ЕКБ','Возврат цены','Участие / ограничения','Источник']:
   {main:['Артикул','Цена','Прибыль / шт.','Маржа','Витрина','Розничная','Скидка','Остаток','Статус',''],cost:['Артикул','Себестоимость','Обработка','Налог и НДС','Комиссия и др.','Логистика','Доля логистики','Доля себест.','Затраты',''],stock:['Артикул','Остаток','Выкуп','Реклама',...(rows[0]?.dates||['Заказы','Заказы']),'Динамика',''],slots:['Артикул',...Array.from({length:5},(_,i)=>'А'+(i+1)+' · цена / прибыль / маржа')]}[group]
   page=Math.min(page,Math.max(0,Math.ceil(list.length/40)-1))
   const body=list.slice(page*40,page*40+40).map(([r,i])=>{
    if(promos){
     const uplift=r.status==='Текущая'?growth(r.profit,r.nextProfit):null
     return `<tr><td><b>${esc(r.article)}</b><small>Размер ${esc(r.size)} · ${esc(r.status)}</small></td>
     <td><input type="checkbox" aria-label="План ${esc(r.article)}" data-id="${i}" ${r.plan?'checked':''} ${'disabled'}></td>
     <td>${cash(r.price)}</td><td class="${color(r)}"><b>${cash(r.next)}</b></td><td>${cash(r.profit)} → ${cash(r.nextProfit)}</td>
     <td>${pct(r.margin)} → ${pct(r.nextMargin)}<small>${Number.isFinite(r.nextMargin)&&Number.isFinite(r.margin)?fmt((r.nextMargin-r.margin)*100)+' п. п.':'—'}</small></td>
     <td>${uplift===null?'Нет расчёта':pct(Math.max(0,uplift))}</td><td class="wide">${esc(r.slot)} · ${esc(r.name)}</td>
     <td>${fmt(r.stock)} / ${fmt(r.total)}</td><td>${cash(r.threshold)} / ${esc(r.limit)}</td><td>${esc(r.start)} — ${esc(r.end)}<small>${Number.isFinite(r.endMs)?'<time data-end="'+r.endMs+'"></time>':'Срок не подтверждён'}</small></td>
     <td>${esc(r.restore||'Нет подтверждения')}</td><td class="wide">${esc(r.participation)}<small>${esc(r.reason)}</small></td><td class="wide">${esc(r.source)}</td></tr>`
    }
    const v=r.verified?calc(r):null,children=r.sizes||[],expanded=open.has(i)
    const cells=group==='main'?['<b>'+cash(r.sheetPrice)+'</b>',cash(v?.profit),pct(v?.margin),(typeof r.shelf==='number'?cash(r.shelf):esc(r.shelf)),cash(r.base),fmt(r.discount)+'%',fmt(r.stock)+(r.conflict?'<small class=warn>По размерам '+fmt(r.breakdownTotal)+'</small>':''),esc(r.status),edit(i)]:
     group==='cost'?[cash(r.cost),market==='wb'?'—':cash(r.handling),pct(r.tax),pct(r.fee),cash(r.logistics),pct(v?.shippingShare),pct(v?.costShare),pct(v?.share),edit(i)]:
     group==='stock'?[fmt(r.stock)+(r.conflict?'<small class=warn>По размерам '+fmt(r.breakdownTotal)+'</small>':''),pct(r.buyout),market==='wb'?esc(r.adLabel):r.ad?'Да':'Нет',...r.orders.map(fmt),pct(r.orders[0]>0&&Number.isFinite(r.orders[1])?r.orders[1]/r.orders[0]-1:null),edit(i)]:
     r.slots.map(s=>esc(typeof s[1]==='number'?fmt(s[1]):s[1])+' / '+esc(s[2]&&typeof s[2]==='number'?fmt(s[2]):s[2])+' / '+(typeof s[3]==='number'?pct(s[3]):esc(s[3])))
    const low=market==='wb'&&group!=='slots'&&Number.isFinite(r.stock)&&r.stock<=20
    return `<tr class="${low?'low-stock':''}"><td>${button('expand',(expanded?'− ':'+ ')+r.article,`class="link" data-id="${i}" aria-expanded="${expanded}"`)}<small>${esc(r.category)+(r.conflict?'<small class=warn>⚠ Остатки '+fmt(r.stock)+' / '+fmt(r.breakdownTotal)+'</small>':'')}</small></td>${cells.map((s,j)=>`<td class="${market==='wb'&&group==='stock'&&j===2?(r.ad?'wb-ad active-ad':'wb-ad'):group==='main'&&j===2?(!v?'':v.margin<0?'bad':v?.margin<.1?'warn':'ok'):''}">${s}</td>`).join('')}</tr>`+
     (!expanded?'':children.length?children.map((x,j)=>`<tr class="sub"><td>Размер ${esc(x.size)}</td><td colspan="${headers.length-1}" style="text-align:left;white-space:normal">Цена из «Акций» ${cash(x.price)} · Остаток ${fmt(x.stock)} шт. · ${esc(x.source)} ${x.independent?button('edit','Расчёт',`data-id="${i}" data-size="${j}"`):''}</td></tr>`).join(''):`<tr><td>Размеры</td><td colspan="${headers.length-1}" style="text-align:left">Нет подтверждённой разбивки</td></tr>`)
   }).join('')
   $('[role=status]').textContent=warning||('Найдено '+list.length+(promos?' · Только просмотр плана. ¹ При неизменном выкупе и сопоставимых затратах.':' · По артикулу открываются размеры'))
   $('.sheet').innerHTML='<table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table>'
   $('#pages').innerHTML=(page?button('prev','Назад'):'')+((page+1)*40<list.length?button('next','Далее'):'')+(promos?'<small>Зелёный — цена проходит порог. Жёлтый — потеря маржи менее 3 п. п. Красный — более 5 п. п.</small>':'')
   countDown()
  }
  function editor(r){
   const v=r.verified?calc(r):null
   const lines=[['Цена продавца',cash(r.sheetPrice)],['Прибыль за шт.',cash(v?.profit)],['Маржа',pct(v?.margin)],['Себестоимость',cash(r.cost)],...(market==='ozon'?[['Обработка',cash(r.handling)]]:[]),['Налог и НДС',pct(r.tax)],['Комиссия и др.',pct(r.fee)],['Логистика',cash(r.logistics)],['Доля затрат',pct(v?.share)],['Выкуп',pct(r.buyout)]]
   dialog.innerHTML=button('close','Закрыть')+'<h2>'+esc(r.article)+'</h2><p>'+esc(r.status)+'</p><table>'+lines.map(([name,value])=>'<tr><td>'+name+'</td><td>'+value+'</td></tr>').join('')+'</table><small>Размеры · '+esc(r.stockSource)+'</small><small>Реклама · '+esc(data.times[4])+'</small><small>Заказы · '+esc(data.times[5])+'</small>'
   dialog.onclick=e=>{if(e.target.dataset.do==='close')dialog.close()}
   dialog.showModal()
  }
  root.onclick=e=>{
   if(dialog.contains(e.target)||!active())return
   const {do:action,id,size}=e.target.dataset
   if(!action)return
   if(action==='refresh'){warning='';return refresh()}
   if(!data)return
   const i=Number(id)
   if(action==='edit')return editor(size===undefined?data.rows[i]:data.rows[i].sizes[size])
   if(action==='filter'){
    if(flags.has(i))flags.delete(i);else flags.add(i)
    e.target.setAttribute('aria-pressed',String(flags.has(i)));page=0
   }
   if(action==='expand'){if(open.has(i))open.delete(i);else open.add(i)}
   if(action==='filter')$('.sheet').scrollLeft=0; if(action==='next')page++
   if(action==='prev')page--
   render()
   if(action!=='expand')$('.sheet').scrollTop=0
  }
  $('input[type=search]').oninput=e=>{q=e.target.value.toLowerCase().trim();page=0;render()}
  $('select').onchange=e=>{group=e.target.value;page=0;render()}
  timer=setInterval(countDown,30000)
  refresh()
 }
 return {show}
})()
