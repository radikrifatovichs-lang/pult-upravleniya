"""Read-only Ozon campaigns and real Hermes control registry. Secrets stay in Hermes."""
import json,sys,os,fcntl
from pathlib import Path
from datetime import datetime,timedelta
from zoneinfo import ZoneInfo
from urllib.request import Request,urlopen
ROOT=Path.home()/'.hermes/state/pult-markets'
URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-markets'
JOBS={
 'be600927b2cb':('wb','Реклама','Ключевые фразы: минусация по согласованной стратегии',['42742628']),
 'b119edf2c108':('wb','Реклама','Проверка поздних корзин в минус-фразах',['42742628']),
 'a175a40989cc':('wb','Реклама','Сбор кампаний и исполнение подтверждённых стратегий Пульта',[]),
 '64554f1e7c02':('wb','Остатки','Размеры с остатком ≤5 во включённой рекламе',[]),
 'bc3a84c70c37':('wb','Акции','Проверка и загрузка акций А1–А5',[]),
 '5ba06fa046da':('wb','Штрафы','Проверка штрафов и подготовка обращений',[]),
 '6ccc0c75c9ff':('wb','Реклама','Ежедневная аналитика рекламы',[]),
 '98a9e68f320a':('ozon','Реклама','Ежедневный отчёт по товарам кампании',['55135700']),
 '7ae1fd02bce8':('ozon','Остатки','Активные CPC-кампании: остаток ≤5 на размер',[]),
 '5e8a744264d2':('ozon','Акции','Проверка и загрузка акций А1–А5',[]),
 '1ef3f69fadd6':('ozon','Заявки на скидку','Ответы на заявки по согласованным правилам',[]),
 'ec4a518f177b':('ozon','Контент','Проверка рича после пополнения',[]),
 '21de3c66d176':('ozon','Контент','Зимние слайды на 26 артикулах',[]),
 'bc370be63dd4':('ozon','Акции','А4: выкупы и возвраты пяти размеров',[]),
}
def controls():
 rows=json.loads((Path.home()/'.hermes/cron/jobs.json').read_text())['jobs'];out={'wb':[],'ozon':[]}
 for j in rows:
  if j['id'] not in JOBS:continue
  m,section,summary,ids=JOBS[j['id']]
  out[m].append({'id':j['id'],'section':section,'title':j['name'],'summary':summary,'campaign_ids':ids,'enabled':bool(j.get('enabled')),'schedule':j.get('schedule',{}).get('display',''),'last_run':j.get('last_run_at'),'last_status':j.get('last_status'),'next_run':j.get('next_run_at')})
 return out

def publish(market,snapshot):
 cfg=json.loads((Path.home()/'.hermes/secrets/pult-campaigns.json').read_text())
 req=Request(URL,data=json.dumps({'market':market,'snapshot':snapshot},allow_nan=False).encode(),headers={'x-worker-token':cfg['token'],'Content-Type':'application/json'},method='POST')
 with urlopen(req,timeout=90) as r:return json.load(r)

