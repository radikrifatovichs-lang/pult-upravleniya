"""Run from the existing hourly WB collector after09:00 EKB. No new cron, no Sheet writes."""
import sys,json,fcntl,os,hashlib
from pathlib import Path
from datetime import datetime,timedelta,timezone
from zoneinfo import ZoneInfo
sys.path.insert(0,'/srv/workspace/Рабочий сбор/scripts')
sys.path.insert(0,'/srv/workspace/Приложения/pult-upravleniya/ops/orders')
from collect import publish
from rnp_finance import fetch
from rnp_collect import read_token
from prepare_financial_facts import normalize_api,supplement_losses
from read_finance_reports import capture
ROOT=Path.home()/'.hermes/state/pult-finance-migration';URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-finance-reports'
def save(p,v):
 t=p.with_suffix('.tmp');t.write_text(json.dumps(v,ensure_ascii=False,indent=2,default=str));t.chmod(0o600);t.replace(p)
def digest(v):return hashlib.sha256(json.dumps(v,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def run(now=None):
 now=now or datetime.now(timezone.utc);local=now.astimezone(ZoneInfo('Asia/Yekaterinburg'));day=str(local.date())
 if local.hour<9:return {'state':'before_daily_time'}
 ROOT.mkdir(mode=0o700,parents=True,exist_ok=True)
 with (ROOT/'daily.lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return {'state':'already_running'}
  journal=ROOT/('daily-'+day+'.json');old=json.loads(journal.read_text()) if journal.exists() else None
  if old and old.get('phase')=='verified':return {'state':'already_verified','date':day}
  # Snapshot publication unknown is reconciled before collecting or sending anything again.
  if old and old.get('phase')=='publish_intent':
   current=publish({'operation':'facts_state'},URL)['facts']
   if digest(current)!=old['facts_sha256']:return {'state':'needs_review','reason':'prior_publish_unknown_no_repeat'}
   old['phase']='facts_verified';save(journal,old)
  state=old or {'date':day,'scheduled_local':day+'T09:00:00+05:00','started_at':now.isoformat(),'phase':'reading'}
  save(journal,state)
  if state['phase'] not in ['facts_verified','reconciling']:
   end=local.date()-timedelta(days=1);start=end-timedelta(days=6)
   rows,pages=fetch(str(start),str(end),read_token());dates={str(r['rrDate'])[:10] for r in rows};expected={str(start+timedelta(days=i)) for i in range(7)}
   if dates!=expected:
    state.update(phase='pending_source',missing_days=sorted(expected-dates),checked_at=datetime.now(timezone.utc).isoformat());save(journal,state);return {'state':'pending_source','missing_days':state['missing_days']}
   params=publish({'operation':'state'},'https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-wb-finance')['parameters'];current=publish({'operation':'facts_state'},URL)['facts']
   if not current:raise RuntimeError('initial_financial_history_not_imported')
   normalized=supplement_losses(normalize_api(rows,params))
   if any(r['loss'] is None for r in normalized.values()):
    state.update(phase='pending_source',reason='loss_input_not_confirmed',checked_at=datetime.now(timezone.utc).isoformat());save(journal,state);return {'state':'pending_source','reason':'loss_input_not_confirmed'}
   records={(r['date'],r['product_id']):r for r in current['records'] if r['date'] not in dates};records.update(normalized)
   raw_path=ROOT/('api-'+day+'.json');save(raw_path,{'observed_at':datetime.now(timezone.utc).isoformat(),'rows':rows,'pages':pages})
   current.update(records=list(records.values()),observed_at=datetime.now(timezone.utc).isoformat(),source_observed_at=datetime.now(timezone.utc).isoformat(),api_periods=[*current.get('api_periods',[])[-30:],{'start':str(start),'end':str(end),'terminal_204':True}])
   state.update(phase='publish_intent',facts_sha256=digest(current),api_rows=len(rows),raw_path=str(raw_path));save(journal,state)
   try:publish({'operation':'facts_publish','facts':current},URL)
   except Exception:pass # Read-only confirmation decides, not the transport exception.
   if digest(publish({'operation':'facts_state'},URL)['facts'])!=state['facts_sha256']:return {'state':'needs_review','reason':'publication_not_confirmed_no_repeat'}
   state['phase']='facts_verified';save(journal,state)
  destination=ROOT/'daily'/day
  if state['phase']=='facts_verified':
   try:capture(target_dir=destination)
   except ValueError as e:
    if str(e)!='source_moved_during_capture':raise
    state.update(capture_pending='source_moved_during_capture',checked_at=datetime.now(timezone.utc).isoformat());save(journal,state);return {'state':'pending_source_capture','reason':'source_moved_during_capture'}
   state.update(phase='reconciling',verified_reports=[]);save(journal,state)
  for ident in ['dashboard','pnl','weekly','daily','articles','orders','supplier']:
   if ident in state['verified_reports']:continue
   report=json.loads((destination/(ident+'-source.json')).read_text());sha=digest(report)
   prior=state.get('reconcile_intent')
   if prior:
    check=publish({'operation':'report','id':prior['id']},URL).get('comparison')
    if check and check.get('source_sha256')==prior['sha256']:
     state['verified_reports'].append(prior['id']);state.pop('reconcile_intent',None);save(journal,state)
     if prior['id']==ident:continue
    else:return {'state':'needs_review','reason':'prior_reconciliation_unknown_no_repeat'}
   state['reconcile_intent']={'id':ident,'sha256':sha};save(journal,state)
   try:result=publish({'operation':'reconcile','report':report,'report_sha256':sha},URL)
   except Exception:
    comparison=publish({'operation':'report','id':ident},URL).get('comparison')
    if not comparison or comparison.get('source_sha256')!=sha:return {'state':'needs_review','reason':'reconciliation_unknown_no_repeat'}
    result={'ok':True,'comparison':comparison}
   if not result.get('ok'):raise RuntimeError('reconciliation_not_confirmed:'+ident)
   state.pop('reconcile_intent',None)
   save(destination/(ident+'-comparison.json'),result['comparison']);state['verified_reports'].append(ident);save(journal,state)
  state.update(phase='verified',verified_at=datetime.now(timezone.utc).isoformat());save(journal,state)
  return {'state':'verified','date':day,'reports':state['verified_reports'],'verified_at':state['verified_at']}
if __name__=='__main__':print(json.dumps(run(),ensure_ascii=False))
