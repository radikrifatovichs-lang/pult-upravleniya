"""Owner-confirmed Ozon management. No advertising writes on import or collection."""
import json,os,sys,re,subprocess,time,uuid,fcntl
from pathlib import Path
from datetime import datetime,timezone
from urllib.request import Request,build_opener,ProxyHandler,HTTPRedirectHandler
from urllib.error import HTTPError
ROOT=Path(__file__).resolve().parents[2]
STATE=Path.home()/'.hermes/state/pult-markets/commands'
STAMP=lambda:datetime.now(timezone.utc).isoformat()
def save(path,value):
 path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
 temp=path.with_suffix('.tmp');temp.write_text(json.dumps(value,ensure_ascii=False));temp.chmod(0o600);os.replace(temp,path)
def contract(c,action=None):
 r=subprocess.run(['node',str(ROOT/'ops/markets/ozon_contract.mjs')],input=json.dumps({'campaign':c,'action':action}),text=True,capture_output=True,check=True,timeout=15);return json.loads(r.stdout)
def amount(x):
 return x if isinstance(x,str) and re.fullmatch(r'\d{1,16}',x) and int(x)<=9007199254740991 and int(x)%10000==0 else None
def normalize(c,products=None):
 r={k:c.get(k) for k in ['id','title','state','advObjectType','PaymentType','productCampaignMode','productAutopilotStrategy']};r['id']=str(c['id']);r['budget_config']={'currency':'RUB','daily':amount(c.get('dailyBudget')),'weekly':amount(c.get('weeklyBudget')),'total':amount(c.get('budget'))};r['management_observed_at']=STAMP();r['products_complete']=products is not None
 r['products']=[{'sku':str(p['sku']),'title':p.get('title',''),'article':p.get('offerId') or p.get('offer_id')} for p in products or []]
 if len({p['sku'] for p in r['products']})!=len(r['products']):raise ValueError('Repeated SKU')
 return r
class NoRedirects(HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs):return None
class Ozon:
 def __init__(self):
  sys.path.insert(0,str(Path.home()/'.hermes/skills/ranan-marketplaces'));from catalog import read_credentials
  cid,key=read_credentials('ozon-performance.credentials',2)
  self.opener=build_opener(ProxyHandler({}),NoRedirects());self.token=None
  self.token=self.request('POST','/api/client/token',{'client_id':cid,'client_secret':key,'grant_type':'client_credentials'})['access_token']
 def request(self,method,path,body=None):
  headers={'Content-Type':'application/json'}
  if self.token:headers['Authorization']='Bearer '+self.token
  req=Request('https://api-performance.ozon.ru'+path,method=method,data=json.dumps(body).encode() if body is not None else None,headers=headers)
  with self.opener.open(req,timeout=30) as r:
   raw=r.read();return json.loads(raw) if raw else {}
 def read(self,cid):
  if not re.fullmatch(r'[1-9]\d{0,15}',str(cid)):raise ValueError('Campaign id')
  sys.path.insert(0,str(Path.home()/'.hermes/scripts/ozon-stock-monitor'));from monitor import pages
  rows=pages(lambda path:self.request('GET',path),'/api/client/campaign','list');c=next(c for c in rows if str(c['id'])==str(cid));products=pages(lambda path:self.request('GET',path),'/api/client/campaign/'+str(cid)+'/v2/products','products') if c.get('advObjectType')=='SKU' else None
  return normalize(c,products)
