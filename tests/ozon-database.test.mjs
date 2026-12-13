import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
const path=process.env.PULT_PGLITE_MODULE;
test('isolated PostgreSQL: Ozon exact confirmation, one claim, unknown lockout and management race protection',{skip:!path},async()=>{
 const {PGlite}=await import(path);const db=new PGlite();try{
 await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
 for(const file of ['202612130001_markets.sql','20261213090000_pult_ozon_actions.sql'])await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
 await db.exec('set role service_role');const now=new Date().toISOString(),c={id:'123',control_hash:'a'.repeat(64),management_observed_at:now,budget_config:{weekly:'2000000000'},products:[{sku:'100'}]};
 await db.query('select pult_market_write($1,$2)',['ozon',JSON.stringify({observed_at:now,campaigns:[c]})]);
 const id='00000000-0000-4000-8000-000000000001',claim='00000000-0000-4000-8000-000000000099',h='b'.repeat(64);
 const insert=async id=>db.query("insert into pult_ozon_commands(id,campaign_id,campaign_name,expected_control_hash,content_hash,action,status,created_at,expires_at) values($1,123,'Fictional',$2,$3,'{}','preview',now(),now()+interval '15 minutes')",[id,c.control_hash,h]);await insert(id);
 await assert.rejects(db.query('select pult_ozon_confirm($1,$2)',[id,'c'.repeat(64)]),/Version/);assert.equal((await db.query('select pult_ozon_confirm($1,$2) item',[id,h])).rows[0].item.status,'queued');await db.query('select pult_ozon_claim($1,$2)',[id,claim]);await assert.rejects(db.query('select pult_ozon_claim($1,$2)',[id,claim]),/unavailable/);await db.query("select pult_ozon_finish($1,$2,'needs_review','Fictional uncertain outcome')",[id,claim]);const id2='00000000-0000-4000-8000-000000000002';await insert(id2);await assert.rejects(db.query('select pult_ozon_confirm($1,$2)',[id2,h]),/busy/);
 // A delayed collector cannot overwrite a verified newer management readback.
 const newer={...c,management_observed_at:new Date(Date.now()+1000).toISOString(),budget_config:{weekly:'2500000000'},control_hash:'d'.repeat(64)};await db.query('select pult_market_write($1,$2)',['ozon',JSON.stringify({observed_at:now,campaigns:[newer]})]);await db.query('select pult_market_write($1,$2)',['ozon',JSON.stringify({observed_at:now,campaigns:[c]})]);const stored=(await db.query("select payload from pult_market_snapshot where market='ozon'")).rows[0].payload;assert.equal(stored.campaigns[0].budget_config.weekly,'2500000000');
 await db.exec('reset role;set role anon');await assert.rejects(db.query('select * from pult_ozon_commands'),/permission/);await assert.rejects(db.query('select pult_ozon_confirm($1,$2)',[id,h]),/permission/);
 }finally{await db.close();}
});
