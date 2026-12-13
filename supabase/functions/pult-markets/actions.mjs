import {validateOzonAction,ozonControl} from '../../../ozon-actions-model.mjs';
import {hash} from '../pult-campaigns/core.mjs';
export const ozonHash=c=>hash(ozonControl(c));
const fail=(status,code)=>{throw Object.assign(new Error(code),{status,code});};
const uuid=x=>/^[a-f0-9-]{36}$/i.test(x??''),digest=x=>/^[a-f0-9]{64}$/.test(x??'');
export async function ozonOwnerAction(b,rest){
 if(b.operation==='confirm'){
  if(!uuid(b.id)||!digest(b.content_hash))fail(400,'invalid_version');
  return {command:await rest('rpc/pult_ozon_confirm','POST',{p_id:b.id,p_hash:b.content_hash})};
 }
 if(b.operation!=='preview')fail(400,'invalid_operation');
 const s=(await rest('pult_market_snapshot?market=eq.ozon&select=payload'))[0]?.payload,c=s?.campaigns?.find(c=>c.id===b.campaign_id);
 const age=Date.now()-Date.parse(c?.management_observed_at??s?.observed_at);if(!c||!Number.isFinite(age)||age< -60000||age>=1800000)fail(409,'stale_snapshot');
 const action=validateOzonAction(c,b.action),expires_at=new Date(Date.now()+900000).toISOString(),expected_control_hash=await ozonHash(c);
 const command={id:crypto.randomUUID(),campaign_id:Number(c.id),campaign_name:c.title,action,expected_control_hash,expires_at,created_at:new Date().toISOString(),status:'preview'};
 command.content_hash=await hash({market:'ozon',campaign_id:c.id,action,expected_control_hash,expires_at});return {command:(await rest('pult_ozon_commands','POST',command))[0]};
}
export async function ozonWorkerAction(b,rest){
 if(b.operation==='ozon_work')return {commands:await rest('rpc/pult_ozon_work','POST',{})};
 if(b.operation==='ozon_patch_snapshot'){
  const c=b.campaign;if(!c||typeof c.id!=='string'||!Array.isArray(c.products)||!c.budget_config||!Number.isFinite(Date.parse(c.management_observed_at))||Math.abs(Date.now()-Date.parse(c.management_observed_at))>300000)fail(400,'invalid_campaign');
  const s=(await rest('pult_market_snapshot?market=eq.ozon&select=payload'))[0]?.payload;if(!s)fail(409,'no_snapshot');const old=s.campaigns.find(x=>x.id===c.id);if(!old)fail(409,'campaign_changed');
  // Touch only management fields. Finance and campaign statistics keep their original timestamps.
  for(const k of ['state','advObjectType','PaymentType','productCampaignMode','productAutopilotStrategy','budget_config','products','products_complete','management_observed_at'])old[k]=c[k];
  old.products_error=false;old.control_hash=await ozonHash(old);await rest('rpc/pult_market_write','POST',{p_market:'ozon',p_payload:s});return {ok:true};
 }
 if(!uuid(b.id)||!uuid(b.claim_id))fail(400,'invalid_id');
 if(b.operation==='ozon_claim')return {command:await rest('rpc/pult_ozon_claim','POST',{p_id:b.id,p_claim:b.claim_id})};
 if(b.operation==='ozon_finish'&&['completed','failed','needs_review'].includes(b.status)&&typeof b.result==='string'&&b.result.trim()&&b.result.length<=8000)return {command:await rest('rpc/pult_ozon_finish','POST',{p_id:b.id,p_claim:b.claim_id,p_status:b.status,p_result:b.result})};
 fail(400,'invalid_worker_operation');
}
