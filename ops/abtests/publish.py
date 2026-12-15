"""Publish an A/B document to the private site registry; never calls a marketplace.
Run as Hermes. Inputs are immutable version files; credentials remain in the existing adapter.
"""
import argparse,base64,hashlib,importlib.util,json,os,fcntl
from pathlib import Path
from urllib.request import Request
from urllib.error import HTTPError
ROOT=Path('/srv/workspace/Автоматизации/АБ тест Озон').resolve()
URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-abtests'
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def digest(v):return hashlib.sha256(v).hexdigest()
def private_save(path,v):
 path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
 tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(v,ensure_ascii=False));tmp.chmod(0o600);tmp.replace(path)
def main():
 parser=argparse.ArgumentParser();parser.add_argument('manifest');a=parser.parse_args();source=Path(a.manifest).resolve()
 if not source.is_relative_to(ROOT):raise ValueError('manifest_outside_project')
 payload=json.loads(source.read_text());d=payload['document']
 if not d['id'].replace('-','').replace('_','').isalnum():raise ValueError('invalid_id')
 # Use the existing, ownership-checked adapter only inside the Hermes process.
 spec=importlib.util.spec_from_file_location('approved_campaign_bridge','/var/lib/hermes/.hermes/scripts/pult-campaigns/current/ops/campaigns/bridge.py');bridge=importlib.util.module_from_spec(spec);spec.loader.exec_module(bridge);q=bridge.Queue()
 state=Path('/var/lib/hermes/.hermes/state/pult-abtests');state.mkdir(parents=True,exist_ok=True,mode=0o700)
 with (state/'publish.lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX)
  def request(body):
   req=Request(URL,data=json.dumps(body,ensure_ascii=False).encode(),headers={'x-worker-token':q.token,'Content-Type':'application/json'},method='POST')
   with q.opener.open(req,timeout=45) as r:return json.load(r)
  def inspect():return request({'operation':'inspect','id':d['id']})['rows']
  rows=inspect();prior=rows[0] if rows else None
  if prior and prior['revision']==d['revision']:
   saved=prior['document'];comparable={**saved};
   for k in ['pilot_decision','final_decision']:
    if comparable.get(k):comparable[k]={x:y for x,y in comparable[k].items() if x!='verified_record'}
   if canonical(comparable)!=canonical(d):raise ValueError('immutable_revision')
   print(json.dumps({'ok':True,'id':d['id'],'revision':d['revision'],'already_present':True}));return
  if d['revision']!=(prior['revision']+1 if prior else 1):raise ValueError('revision_conflict')
  for asset in payload.get('files',[]):
   path=(ROOT/asset['path']).resolve()
   if not path.is_relative_to(ROOT):raise ValueError('asset_outside_project')
   data=path.read_bytes()
   if digest(data)!=asset['sha256']:raise ValueError('local_checksum_mismatch')
   # Immutable content-addressed uploads; reconcile any failed transfer before another invocation.
   request({'operation':'file','sha256':asset['sha256'],'name':path.name,'mime':asset['mime'],'data_base64':base64.b64encode(data).decode()})
  journal=state/(d['id']+'-r'+str(d['revision'])+'.json')
  if journal.exists():raise ValueError('previous_outcome_needs_reconciliation')
  private_save(journal,{'phase':'intent','id':d['id'],'revision':d['revision'],'document_sha256':digest(canonical(d))})
  try:receipt=request({'operation':'publish','document':d})
  except Exception:
   try:
    rows=inspect()
    if rows and rows[0]['revision']==d['revision'] and canonical(rows[0]['document'])==canonical(d):receipt={'ok':True,'id':d['id'],'revision':d['revision'],'reconciled':True}
    else:raise ValueError('publication_not_confirmed')
   except Exception:private_save(journal,{'phase':'needs_review','id':d['id'],'revision':d['revision']});raise RuntimeError('Publication outcome requires a read-only check; no retry sent') from None
  rows=inspect()
  if not rows or rows[0]['revision']!=d['revision']:raise RuntimeError('publication_readback_failed')
  private_save(journal,{'phase':'verified','receipt':receipt,'document_sha256':rows[0]['document_sha256']});print(json.dumps({'ok':True,'id':d['id'],'revision':d['revision'],'readback_verified':True}))
if __name__=='__main__':main()
