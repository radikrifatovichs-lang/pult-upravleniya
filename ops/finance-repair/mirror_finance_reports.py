"""Owner-requested read-only mirror of seven Google tabs. No recalculation or Sheet writes."""
import json,fcntl,hashlib,sys
from pathlib import Path
from datetime import datetime,timezone
from zoneinfo import ZoneInfo
sys.path.insert(0,'/srv/workspace/Приложения/pult-upravleniya/ops/orders')
from read_finance_reports import capture,TABS
from collect import publish
ROOT=Path.home()/'.hermes/state/pult-finance-migration';URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-finance-reports'
def save(path,value):
 t=path.with_suffix('.tmp');t.write_text(json.dumps(value,ensure_ascii=False,indent=2));t.chmod(0o600);t.replace(path)
def digest(value):return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def run(now=None):
 now=now or datetime.now(timezone.utc);local=now.astimezone(ZoneInfo('Asia/Yekaterinburg'));day=str(local.date())
 if local.hour<9:return {'state':'before_daily_time'}
 ROOT.mkdir(mode=0o700,parents=True,exist_ok=True)
 with (ROOT/'source-mirror.lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return {'state':'already_running'}
  path=ROOT/('source-mirror-'+day+'.json');state=json.loads(path.read_text()) if path.exists() else {'phase':'reading','done':[],'date':day,'started_at':now.isoformat()};dest=ROOT/'mirror'/day
  if state['phase']=='verified':return {'state':'already_verified','date':day}
  if state['phase']=='reading':
   try:capture(target_dir=dest)
   except ValueError as error:
    if str(error)!='source_moved_during_capture':raise
    save(path,state);return {'state':'pending_source','reason':'source_moved_during_capture'}
   state['phase']='publishing';save(path,state)
  for ident,_ in TABS:
   if ident in state['done']:continue
   report=json.loads((dest/(ident+'-source.json')).read_text());sha=digest(report)
   if not state.get('intent'):
    state['intent']={'id':ident,'sha256':sha};save(path,state)
    try:publish({'operation':'reconcile','report':report,'report_sha256':sha},URL)
    except Exception:pass # Unknown outcome is checked by reading; never blindly sent twice.
   check=publish({'operation':'report','id':ident},URL)
   if check.get('mode')!='google_table_mirror' or check.get('comparison',{}).get('source_sha256')!=sha or check.get('report')!=report:return {'state':'needs_review','reason':'mirror_publication_unknown_no_repeat','report':ident}
   state['done'].append(ident);state.pop('intent');save(path,state)
  state.update(phase='verified',verified_at=datetime.now(timezone.utc).isoformat());save(path,state)
  return {'state':'verified','date':day,'reports':state['done'],'verified_at':state['verified_at']}
