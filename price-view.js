window.PriceView=(()=>{
 const {names,calc,color,growth}=Pricing
 const esc=x=>String(x??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const fmt=x=>Number.isFinite(x)?number.format(x):'—'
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
   const zones={search:'Поиск',recommendations:'Рекомендации',combined:'Поиск + рекомендации'}
   for(const p of c.products){
    if(p?.advertised===false)continue
    if(!p?.nm_id){complete=false;continue}
    const key=String(p.nm_id)
    const bids=(Array.isArray(c.bids)?c.bids:[]).filter(b=>String(b.nm_id)===key)
    const rates=bids.map(b=>(zones[b.placement]||'Зона не уточнена')+' · ставка '+(Number.isFinite(b.value)?cash(b.value/100):'—'))
    const fallback=(Array.isArray(c.placements)?c.placements:[]).map(z=>zones[z]).filter(Boolean).join(' + ')
    const label=[type||'Тип не уточнён',name,rates.join(' / ')||(fallback||'Зона не уточнена')+' · ставка —','бюджет '+cash(c.budget)].join(' · ')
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
  return {complete,stamp:' · Реклама WB · Кампании '+time}
 }
 let generation=0,stop=()=>{}
 const cache=new Map(),drafts=new Map(),prefs=new Map()
 function owner(){
  try{
   const session=readOwnerSession()
   if(!session)return null
   const payload=JSON.parse(atob(session.access_token.split('.')[1].replaceAll('-','+').replaceAll('_','/')))
   return payload.sub&&payload.session_id&&payload.exp>Date.now()/1000?payload.sub+'/'+payload.session_id:null
  }catch{return null}
 }
 let identity=owner()
 function clear(){
  stop();generation++;cache.clear();drafts.clear();identity=owner()
  document.getElementById('pricing-panel')?.replaceChildren()
 }
 window.addEventListener('pult-session',e=>{if(!e.detail?.dashboardOnly||identity!==owner())clear()})
 window.addEventListener('storage',()=>{if(identity!==owner())clear()})
 const labels={main:'Цены и маржа',cost:'Структура затрат',stock:'Остатки и заказы',slots:'Акции А1–А5'}
 const keys=Object.keys(labels)
 const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
 const cellNumber=v=>number.format(v).replaceAll(' ','')
 function plan(r,kind,value){
  if(!Number.isFinite(value))throw Error('Нужно число')
  const rate=1-r.tax-r.fee-(kind==="margin"?value/100:0)
  if(kind!=="price"&&rate<=0)throw Error('Маржа недостижима')
  const target=kind!=="price"?Math.ceil((r.cost+r.handling+r.logistics+(kind==="profit"?value:0))/rate-1e-9):value
  if(!Number.isSafeInteger(target)||target<=0)throw Error('Цена в целых рублях выше нуля')
  const options=[{...r,base:Math.floor(target*100/(100-r.discount)+1e-9)}]
  try{options.unshift(Pricing.goal(r,"price",target))}catch{}
  const row=options.find(x=>calc(x)?.price===target)
  if(!row)throw Error('Нужна сверка округления')
  const v=calc(row)
  if(kind==='margin'&&v.margin*100+1e-9<value)throw Error('Цель не достигнута')
  return {row,v}
 }
 let syncActive=()=>false
 function show(view,market,api){
  syncActive=()=>false
  stop()
  if(identity!==owner())clear()
  const selected=prefs.get(market)||new Set(['main'])
  prefs.set(market,selected)
  const bucket=market+'/'+view
  const checks=Object.entries({all:'Все разделы',...labels}).map(([k,v])=>'<label><input type="checkbox" data-block="'+k+'">'+v+'</label>').join('')
  const n=++generation,root=document.getElementById('pricing-panel'),promos=view==='promotions'
  root.hidden=!promos&&view!=='prices'
  root.replaceChildren()
  if(root.hidden)return
  const $=s=>root.querySelector(s),active=()=>n===generation
  let data,group='main',q='',page=0,open=new Set(),flags=new Set(),timer,watch,busy=false,warning='',seq=0
  const title=promos?'Акции':'Цены'
  root.innerHTML=`<h1>${title} · ${names[market]}</h1><p id="origin">Загрузка…</p>
   <div class="bar"><input aria-label="Поиск" placeholder="Поиск по артикулу или акции" type="search">
   ${promos?'<select aria-label="Блок"><option value="main">Текущие</option><option value="plan">Мой план</option><option value="all">Все с архивом</option></select>':''}${button('refresh','Обновить')}</div>
   ${promos?'':'<div class="blocks" role="group" aria-label="Разделы">'+checks+'</div>'}
   <div class="bar">${filters(promos).map((x,i)=>button('filter',x,`data-id="${i}" aria-pressed="false"`)).join('')}</div>
   ${promos?'':'<div class="bar bulk"><label><input type="checkbox" id="pickAll"> Все по фильтру</label><b id="count"></b><select id="metric" aria-label="Общая цель"><option value="margin">Маржа, %</option><option value="profit">Прибыль за шт., ₽</option><option value="price">Цена, ₽</option></select><input inputmode="decimal" id="target" placeholder="Значение" aria-label="Общее значение">'+button('sign','±','aria-label="Сменить знак общей цели"')+button('batch','Рассчитать','class="primary"')+button('unpick','Снять выбор')+'<span id="batchNote" role="alert"></span></div>'}
   <section id="priceSend" aria-live="polite"></section><div role="status"></div><div class="sheet"></div><div class="bar" id="pages"></div><dialog></dialog>`
  const dialog=$('dialog')
  stop=()=>{clearInterval(timer);clearInterval(poll);watch?.();dialog.close()}
  let poll,reading=false
  const source=()=> (market==='wb'?'U РР ВБ':'U РР ОЗОН')+' → '+title+' · '+data.stamp+(data.adStamp||'')
  let blocked=()=>false
  const safe=()=>active()&&!blocked()&&!dialog.open&&window.PultTraffic.idle()&&
    !picked.size&&!data?.rows?.some(r=>drafts.has(ref(r)))&&!$('#target')?.value
  async function refresh(quiet=false){
   if(reading)return
   reading=true
   const serial=++seq
   const ads=market==='wb'&&!promos?api({action:'ads',market},active).catch(()=>null):null
   if(!quiet&&data)$('#origin').textContent=source()+' · Обновление…'
   try{
    let result
    try{result=await api({action:'list',market},active)}
    catch(e){if(!active()||![502,503,504].includes(e.status))throw e
     result=await api({action:'list',market},active)}
    if(!active()||serial!==seq)return
    if(!result.readonly||result.market!==market||!Array.isArray(result.rows)||!Array.isArray(result.actions))throw Error()
    if(quiet&&!safe())return false
    if(data&&Date.parse(result.at)<Date.parse(data.at))throw Error('older_snapshot')
    if(data?.at!==result.at)open.clear()
    data=result
    if(!promos)data.adStamp=' · Реклама из таблицы · '+(data.times?.[4]||'время среза неизвестно')
    if(identity)cache.set(bucket,data)
    $('#origin').textContent=source()
    if(quiet)window.PultTraffic.stable(render)
    else render()
    if(ads){
     const a=await ads
     if(quiet&&!safe())return false
     if(!active()||serial!==seq)return
     const next=data.rows.map(r=>({id:r.id}))
     const adStamp=wbAds(next,a?.snapshot)
     if(adStamp.complete){
      next.forEach(({ad,adLabel},i)=>Object.assign(data.rows[i],{ad,adLabel}))
      data.adStamp=adStamp.stamp
     }else data.adStamp+=' · свежие данные WB не подтверждены'
     $('#origin').textContent=source()
     if(flags.has(3)||selected.has('stock'))render()
    }
    return true
   }catch(err){
    if(!active())return
    if([401,403].includes(err.status)){clear();root.textContent='Нужен вход в Пульт';return}
    $('#origin').textContent=data?source()+' · Сбой обновления, показан прежний срез':'Источник временно недоступен. Повторная загрузка по кнопке «Обновить».'
   }finally{reading=false}
  }

















  const countDown=()=>{
   root.querySelectorAll('time[data-end]').forEach(t=>{
    const diff=Number(t.dataset.end)-Date.now()
    t.textContent=diff<=0?'Срок истёк, нужна сверка':Math.floor(diff/86400000)+' д '+Math.floor(diff/3600000)%24+' ч '+Math.floor(diff/60000)%60+' мин'
   })
  }
  const good=a=>a.status==='Текущая'&&a.eligible===true&&a.nextProfit>0&&a.profit>0&&a.nextProfit>=a.profit&&a.stock>0
  const edit=i=>button('edit','Исходные данные',`data-id="${i}"`)
  const ref=r=>JSON.stringify([market,r.key,r.id,r.cost,r.handling,r.logistics,r.fee,r.tax,r.base,r.discount])
  const picked=new Set()
  let eligible=[]
  const allowed=r=>r.verified&&calc(r)?.price===r.sheetPrice&&Number.isFinite(r.sheetPrice)
  function tally(){
   const all=$('#pickAll')
   all.checked=!!eligible.length&&picked.size===eligible.length
   all.disabled=!eligible.length
   all.indeterminate=!!picked.size&&!all.checked
   $('#count').textContent='Выбрано '+picked.size+' из '+eligible.length
   $('[data-do=batch]').disabled=!picked.size
   $('[data-do=unpick]').disabled=!picked.size
   for(const x of root.querySelectorAll('[data-pick]')){
    x.checked=picked.has(ref(data.rows[+x.dataset.pick]))
   }
  }
  root.onchange=e=>{
   if(promos||!data)return
   const x=e.target
   if(x.id==='metric'){$('.bulk [data-do=sign]').hidden=x.value==='price';return}
   if(x.id==='pickAll'){
    picked.clear()
    if(x.checked)for(const r of eligible)picked.add(ref(r))
   }else if(x.hasAttribute('data-pick')){
    const k=ref(data.rows[+x.dataset.pick])
    if(x.checked)picked.add(k);else picked.delete(k)
   }else return
   $('#batchNote').textContent=''
   tally()
  }
  function batch(){
   const targets=eligible.filter(r=>picked.has(ref(r)))
   const kind=$('#metric').value,text=$('#target').value.trim().replace(',','.')
   const note=$('#batchNote')
   if(!/^-?\d+(?:\.\d+)?$/.test(text)||!targets.length){note.textContent='Нужны строки и число';return}
   for(const r of targets){
    try{plan(r,kind,Number(text))}catch(e){note.textContent=r.article+' · '+e.message+' · Группа не изменена';return}
   }
   for(const r of targets)drafts.set(ref(r),{kind,text})
   if(!selected.has('main'))$('.blocks [data-block=main]').click()
   render()
   note.textContent='Рассчитано '+targets.length+' · Без отправки'
  }
  function update(tr,r){
   const draft=drafts.get(ref(r))
   const note=tr.querySelector('.proposal')
   if(!note)return
   const before=calc(r)
   let v=before,row=r,msg='',valid=true
   if(draft){
    try{
     const raw=draft.text.trim().replace(',','.')
     if(!/^-?\d+(?:\.\d+)?$/.test(raw))throw Error('Ввод числа…')
     ;({v,row}=plan(r,draft.kind,Number(raw)))
     msg='Расчёт · '+cash(before.price)+' → '+cash(v.price)+' · '+cash(v.profit)+' · '+pct(v.margin)
     const risks=Pricing.risks(before,v)
     if(risks.length)msg+=' · '+risks.join(' · ')
    }catch(e){valid=false;msg=e.message}
   }
   for(const x of tr.querySelectorAll('[data-kind]')){
    const k=x.dataset.kind
    const text=k===draft?.kind?draft.text:valid?cellNumber(v[k]*(k==='margin'?100:1)):''
    if(x.value!==text)x.value=text
   }
   for(const [k,val] of Object.entries({base:cash(row.base),discount:fmt(row.discount)+'%',shelf:draft?v.shelf.map(cash).join(' – ')||'—':typeof r.shelf==='number'?cash(r.shelf):r.shelf,share:pct(v.share),shipping:pct(v.shippingShare),cost:pct(v.costShare)})){
    const x=tr.querySelector('[data-val="'+k+'"]')
    if(x)x.textContent=valid?val:'—'
   }
   const cell=tr.querySelector('[data-kind=margin]')?.closest('td')
   if(cell)cell.className=!valid?'':v.profit<0?'bad':v.margin<.1?'warn':'ok'
   note.textContent=msg
   note.classList.toggle('warn',!valid||v.profit<0)
   tr.querySelector('[data-do=undo]').hidden=!draft
  }
  root.oninput=e=>{
   const x=e.target,k=x.dataset.kind
   if(!k||!active())return
   const r=data.rows[Number(x.dataset.row)]
   drafts.set(ref(r),{kind:k,text:x.value})
   update(x.closest('tr'),r)
  }
  root.onfocusin=e=>{if(e.target.dataset.kind)e.target.select()}
  function render(){
   if(!data)return
   const focus=document.activeElement
   const resume=focus?.dataset.kind&&root.contains(focus)?[focus.dataset.kind,focus.closest('tr').dataset.key,focus.selectionStart]:null
   const {actions,rows}=data
   const byArticle=new Map(rows.map(r=>[r.article,r]))
   const list=(promos?actions:rows).map((r,i)=>[r,i]).filter(([r])=>{
    if(promos&&(group!=='all'&&r.status!=='Текущая'||group==='plan'&&!r.plan))return false
    const m=promos?r.nextMargin:r.verified?calc(r)?.margin:null
    return (r.article+' '+(r.name||'')+' '+(r.sku||r.id||'')).toLowerCase().includes(q)&&
     (!flags.has(0)||r.stock>0)&&(!flags.has(1)||Number.isFinite(m)&&m<.1)&&(!flags.has(2)||Number.isFinite(m)&&m<0)&&
     (!flags.has(3)||byArticle.get(r.article)?.ad)&&(!flags.has(4)||r.conflict)
   })
   if(!promos){
    eligible=list.map(x=>x[0]).filter(allowed)
    const included=new Set(eligible.map(ref))
    for(const k of picked)if(!included.has(k))picked.delete(k)
   }
   const promoHeaders=['Артикул / размер','План','Сейчас','В акции','Прибыль за шт.','Маржа','Рост заказов¹','Акция','Остаток / всего','Порог / лимит','Начало и конец · ЕКБ','Возврат цены','Участие / ограничения','Источник']
   const groups={main:['Артикул','Цена','Прибыль / шт.','Маржа','Витрина','Розничная','Скидка','Остаток','Статус',''],cost:['Артикул','Себестоимость','Обработка','Налог и НДС','Комиссия и др.','Логистика','Доля логистики','Доля себест.','Затраты',''],stock:['Артикул','Остаток','Выкуп','Реклама',...(rows[0]?.dates||['Заказы','Заказы']),'Динамика',''],slots:['Артикул',...Array.from({length:5},(_,i)=>'А'+(i+1)+' · цена / прибыль / маржа')]}
   const cols=keys.filter(g=>selected.has(g)).flatMap(g=>groups[g].slice(1).map((title,j)=>({title,j,g})).filter(c=>c.title&&!(g==='stock'&&c.j===0&&selected.has('main'))))
   const headers=promos?promoHeaders:['Артикул',...cols.map(c=>c.title)]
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
    const getCells=group=>group==='main'?['<b>'+cash(r.sheetPrice)+'</b>',cash(v?.profit),pct(v?.margin),(typeof r.shelf==='number'?cash(r.shelf):esc(r.shelf)),cash(r.base),fmt(r.discount)+'%',fmt(r.stock)+(r.conflict?'<small class=warn>По размерам '+fmt(r.breakdownTotal)+'</small>':''),esc(r.status),edit(i)]:
     group==='cost'?[cash(r.cost),market==='wb'?'—':cash(r.handling),pct(r.tax),pct(r.fee),cash(r.logistics),pct(v?.shippingShare),pct(v?.costShare),pct(v?.share),edit(i)]:
     group==='stock'?[fmt(r.stock)+(r.conflict?'<small class=warn>По размерам '+fmt(r.breakdownTotal)+'</small>':''),pct(r.buyout),esc(r.adLabel??'Нет данных'),...r.orders.map(fmt),pct(r.orders[0]>0&&Number.isFinite(r.orders[1])?r.orders[1]/r.orders[0]-1:null),edit(i)]:
     r.slots.map(s=>esc(typeof s[1]==='number'?fmt(s[1]):s[1])+' / '+esc(s[2]&&typeof s[2]==='number'?fmt(s[2]):s[2])+' / '+(typeof s[3]==='number'?pct(s[3]):esc(s[3])))

    const values={},editable=v&&v.price===r.sheetPrice
    const cells=cols.map(({g,j})=>{
     const val=(values[g]??=getCells(g))[j]??'—'
     if(!editable)return val
     if(g==='main'&&j<3)return '<input class="inline" inputmode="decimal" autocomplete="off" data-kind="'+['price','profit','margin'][j]+'" data-row="'+i+'" aria-label="'+esc(groups.main[j+1]+' · '+r.article)+'">'+(j===2?' %':' ₽')+(j?button('sign','±','aria-label="Сменить знак · '+esc(groups.main[j+1]+' · '+r.article)+'"'):'')
     const k=g==='main'?({3:'shelf',4:'base',5:'discount'})[j]:g==='cost'?({5:'shipping',6:'cost',7:'share'})[j]:null
     return k?'<span data-val="'+k+'">'+val+'</span>':val
    })
    const low=market==='wb'&&Number.isFinite(r.stock)&&r.stock<=50
    return `<tr data-index="${i}" data-key="${esc(r.key)}" class="${low?'low-stock':''}"><td><label class="pick"><input type="checkbox" data-pick="${i}" aria-label="Выбрать ${esc(r.article)}" ${editable?'':'disabled'}></label>${button('expand' ,(expanded?'− ':'+ ')+r.article,`class="link" data-id="${i}" aria-expanded="${expanded}"`)}<small>${esc(r.category)+(r.conflict?'<small class=warn>⚠ Остатки '+fmt(r.stock)+' / '+fmt(r.breakdownTotal)+'</small>':'')}</small>${edit(i)}${editable?'<small class="proposal" aria-live="polite"></small><button data-do="undo" hidden>Сбросить</button>':""}</td>${cells.map((s,j)=>`<td class="${cols[j].g==='stock'&&cols[j].j===2?(r.ad?'wb-ad active-ad':'wb-ad'):cols[j].g==='main'&&cols[j].j===2?(!v?'':v.margin<0?'bad':v?.margin<.1?'warn':'ok'):''}">${s}</td>`).join('')}</tr>`+
     (!expanded?'':children.length?children.map((x,j)=>`<tr class="sub"><td>Размер ${esc(x.size)}</td><td colspan="${headers.length-1}" style="text-align:left;white-space:normal">Цена из «Акций» ${cash(x.price)} · Остаток ${fmt(x.stock)} шт. · ${esc(x.source)} ${x.independent?button('edit','Расчёт',`data-id="${i}" data-size="${j}"`):''}</td></tr>`).join(''):`<tr><td>Размеры</td><td colspan="${headers.length-1}" style="text-align:left">Нет подтверждённой разбивки</td></tr>`)
   }).join('')
   $('[role=status]').textContent=warning||('Найдено '+list.length+(promos?' · Только просмотр плана. ¹ При неизменном выкупе и сопоставимых затратах.':' · Цена, прибыль и маржа редактируются в строке · Отправка только после подтверждения'))
   $('.sheet').innerHTML='<table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table>'
   // Compact cards use the same columns as the desktop sheet, including custom filters.
   for(const tr of $('.sheet tbody').rows){
    if(tr.classList.contains('sub'))continue
    for(const cell of tr.cells)if(cell.cellIndex)cell.dataset.label=headers[cell.cellIndex]
   }
   for(const tr of root.querySelectorAll('tr[data-index]')){
    update(tr,rows[+tr.dataset.index])
    if(resume&&resume[1]===tr.dataset.key){
     const x=tr.querySelector('[data-kind='+resume[0]+']')
     x?.focus({preventScroll:true});x?.setSelectionRange(resume[2],resume[2])
    }
   }
   $('#pages').innerHTML=(page?button('prev','Назад'):'')+((page+1)*40<list.length?button('next','Далее'):'')+(promos?'<small>Зелёный — цена проходит порог. Жёлтый — потеря маржи менее 3 п. п. Красный — более 5 п. п.</small>':'')
   if(!promos)tally()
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
   if(action==='sign'){
    const x=e.target.previousElementSibling
    if(!x?.matches('input')||!['profit','margin'].includes(x.dataset.kind||$('#metric').value))return
    const value=x.value.trim()
    x.value=value.startsWith('-')?value.slice(1):'-'+value
    x.dispatchEvent(new Event('input',{bubbles:true}))
    x.focus()
    x.setSelectionRange(x.value.length,x.value.length)
    return
   }
   if(action==='batch')return batch()
   if(action==='unpick'){picked.clear();$('#batchNote').textContent='';return tally()}
   const i=Number(id)
   if(action==='undo'){const tr=e.target.closest('tr'),r=data.rows[+tr.dataset.index];drafts.delete(ref(r));update(tr,r);return}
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
  if(promos)$('select').onchange=e=>{group=e.target.value;page=0;render()}
  else{
   const sync=()=>root.querySelectorAll('[data-block]').forEach(x=>{
    const k=x.dataset.block
    x.checked=k==='all'?selected.size===keys.length:selected.has(k)
    x.indeterminate=k==='all'&&selected.size>1&&selected.size<keys.length
    x.disabled=k!=='all'&&x.checked&&selected.size===1
   })
   sync()
   $('.blocks').onchange=e=>{
    const k=e.target.dataset.block
    if(k==='all'){selected.clear();for(const g of e.target.checked?keys:['main'])selected.add(g)}
    else if(e.target.checked)selected.add(k)
    else if(selected.size>1)selected.delete(k)
    sync();render()
   }
  }
  if(identity&&cache.has(bucket)){data=cache.get(bucket);render()}
  if(!promos){
   const panel=$('#priceSend')
   let task=null,sending=false
   blocked=()=>sending||!terminal()
   const labels={pending:'Ожидается сверка с площадкой',preparing:'Сверяем цены и размеры',review:'Проверка перед отправкой',approved:'Подтверждено, ожидается отправка',executing:'Обработка на площадке',verifying:'Сверяем результат на площадке',verified:'Площадка и таблица подтверждены',blocked:'Отправка заблокирована',expired:'Время подтверждения истекло',cancelled:'Отменено',needs_review:'Результат требует сверки. Повтор отключён',sync_pending:'Площадка подтверждена. Нужна сверка таблицы'}
   const terminal=()=>!task||['expired','cancelled','verified','blocked'].includes(task.state)
   const actionBtn=(key,text)=>'<button type="button" data-send="'+key+'">'+esc(text)+'</button>'
   function draw(){
    const state=task?.state
    let html=task?'<strong>'+esc(names[market]+' · '+labels[state])+'</strong> '+esc(task.detail||''):''
    if(state==='review'){
     const lines=task.document.lines
     html+='<p>Изменится цена продавца на '+names[market]+'. Срок подтверждения до '+new Date(task.expires).toLocaleTimeString('ru-RU',{timeZone:'Asia/Yekaterinburg'})+' ЕКБ. Суммы за штуку.</p>'
     for(const r of lines){
      const stats=v=>esc(v.exact??v.price)+' ₽ · прибыль '+Number(v.exactProfit??v.profit).toFixed(2)+' ₽ · маржа '+Number(v.exactMargin??v.margin).toFixed(2)+'%'
      html+='<div class="offer"><b>'+esc(r.article)+'</b> · '+esc(r.sizes?.join(', ')||r.ids.join(', '))+'<br>Было '+stats(r.before)+'<br>Будет '+stats(r.after)+'<br>База '+esc(String(r.oldBase))+' → '+esc(String(r.base))+' ₽ · скидка '+esc(String(r.oldDiscount))+' → '+esc(String(r.discount))+'%</div>'
     }
     html+=task.loss&&task.loss_ack!==task.digest?actionBtn('accept_loss','Отдельно подтверждаю указанный убыток'):actionBtn('confirm','Подтверждаю изменение цен на '+names[market])
    }
    if(['pending','preparing','review'].includes(state))html+=actionBtn('cancel','Отменить')
    if(terminal())html+=actionBtn('prepare','Сверить выбранные цены с '+names[market])
    panel.innerHTML=html+actionBtn('status','Статус отправки')+'<span role="alert"></span>'
   }
   async function run(action){
    if(sending||!active())return
    sending=true
    const command={action,id:task?.id,digest:task?.digest}
    try{
     if(action==='prepare'){
      const rows=data?.rows.filter(r=>picked.size?picked.has(ref(r)):drafts.has(ref(r)))||[]
      if(!rows.length||picked.size&&rows.length!==picked.size)throw 'Нужны изменённые строки. Для группы сначала нужен расчёт.'
      command.targets=rows.map(r=>{
       const d=drafts.get(ref(r)),raw=d?.text.trim().replace(',','.')
       if(!allowed(r)||!d||!(/^-?\d+(?:\.\d+)?$/.test(raw)))throw 'Нет расчёта для '+r.article
       const {row,v}=plan(r,d.kind,Number(raw))
       if(v.price===r.sheetPrice)throw 'Цена не изменилась у '+r.article
       return {key:r.key,base:row.base,discount:row.discount,price:v.price,source:ref(r)}
      })
     }
     panel.querySelectorAll('button').forEach(b=>b.disabled=true)
     const res=await api({action:'operation',command},active)
     if(!active()||!Object.hasOwn(res,'task'))return
     const done=res.task?.state==='verified'&&task?.state!=='verified'
     task=res.task
     draw()
     if(done)refresh()
    }catch(e){
     if(!active())return
     if([401,403].includes(e.status)){clear();root.textContent='Нужен вход в Пульт';return}
     panel.querySelector('[role=alert]').textContent=typeof e==='string'?e:'Нет подтверждения. Нужна проверка статуса.'
     if(typeof e!=='string')panel.querySelector('[data-send=status]').disabled=false
    }finally{sending=false}
   }
   panel.onclick=e=>{if(e.target.dataset.send)run(e.target.dataset.send)}
   draw()
   run('status')
   poll=setInterval(()=>{if(!document.hidden&&!terminal()&&!['review','needs_review','sync_pending'].includes(task.state))run('status')},12000)
  }

  syncActive=()=>{
   if(!active()||reading||!identity||identity!==owner())return false
   if(!safe()){
    if(data)$('#origin').textContent=source()+' · Есть обновление. Ваши правки сохранены на экране.'
    return false
   }
   return refresh(true)
  }
  timer=setInterval(countDown,30000)
  refresh()
 }
 return {show,sync:()=>syncActive()}
})()
