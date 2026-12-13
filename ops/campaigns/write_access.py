"""Separate, explicitly owner-authorized WB bid writer. No token is loaded on import."""
import json,os,stat,importlib.util,base64,time
from pathlib import Path
CONFIG=Path('/var/lib/hermes/.hermes/state/pult-campaigns/write-access.json')
OPERATIONS=['PATCH /api/advert/v1/bids','POST /api/advert/v1/normquery/bids']
def info(path=CONFIG):
 try:
  st=path.lstat()
  if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or stat.S_IMODE(st.st_mode)!=0o600:return {'ready':False,'reason':'write_access_not_approved'}
  c=json.loads(path.read_text())
  ready=c.get('enabled') is True and c.get('authorization')=='owner-confirmed-bids-v1' and sorted(c.get('operations',[]))==sorted(OPERATIONS) and c.get('approval',{}).get('thread')=='01a26435-3390-7ca1-8164-7624dcd752ba' and bool(c.get('approval',{}).get('owner_answer'))
  return {'ready':ready,'reason':None if ready else 'write_access_not_approved'}
 except (OSError,ValueError,TypeError):return {'ready':False,'reason':'write_access_not_approved'}
def token_for(method,path):
 if method+' '+path not in OPERATIONS or not info()['ready']:raise PermissionError('WB bid write access is not authorized')
 adapter=Path.home()/'.hermes/skills/ranan-marketplaces/catalog.py';spec=importlib.util.spec_from_file_location('approved_bid_credential_reader',adapter);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 try:token,=module.read_credentials('wb-phrase-manager.token',1)
 except Exception:raise PermissionError('Approved WB writer connection unavailable') from None
 try:
  raw=token.split('.')[1];claims=json.loads(base64.urlsafe_b64decode(raw+'='*((4-len(raw)%4)%4)));scope=int(claims['s'])
  if scope&(1<<30) or not scope&(1<<6) or claims['exp']<=time.time():raise ValueError('Access')
 except Exception:raise PermissionError('WB token does not allow promotion bid writes') from None
 return token
