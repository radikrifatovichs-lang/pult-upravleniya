export const STATES=['draft','awaiting_owner','approved','running','stopped','rollback','completed'];
export const LABELS={draft:'Черновик',awaiting_owner:'Ожидает решения',approved:'Согласован',running:'Идёт',stopped:'Остановлен',rollback:'Возврат',completed:'Завершён'};
export const METRICS={views:'Показы',clicks:'Клики',ctr:'CTR, %',carts:'Корзины',expense:'Расход, ₽',direct_orders:'Прямые заказы',model_orders:'Модельные заказы'};
export const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export async function sha(x){const bytes=typeof x==='string'?new TextEncoder().encode(x):x;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');}
const hash=x=>/^[a-f0-9]{64}$/.test(x??'');
export function validateDocument(d){
 if(!d||d.schema_version!==1||!/^[-a-zA-Z0-9_]{1,100}$/.test(d.id??'')||!Number.isSafeInteger(d.revision)||d.revision<1||!STATES.includes(d.status)||!['wb','ozon'].includes(d.market))throw Error('invalid_document');
 if(!d.plan||!hash(d.plan_sha256)||!Array.isArray(d.plan.affected_cards)||!Array.isArray(d.plan.original_gallery)||!Array.isArray(d.events)||!Array.isArray(d.statistics))throw Error('invalid_plan');
 if(!d.plan.product||!/^\d+$/.test(String(d.plan.product.sku??d.plan.product.nm_id??'')))throw Error('invalid_product');
 const variants=Object.keys(d.plan.variants??{});if(variants.length<2||variants.length>5||variants.some(v=>!['A','B','C','D','E'].includes(v)))throw Error('two_to_five_photos_required');
 if(d.plan.impression_limit_per_photo!=null&&(!Number.isSafeInteger(d.plan.impression_limit_per_photo)||d.plan.impression_limit_per_photo<1))throw Error('invalid_impression_limit');
 for(const v of Object.values(d.plan.variants??{})){if(v.asset_sha256!=null&&!hash(v.asset_sha256))throw Error('invalid_variant_hash');}
 for(const e of d.events){if(e.actual_at!=null&&!Number.isFinite(Date.parse(e.actual_at)))throw Error('invalid_event_time');if(e.simulated===true&&e.display_confirmed===true)throw Error('simulation_not_confirmation');}
 for(const s of d.statistics){
  if(!s.source||!s.timezone||!Number.isFinite(Date.parse(s.loaded_at))||!s.period?.start||!s.period?.end||!Array.isArray(s.rows))throw Error('statistics_provenance_required');
  if(s.original_file_sha256!=null&&!hash(s.original_file_sha256))throw Error('invalid_statistics_file');
  if(!['DAY','INTERVAL','CUMULATIVE_DELTA'].includes(s.granularity))throw Error('invalid_granularity');
  for(const r of s.rows){if(r.variant!=null&&!variants.includes(r.variant))throw Error('unknown_photo');if(s.granularity==='CUMULATIVE_DELTA'&&(s.photo_attribution_verified||r.variant!=null))throw Error('delta_not_photo_result');if(r.clicks!=null&&r.views!=null&&r.clicks>r.views)throw Error('clicks_exceed_views');for(const k of Object.keys(METRICS))if(r[k]!=null&&(!Number.isFinite(r[k])||r[k]<0))throw Error('invalid_metric');
   if(r.variant!=null&&(!s.photo_attribution_verified||s.granularity==='DAY'&&d.plan.requested_interval_minutes===30))throw Error('unverified_photo_attribution');}
 }
 for(const decision of [d.pilot_decision,d.final_decision])if(decision!=null&&(!/^[0-9a-f-]{36}$/.test(decision.approval_id??'')||!hash(decision.content_hash)||decision.plan_sha256!==d.plan_sha256))throw Error('decision_evidence_required');
 if(['approved','running','completed','rollback'].includes(d.status)&&!d.pilot_decision)throw Error('pilot_decision_required');
 if(d.status==='running'&&!d.events.some(e=>e.type==='switch'&&e.actual_at&&e.display_confirmed===true&&e.simulated!==true))throw Error('live_display_confirmation_required');
 if(d.final_cover!=null&&!d.final_decision)throw Error('final_decision_required');return d;
}

// Only disjoint, source-confirmed photo intervals from one selected report are summed.
export function photoTotals(d,report){return Object.keys(d.plan.variants).map(variant=>{
 const rows=report?.photo_attribution_verified&&report.granularity==='INTERVAL'?report.rows.filter(r=>r.variant===variant):[];
 const complete=rows.length>0&&rows.every(r=>Number.isFinite(r.views)&&Number.isFinite(r.clicks)&&r.start&&r.end);
 const ordered=[...rows].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
 const disjoint=ordered.every((r,i)=>Number.isFinite(Date.parse(r.start))&&Date.parse(r.end)>Date.parse(r.start)&&(!i||Date.parse(r.start)>=Date.parse(ordered[i-1].end)));
 const views=complete&&disjoint?rows.reduce((a,r)=>a+r.views,0):null,clicks=views!=null?rows.reduce((a,r)=>a+r.clicks,0):null;
 return {variant,views,clicks,ctr:views>0?clicks/views*100:null};
});}
export function resultByCTR(d,totals){const limit=d.plan.impression_limit_per_photo;if(!limit)return {status:'no_limit',leaders:[]};if(totals.some(t=>t.views==null||t.views<limit||t.ctr==null))return {status:'collecting',leaders:[]};const best=Math.max(...totals.map(t=>t.ctr));return {status:'complete',leaders:totals.filter(t=>Math.abs(t.ctr-best)<1e-10).map(t=>t.variant)};}
