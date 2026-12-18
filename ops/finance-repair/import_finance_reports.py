"""Explicitly approved initial site import. Idempotent readback, no Google writes."""
import json,hashlib,sys,uuid,fcntl
from pathlib import Path
from datetime import datetime,timezone
sys.path.insert(0,'/srv/workspace/Приложения/pult-upravleniya/ops/orders')
from collect import publish
ROOT=Path.home()/'.hermes/state/pult-finance-migration';URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-finance-reports'
def save(path,body):
 tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(body,ensure_ascii=False,indent=2));tmp.chmod(0o600);tmp.replace(path)
def run():
 with (ROOT/'import.lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  for ident in ['dashboard','pnl','weekly','daily','articles','orders','supplier']:
   source=ROOT/(ident+'-source.json');raw=source.read_bytes();report=json.loads(raw);sha=hashlib.sha256(raw).hexdigest();journal=ROOT/(ident+'-import-receipt.json')
   state=publish({'operation':'state'},URL);found=next((x for x in state['reports'] if x['id']==ident),None)
   if found:
    assert found['source_audit']['sha256']==sha,'existing_source_differs_do_not_overwrite'
    if not journal.exists() or json.loads(journal.read_text()).get('phase')!='verified':
     assert found['payload']==report,'existing_payload_changed_review'
     save(journal,{'phase':'verified','id':ident,'sha256':sha,'revision':found['revision'],'readback_at':datetime.now(timezone.utc).isoformat(),'replayed':False})
    print(json.dumps({'id':ident,'state':'verified_existing','replayed':False}),flush=True);continue
   if journal.exists():raise RuntimeError('prior_intent_without_confirmed_record_no_repeat:'+ident)
   request_id=str(uuid.uuid4());record={'phase':'intent','id':ident,'sha256':sha,'request_id':request_id,'at':datetime.now(timezone.utc).isoformat()};save(journal,record)
   try:publish({'operation':'initial_import','report':report,'sha256':sha,'request_id':request_id},URL)
   except Exception as e:record.update(phase='unknown',error=type(e).__name__);save(journal,record)
   state=publish({'operation':'state'},URL);found=next((x for x in state['reports'] if x['id']==ident),None)
   if not found or found['source_audit']['sha256']!=sha or found['payload']!=report:raise RuntimeError('import_not_verified_no_repeat:'+ident)
   record.update(phase='verified',revision=found['revision'],readback_at=datetime.now(timezone.utc).isoformat());save(journal,record);print(json.dumps({'id':ident,'state':'verified','cells':len(report['cells'])}),flush=True)
  facts=json.loads((ROOT/'financial-facts-ready.json').read_text());journal=ROOT/'facts-import-receipt.json';sha=hashlib.sha256(json.dumps(facts,sort_keys=True).encode()).hexdigest();existing=publish({'operation':'facts_state'},URL)['facts']
  if existing:
   assert existing==facts,'facts_changed_do_not_replace_initial';print(json.dumps({'facts':'verified_existing'}));return
  if journal.exists():raise RuntimeError('facts_prior_intent_no_repeat')
  record={'phase':'intent','sha256':sha,'at':datetime.now(timezone.utc).isoformat()};save(journal,record)
  try:publish({'operation':'facts_publish','facts':facts},URL)
  except Exception as e:record.update(phase='unknown',error=type(e).__name__);save(journal,record)
  assert publish({'operation':'facts_state'},URL)['facts']==facts,'facts_not_verified_no_repeat'
  record.update(phase='verified',readback_at=datetime.now(timezone.utc).isoformat(),records=len(facts['records']));save(journal,record);print(json.dumps({'facts':'verified','records':len(facts['records'])}))
if __name__=='__main__':run()