def collect():
 sys.path.insert(0,str(Path.home()/'.hermes/scripts/ozon-stock-monitor'))
 from monitor import request,pages
 sys.path.insert(0,str(Path.home()/'.hermes/skills/ranan-marketplaces'))
 from catalog import read_credentials
 cid,key=read_credentials('ozon-performance.credentials',2)
 token=request('https://api-performance.ozon.ru','/api/client/token',{}, {'client_id':cid,'client_secret':key,'grant_type':'client_credentials'})['access_token']
 def perf(path,body=None):return request('https://api-performance.ozon.ru',path,{'Authorization':'Bearer '+token},body)
 campaigns=pages(perf,'/api/client/campaign','list')
 end=datetime.now(ZoneInfo('Europe/Moscow')).date()-timedelta(days=1);start=end-timedelta(days=29)
 skus=[str(c['id']) for c in campaigns if c.get('advObjectType')=='SKU']
 stats=[];stats_error=None
 try:
  for i in range(0,len(skus),10):
   result=perf('/api/client/statistics/products/sku',{'campaignIds':skus[i:i+10],'dateFrom':str(start),'dateTo':str(end)})
   if not isinstance(result.get('rows'),list):raise ValueError('stats_shape')
   stats.extend(result['rows'])
 except Exception:stats_error='Статистика рекламы временно недоступна'
 selected=[]
 for c in campaigns:
  # Ozon bid/budget values use different units; keep only confirmed ruble statistics.
  row={k:c.get(k) for k in ['id','title','state','advObjectType','placement','PaymentType','productCampaignMode','productAutopilotStrategy','autopilot','expenseStrategy','ProductAdvPlacements']}
  row['id']=str(c['id']);row['daily']=[];row['products']=[]
  if c.get('advObjectType')=='SKU' and c.get('state')=='CAMPAIGN_STATE_RUNNING':
   try:
    ps=pages(perf,'/api/client/campaign/'+row['id']+'/v2/products','products')
    row['products']=[{'sku':str(p['sku']),'title':p.get('title','')} for p in ps]
   except Exception:row['products_error']=True
  seen=set()
  for s in stats:
   if str(s.get('campaignId'))!=row['id']:continue
   date=s.get('date');sku=str(s.get('sku',''));key=(date,sku)
   if not isinstance(date,str) or not str(start)<=date<=str(end) or key in seen:raise ValueError('statistics_scope')
   seen.add(key);v={'date':date,'sku':sku}
   for k in ['views','clicks','toCart','expense','orders','sales']:
    n=s.get(k);v[k]=None if n in (None,'') else float(str(n).replace('\u00a0','').replace(' ','').replace(',','.'))
   row['daily'].append(v)
  row['statistics_available']=stats_error is None and c.get('advObjectType')=='SKU'
  selected.append(row)
 return {'campaigns':selected,'period':{'start':str(start),'end':str(end)},'statistics_error':stats_error}

def main():
 ROOT.mkdir(parents=True,exist_ok=True)
 with (ROOT/'collector.lock').open('a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:return
  c=controls();now=datetime.now(ZoneInfo('UTC')).isoformat()
  wb={'observed_at':now,'controls':c['wb']}
  # Actual running strategies and phrase authorization are read by the existing WB bridge.
  sys.path.insert(0,str(Path.home()/'.hermes/scripts/pult-campaigns/current/ops/campaigns'))
  from bridge import existing_bidder
  wb['bidders']=[{'campaign_id':k,**v} for k,v in existing_bidder().items()]
  registry=Path.home()/'.hermes/state/pult-campaigns/strategies.json'
  if registry.exists():wb['bidders'] += [{'campaign_id':k,**v} for k,v in json.loads(registry.read_text()).items()]
  result_wb=publish('wb',wb)
  snapshot=collect()
  for task in c['ozon']:
   if task['id']=='7ae1fd02bce8':task['campaign_ids']=[x['id'] for x in snapshot['campaigns'] if x['state']=='CAMPAIGN_STATE_RUNNING' and x['advObjectType']=='SKU']
   task['campaign_names']=[x['title']+' · '+x['id'] for x in snapshot['campaigns'] if x['id'] in task['campaign_ids']]
  snapshot.update(observed_at=datetime.now(ZoneInfo('UTC')).isoformat(),controls=c['ozon'])
  result=publish('ozon',snapshot)
  p=ROOT/'last-result.json';p.write_text(json.dumps({'observed_at':snapshot['observed_at'],'wb':result_wb,'ozon':result},ensure_ascii=False)+'\n')
  print(json.dumps({'ok':True,**result},ensure_ascii=False))
if __name__=='__main__':
 try:main()
 except Exception as e:print(json.dumps({'ok':False,'error':type(e).__name__}));raise SystemExit(1)
