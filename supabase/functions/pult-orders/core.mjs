import {validateFunnel} from '../../../funnel-model.mjs';
import {validateOrders,validateSalesToday} from '../../../orders-model.mjs';
const ORIGIN='https://radikrifatovichs-lang.github.io';
export function createHandler(env,request=fetch){return async req=>{
 const headers={'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, apikey, Content-Type'};
 const out=(body,status=200)=>Response.json(body,{status,headers});
 try{
  const origin=req.headers.get('origin');if(origin&&origin!==ORIGIN)return out({error:'origin_denied'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  const base=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
  async function rest(path,method='GET',body){const r=await request(base+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('orders_state_unavailable');const text=await r.text();return text?JSON.parse(text):null;}
  const worker=req.headers.get('x-worker-token');
  if(worker){
   if(origin||req.method!=='POST'||worker.length<32||worker.length>512)return out({error:'worker_denied'},403);
   const hash=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))].map(x=>x.toString(16).padStart(2,'0')).join('');
   const expected=(await rest('pult_campaign_snapshot?id=eq.1&select=worker_token_hash'))[0]?.worker_token_hash;
   if(!expected||await hash(worker)!==expected)return out({error:'worker_denied'},403);
   const raw=await req.text();if(raw.length>6000000)return out({error:'too_large'},413);const b=JSON.parse(raw);
   if(!['wb','ozon'].includes(b.market))return out({error:'invalid_market'},400);
   if(b.operation==='funnel_state')return out({funnel:(await rest('pult_funnel_snapshot?market=eq.'+b.market+'&select=payload'))[0]?.payload??null});
   if(b.operation==='funnel_publish'){
    let f;try{f=validateFunnel(b.funnel);}catch{return out({error:'invalid_funnel'},400);}
    if(f.market!==b.market||Math.abs(Date.now()-Date.parse(f.observed_at))>600000)return out({error:'stale_funnel'},400);
    const written=await rest('rpc/pult_funnel_publish','POST',{p_market:b.market,p_payload:f});return out({ok:true,written,observed_at:f.observed_at});
   }
   if(b.operation==='sales_publish'){
    if(b.market!=='wb')return out({error:'sales_market_denied'},400);
    let s;try{s=validateSalesToday(b.snapshot);}catch{return out({error:'invalid_sales'},400);}
    const age=Date.now()-Date.parse(s.observed_at);if(age< -60000||age>600000)return out({error:'stale_sales'},400);
    const published=await rest('rpc/pult_order_sales_publish','POST',{p_payload:s});return out({ok:published===true,observed_at:s.observed_at});
   }
   if(b.operation==='sources'){
    if(b.market==='wb'){const p=(await rest('pult_campaign_snapshot?id=eq.1&select=payload'))[0]?.payload;return out({items:(p?.items??[]).map(c=>({id:c.id,status:c.status,products:(c.products??[]).map(p=>({nm_id:p.nm_id,vendor_code:p.vendor_code,advertised:p.advertised!==false}))}))});}
    const p=(await rest('pult_market_snapshot?market=eq.ozon&select=payload'))[0]?.payload;return out({campaigns:(p?.campaigns??[]).map(c=>({id:c.id,advObjectType:c.advObjectType,products_error:c.products_error,products:(c.products??[]).map(p=>({sku:p.sku,article:p.article}))}))});
   }
   if(b.operation==='publish'){
    const s=validateOrders(b.snapshot);const age=Date.now()-Date.parse(s.observed_at);if(s.market!==b.market||age< -60000||age>600000)return out({error:'stale_snapshot'},400);
    await rest('rpc/pult_order_publish','POST',{p_market:b.market,p_payload:s});return out({ok:true,market:b.market,observed_at:s.observed_at,totals:s.totals});
   }
   if(b.operation==='error'&&Number.isFinite(Date.parse(b.attempt))&&typeof b.error==='string'&&b.error.length<100){await rest('rpc/pult_order_error','POST',{p_market:b.market,p_attempt:b.attempt,p_error:b.error});return out({ok:true});}
   return out({error:'invalid_operation'},400);
  }
  if(req.method!=='GET')return out({error:'method_not_allowed'},405);
  const authorization=req.headers.get('authorization');if(!authorization?.startsWith('Bearer '))return out({error:'sign_in_required'},401);
  if(!env('PULT_OWNER_ID'))return out({error:'unconfigured'},503);
  const auth=await request(base+'/auth/v1/user',{headers:{Authorization:authorization,apikey:env('PULT_SUPABASE_PUBLIC_KEY')??env('SUPABASE_ANON_KEY')},signal:AbortSignal.timeout(10000)});
  if([401,403].includes(auth.status))return out({error:'sign_in_required'},401);if(!auth.ok)return out({error:'auth_unavailable'},503);if((await auth.json()).id!==env('PULT_OWNER_ID'))return out({error:'account_denied'},403);
  const market=new URL(req.url).searchParams.get('market');if(!['wb','ozon'].includes(market))return out({error:'invalid_market'},400);
  const row=(await rest('pult_order_snapshot?market=eq.'+market+'&select=payload,last_error,last_attempt'))[0];
  let funnel=null;try{funnel=(await rest('pult_funnel_snapshot?market=eq.'+market+'&select=payload'))[0]?.payload??null;}catch{/* Order reads stay available if the independent funnel is unavailable. */}
  return out({market,snapshot:row?.payload??null,last_error:row?.last_error??null,last_attempt:row?.last_attempt??null,funnel});
 }catch(e){return out({error:'orders_unavailable'},503);}
};}
