import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizeContent, contentHash} from '../supabase/functions/pult-approvals/core.mjs';

const modulePath=process.env.PULT_PGLITE_MODULE;
test('real PostgreSQL migration, privileges, publication, version replacement and claim CAS', {skip:!modulePath}, async()=>{
  const {PGlite}=await import(modulePath);
  const db=new PGlite();
  try{
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    await db.exec(await readFile(new URL('../supabase/migrations/202612110001_approvals.sql',import.meta.url),'utf8'));
    const c=normalizeContent({category:'fines',title:'Test',summary:'Test summary',action:'Send exact fictional text'});
    const h=await contentHash(c);
    async function publish(content=c,hash=h){return (await db.query('select public.pult_publish_approval($1,$2,$3,now()+interval \'1 hour\') item', ['fine:1',JSON.stringify(content),hash])).rows[0].item;}
    await db.exec('set role service_role');
    const first=await publish();assert.equal((await publish()).id,first.id);
    await db.query('update public.pult_approvals set status=\'approved\',decision=\'approve\' where id=$1',[first.id]);
    const c2={...c,action:'Different exact fictional text'};
    const second=await publish(c2,await contentHash(c2));assert.equal(second.revision,2);assert.equal(second.status,'pending');
    assert.equal((await db.query('select status from public.pult_approvals where id=$1',[first.id])).rows[0].status,'superseded');
    const changed=await db.query('update public.pult_approvals set status=\'executing\' where id=$1 and status=\'approved\' returning id',[first.id]);
    assert.equal(changed.rows.length,0);
    await db.query('update public.pult_approvals set status=\'approved\' where id=$1',[second.id]);
    const claim=()=>db.query('update public.pult_approvals set status=\'executing\',claim_id=gen_random_uuid() where id=$1 and status=\'approved\' and expires_at>\'now\' returning id',[second.id]);
    assert.equal((await claim()).rows.length,1);assert.equal((await claim()).rows.length,0);
    await assert.rejects(publish({...c,action:'Replace executing'},'b'.repeat(64)),/reconciled/);
    await db.query('update public.pult_approvals set status=\'completed\',expires_at=now()-interval \'1 hour\' where id=$1',[second.id]);
    assert.equal((await publish(c2,await contentHash(c2))).id,second.id,'A completed action is not resubmitted after expiry');
    await db.exec('reset role; set role anon;');
    await assert.rejects(db.query('select * from public.pult_approvals'),/permission denied/);
    await assert.rejects(publish(),/permission denied/);
    await db.exec('reset role; set role authenticated;');
    await assert.rejects(db.query('select * from public.pult_approvals'),/permission denied/);
    await assert.rejects(publish(),/permission denied/);
  }finally{await db.close();}
});
