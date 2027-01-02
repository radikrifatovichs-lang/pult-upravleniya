window.PultMarketTests = (() => {
  let bidApi, bids, market, request, signedIn, active = false, generation = 0, observer;
  let refreshing=false, checking=false, lastData='';
  const urls = new Map(), pending=new Map();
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
  const labels={running:'В работе',completed:'Завершены'};
  let selected='running', tabs, empty;
  function early(d){
    return /досроч|^останов/i.test(d.wb_status||'') ||
      (['stopped','rollback'].includes(d.status)&&!/^заверш/i.test(d.wb_status||'')&&
      !d.events.some(e=>e.type==='measurement_end'&&e.confirmed===true&&e.simulated===false));
  }
  function finishedLeader(d) {
    const scope={
      'ozon-6603001350-20261226':[5,'A','2026-12-27T05:58:00+00:00',243,14],
      'ozon-6603001327-20270105':[9,'B','2026-12-27T05:43:00+00:00',24,2],
      'ozon-6240504519-20261228':[2]
    };
    if(d.market!=='ozon'||!Object.hasOwn(scope,d.id)||d.status==='stopped'||d.status==='rollback')return null;
    const [count,continued,end,views,clicks]=scope[d.id];
    const last=d.events.at(-1);
    if(last?.type!=='measurement_end'||last.confirmed!==true||last.simulated!==false||
       Object.keys(d.plan.variants).length!==count)return null;
    const seen=new Set(),intervals=[],scores=[];
    for(const [key,photo] of Object.entries(d.plan.variants)){
      const reports=d.statistics.filter(r=>r.rows.some(x=>x.variant===key));
      const current=reports.at(-1);
      if(!current?.size_skus?.length)return null;
      const batches=[current];
      if(key===continued){
        const prior=reports.slice().reverse().find(r=>!r.size_skus?.length&&r.rows.at(-1)?.end===end);
        if(!prior||prior.rows.reduce((s,x)=>s+x.views,0)!==views||prior.rows.reduce((s,x)=>s+x.clicks,0)!==clicks)return null;
        batches.unshift(prior);
      }
      let v=0n,c=0n;
      for(const r of batches){
        if(r.photo_attribution_verified!==true||r.granularity!=='INTERVAL'||r.simulated===true)return null;
        for(const x of r.rows){
          const start=Date.parse(x.start),stop=Date.parse(x.end);
          if(!(start<stop)||(x.report_uuid&&seen.has(x.report_uuid))||x.variant!==key||
             !Number.isSafeInteger(x.views)||!Number.isSafeInteger(x.clicks)||x.clicks<0||x.clicks>x.views)return null;
          seen.add(x.report_uuid);intervals.push([start,stop]);
          v+=BigInt(x.views);c+=BigInt(x.clicks);
        }
      }
      if(v<(count===2?2000n:400n))return null;
      scores.push({key,photo,v,c});
    }
    if(intervals.sort((a,b)=>a[0]-b[0]).some(([start],i)=>i&&start<intervals[i-1][1]))return null;
    const top=scores.filter(a=>scores.every(b=>a.c*b.v>=b.c*a.v));
    if(top.length!==1)return null;
    return {key:top[0].key,label:'Лидер по CTR · '+top[0].photo.letter+
      (count===2?' · выбор за владельцем':' · установка не подтверждена'),live:false};
  }
  function nativeLeader(d){
    if(d.market!=='wb'||d.source_kind!=='wb-test-register'||d.method!=='Штатный А/Б-тест WB'||d.wb_status!=='Завершён'||d.stages||early(d))return null;
    const rows=Object.entries(d.plan.variants);
    if(rows.length<2||rows.some(([,v])=>{
      const r=v.result;
      return !r||!Number.isSafeInteger(r.views)||r.views<400||!Number.isSafeInteger(r.clicks)||
        r.clicks<0||r.clicks>r.views||r.simulated===true||!r.period||r.period!==rows[0][1].result.period;
    }))return null;
    const leaders=rows.filter(([,a])=>rows.every(([,b])=>
      BigInt(a.result.clicks)*BigInt(b.result.views)>=BigInt(b.result.clicks)*BigInt(a.result.views)));
    if(leaders.length!==1)return null; // Native archive contains no confirmed costs.
    const [key,v]=leaders[0];
    return {key,label:'Лидер раунда по CTR · '+v.letter+' · установка не подтверждена',live:false};
  }
  function outcome(d){
    if(category(d)!=='completed'||d.stages||d.status==='rollback')return null;
    const cover=d.winner||d.final_cover;
    if(!cover)return early(d)?null:nativeLeader(d)||finishedLeader(d);
    const key=typeof cover==='string'?cover:cover?.variant;
    const variant=d.plan.variants[key];
    if(!variant||cover?.simulated===true||!key||!Object.hasOwn(d.plan.variants,key))return null;
    if(cover.asset_sha256 && cover.asset_sha256!==variant.asset_sha256)return null;
    if(d.test_outcome?.kind==='control_restored'||d.test_outcome?.variant&&d.test_outcome.variant!==key)return null;
    const live=cover.display_confirmed===true&&cover.simulated===false&&
      Number.isFinite(Date.parse(cover.confirmed_at||cover.actual_at))&&
      !!cover.asset_sha256&&cover.asset_sha256===variant.asset_sha256;
    if(early(d)&&(!d.winner||!live))return null;
    if(!live&&!d.winner&&!d.final_decision)return null;
    return {key,chosen:true,cover,label:(cover.criterion==='CTR'?'Победитель по CTR · ':'Победитель · ')+(variant.letter||key),live};
  }

  function nextCover(doc,docs) {
    const end=Date.parse(doc.actual_end||doc.events.find(e=>e.type==='measurement_end'&&e.confirmed===true&&e.simulated===false)?.actual_at);
    if(!Number.isFinite(end))return null;
    const product=doc.market==='wb'?'nm_id':'sku';
    const matches=docs.filter(n=>n.market===doc.market&&n.plan.after_test_id===doc.id&&
      doc.plan.product[product]&&doc.plan.product[product]===n.plan.product[product]);
    if(matches.length!==1)return null;
    const n=matches[0],e=n.events.find(x=>x.type==='measurement_start'&&x.confirmed===true&&x.display_confirmed===true&&x.simulated===false);
    if(!e||!(Date.parse(e.actual_at)>=end))return null;
    const hash=n.plan.variants[e.variant]?.asset_sha256;
    const keys=Object.keys(doc.plan.variants).filter(k=>hash&&doc.plan.variants[k].asset_sha256===hash);
    return keys.length===1?{key:keys[0],at:e.actual_at}:null;
  }

  function finishPanel(doc,winner,restored,ads) {
    const panel=el('div');panel.className='finish-panel';
    const item=(label,value)=>{
      const cell=el('div');cell.append(el('b',label),el('span',value));panel.append(cell);
    };
    const key=restored?'A':winner?.key, variant=doc.plan.variants[key];
    const cover=restored?doc.test_outcome:winner?.cover;
    let verdict=winner?.label?.split(' · установка')[0]||
      (restored?'Возвращена исходная обложка':doc.stages?'Итоги по раундам':/без победителя|победителя нет/i.test(doc.notes||'')?'Без победителя':'Выбор победителя не подтверждён');
    if(winner){
      const ratio=variantScore(doc,key,variant,null,null);
      if(ratio>=0)verdict+=' · CTR '+num(100*ratio)+'%';
    }
    item('Итог',verdict);
    const place=doc.market==='wb'?'WB · артикул '+doc.plan.product.nm_id:'Ozon · '+doc.plan.product.name;
    let photo=doc.laterCover?'Нет записи об установке в момент завершения':'Установка не подтверждена';
    if(restored||winner?.live){
      const at=cover.confirmed_at||cover.actual_at;
      // Verified Ozon gallery readback, tied to the exact historic result.
      const checked=doc.id==='ozon-6603001533-20261229'&&key==='A'&&
        cover.asset_sha256==='a0a213b431e78e4d3d4d7e5cd11885a037b157720978d8b608a6a6c6e05ac266'&&at==='2026-12-31T18:50:55.051817+05:00';
      const scope=checked&&(!cover.size_count||cover.size_count===9)?'все 9 размеров':Number.isSafeInteger(cover.size_count)&&cover.size_count>0?'размеров подтверждено — '+cover.size_count:'охват размеров не указан';
      photo=(restored?'Вернули ':'Установлена ')+(variant.letter||key)+' · '+place+' · '+scope+' · '+date(at)+' ЕКБ';
    }else if(/Обложка А сохранена[.]/i.test(doc.notes||''))photo='Сохранена А · '+place+' · по журналу';
    else if(/Победитель не установлен[.]/i.test(doc.notes||''))photo='Победитель не установлен · '+place;
    item('Главное фото после теста',photo);
    if(doc.laterCover){
      const n=doc.laterCover;
      item('На старте следующего теста','Главная — '+(doc.plan.variants[n.key].letter||n.key)+' · '+date(n.at)+' ЕКБ');
    }
    if(!ads.length)item('Реклама',/Реклама не запускалась/.test(doc.notes||'')?'Не запускалась · по журналу':'Связанная кампания не подтверждена');
    for(const ad of ads)item('Реклама · последняя сверка',adLabel(ad,doc.market==='wb'));
    return panel;
  }
  function adLabel(ad,wb){
    const states=wb?{4:'Не запущена',7:'Завершена',8:'Отменена',9:'Запущена',11:'На паузе','-1':'Удаляется'}:
      {RUNNING:'Запущена',INACTIVE:'Отключена',PAUSED:'На паузе',STOPPED:'Остановлена',ARCHIVED:'В архиве',FINISHED:'Завершена',PLANNED:'Запланирована',MODERATION:'На модерации',DRAFT:'Не запущена'};
    const status=states[String(ad.state).replace(/^CAMPAIGN_STATE_/,'')]||'Статус не подтверждён';
    const kind=ad.type==='temporary'?'Временная для теста':ad.type==='existing'||ad.type==='permanent'?'Постоянная':'Тип не подтверждён';
    return [kind,status,ad.name||'Название не подтверждено',ad.at?date(ad.at)+' ЕКБ':null].filter(Boolean).join(' · ');
  }
  function category(doc) {
    if(doc.stages||early(doc)||/^заверш/i.test(doc.wb_status))return 'completed';
    if(['stopped','rollback'].includes(doc.status)||/^останов/i.test(doc.wb_status))return 'completed';
    if(doc.status==='completed'||
       doc.events.some(e=>e.type==='measurement_end' && e.confirmed===true && e.simulated===false))return 'completed';
    if(doc.status==='running'||/^(запущен|идёт|в работе)/i.test(doc.wb_status)||
       doc.events.some(e=>!e.simulated&&e.actual_at&&((e.type==='switch'&&e.display_confirmed===true)||
       (e.type==='measurement_start'&&e.confirmed===true))))return 'running';
    return 'planned';
  }
  function wbPeriodEnd(period) {
    const text=String(period||'').toLowerCase();
    const zone=/мск|москв/.test(text)?'+03:00':'+05:00';
    const months='января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
    const parts=[...text.matchAll(/(\d{1,2})(?:\.(\d{1,2})\.|\s+([а-яё]+)\s+)(\d{4})/g)].at(-1);
    if(!parts)return 0;
    const month=parts[2]?Number(parts[2]):months.indexOf(parts[3])+1;
    if(!month||month>12)return 0;
    const day=Number(parts[1]),year=Number(parts[4]);
    if(!day||day>new Date(Date.UTC(year,month,0)).getUTCDate())return 0;
    const time=text.slice(parts.index+parts[0].length).match(/(\d{1,2}):(\d{2})/);
    const pad=n=>String(n).padStart(2,'0');
    return Date.parse(year+'-'+pad(month)+'-'+pad(day)+'T'+pad(time?.[1]||0)+':'+(time?.[2]||'00')+':00'+zone)||0;
  }
  function completedAt(doc) {
    // Keep grouped WB rounds together. Their first document is not the final round.
    if(doc.stages?.length)return doc.stages.reduce((last,stage)=>Math.max(last,completedAt(stage)),0);
    const stamp=value=>{
      if(typeof value!=='string')return 0;
      const ru=value.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:,?\s+(\d{2}:\d{2}))?$/);
      if(ru)value=ru[3]+'-'+ru[2]+'-'+ru[1]+'T'+(ru[4]||'00:00')+':00+05:00';
      if(!/^\d{4}-\d{2}-\d{2}/.test(value))return 0;
      if(value.length===10)value+='T00:00:00+05:00';
      if(!/(Z|[+-]\d\d:?\d\d)$/i.test(value))value+='+05:00';
      return Date.parse(value)||0;
    };
    let end=Math.max(stamp(doc.actual_end),stamp(doc.completed_at),stamp(doc.stopped_at));
    for(const e of doc.events||[]){
      if(e.simulated===false&&e.confirmed===true&&['measurement_end','stop','stopped','rollback'].includes(e.type))
        end=Math.max(end,stamp(e.actual_at));
    }
    if(end)return end;
    // Last measured interval, never report publication time, planned date or cover update.
    for(const report of doc.statistics||[]){
      if(report.simulated===true)continue;
      end=Math.max(end,stamp(report.end),stamp(report.period_end));
      for(const row of report.rows||[])if(row.simulated!==true)end=Math.max(end,stamp(row.end));
    }
    for(const v of Object.values(doc.plan?.variants||{})){
      const result=v.result;
      if(!result||result.simulated===true)continue;
      end=Math.max(end,stamp(result.end)||wbPeriodEnd(result.period));
    }
    return end;
  }
  function orderCompleted(docs) {
    const finished=docs.filter(d=>category(d)==='completed').map(doc=>({doc,end:completedAt(doc)}));
    finished.sort((a,b)=>b.end-a.end);
    let i=0;
    return docs.map(d=>category(d)==='completed'?finished[i++].doc:d);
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
    const count={running:0,planned:0,completed:0};
    for(const row of rows)count[row.dataset.group]++;
    count.running+=count.planned;
    for(const button of tabs.children){
      const key=button.dataset.group, chosen=key===selected;

      button.setAttribute('aria-pressed',String(chosen));
      button.style.background=chosen?'#0d5949':'white';
      button.style.color=chosen?'white':'#0d5949';
      const title=labels[key]+' ('+count[key]+')';
      if(button.textContent!==title)button.textContent=title;
    }
    for(const row of rows)row.hidden=(row.dataset.group==='planned'?'running':row.dataset.group)!==selected;
    empty.hidden=!!count[selected];
    empty.textContent=({running:'Нет тестов в работе.',completed:'Нет завершённых тестов.'})[selected]||'';
  }
  function clear() {
    bids?.dispose(); bids=null;
    tabs?.remove();empty?.remove();tabs=empty=null;
    generation++; stamp='';
    lastData='';
    observer?.disconnect();
    pending.clear();for (const url of urls.values()) URL.revokeObjectURL(url);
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
    box.append(el('p',known?'Показы '+num(seen)+' / '+num(target):'Цель · '+num(target)+' показов'));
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
  function measurement(doc,key,activeKey) {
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
        const liveGroup = scope && Object.keys(scope).length > 1 && !['stopped','completed'].includes(doc.status)
          ? Object.keys(scope).sort().join(',') : [...groups.keys()].at(-1) || '';
        // A finished photo keeps its last verified scope. Never borrow views for a live photo.
        const latest=reports.at(-1);
        const last=latest?.size_skus?.length ? [...latest.size_skus].sort().join(',') : '';
        // A cumulative report may lose its SKU list after a scope change.
        // Isolate a single new interval only when the previous prefix matches exactly.
        let split=false;
        if(activeKey && key!==activeKey && liveGroup && !last && latest && !groups.has(liveGroup)){
          const prior=reports.at(-2);
          const tail=latest.rows.at(-1);
          if(prior?.size_skus?.length && prior.rows.length && latest.rows.length===prior.rows.length+1 &&
             prior.rows.every((r,i)=>r.variant===key && ['variant','start','end','views','clicks','expense','carts','direct_orders'].every(k=>r[k]===latest.rows[i][k])) &&
             tail.variant===key && Date.parse(tail.start)>=Date.parse(prior.rows.at(-1).end) &&
             groups.get('').length===1){
            groups.set('',[{...latest,rows:[tail]}]);
            split=true;
          }
        }
        const historical = !!activeKey && key!==activeKey && (!!last || split) && !groups.has(liveGroup);
        const currentGroup = historical ? last : liveGroup;
        const continued = {"ozon-6603001327-20270105": ["B", "2026-12-27T05:43:00+00:00", 24, 2], "ozon-6603001350-20261226": ["A", "2026-12-27T05:58:00+00:00", 243, 14], "ozon-6603001533-20261226": ["A", "2026-12-27T05:29:00+00:00", 313, 21]}[doc.id];
        const join = continued && continued[0]===key;
        const previous = join && groups.get('')?.slice().reverse().find(r=>r.rows.at(-1)?.end===continued[1]);
        const priorRows = previous ? previous.rows.filter(r=>r.variant===key) : [];
        const merge = join && confirmedViews(previous?[previous]:[],key)===continued[2] &&
          priorRows.reduce((n,r)=>n+r.clicks,0)===continued[3];
        function read(group=currentGroup,current=true) {
          const batch = groups.get(group) || [];
          const report = batch.at(-1);
          const combine = current && merge && group;
          const rows = [...(combine ? priorRows : []), ...(report?.rows || [])].filter(r=>r.variant===key).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
          const seen = combine ? confirmedViews(report ? [previous,report] : [previous],key) : confirmedViews(group ? (report ? [report] : []) : batch,key);
          return {combine,rows,seen};
        }
        return {groups,scope,merge,currentGroup,read,historical,split};
  }
  function latestWB(doc) {
    return doc.events.filter(e=>e.simulated===false && e.display_confirmed===true &&
      ['measurement_start','switch'].includes(e.type) && Number.isFinite(Date.parse(e.actual_at)))
      .sort((a,b)=>Date.parse(a.actual_at)-Date.parse(b.actual_at)).at(-1);
  }
  function previewWB(doc) {
    const event=latestWB(doc), ads=doc.linked_ads||[];
    if(!event || ads.length!==1 || ads[0].state!==9 || doc.stages)return;
    const day=ads[0].daily, variant=doc.plan.variants[event.variant];
    if(!day || !variant || !Number.isSafeInteger(day.views) || day.views<0)return;
    const start=Date.parse(day.day+'T00:00:00+03:00'), at=Date.parse(day.at);
    if(!(at>=start && at<start+86400000 && at>=Date.parse(event.actual_at)))return;
    const target=variant.min_impressions ?? doc.plan.impression_limit_per_photo;
    const result=variant.result;
    const prior=result?.ad_impressions_verified===true && Number.isSafeInteger(result.views) &&
      result.views>=0 && Date.parse(result.end)<=start ? result.views : null;
    // A calendar-day total cannot be split at an intraday cover switch.
    const countable=Date.parse(event.actual_at)<=start && (!result || prior!==null) &&
      Number.isSafeInteger(target) && target>0;
    return {key:event.variant,day,target,seen:countable?(prior??0)+day.views:null};
  }
  function previewBar(box,preview) {
    const {seen,target}=preview;
    if(seen===null)return;
    const bar=el('progress');
    bar.max=target;bar.value=Math.min(seen,target);
    bar.style.cssText='width:104px;max-width:100%;accent-color:#105d4c;margin:0';
    bar.setAttribute('aria-label','Предварительный прогресс по показам');
    box.append(el('span','Предварительно · '+num(seen)+' из '+num(target)+' показов'),bar,
      el('span',seen<target?'До порога ещё '+num(target-seen):'Порог набран по предварительным данным · ждём проверки'));
  }
  let schedule=null;
  function cadenceLabel(doc){
    if(!schedule||schedule.market!==doc.market)return 'Проверяем интервал статистики…';
    const age=Date.now()-Date.parse(schedule.at);
    const rates=schedule.rates;
    let minutes;
    if(age>=-60000&&age<720000&&rates){
      if(doc.market==='wb'&&(/WB fullstats · прирост/i.test(doc.plan.rotation_source||'')||/после буфера \d+ мин, интервалы/i.test(doc.notes||'')))minutes=rates;
      if(doc.market==='ozon')minutes=rates[doc.plan_sha256]??rates[doc.id];
    }
    return Number.isInteger(minutes)&&minutes>0&&minutes<=1440?
      'Проверка статистики · каждые '+minutes+' мин':'Интервал проверки не подтверждён';
  }
  function intervals(m,rates,at){
    if(!active||market!==m||!signedIn())return;
    schedule={market:m,rates,at};
    for(const node of feed().querySelectorAll('[data-cadence]')){
      const label=cadenceLabel(node.testSource);
      if(node.textContent!==label)node.textContent=label;
    }
  }
  function progressSummary(doc,events,wb,preview) {
    const variants=Object.entries(doc.plan.variants);
    const key=wb ? latestWB(doc)?.variant : events.at(-1)?.variant;
    let tested=0, current;
    for(const [id,v] of variants){
      const target=v.min_impressions ?? doc.plan.impression_limit_per_photo;
      if(!Number.isSafeInteger(target)||target<=0)return null;
      const m=wb ? {seen:v.result?.ad_impressions_verified===true?v.result.views:null,rows:[v.result]} : measurement(doc,id,key).read();
      const seen=Number.isSafeInteger(m.seen)&&m.seen>=0?m.seen:null;
      if(seen!==null&&seen>=target)tested++;
      if(id===key)current={letter:v.letter||id,seen,target,end:m.rows.at(-1)?.end};
    }
    const block=el('span');
    block.style.cssText='display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;margin:5px 0;font-size:14px';
    block.append(el('strong','Протестировано '+tested+' из '+variants.length+' · Осталось '+(variants.length-tested)));
    if(current){
      const {letter,seen,target,end}=current;
      const label='Фото '+letter;
      if(preview && preview.seen!==null){
        block.append(el('span',label));
        previewBar(block,preview);
        if(seen!==null)block.append(el('span','Зачтено '+num(seen)));
        return block;
      }
      block.append(el('span',label+' · '+(seen===null?'цель '+num(target)+' показов · ожидаем замер':num(seen)+' из '+num(target)+' показов')));
      if(seen!==null){
        const bar=el('progress');bar.max=target;bar.value=Math.min(seen,target);
        bar.style.cssText='width:104px;accent-color:#105d4c;margin:0';
        bar.setAttribute('aria-label','Показы текущего фото');
        block.append(bar,el('span',seen<target?'До порога ещё '+num(target-seen):'Порог достигнут'));
        if(Number.isFinite(Date.parse(end)))block.append(el('span','Данные по '+date(end)+' ЕКБ'));
      }
    }
    return block;
  }
  function intervalTotals(rows) {
    const valid = rows.length && rows.every((r,i)=>Date.parse(r.end)>Date.parse(r.start) && (!i || Date.parse(r.start)>=Date.parse(rows[i-1].end)));
    const sum = k => valid && rows.every(r=>Number.isFinite(r[k])) ? rows.reduce((a,r)=>a+r[k],0) : null;
    const views=sum('views'), clicks=sum('clicks'), spend=sum('expense');
    return {valid,sum,views,clicks,spend};
  }
  function variantScore(doc,key,v,currentKey,preview){
    if(doc.stages)return -1;
    const totals=doc.market==='wb'?
      (preview?.key===key&&preview.seen!==null?preview.day:v.result):
      intervalTotals(measurement(doc,key,currentKey).read().rows);
    const {views,clicks}=totals||{};
    return Number.isSafeInteger(views)&&views>0&&Number.isSafeInteger(clicks)&&clicks>=0&&clicks<=views?clicks/views:-1;
  }

  function card(doc, current, numbers, editable) {
    const events = doc.events.filter(e => e.simulated !== true && e.actual_at &&
      ((e.type === 'switch' && e.display_confirmed === true) || (e.type === 'measurement_start' && e.confirmed === true)))
      .sort((a,b) => Date.parse(a.actual_at)-Date.parse(b.actual_at));
    const done=category(doc)==='completed', winner=outcome(doc);
    const status=winner?.chosen&&!doc.stop_reason&&!doc.early_reason&&!doc.wb_status?'Завершён':early(doc)?'Завершён досрочно':done?'Завершён':category(doc)==='running'?'Запущен':'Запланирован';
    const row=el('section'),headline=el('header');row.className='compact-test';
    headline.append(el('strong',doc.test_number||doc.id),el('span',doc.title||doc.plan.product.name),el('span',status));
    const wb = doc.market === 'wb';
    const actual = doc.actual_start || events[0]?.actual_at;
    const actualText = actual ? date(actual) : doc.actual_date ? doc.actual_date.split('-').reverse().join('.') : '—';
    const threshold = editable || thresholdMode(doc);
    const planned = threshold && doc.plan.after_test_id ? 'после '+(numbers.get(doc.plan.after_test_id)||doc.plan.after_test_id)
      : threshold && doc.plan.target_date ? 'цель на '+doc.plan.target_date.split('-').reverse().join('.') : date(doc.plan.planned_start);
    const timing = 'План '+planned+' · Факт '+actualText+' ЕКБ';
    headline.append(el('small',timing));
    row.append(headline);
    const preview=wb && threshold && category(doc)==='running' ? previewWB(doc) : null;
    if (editable) {
      const form = el('form'), label = el('label','Порог показов на фото '), input = el('input');
      input.type = 'number'; input.inputMode = 'numeric'; input.min = '1'; input.step = '1'; input.required = true;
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
      for (const stage of doc.stages) {
        const start=stage.actual_start ? date(stage.actual_start) : stage.actual_date.split('-').reverse().join('.');
        const info=el('p');
        info.append(el('strong',pair(stage)+' · '),stage.method+' № '+stage.test_number+' · '+start+' ЕКБ · '+stage.wb_status);
        const top=nativeLeader(stage);
        if(top)info.append(el('strong',' · '+top.label));
        row.append(info);
      }
    }
    const copy=el('div');
    const [numNode,titleNode,stateNode,timeNode]=headline.children;
    headline.style.cssText='display:flex;align-items:center;gap:12px;overflow-wrap:anywhere';
    copy.style.cssText='flex:1;min-width:0;margin:0;line-height:1.45';
    copy.append(numNode,' · Тест: ',stateNode);
    titleNode.style.display='block';copy.append(titleNode);
    if(early(doc)&&(!winner?.chosen||doc.stop_reason||doc.early_reason))copy.append(el('small','Причина — '+(doc.stop_reason||doc.early_reason||'не указана')));
    if(!done && threshold && category(doc)==='running'){
      const summary=progressSummary(doc,events,wb,preview);
      if(summary)copy.append(summary);
      const cadence=el('strong',cadenceLabel(doc));
      cadence.dataset.cadence='';
      cadence.testSource=doc;
      cadence.style.cssText='display:block;font-size:18px;font-weight:800;line-height:1.3;margin:6px 0;color:#105d4c';
      copy.append(cadence);
    }
    const ads=doc.stages?doc.stages.flatMap(s=>s.linked_ads||[]):doc.linked_ads||[];
    if(!done)for(const ad of ads){
      copy.append(el('small','Реклама: '+adLabel(ad,wb)));
      if(category(doc)==='running' && ad.id && bidApi){
        const slot=el('div','Проверяем ставку…');
        slot.className='ab-bids';
        slot.context={doc,ad};
        copy.append(slot);
      }
    }
    if(wb && category(doc)==='running' && threshold){
      for(const ad of ads){
        const day=ad.daily;
        if(day)copy.append(el('small','Товар в кампании · '+day.day.split('-').reverse().join('.')+' МСК · показы '+num(day.views)+
          ' · клики '+num(day.clicks)+' · данные на '+date(day.at)+' ЕКБ · отдельно от результата фото'));
      }
      if(/полн[^ ]* сут/i.test(doc.notes||''))
        copy.append(el('small','Зачёт по фото после полных суток с неизменной обложкой по Москве.'));
    }
    if(!done&&!ads.length)copy.append(el('small','Кампания не подтверждена'));
    const result=doc.test_outcome;
    const restored=done&&!winner&&result?.kind==='control_restored'&&result.variant==='A'&&
      result.display_confirmed===true&&result.simulated===false&&Number.isFinite(Date.parse(result.confirmed_at))&&
      !!result.asset_sha256&&result.asset_sha256===doc.plan.variants.A?.asset_sha256;
    if(restored){
      titleNode.textContent=titleNode.textContent.replace(/ · Убедительного преимущества нет[.] На все размеры вернули исходное фото А[.]$/,'');
    }
    if(done)copy.append(finishPanel(doc,winner,restored,ads));
    copy.append(timeNode);
    const currentKey=category(doc)==='running'?(wb?latestWB(doc):events.at(-1))?.variant:null;
    headline.replaceChildren(copy);
    const photos = el('div'); photos.className = 'test-photos';
    (row.querySelector('form')||headline).after(photos);
    row.dataset.liveId=doc.id;row.dataset.group=category(doc);
    const variants=Object.entries(doc.plan.variants).map(([key,v])=>({key,v,score:variantScore(doc,key,v,currentKey,preview)}));
    for(const {key,v} of variants.sort((a,b)=>b.score-a.score)){
        const box=el('article'),img=el('img');
        box.dataset.liveId=doc.id+'-'+key;
        box.className='archive-cell';
        if(key===currentKey)box.dataset.current='yes';
        img.alt='Вариант '+(v.letter||key);
        const heading=el('h3',img.alt+(key===currentKey?' · Текущее':''));
        box.append(heading);
        if(v.asset_sha256){
          img.dataset.hash=v.asset_sha256;
          img.style.opacity='0';
          img.onload=()=>{img.style.opacity='1';};
          img.onerror=()=>img.replaceWith(el('small','Нет фото'));
          box.append(img);observer.observe(img);
        }else box.append(el('small','Нет фото'));
        if(restored&&key==='A'){
          box.dataset.control='restored';
          box.style.cssText='outline:2px solid #126251;outline-offset:-2px;border-radius:9px;background:#edf8f4;padding:8px';
          box.append(el('strong','Исходное фото · возвращено после теста'));
        }
        if(winner?.key===key){
          box.dataset.winner=winner.live?'installed':'selected';
          box.style.cssText='outline:2px solid #b68a37;outline-offset:-2px;border-radius:9px;background:#fff9eb;padding:8px';
          box.append(el('strong',winner.chosen?'Победитель':'Лидер по CTR'));
          if(winner.live)box.append(el('strong','Установлена главной'));
        }
        if(done&&doc.laterCover?.key===key){
          box.append(el('small','Главная на старте следующего теста'));
        }
        if (wb) {
          if (doc.stages) {
            for (const {stage,result} of v.rounds) {
              const leader=nativeLeader(stage);
              if(leader&&stage.plan.variants[leader.key].asset_sha256===v.asset_sha256)
                box.append(el('strong','Лидер по CTR · '+pair(stage)));
              box.append(el('strong',pair(stage)+' · '+stage.method),wbMetrics(result));
            }
          } else {
            if(preview?.key===key){
              const {day}=preview;
              const panel=el('section');
              panel.style.cssText='padding:10px;border-radius:10px;background:#edf8f4;overflow-wrap:anywhere;display:grid;gap:6px';
              panel.append(el('strong','Предварительно · товар в кампании'),
                el('small','Данные на '+date(day.at)+' ЕКБ'),
                wbMetrics({...day,period:day.day.split('-').reverse().join('.')+' МСК'}));
              if(preview.seen===null)panel.append(el('small','Данные за день нельзя целиком отнести к этому фото.'));
              else previewBar(panel,preview);
              box.append(panel,el('strong',v.result?'Подтверждено по фото':'Фото ожидает подтверждённого замера'));
            }
            if(v.result)box.append(wbMetrics(v.result));
            else if(preview?.key!==key)box.append(el('small','Нет замера'));
          }
          if (threshold) {
            const start=v.actual_start || events.find(e=>e.variant===key)?.actual_at;
            if(start)box.append(el('p','Факт '+date(start)+' ЕКБ'));
            if(v.result || preview?.key!==key)addProgress(box,v.min_impressions ?? doc.plan.impression_limit_per_photo ?? 400,v.result?.ad_impressions_verified===true ? v.result.views : null);
          }
          photos.append(box);
          continue;
        }
        const {groups,scope,merge,currentGroup,read,split,historical}=measurement(doc,key,events.at(-1)?.variant);
        function results(target, group, current) {
          const {combine,rows,seen}=read(group,current);

          const start = group || split ? rows[0]?.start : events.find(e=>e.variant===key)?.actual_at;
          if(v.planned_start||start)target.append(el('p',(v.planned_start?'План '+date(v.planned_start)+' · ':'')+'Факт '+date(start)+' ЕКБ'));
          if (group) target.append(el('p','Размеры замера: '+group.split(',').map(id=>scope?.[id] || 'SKU '+id).sort().join(', ')));
          if (combine) target.append(el('p','До расширения — исходный размер. Показы учтены в итоге.'));
          const {valid,sum,views,clicks,spend}=intervalTotals(rows);
          const metrics=el('dl');
          for(const [label,value] of Object.entries({'Показы':num(views),'Клики':num(clicks),'CTR, %':num(views>0 && clicks!=null?100*clicks/views:null),'Корзины':num(sum('carts')),'Прямые заказы':num(sum('direct_orders')),'Расход, ₽':num(spend),'CPC, ₽':num(clicks>0 && spend!=null?spend/clicks:null),'Период':valid?periodLabel(rows):'—'})) metrics.append(el('dt',label),el('dd',value));
          if(!rows.length)target.append(el('small','Нет замера'));
          else if(target===box && img.parentNode)(box.querySelector('strong:last-of-type')||img).after(metrics);else target.append(metrics);
          if (threshold && current) addProgress(target,v.min_impressions ?? doc.plan.impression_limit_per_photo ?? 400,seen);
        }
        if(split)box.append(el('small','Последний интервал · состав не указан'));
        else if(historical)box.append(el('small','Прежний состав'));
        results(box,currentGroup,true);
        for (const group of groups.keys()) if (group!==currentGroup && !(merge && currentGroup && !group)) {
          const archive=el('section');archive.className='past-scope';
          archive.append(el('strong','Прежний замер · '+(group ? 'другой состав' : 'SKU '+doc.plan.product.sku)));
          results(archive,group,false);
          box.append(archive);
        }
        photos.append(box);
      }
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
      if (early(doc) || doc.market !== 'wb' || doc.status !== 'stopped' || editableIds.has(doc.id)) continue;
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
    if(market!=='ozon'||row.querySelector('.ab-bids')||row.querySelector('form')||next.querySelector('form'))return false;
    const oldNodes=[...row.querySelectorAll('*')], fresh=[...next.querySelectorAll('*')];
    if(oldNodes.length!==fresh.length||oldNodes.some((n,i)=>n.tagName!==fresh[i].tagName||n.className!==fresh[i].className||
        n.dataset.current!==fresh[i].dataset.current||n.dataset.control!==fresh[i].dataset.control||n.dataset.winner!==fresh[i].dataset.winner||n.dataset.hash!==fresh[i].dataset.hash||n.childElementCount!==fresh[i].childElementCount))return false;
    fresh.forEach((n,i)=>{
      const old=oldNodes[i];
      if(n.tagName==='IMG'){observer.unobserve(n);return;}
      if(n.tagName==='PROGRESS'){old.max=n.max;old.value=n.value;return;}
      if(!n.childElementCount&&!n.hasAttribute('aria-hidden')&&old.textContent!==n.textContent)old.textContent=n.textContent;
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
        if(row){
          if(patchMetrics(row,next)){
            row.signature=signature;
          }else{
          const imageKey=n=>n.dataset.hash;
          const images=new Map(Array.from(row.querySelectorAll('img[data-hash]'),n=>[imageKey(n),n]));
          for(const img of next.querySelectorAll('img[data-hash]')){
            const prev=images.get(imageKey(img));
            if(prev){observer.unobserve(img);img.replaceWith(prev);images.delete(imageKey(img));}
          }
          const strip=row.querySelector('.test-photos'), refreshed=next.querySelector('.test-photos');
          const scroll=strip.scrollLeft;
          strip.replaceChildren(...refreshed.childNodes);
          refreshed.replaceWith(strip);
          row.replaceChildren(...next.childNodes);
          strip.scrollLeft=scroll;
          row.signature=signature;
          }
        }
        else row=next;
      }
      row.dataset.group=category(d);
      keep.add(row);
      if(root.children[i]!==row)root.insertBefore(row,root.children[i]||null);
    });
    for(const row of [...root.childNodes])if(!keep.has(row))row.remove();
    applyTabs();
    const used=new Set(Array.from(root.querySelectorAll('img[data-hash]'),i=>i.dataset.hash));
    for(const [hash,url] of urls)if(!used.has(hash)){URL.revokeObjectURL(url);urls.delete(hash);}
  }
  // Only visible Ozon images enter a batch. Keep all URLs scoped to this session.
  let batchQueue=[],batchTimer;
  function cachedPreview(hash,current){
    return new Promise((resolve,reject)=>{
      batchQueue.push({hash,current,resolve,reject});
      batchTimer??=setTimeout(flushBatch,12);
    });
  }
  function flushBatch(){
    batchTimer=null;
    const waiting=batchQueue;batchQueue=[];
    const jobs=waiting.filter(j=>{if(j.current())return true;j.resolve();return false;});
    for(let i=0;i<jobs.length;i+=10)void readBatch(jobs.slice(i,i+10));
  }
  async function readBatch(jobs){
    let lookup;
    try{
      const result=await request('?thumbs='+jobs.map(j=>j.hash).join(','),jobs[0].current);
      lookup=new Map(result.items.map(x=>[x.sha256,x.data_base64]));
    }catch(error){
      for(const j of jobs)j.reject(error);
      return;
    }
    for(const j of jobs){
      if(!j.current()){j.resolve();continue;}
      const data_base64=lookup.get(j.hash);
      if(data_base64)j.resolve({mime:'image/jpeg',data_base64});
      else j.resolve(loadPreview(j.hash,j.current,true));
    }
  }
  let photoQueue=Promise.resolve();
  function loadPreview(hash,current,cache=false) {
    const fetchPhoto=async()=>{
      if(!current())return;
      try { return await request('?thumb='+hash+(cache?'&cache=ozon':''),current); }
      catch(error) {
        if(cache || error.status!==546 || !current())throw error;
        // The server could not resize this file. Use the authenticated original once.
        const file=await request('?file='+hash,current);
        if(file.sha256!==hash || file.mime!=='image/jpeg')throw Error('invalid image');
        return file;
      }
    };
    const task=photoQueue.then(fetchPhoto);
    photoQueue=task.catch(()=>{});
    return task;
  }
  async function showBids(current){
    if(!bidApi||!feed().querySelector('.ab-bids'))return;
    try{
      const {createBids}=await import('./test-bids.mjs');
      if(!current())return;
      bids??=createBids(feed(),market,bidApi,current,async (doc,ad)=>{
        const previous=stamp;
        const res=await request('?mode=latest&market='+market+(previous?'&since='+previous:''),current);
        if(!current())return false;
        if(previous&&res.unchanged&&res.stamp===previous)return true;
        const latest=res.experiments?.find(x=>x.document.id===doc.id)?.document;
        if(!latest||latest.market!==market||category(latest)!=='running'||latest.revision!==doc.revision)return false;
        const links=latest.linked_ads?.filter(x=>String(x.id)===String(ad.id))||[];
        return links.length===1&&links[0].state===ad.state&&links[0].name===ad.name;
      });
      bids.update();
    }catch{if(current())for(const slot of feed().querySelectorAll('.ab-bids'))slot.textContent='Ставки недоступны';}
  }
  async function refresh(savedId,quiet=false) {
    if(quiet){
      if(bids?.editing()||checking||refreshing||!active||!signedIn()||!window.PultTraffic.idle()||feed().querySelector('form:focus-within,form[data-edited],form button:disabled'))return;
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
          const hash=target.dataset.hash;
          if(!current()||!target.isConnected)return;
          if(!urls.has(hash)&&!pending.has(hash)){
            const task=(market==='ozon'?cachedPreview(hash,current):loadPreview(hash,current)).then(file=>{
              if(!current())return;
              const blob=new Blob([Uint8Array.from(atob(file.data_base64),c=>c.charCodeAt(0))],{type:file.mime});
              urls.set(hash,URL.createObjectURL(blob));
            }).finally(()=>{if(pending.get(hash)===task)pending.delete(hash);});
            pending.set(hash,task);
          }
          await pending.get(hash);
          if(current()&&target.isConnected&&urls.has(hash))target.src=urls.get(hash);
        } catch(error) {
          if(current() && target.isConnected){
            const original=market==='ozon' && error?.status===546;
            const retry=el('button',original?'Открыть оригинал':'Загрузить фото');
            retry.type='button';
            retry.onclick=async e=>{
              e.preventDefault();e.stopPropagation();
              if(!current()||retry.disabled)return;
              if(!original){retry.replaceWith(target);observer.observe(target);return;}
              retry.disabled=true;
              try{
                const hash=target.dataset.hash;
                const file=await request('?file='+hash,current);
                if(!current()||!retry.isConnected)return;
                if(file.sha256!==hash||file.mime!=='image/jpeg')throw Error();
                if(!urls.has(hash))urls.set(hash,URL.createObjectURL(new Blob([Uint8Array.from(atob(file.data_base64),c=>c.charCodeAt(0))],{type:file.mime})));
                target.src=urls.get(hash);retry.replaceWith(target);
              }catch{retry.textContent='Повторить загрузку';}
              finally{retry.disabled=false;}
            };
            target.replaceWith(retry);
          }
        }
      }),{rootMargin:market==='ozon'?'150px 80px':'0px'});
      const docs=data.experiments.map(r=>r.document).filter(d=>d.market===market && !d.simulated &&
        (market==='wb' ? d.source_kind==='wb-test-register' : d.source_kind==='site-plans' || d.pilot_decision?.verified_record?.decision==='approve' && d.events.some(e=>e.actual_at && e.display_confirmed && !e.simulated)));
      const numbers = new Map(docs.map(d=>[d.id,d.test_number]));
      const editableIds = new Set(data.experiments.filter(r=>r.editable_threshold).map(r=>r.document.id));
      let visible = market==='wb' ? await groupArchive(docs,editableIds) : docs;
      for(const d of visible)if(category(d)==="completed")d.laterCover=nextCover(d,visible);
      if (market === 'wb') visible.sort((a,b)=>Number(category(a)==='planned')-Number(category(b)==='planned'));
      if (market === 'ozon') visible.sort((a,b) => Number(a.status === 'stopped') - Number(b.status === 'stopped'));
      visible=orderCompleted(visible);
      if (!current()) return;
      if(quiet){
        if(bids?.editing()||!window.PultTraffic.idle()||feed().querySelector('form[data-edited],form button:disabled'))return;
        window.PultTraffic.stable(()=>updateRows(visible,numbers,editableIds,current));
        stamp=data.stamp||'';lastData=signature;return true;
      }
      stamp=data.stamp||'';lastData=signature;
      feed().replaceChildren(...visible.map(d=>{
        const row=card(d,current,numbers,editableIds.has(d.id));
        row.signature=JSON.stringify([d,editableIds.has(d.id),numbers.get(d.plan.after_test_id)]);
        if (d.id===savedId) { selected=category(d)==='planned'?'running':category(d); const feedback=row.querySelector('[role=status]'); if (feedback) feedback.textContent='Сохранено'; }
        return row;
      }));
      applyTabs();
    } catch (error) {if(current()&&[401,403].includes(error.status)&&error.message!=='session_changed'){clear();refreshing=false;feed().textContent='Нужен повторный вход в Пульт.';return;}if(current()&&!quiet) feed().textContent='Не удалось загрузить тесты. Можно перезагрузить страницу браузера.';}
    finally{if(current())void showBids(current);if(quiet)checking=false;else if(generation===version)refreshing=false;}
  }
  function revisit(){
      if(!signedIn()||!active)return refresh();
      if(refreshing||checking)return;
      if(!lastData)return refresh();
      window.PultTraffic.wake();
    }
  return {intervals,mount(fetcher,session,campaignRequest){bidApi=campaignRequest;window.PultTraffic?.subscribe((v,quiet)=>{if(quiet&&v.name==='tests'&&active&&signedIn())window.PultTraffic.live('tests',()=>refresh(null,true));});request=fetcher;signedIn=session;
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
