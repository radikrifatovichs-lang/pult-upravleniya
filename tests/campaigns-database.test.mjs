import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {controlHash} from '../supabase/functions/pult-campaigns/core.mjs';
const path=process.env.PULT_PGLITE_MODULE;
test('campaign SQL privileges, exact-version CAS, single claim, expiry and unknown outcomes',{skip:!path},async()=>{
 const {PGlite}=await import(path);const db=new PGlite();
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  await db.exec(await readFile(new URL('../supabase/migrations/202612120001_campaigns.sql',import.meta.url),'utf8'));
  await db.exec('set role service_role');
  await db.query("insert into pult_campaign_snapshot(id,payload,worker_token_hash) values(1,'{}',$1)",['d'.repeat(64)]);
  const campaign={id:1,status:9,payment:'cpc',currency:'RUB',bids:[{nm_id:10,placement:'search',value:1000,min:500,step:1}],capabilities:{bid:true,clusterBid:false,minus:false},bidder:{revision:0}};
  const version=await controlHash(campaign);
  const snapshot={observed_at:new Date().toISOString(),items:[{...campaign,control_hash:version}]};
  await db.query('select pult_campaign_publish($1)',[JSON.stringify(snapshot)]);
  const roundtrip=(await db.query('select payload from pult_campaign_snapshot')).rows[0].payload.items[0];
  assert.equal(await controlHash(roundtrip),roundtrip.control_hash,'Owner preview and SQL confirmation must use the same version after JSONB storage');
  assert.equal((await db.query('select worker_token_hash from pult_campaign_snapshot')).rows[0].worker_token_hash,'d'.repeat(64));
  async function command(id='00000000-0000-4000-8000-000000000001',hash='a'.repeat(64)){
   await db.query("insert into pult_campaign_commands(id,campaign_id,campaign_name,expected_control_hash,content_hash,action,status,created_at,expires_at) values($1,1,'Test',$2,$3,'{}','preview',now(),now()+interval '10 minutes')",[id,await controlHash(roundtrip),hash]);return id;
  }
  const id=await command(),confirm=(id,h='a'.repeat(64))=>db.query('select pult_campaign_confirm($1,$2) item',[id,h]);
  await assert.rejects(confirm(id,'b'.repeat(64)),/Version mismatch/);assert.equal((await confirm(id)).rows[0].item.status,'queued');assert.equal((await confirm(id)).rows[0].item.status,'queued');
  const id2=await command('00000000-0000-4000-8000-000000000002');await assert.rejects(confirm(id2),/busy/);
  const claim='00000000-0000-4000-8000-000000000099';
  await db.query('select pult_campaign_claim($1,$2)',[id,claim]);await assert.rejects(db.query('select pult_campaign_claim($1,$2)',[id,claim]),/unavailable/);
  await db.query("select pult_campaign_finish($1,$2,'needs_review','Unknown external outcome')",[id,claim]);await assert.rejects(confirm(id2),/busy/);
  assert.equal((await confirm(id)).rows[0].item.status,'needs_review','Repeated confirmation never requeues an unknown action');
  await db.query("update pult_campaign_commands set status='completed' where id=$1",[id]);
  await db.query("update pult_campaign_snapshot set payload=jsonb_set(payload,'{items,0,control_hash}','\"changed\"')");await assert.rejects(confirm(id2),/Stale/);
  await db.exec('reset role;set role anon;');await assert.rejects(db.query('select * from pult_campaign_snapshot'),/permission denied/);await assert.rejects(confirm(id),/permission denied/);
  await db.exec('reset role;set role authenticated;');await assert.rejects(db.query('select * from pult_campaign_commands'),/permission denied/);await assert.rejects(db.query('select pult_campaign_work()'),/permission denied/);
 }finally{await db.close();}
});
