"""Daily read-only Ozon mirror in the existing daily hook; writes only site cache."""
import json,hashlib,uuid,fcntl,sys
from pathlib import Path
from datetime import datetime,timezone
from zoneinfo import ZoneInfo
sys.path.insert(0,'/srv/workspace/Приложения/pult-upravleniya/ops/orders')
from collect import publish
ROOT=Path.home()/'.hermes/state/pult-finance-migration/ozon-mirror'
URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-finance-reports'
IDS=['ozon_dashboard','ozon_pnl','ozon_weekly','ozon_daily','ozon_articles','ozon_orders']
def digest(v):return hashlib.sha256(json.dumps(v,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def save(p,v):
 t=p.with_suffix('.tmp');t.write_text(json.dumps(v,ensure_ascii=False));t.chmod(0o600);t.replace(p)
def run(now=None):
 now=now or datetime.now(timezone.utc);local=now.astimezone(ZoneInfo('Asia/Yekaterinburg'));day=str(local.date())
 if local.hour<9:return {'state':'before_daily_time'}
 ROOT.mkdir(parents=True,exist_ok=True,mode=0o700)
 with (ROOT/'lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return {'state':'already_running'}
  journal=ROOT/(day+'.json');state=json.loads(journal.read_text()) if journal.exists() else {'date':day,'done':[],'phase':'running'}
  if state['phase']=='verified':return {'state':'already_verified','date':day}
  current=publish({'operation':'state'},URL)['reports'];existing={r['id']:r for r in current}
  for id in IDS:
   if id in state['done']:continue
   path=ROOT/(day+'-'+id+'.json')
   if not path.exists():save(path,publish({'operation':'ozon_capture_report','id':id},URL)['report'])
   report=json.loads(path.read_text());sha=digest(report)
   if not state.get('intent'):
    action='reconcile' if id in existing else 'initial_import';state['intent']={'id':id,'sha256':sha,'action':action,'request_id':str(uuid.uuid4())};save(journal,state)
    try:publish({'operation':action,'report':report,'sha256':sha,'report_sha256':sha,'request_id':state['intent']['request_id']},URL)
    except Exception:pass
   check=publish({'operation':'report','id':id},URL)
   if check.get('report')!=report or ((check.get('comparison') or {}).get('source_sha256') or (check.get('source_audit') or {}).get('sha256'))!=sha:return {'state':'needs_review','report':id,'reason':'publication_unknown_no_repeat'}
   state['done'].append(id);state.pop('intent');save(journal,state)
  state.update(phase='verified',verified_at=datetime.now(timezone.utc).isoformat());save(journal,state)
  return {'state':'verified','date':day,'reports':state['done']}
if __name__=='__main__':print(json.dumps(run(),ensure_ascii=False))
