window.PultMarketTests = (() => {
  let request, signedIn, active = false, generation = 0, observer;
  const urls = new Set();
  const feed = () => document.getElementById('tests-feed');
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    return node;
  };
  const date = value => value && Number.isFinite(Date.parse(value)) ?
    new Intl.DateTimeFormat('ru-RU', {dateStyle:'short', timeStyle:'short', timeZone:'Asia/Yekaterinburg'}).format(new Date(value)) : '—';
  const num = value => Number.isFinite(value) ? value.toLocaleString('ru-RU', {maximumFractionDigits:2}) : '—';
  function clear() {
    generation++;
    observer?.disconnect();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    feed().replaceChildren();
  }
  function card(doc, current) {
    const events = doc.events.filter(e => e.simulated !== true && e.actual_at &&
      ((e.type === 'switch' && e.display_confirmed === true) || (e.type === 'measurement_start' && e.confirmed === true)))
      .sort((a,b) => Date.parse(a.actual_at)-Date.parse(b.actual_at));
    const status = ({completed:'Завершён', stopped:'Остановлен', rollback:'Возврат'})[doc.status] || (doc.events.some(e=>e.type==='measurement_end' && e.confirmed===true && e.simulated===false) ? 'Завершён' : events.length ? 'Запущен' : 'Запланирован');
    const row = el('details'), headline = el('summary');
    headline.append(el('strong', doc.test_number || doc.id), el('span', doc.title || doc.plan.product.name), el('span',status));
    row.append(headline, el('p','SKU '+doc.plan.product.sku+' · План '+date(doc.plan.planned_start)+' · Факт '+date(events[0]?.actual_at)+' ЕКБ'));
    headline.append(el('small','План '+date(doc.plan.planned_start)+' · Факт '+date(events[0]?.actual_at)+' ЕКБ'));
    const photos = el('div'); photos.className = 'test-photos';
    row.append(photos);
    row.addEventListener('toggle', () => {
      if (!row.open || photos.childElementCount || !current()) return;
      for (const [key,v] of Object.entries(doc.plan.variants)) {
        const box = el('article'), img = el('img');
        img.alt = 'Вариант '+(v.letter || key); img.loading = 'lazy';
        if (v.asset_sha256) {img.dataset.hash = v.asset_sha256; box.append(img); observer.observe(img);}
        box.append(el('h3',img.alt), el('p','План '+date(v.planned_start)+' · Факт '+date(events.find(e=>e.variant===key)?.actual_at)));
        const report = [...doc.statistics].reverse().find(s=>s.photo_attribution_verified === true && s.granularity === 'INTERVAL' && s.rows.some(r=>r.variant===key));
        const rows = (report?.rows || []).filter(r=>r.variant===key).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
        const valid = rows.length && rows.every((r,i)=>Date.parse(r.end)>Date.parse(r.start) && (!i || Date.parse(r.start)>=Date.parse(rows[i-1].end)));
        const sum = k => valid && rows.every(r=>Number.isFinite(r[k])) ? rows.reduce((a,r)=>a+r[k],0) : null;
        const views=sum('views'), clicks=sum('clicks'), spend=sum('expense');
        const metrics=el('dl');
        for(const [label,value] of Object.entries({'Показы':num(views),'Клики':num(clicks),'CTR, %':num(views>0 && clicks!=null?100*clicks/views:null),'Корзины':num(sum('carts')),'Прямые заказы':num(sum('direct_orders')),'Расход, ₽':num(spend),'CPC, ₽':num(clicks>0 && spend!=null?spend/clicks:null),'Период':valid?rows.map(r=>date(r.start)+' – '+date(r.end)).join(', '):'—','Источник':valid?report.source:'—'})) metrics.append(el('dt',label),el('dd',value));
        box.append(metrics); photos.append(box);
      }
    });
    return row;
  }
  async function refresh() {
    clear();
    if (!active) return;
    if (!signedIn()) {feed().textContent='Войдите в Пульт для просмотра тестов.'; return;}
    const version=generation, current=()=>active && generation===version && signedIn();
    feed().textContent='Загружаем тесты…';
    try {
      const data=await request('',current);
      if (!current()) return;
      observer=new IntersectionObserver(entries=>entries.forEach(async ({target,isIntersecting})=>{
        if(!isIntersecting) return;
        observer.unobserve(target);
        try {
          const file=await request('?file='+target.dataset.hash,current);
          if(!current()) return;
          const blob=new Blob([Uint8Array.from(atob(file.data_base64),c=>c.charCodeAt(0))],{type:file.mime});
          const url=URL.createObjectURL(blob); urls.add(url);target.src=url;
        } catch {if(current()) target.alt+=' · фото недоступно';}
      }));
      const docs=data.experiments.map(r=>r.document).filter(d=>d.market==='ozon' && !d.simulated &&
        (d.source_kind==='site-plans' || d.pilot_decision?.verified_record?.decision==='approve' && d.events.some(e=>e.actual_at && e.display_confirmed && !e.simulated)));
      feed().replaceChildren(...docs.map(d=>card(d,current)));
      if(!docs.length) feed().textContent='Тестов пока нет.';
    } catch {if(current()) feed().textContent='Не удалось загрузить тесты. Нажмите «Обновить».';}
  }
  return {mount(fetcher,session){request=fetcher;signedIn=session;document.getElementById('reload-tests').onclick=refresh;
    window.addEventListener('pult-session',refresh);window.addEventListener('storage',e=>{if(!e.key||e.key==='pult-upravleniya:owner-session:v1')refresh();});},
    show(value){active=value;void refresh();}};
})();
