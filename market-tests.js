window.PultMarketTests = (() => {
  let market, request, signedIn, active = false, generation = 0, observer;
  let refreshing=false, checking=false, lastData='';
  const urls = new Set();
  const feed = () => document.getElementById('tests-feed');
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    return node;
  };
  const date = value => value && Number.isFinite(Date.parse(value)) ?
    new Intl.DateTimeFormat('ru-RU', {dateStyle:'short', timeStyle:'short', timeZone:'Asia/Yekaterinburg'}).format(new Date(value)) : '—';
  function periodLabel(rows) {
    return date(rows[0].start)+' — '+date(rows.at(-1).end)+' ЕКБ';
  }
  function wbPeriod(result) {
    if (result.start && result.end && Date.parse(result.end)>=Date.parse(result.start)) return periodLabel([result]);
    const text=String(result.period || '—');
    const times=text.match(/\d{2}\.\d{2}\.\d{4},?\s+\d{2}:\d{2}/g);
    return times?.length>=2 ? times[0]+' — '+times.at(-1)+' ЕКБ' : text;
  }
  let stamp='';
  const num = value => Number.isFinite(value) ? value.toLocaleString('ru-RU', {maximumFractionDigits:2}) : '—';
  const labels={running:'В работе',stopped:'Остановлены',completed:'Завершены',planned:'Запланированы'};
  let selected='running', tabs, empty;
  function category(doc) {
    if(doc.stages||/^заверш/i.test(doc.wb_status))return 'completed';
    if(['stopped','rollback'].includes(doc.status)||/^останов/i.test(doc.wb_status))return 'stopped';
    if(doc.status==='completed'||
       doc.events.some(e=>e.type==='measurement_end' && e.confirmed===true && e.simulated===false))return 'completed';
    if(doc.status==='running'||/^(запущен|идёт|в работе)/i.test(doc.wb_status)||
       doc.events.some(e=>!e.simulated&&e.actual_at&&((e.type==='switch'&&e.display_confirmed===true)||
       (e.type==='measurement_start'&&e.confirmed===true))))return 'running';
    return 'planned';
  }
  function applyTabs(){
    if(!tabs){
      tabs=el('div');
      tabs.setAttribute('role','group');
      tabs.setAttribute('aria-label','Статус А/Б-тестов');
      tabs.style.cssText='display:flex;gap:8px;flex-wrap:wrap;margin:16px 0';
      empty=el('p');
      feed().before(tabs,empty);
      for(const key of Object.keys(labels)){
        const button=el('button');
        button.type='button';button.className='button';button.dataset.group=key;
        button.setAttribute('aria-controls','tests-feed');
        button.onclick=()=>{selected=key;applyTabs();};
        tabs.append(button);
      }
    }
    const rows=[...feed().children];
    const count={running:0,planned:0,stopped:0,completed:0};
    for(const row of rows)count[row.dataset.group]++;
    if(selected==='planned'&&!count.planned)selected='running';
    for(const button of tabs.children){
      const key=button.dataset.group, chosen=key===selected;
      button.hidden=key==='planned'&&!count[key];
      button.setAttribute('aria-pressed',String(chosen));
      button.style.background=chosen?'#0d5949':'white';
      button.style.color=chosen?'white':'#0d5949';
      const title=labels[key]+' ('+count[key]+')';
      if(button.textContent!==title)button.textContent=title;
    }
    for(const row of rows)row.hidden=row.dataset.group!==selected;
    empty.hidden=!!count[selected];
    empty.textContent=({running:'Нет тестов в работе.',stopped:'Нет остановленных тестов.',completed:'Нет завершённых тестов.'})[selected]||'';
  }
  function clear() {
    tabs?.remove();empty?.remove();tabs=empty=null;
    generation++; stamp='';
    lastData='';
    observer?.disconnect();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    feed().replaceChildren();
  }
  function wbMetrics(result = {}) {
    const metrics = el('dl');
    const {views, clicks, expense} = result;
    const values = {
      'Показы': num(views), 'Клики': num(clicks),
      'CTR, %': num(views > 0 && Number.isFinite(clicks) ? 100 * clicks / views : null),
      'Корзины': num(result.carts), 'Заказы': num(result.orders), 'Расход, ₽': num(expense),
      'CPC, ₽': num(clicks > 0 && Number.isFinite(expense) ? expense / clicks : null),
      'Период': wbPeriod(result)
    };
    for (const [name, value] of Object.entries(values)) metrics.append(el('dt',name),el('dd',value));
    return metrics;
  }
  function thresholdMode(doc) {
    return doc.plan.rotation_mode === 'confirmed_ad_impressions' &&
      (doc.market === 'ozon' || Boolean(doc.plan.rotation_source?.trim())) &&
      Object.values(doc.plan.variants).every(v => Number.isSafeInteger(v.min_impressions) && v.min_impressions > 0);
  }
  function addProgress(box, target, seen) {
    const known = Number.isSafeInteger(seen) && seen >= 0;
    box.append(el('p', 'Рекламные показы: '+(known ? num(seen) : '—')+' / '+num(target)));
    if (known) {
      const bar = el('progress');
      bar.max = target;
      bar.value = Math.min(seen, target);
      bar.setAttribute('aria-label','Прогресс по показам фото');
      box.append(bar);
    }
  }
  function confirmedViews(reports, variant) {
    const intervals = new Map();
    for (const report of reports) {
      if (report.photo_attribution_verified !== true || report.granularity !== 'INTERVAL' || report.simulated === true) continue;
      for (const r of report.rows.filter(r=>r.variant===variant)) {
        const start=Date.parse(r.start), end=Date.parse(r.end), key=start+'/'+end;
        if (!Number.isFinite(start) || !(end>start) || !Number.isSafeInteger(r.views) || r.views<0 ||
            (intervals.has(key) && intervals.get(key).views!==r.views)) return null;
        intervals.set(key,{start,end,views:r.views});
      }
    }
    const rows=[...intervals.values()].sort((a,b)=>a.start-b.start);
    if (!rows.length || rows.some((r,i)=>i && r.start<rows[i-1].end)) return null;
    return rows.reduce((sum,r)=>sum+r.views,0);
  }
  function card(doc, current, numbers, editable) {
    const events = doc.events.filter(e => e.simulated !== true && e.actual_at &&
      ((e.type === 'switch' && e.display_confirmed === true) || (e.type === 'measurement_start' && e.confirmed === true)))
      .sort((a,b) => Date.parse(a.actual_at)-Date.parse(b.actual_at));
    const status = ({completed:'Завершён', stopped:'Остановлен', rollback:'Возврат'})[doc.status] || (doc.events.some(e=>e.type==='measurement_end' && e.confirmed===true && e.simulated===false) ? 'Завершён' : events.length ? 'Запущен' : 'Запланирован');
    const row = el('details'), headline = el('summary');
    headline.append(el('strong', doc.test_number || doc.id), el('span', doc.title || doc.plan.product.name), el('span',doc.wb_status || (doc.status==='running'&&status==='Запланирован'?'Запущен':status)));
    const wb = doc.market === 'wb';
    const actual = doc.actual_start || events[0]?.actual_at;
    const actualText = actual ? date(actual) : doc.actual_date ? doc.actual_date.split('-').reverse().join('.') : '—';
    const threshold = editable || thresholdMode(doc);
    const planned = threshold && doc.plan.after_test_id ? 'после '+(numbers.get(doc.plan.after_test_id)||doc.plan.after_test_id)
      : threshold && doc.plan.target_date ? 'цель на '+doc.plan.target_date.split('-').reverse().join('.') : date(doc.plan.planned_start);
    const timing = 'План '+planned+' · Факт '+actualText+' ЕКБ';
    headline.append(el('small',timing));
    row.append(headline, el('p',wb ? 'Артикул WB '+doc.plan.product.nm_id : 'SKU '+doc.plan.product.sku));
    if (threshold) row.append(el('p','Смена фото по достижении порога рекламных показов, без привязки к суткам.'));
    if (editable) {
      const form = el('form'), label = el('label','Порог показов на фото '), input = el('input');
      input.type = 'number'; input.min = '1'; input.step = '1'; input.required = true;
      const limits = Object.values(doc.plan.variants).map(v=>v.min_impressions ?? doc.plan.impression_limit_per_photo ?? 400);
      input.value = limits.every(n=>n===limits[0]) ? String(limits[0]) : '';
      const save = el('button','Сохранить'), feedback = el('span');
      feedback.setAttribute('role','status'); label.append(input); form.append(label,save,feedback); row.append(form);
      const originalLimit=input.value;
      input.addEventListener('input',()=>form.toggleAttribute('data-edited',input.value!==originalLimit));
      form.onsubmit = async event => {
        event.preventDefault();
        const limit = input.valueAsNumber;
        if (!current() || save.disabled || !Number.isSafeInteger(limit) || limit<1) return;
        save.disabled=true; feedback.textContent='Сохраняем…';
        try {
          await request('',current,{operation:'set_threshold',id:doc.id,revision:doc.revision,limit});
          if (current()) await refresh(doc.id);
        } catch (error) {
          if (current()) feedback.textContent=error.status===409 ? 'План изменился. Обновите раздел.' : 'Сохранение не подтверждено. Обновите раздел и проверьте порог.';
        }
      };
    }
    if (doc.stages) {
      headline.firstElementChild.textContent='Артикул '+doc.plan.product.nm_id;
      headline.lastElementChild.textContent='Начало '+actualText+' ЕКБ · '+doc.stages.map(pair).join(' → ');
      row.lastElementChild.remove();
      for (const stage of doc.stages) {
        const start=stage.actual_start ? date(stage.actual_start) : stage.actual_date.split('-').reverse().join('.');
        const info=el('p');
        info.append(el('strong',pair(stage)+' · '),stage.method+' № '+stage.test_number+' · '+start+' ЕКБ · '+stage.wb_status+'. '+(stage.notes||''));
        row.append(info);
      }
    }
    if (wb && !doc.stages && doc.method) row.append(el('p',doc.method));
    if (wb && !doc.stages && doc.notes) row.append(el('p',doc.notes));
    const photos = el('div'); photos.className = 'test-photos';
    row.append(photos);
    row.dataset.liveId=doc.id;row.dataset.group=category(doc);
    function populate() {
      if (!row.open || photos.childElementCount || !current()) return;
      for (const [key,v] of Object.entries(doc.plan.variants)) {
        const box = el('article'), img = el('img');
        box.dataset.liveId=doc.id+'-'+key;
        img.alt = 'Вариант '+(v.letter || key); img.loading = 'lazy'; img.style.cssText='width:100%;max-width:180px;aspect-ratio:3/4;height:auto;object-fit:contain;margin-inline:auto;display:block';
        if (v.asset_sha256) {img.dataset.hash = v.asset_sha256; box.append(img); observer.observe(img);}
        if (wb) {
          box.append(el('h3',img.alt));
          if (doc.stages) {
            for (const {stage,result} of v.rounds) {
              box.append(el('strong',pair(stage)+' · '+stage.method),wbMetrics(result));
            }
          } else box.append(wbMetrics(v.result));
          if (threshold) {
            box.append(el('p','Факт '+date(v.actual_start || events.find(e=>e.variant===key)?.actual_at)+' ЕКБ'));
            addProgress(box,v.min_impressions ?? doc.plan.impression_limit_per_photo ?? 400,v.result?.ad_impressions_verified===true ? v.result.views : null);
          }
          photos.append(box);
          continue;
        }
        box.append(el('h3',img.alt));
        const reports = doc.statistics.filter(r=>r.photo_attribution_verified === true &&
          r.granularity === 'INTERVAL' && r.simulated !== true && r.rows.some(x=>x.variant===key));
        const scope = doc.ad_scope?.sizes_by_sku;
        const groups = new Map();
        for (const report of reports) {
          const ids = report.size_skus;
          const group = Array.isArray(ids) && ids.length ? [...ids].sort().join(',') : '';
          if (!groups.has(group)) groups.set(group, []);
          groups.get(group).push(report);
        }
        // The latest cumulative interval report describes a single variant and ad composition.
        const currentGroup = scope && Object.keys(scope).length > 1 && !['stopped','completed'].includes(doc.status)
          ? Object.keys(scope).sort().join(',') : [...groups.keys()].at(-1) || '';
        const continued = {"ozon-6603001327-20270105": ["B", "2026-12-27T05:43:00+00:00", 24, 2], "ozon-6603001350-20261226": ["A", "2026-12-27T05:58:00+00:00", 243, 14], "ozon-6603001533-20261226": ["A", "2026-12-27T05:29:00+00:00", 313, 21]}[doc.id];
        const join = continued && continued[0]===key;
        const previous = join && groups.get('')?.slice().reverse().find(r=>r.rows.at(-1)?.end===continued[1]);
        const priorRows = previous ? previous.rows.filter(r=>r.variant===key) : [];
        const merge = join && confirmedViews(previous?[previous]:[],key)===continued[2] &&
          priorRows.reduce((n,r)=>n+r.clicks,0)===continued[3];
        function results(target, group, current) {
          const batch = groups.get(group) || [];
          const report = batch.at(-1);
          const combine = current && merge && group;
          const rows = [...(combine ? priorRows : []), ...(report?.rows || [])].filter(r=>r.variant===key).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
          const start = group ? rows[0]?.start : events.find(e=>e.variant===key)?.actual_at;
          target.append(el('p','План '+date(v.planned_start)+' · Факт '+date(start)));
          if (group) target.append(el('p','Размеры замера: '+group.split(',').map(id=>scope?.[id] || 'SKU '+id).sort().join(', ')));
          if (combine) target.append(el('p','До расширения — исходный размер. Показы учтены в итоге.'));
          const valid = rows.length && rows.every((r,i)=>Date.parse(r.end)>Date.parse(r.start) && (!i || Date.parse(r.start)>=Date.parse(rows[i-1].end)));
          const sum = k => valid && rows.every(r=>Number.isFinite(r[k])) ? rows.reduce((a,r)=>a+r[k],0) : null;
          const views=sum('views'), clicks=sum('clicks'), spend=sum('expense');
          const metrics=el('dl');
          for(const [label,value] of Object.entries({'Показы':num(views),'Клики':num(clicks),'CTR, %':num(views>0 && clicks!=null?100*clicks/views:null),'Корзины':num(sum('carts')),'Прямые заказы':num(sum('direct_orders')),'Расход, ₽':num(spend),'CPC, ₽':num(clicks>0 && spend!=null?spend/clicks:null),'Период':valid?periodLabel(rows):'—'})) metrics.append(el('dt',label),el('dd',value));
          if (threshold && current) addProgress(target,v.min_impressions ?? doc.plan.impression_limit_per_photo ?? 400,
            combine ? confirmedViews(report ? [previous,report] : [previous],key) : confirmedViews(group ? (report ? [report] : []) : batch,key));
          target.append(metrics);
        }
        results(box,currentGroup,true);
        for (const group of groups.keys()) if (group!==currentGroup && !(merge && currentGroup && !group)) {
          const archive=el('details');
          archive.append(el('summary','Прежний замер · '+(group ? 'другой состав' : 'SKU '+doc.plan.product.sku)));
          results(archive,group,false);
          box.append(archive);
        }
        photos.append(box);
      }
    }
    row.addEventListener('toggle',populate);
    row.populate=populate;
    return row;
  }
  // Explicit historical membership only. Never merge future tests by SKU or title.
  const archiveKeys = [
    "54ec3aa2a1b6acb548f68450a6210a04c683d6be949a145e812d009ba3d3fcab",
    "cdb132434768e8e8c57546229a6d33a722b41e6992f77abf56cc5adef5fbdb19",
    "c0464df8a1a18d2263c2983650ea07379fd9555a1538f1e1eee153c170aad50c",
    "68f2f64ac0cc8cc8e477601966f114562e1ab9a7c97d4f7ccc009084a8b9ff2a"
];
  async function groupArchive(docs, editableIds) {
    if (!window.crypto?.subtle) return docs;
    const stages = [];
    for (const doc of docs) {
      if (doc.market !== 'wb' || doc.status !== 'stopped' || editableIds.has(doc.id)) continue;
      const key = new TextEncoder().encode(doc.plan.product.nm_id+'|'+doc.id);
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',key));
      const index = archiveKeys.indexOf(Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''));
      if (index < 0) continue;
      if (stages[index]) return docs;
      stages[index] = doc;
    }
    if (!archiveKeys.every((_,i)=>stages[i] && category(stages[i])==='completed')) return docs;
    const photos = new Map();
    for (const stage of stages) {
      for (const v of Object.values(stage.plan.variants)) {
        if (!v.asset_sha256 || !v.letter) return docs;
        const key = v.letter+'|'+v.asset_sha256;
        if (!photos.has(key)) photos.set(key,{...v,rounds:[]});
        photos.get(key).rounds.push({stage,result:v.result});
      }
    }
    const first=stages[0];
    const series={...first,title:first.plan.product.name,wb_status:'Завершён',stages,
      plan:{...first.plan,variants:Object.fromEntries(photos)}};
    return docs.flatMap(d=>d===first?[series]:stages.includes(d)?[]:[d]);
  }
  const pair = stage => Object.values(stage.plan.variants).map(v=>v.letter).join('/');
  // A statistics-only change must not detach a loaded image, even briefly.
  function patchMetrics(row,next){
    if(market!=='ozon'||row.querySelector('form')||next.querySelector('form'))return false;
    const oldNodes=[...row.querySelectorAll('*')], fresh=[...next.querySelectorAll('*')];
    if(oldNodes.length!==fresh.length||oldNodes.some((n,i)=>n.tagName!==fresh[i].tagName||
        n.dataset.hash!==fresh[i].dataset.hash||n.childElementCount!==fresh[i].childElementCount))return false;
    fresh.forEach((n,i)=>{
      const old=oldNodes[i];
      if(n.tagName==='IMG'){observer.unobserve(n);return;}
      if(n.tagName==='PROGRESS'){old.max=n.max;old.value=n.value;return;}
      if(!n.childElementCount&&old.textContent!==n.textContent)old.textContent=n.textContent;
    });
    return true;
  }
  function updateRows(visible,numbers,editableIds,current){
    const root=feed(), old=new Map(Array.from(root.children,n=>[n.dataset.liveId,n]));
    const keep=new Set();
    visible.forEach((d,i)=>{
      let row=old.get(d.id);
      const signature=JSON.stringify([d,editableIds.has(d.id),numbers.get(d.plan.after_test_id)]);
      if(row?.signature!==signature){
        const next=card(d,current,numbers,editableIds.has(d.id));
        next.signature=signature;
        if(row?.open){
          next.open=true;next.populate();
          if(patchMetrics(row,next)){
            row.signature=signature;
          }else{
          const images=new Map(Array.from(row.querySelectorAll('img[data-hash]'),n=>[n.dataset.hash,n]));
          for(const img of next.querySelectorAll('img[data-hash]')){
            const prev=images.get(img.dataset.hash);
            if(prev){observer.unobserve(img);img.replaceWith(prev);images.delete(img.dataset.hash);}
          }
          if(market==='ozon'){
            // Keep the actual opened details and its horizontal photo strip.
            const strip=row.querySelector('.test-photos'), refreshed=next.querySelector('.test-photos');
            strip.replaceChildren(...refreshed.childNodes);
            refreshed.replaceWith(strip);
            row.replaceChildren(...next.childNodes);
            row.signature=signature;
          }else{row.replaceWith(next);row=next;}
          }
        }else if(row){row.replaceWith(next);row=next;}
        else row=next;
      }
      row.dataset.group=category(d);
      keep.add(row);
      if(root.children[i]!==row)root.insertBefore(row,root.children[i]||null);
    });
    for(const row of [...root.childNodes])if(!keep.has(row))row.remove();
    applyTabs();
    const used=new Set(Array.from(root.querySelectorAll('img[src]'),i=>i.src));
    for(const url of urls)if(!used.has(url)){URL.revokeObjectURL(url);urls.delete(url);}
  }
  async function refresh(savedId,quiet=false) {
    if(quiet){
      if(checking||refreshing||!active||!signedIn()||!window.PultTraffic.idle()||feed().querySelector('form:focus-within,form[data-edited],form button:disabled'))return;
      checking=true;
    }else{refreshing=true;
    clear();
    if (!active) {refreshing=false;return;}
    if (!signedIn()) {feed().textContent='Войдите в Пульт для просмотра тестов.';refreshing=false; return;}
    }
    const version=generation, current=()=>active && generation===version && signedIn();
    if(!quiet)feed().textContent='Загружаем тесты…';
    try {
      const data=await request('?mode=latest&market='+market+(quiet&&stamp?'&since='+stamp:''),current);
      if(current()&&quiet&&data.unchanged&&stamp&&data.stamp===stamp)return true;
      if (!current()) return;
      const signature=JSON.stringify(data.experiments);
      if(quiet&&signature===lastData)return true;
      if(!observer||!quiet)observer=new IntersectionObserver(entries=>entries.forEach(async ({target,isIntersecting})=>{
        if(!isIntersecting) return;
        observer.unobserve(target);
        try {
          const file=await request('?thumb='+target.dataset.hash,current);
          if(!current()||!target.isConnected) return;
          const blob=new Blob([Uint8Array.from(atob(file.data_base64),c=>c.charCodeAt(0))],{type:file.mime});
          const url=URL.createObjectURL(blob); urls.add(url);target.src=url;
        } catch {if(current()) target.alt+=' · фото недоступно';}
      }));
      const docs=data.experiments.map(r=>r.document).filter(d=>d.market===market && !d.simulated &&
        (market==='wb' ? d.source_kind==='wb-test-register' : d.source_kind==='site-plans' || d.pilot_decision?.verified_record?.decision==='approve' && d.events.some(e=>e.actual_at && e.display_confirmed && !e.simulated)));
      const numbers = new Map(docs.map(d=>[d.id,d.test_number]));
      const editableIds = new Set(data.experiments.filter(r=>r.editable_threshold).map(r=>r.document.id));
      const visible = market==='wb' ? await groupArchive(docs,editableIds) : docs;
      if (market === 'ozon') visible.sort((a,b) => Number(a.status === 'stopped') - Number(b.status === 'stopped'));
      if (!current()) return;
      if(quiet){
        if(!window.PultTraffic.idle()||feed().querySelector('form[data-edited],form button:disabled'))return;
        window.PultTraffic.stable(()=>updateRows(visible,numbers,editableIds,current));
        stamp=data.stamp||'';lastData=signature;return true;
      }
      stamp=data.stamp||'';lastData=signature;
      feed().replaceChildren(...visible.map(d=>{
        const row=card(d,current,numbers,editableIds.has(d.id));
        row.signature=JSON.stringify([d,editableIds.has(d.id),numbers.get(d.plan.after_test_id)]);
        if (d.id===savedId) { selected=category(d);row.open=true; const feedback=row.querySelector('[role=status]'); if (feedback) feedback.textContent='Сохранено'; }
        return row;
      }));
      applyTabs();
    } catch (error) {if(current()&&[401,403].includes(error.status)&&error.message!=='session_changed'){clear();refreshing=false;feed().textContent='Нужен повторный вход в Пульт.';return;}if(current()&&!quiet) feed().textContent='Не удалось загрузить тесты. Нажмите «Обновить».';}
    finally{if(quiet)checking=false;else if(generation===version)refreshing=false;}
  }
  function revisit(){
      if(!signedIn()||!active)return refresh();
      if(refreshing||checking)return;
      if(!lastData)return refresh();
      window.PultTraffic.wake();
    }
  return {mount(fetcher,session){window.PultTraffic?.subscribe((v,quiet)=>{if(quiet&&v.name==='tests'&&active&&signedIn())window.PultTraffic.live('tests',()=>refresh(null,true));});request=fetcher;signedIn=session;
    document.getElementById('reload-tests').onclick=revisit;
    window.addEventListener('pult-session',revisit);
    window.addEventListener('storage',e=>{
      if(!e.key||e.key==='pult-upravleniya:owner-session:v1'){
        if(window.PultTraffic.sameSession(e)&&signedIn()&&lastData)window.PultTraffic.wake();
        else void refresh();
      }
    });},
    show(value, selectedMarket){
      if(active&&value&&market===selectedMarket){revisit();return;}
      selected='running';market=selectedMarket;active=value;void refresh();
    }};
})();
