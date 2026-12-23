// Ozon monetary amounts use integer millionths of RUB, never WB kopecks.
const fail=code=>{throw Object.assign(new Error(code),{status:400,code});};
const id=x=>typeof x==='string'&&/^[1-9]\d{0,15}$/.test(x)&&BigInt(x)<=9007199254740991n;
export const micro=x=>typeof x==='string'&&/^\d{1,16}$/.test(x)&&BigInt(x)<=9007199254740991n&&BigInt(x)%10000n===0n;
export function rublesToMicro(text){if(!/^\d+(?:[.,]\d{1,2})?$/.test(text))fail('invalid_amount');const [a,b='']=text.replace(',','.').split('.');const value=(BigInt(a)*1000000n+BigInt(b.padEnd(2,'0'))*10000n).toString();if(!micro(value)||BigInt(value)<=0n)fail('invalid_amount');return value;}
export function ozonEditable(c){return id(String(c?.id))&&c.advObjectType==='SKU'&&['CPC','PAYMENT_TYPE_CPC'].includes(c.PaymentType)&&['CAMPAIGN_STATE_RUNNING','CAMPAIGN_STATE_INACTIVE','CAMPAIGN_STATE_STOPPED'].includes(c.state);}
export function ozonBudgetKind(c){const b=c?.budget_config;if(!b||b.currency!=='RUB'||![b.daily,b.weekly,b.total].every(micro))return null;if(BigInt(b.weekly)>0n&&BigInt(b.daily)===0n)return 'weekly';if(BigInt(b.daily)>0n&&BigInt(b.weekly)===0n)return 'daily';return null;}
export function ozonControl(c){return {market:'ozon',id:String(c.id),state:c.state,type:c.advObjectType,payment:c.PaymentType,mode:c.productCampaignMode,strategy:c.productAutopilotStrategy,budget:c.budget_config??null,products_complete:c.products_complete===true,skus:(c.products??[]).map(p=>String(p.sku)).sort()};}
export function validateOzonAction(c,a){
 if(!ozonEditable(c)||!a||typeof a!=='object'||Array.isArray(a))fail('campaign_not_editable');
 if(a.kind==='ozon_bid')return validateBid(c,a);
 if(a.kind==='ozon_pause'){
  if(Object.keys(a).some(k=>k!=='kind')||c.state!=='CAMPAIGN_STATE_RUNNING')fail('invalid_pause');
  return {kind:'ozon_pause',old_state:c.state};
 }
 if(a.kind==='ozon_end'){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),d=a.to_date;
  if(Object.keys(a).some(k=>!['kind','to_date'].includes(k))||!/^\d{4}-\d{2}-\d{2}$/.test(d??'')||!Number.isFinite(Date.parse(d+'T00:00:00Z'))||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d||d<today||d<String(c.fromDate??'').slice(0,10)||d===String(c.toDate??'').slice(0,10))fail('invalid_end_date');
  return {kind:'ozon_end',to_date:d,old_to_date:c.toDate??null,old_state:c.state};
 }
 const allowed=a.kind==='ozon_budget'?['kind','budget_type','value']:a.kind==='ozon_remove_products'?['kind','skus']:[];
 if(!allowed.length||Object.keys(a).some(k=>!allowed.includes(k)))fail('invalid_action');
 if(a.kind==='ozon_budget'){
  const kind=ozonBudgetKind(c);if(!kind||a.budget_type!==kind||!micro(a.value)||BigInt(a.value)<=0n||a.value===c.budget_config[kind])fail('invalid_budget');
  return {...a,old:c.budget_config[kind],currency:'RUB'};
 }
 if(!c.products_complete||c.products_error||!Array.isArray(a.skus)||!a.skus.length||a.skus.length>100||!a.skus.every(id)||new Set(a.skus).size!==a.skus.length||!a.skus.every(s=>(c.products??[]).some(p=>String(p.sku)===s)))fail('invalid_products');
 return {kind:a.kind,skus:[...a.skus].sort(),products:a.skus.map(s=>{const p=c.products.find(p=>String(p.sku)===s);return {sku:s,title:p.title??'',article:p.article??null};}).sort((a,b)=>a.sku.localeCompare(b.sku)),removes_all:a.skus.length===c.products.length};
}

export function bidBlock(c,p) {
 if(!ozonEditable(c)||!c.products_complete||c.products_error||!id(p?.sku)||!p.standard_cpc)
  return 'Не подтверждены товары или размещение кампании.';
 if(!micro(p.min_bid)||BigInt(p.min_bid)<=0n)return 'Минимум Ozon не получен. Обновите кампании.';
 const age=Date.now()-Date.parse(p.min_at);
 if(!Number.isFinite(age)||age< -60000||age>=1800000)return 'Минимум устарел. Обновите кампании.';
 if(c.productAutopilotStrategy!=='TARGET_BIDS')return 'Ручная ставка доступна в режиме «Средняя стоимость клика».';
 if(!micro(p.bid)||BigInt(p.bid)<=0n)return 'Текущая ставка не подтверждена.';
 return '';
}
function validateBid(c,a){
 if(Object.keys(a).some(k=>!['kind','sku','value','old','minimum'].includes(k))||!id(a.sku))fail('invalid_bid');
 const rows=c.products?.filter(p=>p.sku===a.sku)??[],p=rows[0];
 if(rows.length!==1||bidBlock(c,p)||a.old!==p.bid||a.minimum!==p.min_bid)fail('bid_changed');
 if(!micro(a.value)||a.value!==String(BigInt(a.value))||BigInt(a.value)<BigInt(p.min_bid)||BigInt(a.value)===BigInt(p.bid))fail('invalid_bid');
 return {...a,strategy:c.productAutopilotStrategy};
}