def execute(command,read,write,path,wait=time.sleep,validate=contract):
 if path.exists():return 'needs_review','Предыдущее выполнение уже начиналось. Повтор запрещён.',None
 try:
  c=json.loads(json.dumps(read()));a=command['action'];raw={k:a[k] for k in (['kind','budget_type','value'] if a['kind']=='ozon_budget' else ['kind','skus'])}
  normalized=validate(c,raw)
  if str(c['id'])!=str(command['campaign_id']) or validate(c)!=command['expected_control_hash'] or {k:v for k,v in normalized.items() if k!='products'}!={k:v for k,v in a.items() if k!='products'} or datetime.fromisoformat(command['expires_at'].replace('Z','+00:00'))<=datetime.now(timezone.utc):raise ValueError('Changed')
 except Exception:return 'failed','Данные кампании изменились. Действие не выполнялось; обнови кампании.',None
 path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
 try:
  with path.open('x') as f:
   os.chmod(path,0o600);json.dump({'phase':'intent','command':command,'at':STAMP()},f);f.flush();os.fsync(f.fileno())
 except FileExistsError:return 'needs_review','Повтор выполнения заблокирован.',None
 cid=str(c['id']);kind=a['kind'];method='PATCH' if kind=='ozon_budget' else 'POST';endpoint='/api/client/campaign/'+cid+('' if kind=='ozon_budget' else '/products/delete');body={a['budget_type']+'Budget':a['value']} if kind=='ozon_budget' else {'sku':a['skus']}
 try:write(method,endpoint,body)
 except HTTPError as e:
  if e.code in (400,401,403,404,409,422,429):save(path,{'phase':'rejected','command':command,'http':e.code});return 'failed',f'Ozon отклонил изменение (HTTP {e.code}). Повтор не отправлялся.',None
  return 'needs_review','Ответ Ozon не подтверждён. Повтор запрещён; нужна сверка.',None
 except Exception:return 'needs_review','Ответ Ozon не подтверждён. Повтор запрещён; нужна сверка.',None
 for delay in [0,2,5,10]:
  if delay:wait(delay)
  try:
   after=read();old_skus={p['sku'] for p in c['products']};new_skus={p['sku'] for p in after['products']}
   if after['id']!=cid or not after['products_complete']:continue
   if kind=='ozon_budget':
    expected={**c['budget_config'],a['budget_type']:a['value']};ok=after['budget_config']==expected and old_skus==new_skus
   else:ok=after['budget_config']==c['budget_config'] and new_skus==old_skus-set(a['skus'])
   if ok:save(path,{'phase':'verified','command':command,'at':STAMP()});return 'completed','Изменение проверено обратным чтением Ozon.',after
  except Exception:pass
 return 'needs_review','Ozon ещё не подтвердил точный результат. Повтор запрещён; нужна сверка.',None

def tick(worker):
 STATE.mkdir(mode=0o700,parents=True,exist_ok=True)
 with (STATE/'cycle.lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return
  for file in (STATE/'claims').glob('*.json'):
   r=json.loads(file.read_text())
   if r['phase']=='finished':continue
   try:worker({'operation':'ozon_finish','id':r['id'],'claim_id':r['claim_id'],'status':'needs_review','result':'Предыдущий цикл прервался. Повтор запрещён; нужна сверка.'});r['phase']='finished';save(file,r)
   except Exception:pass
  commands=worker({'operation':'ozon_work'})['commands']
  if not commands:return
  ozon=Ozon()
  for c in commands:
   claim=str(uuid.uuid4());file=STATE/'claims'/(c['id']+'.json');receipt={'id':c['id'],'claim_id':claim,'phase':'intent'}
   if file.exists():continue
   save(file,receipt)
   claimed=worker({'operation':'ozon_claim','id':c['id'],'claim_id':claim})['command']
   if claimed['id']!=c['id'] or claimed['content_hash']!=c['content_hash'] or claimed['status']!='executing' or claimed.get('claim_id')!=claim:raise ValueError('Unconfirmed claim')
   status,result,after=execute(claimed,lambda:ozon.read(c['campaign_id']),ozon.request,STATE/'writes'/(c['id']+'.json'))
   if after:
    try:worker({'operation':'ozon_patch_snapshot','campaign':after})
    except Exception:result+=' Отображение обновится при следующем сборе данных.'
   worker({'operation':'ozon_finish','id':c['id'],'claim_id':claim,'status':status,'result':result});receipt.update(phase='finished',status=status,result=result);save(file,receipt)
