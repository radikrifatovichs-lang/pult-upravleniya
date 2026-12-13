"""Read-only Ozon campaigns and real Hermes control registry. Secrets stay in Hermes."""
import json,sys,os,fcntl,subprocess,hashlib,socket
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
 'e24a5b54759e':('ozon','Отзывы','Проверка каждый час: ответы на 4–5 звёзд по утверждённым правилам; 1–3 звезды — после согласования точного текста',[]),
 'f7439d612e3f':('both','Заказы','Заказы по артикулам и цене продавца до СПП; обновление каждые 30 минут',[]),
 'ec4a518f177b':('ozon','Контент','Проверка рича после пополнения',[]),
 '21de3c66d176':('ozon','Контент','Зимние слайды на 26 артикулах',[]),
 'bc370be63dd4':('ozon','Акции','А4: выкупы и возвраты пяти размеров',[]),
}
def controls():
 rows=json.loads((Path.home()/'.hermes/cron/jobs.json').read_text())['jobs'];out={'wb':[],'ozon':[]}
 scopes={'a175a40989cc':'Кампании Пульта WB','64554f1e7c02':'Товары активных кампаний WB','bc3a84c70c37':'Акции А1–А5','5ba06fa046da':'Новые штрафы WB','6ccc0c75c9ff':'Рекламные кампании WB','5e8a744264d2':'Акции А1–А5','1ef3f69fadd6':'Заявки покупателей Ozon','ec4a518f177b':'Товары после пополнения','21de3c66d176':'26 артикулов: зимние слайды','bc370be63dd4':'Пять контролируемых размеров'}
 scopes['e24a5b54759e']='Отзывы покупателей Ozon с текстом; оценки без текста пропускаются'
 for j in rows:
  if j['id'] not in JOBS:continue
  m,section,summary,ids=JOBS[j['id']]
  task={'id':j['id'],'section':section,'title':j['name'],'summary':summary,'scope_label':scopes.get(j['id']),'campaign_ids':ids,'enabled':bool(j.get('enabled')),'schedule':j.get('schedule',{}).get('display',''),'last_run':j.get('last_run_at'),'last_status':j.get('last_status'),'next_run':j.get('next_run_at')}
  if j['id']=='e24a5b54759e' and j.get('last_status')=='error':
   try:
    proof=json.loads((Path.home()/'.hermes/state/ozon-reviews/replies.json').read_text());checked=proof.get('last_check_at')
    if checked and datetime.fromisoformat(checked)>datetime.fromisoformat(j['last_run_at']):
     task.update(last_status='recovered',last_run=checked,scheduler_last_status='error',scheduler_last_run=j['last_run_at'])
     task['summary']+='; после сбоя плановой доставки выполнена фактическая проверка. Предыдущая ошибка сохранена в журнале.'
   except (OSError,ValueError,KeyError,TypeError):pass
  for market in (['wb','ozon'] if m=='both' else [m]):out[market].append({**task,'scope_label':'Все заказы '+market.upper()+' за сегодня и последние 30 дней' if m=='both' else task['scope_label']})
 return out

def worker_request(data):
 cfg=json.loads((Path.home()/'.hermes/secrets/pult-campaigns.json').read_text())
 req=Request(URL,data=json.dumps(data,allow_nan=False).encode(),headers={'x-worker-token':cfg['token'],'Content-Type':'application/json'},method='POST')
 with urlopen(req,timeout=90) as r:return json.load(r)

def publish(market,snapshot):return worker_request({'market':market,'snapshot':snapshot})

def notify_selfcheck(check):
 path=ROOT/'selfcheck-notice.json';old=json.loads(path.read_text()) if path.exists() else {}
 if check['passed']:
  if old.get('active'):old['active']=False;path.write_text(json.dumps(old))
  return
 issues=sorted(check.get('issues',[]));digest=hashlib.sha256(json.dumps(issues,ensure_ascii=False).encode()).hexdigest()
 if old.get('active') and old.get('digest')==digest:return
 at=datetime.now(ZoneInfo('UTC')).strftime('%Y%m%dT%H%M%S');event='pult-site-selfcheck:'+at+':'+digest[:12]
 state={'active':True,'digest':digest,'event':event,'phase':'intent','issues':issues};path.write_text(json.dumps(state,ensure_ascii=False));path.chmod(0o600)
 message='[Гермес — самоконтроль Пульта]\nПроверка сайта обнаружила сбой: '+ '; '.join(issues)[:2000]+'.\nЭто результат порученной проверки, не новое согласие владельца. Проверь и исправь в рамках выданных разрешений; не меняй рекламу, цены или защиту и не повторяй операции с неизвестным исходом. Источник: /var/lib/hermes/.hermes/state/pult-markets/last-result.json.'
 try:
  with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
   s.settimeout(45);s.connect('/run/telegram-codex-bridge/bridge.sock');s.sendall(json.dumps({'operation':'deliver','thread_id':'01a26435-3390-7ca1-8164-7624dcd752ba','event':event,'message':message},ensure_ascii=False).encode()+b'\n');raw=b''
   while b'\n' not in raw:
    part=s.recv(8192)
    if not part or len(raw)>100000:raise RuntimeError('incomplete_notice_receipt')
    raw+=part
  result=json.loads(raw.split(b'\n',1)[0]);state.update(phase='accepted' if result.get('ok') else 'needs_review',receipt=result)
 except Exception:state['phase']='needs_review'
 path.write_text(json.dumps(state,ensure_ascii=False));path.chmod(0o600)

def load_stocks(market,campaigns):
 from stocks import read_wb,read_ozon
 cache=ROOT/('stocks-'+market+'.json')
 scope_key=sorted((str(c['id']),str(p.get('nm_id') if market=='wb' else p.get('sku'))) for c in campaigns for p in c.get('products',[]))
 try:
  previous=json.loads(cache.read_text()) if cache.exists() else None
  if previous and previous.get('scope')=='campaign_products_v2' and previous.get('campaign_scope')==[list(x) for x in scope_key] and (datetime.now(ZoneInfo('UTC'))-datetime.fromisoformat(previous['observed_at'])).total_seconds()<900:return previous,None
  data=read_wb(campaigns) if market=='wb' else read_ozon(campaigns)
  data['campaign_scope']=scope_key
  cache.write_text(json.dumps(data,ensure_ascii=False,allow_nan=False));return data,None
 except Exception as e:
  previous=json.loads(cache.read_text()) if cache.exists() else None
  return previous,'Не удалось обновить остатки '+market.upper()+': '+type(e).__name__

def cart_report(perf,start,end,ids):
 request_file=ROOT/'history-request.json';cache_file=ROOT/'history-report.json'
 job=json.loads(request_file.read_text()) if request_file.exists() else {}
 if job.get('start')!=start or job.get('end')!=end or job.get('campaign_ids')!=ids:
  response=perf('/api/client/statistics/json',{'campaigns':ids,'dateFrom':start,'dateTo':end,'groupBy':'DATE'})
  uuid=response.get('UUID')
  if not isinstance(uuid,str):raise ValueError('missing_report_id')
  job={'uuid':uuid,'start':start,'end':end,'campaign_ids':ids};request_file.write_text(json.dumps(job))
 if cache_file.exists():
  cached=json.loads(cache_file.read_text())
  if cached.get('uuid')==job['uuid']:return cached['data']
 state=perf('/api/client/statistics/'+job['uuid']).get('state')
 if state=='OK':
  data=perf('/api/client/statistics/report?UUID='+job['uuid']);cache_file.write_text(json.dumps({'uuid':job['uuid'],'data':data}));return data
 if state in ['ERROR','FAILED']:raise ValueError('cart_report_failed')
 return None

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
 stats=[];stats_error=None;history_error=None;report=None;covered=set()
 from ozon_statistics import normalize_daily,normalize_fast,merge_reports,history_carts,selected_cpo_products
 try:
  from urllib.parse import urlencode
  history=perf('/api/client/statistics/daily/json?'+urlencode({'dateFrom':str(start),'dateTo':str(end)}))
  if not isinstance(history.get('rows'),list):raise ValueError('history_shape')
  history_rows=normalize_daily(history['rows'],str(start),str(end),skus)
  fast_rows=[]
  for i in range(0,len(skus),10):
   result=perf('/api/client/statistics/products/sku',{'campaignIds':skus[i:i+10],'dateFrom':str(end),'dateTo':str(end)})
   if not isinstance(result.get('rows'),list):raise ValueError('stats_shape')
   fast_rows.extend(normalize_fast(result['rows'],str(end),skus[i:i+10]))
  try:
   report=cart_report(perf,str(start),str(end),skus)
   if report is None:history_error='Отчёт по корзинам за 7/30 дней формируется в Ozon.'
   else:
    carts,covered=history_carts(report,str(start),str(end),skus)
    for row in history_rows:
     if row['campaignId'] in covered:row['toCart']=carts.get((row['campaignId'],row['date']),0)
  except Exception:history_error='Корзины за прошлые дни временно недоступны; остальные показатели получены.'
  stats=merge_reports(history_rows,fast_rows,str(start),str(end),skus)
  # Zero-activity days in a completed full report have explicitly checked zero carts.
  if report is not None and not history_error:
   for row in stats:
    if row['campaignId'] in covered and row['toCart'] is None:row['toCart']=0

 except Exception as e:stats_error='Не удалось прочитать статистику Ozon: '+str(e)[:180]
 cache=ROOT/'last-good-statistics.json'
 if stats_error is None:
  cache.write_text(json.dumps({'start':str(start),'end':str(end),'rows':stats,'observed_at':datetime.now(ZoneInfo('UTC')).isoformat()},allow_nan=False))
 elif cache.exists():
  old=json.loads(cache.read_text())
  if old.get('start')==str(start) and old.get('end')==str(end):stats=old['rows']


 today=end+timedelta(days=1);today_ads=None;today_ads_error=None
 try:
  cpc_ids=[str(c['id']) for c in campaigns if c.get('advObjectType')=='SKU' and str(c.get('PaymentType','')).replace('PAYMENT_TYPE_','').upper()=='CPC']
  if not cpc_ids:raise ValueError('no_cpc_campaigns')
  current_rows=[]
  for i in range(0,len(cpc_ids),10):
   response=perf('/api/client/statistics/products/sku',{'campaignIds':cpc_ids[i:i+10],'dateFrom':str(today),'dateTo':str(today)})
   if not isinstance(response.get('rows'),list):raise ValueError('today_statistics_shape')
   current_rows.extend(normalize_fast(response['rows'],str(today),cpc_ids[i:i+10]))
  if any(r['expense'] is None for r in current_rows):raise ValueError('today_expense_missing')
  today_ads={'date':str(today),'expense':round(sum(r['expense'] for r in current_rows),2),'currency':'RUB','campaign_count':len(cpc_ids),'complete':True,'observed_at':datetime.now(ZoneInfo('UTC')).isoformat()}
 except Exception:today_ads_error='Расходы CPC за сегодня не подтверждены API Ozon.'
 selected=[]
 cpo_ids=[str(c['id']) for c in campaigns if c.get('advObjectType')=='SEARCH_PROMO']
 for c in campaigns:
  from ozon_actions import normalize
  # Keep management amounts in Ozon millionths of RUB.
  row={k:c.get(k) for k in ['id','title','state','advObjectType','placement','PaymentType','productCampaignMode','productAutopilotStrategy','autopilot','expenseStrategy','ProductAdvPlacements']}
  row.update(normalize(c));row['daily']=[]
  if c.get('advObjectType')=='SKU' and c.get('state') in ('CAMPAIGN_STATE_RUNNING','CAMPAIGN_STATE_INACTIVE','CAMPAIGN_STATE_STOPPED'):
   try:
    ps=pages(perf,'/api/client/campaign/'+row['id']+'/v2/products','products')
    row.update(normalize(c,ps))
   except Exception:row['products_error']=True
  if c.get('advObjectType')=='SEARCH_PROMO' and len(cpo_ids)==1:
   try:
    row['products']=selected_cpo_products(perf)
    row['activity']={'state':'active' if row['products'] else 'inactive','reason':None if row['products'] else 'no_promoted_products','checked_at':datetime.now(ZoneInfo('UTC')).isoformat()}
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
  row['statistics_available']=bool(stats) and c.get('advObjectType')=='SKU'
  selected.append(row)
 return {'campaigns':selected,'period':{'start':str(start),'end':str(end)},'statistics_error':stats_error,'history_error':history_error,'statistics_observed_at':datetime.now(ZoneInfo('UTC')).isoformat(),'advertising_today':today_ads,'advertising_today_error':today_ads_error}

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
  cluster_registry=Path.home()/'.hermes/state/pult-campaigns/cluster-strategies.json'
  if cluster_registry.exists():wb['bidders'] += [{'campaign_id':k,'kind':'clusters',**v} for k,v in json.loads(cluster_registry.read_text()).items()]
  snapshot=collect()
  for task in c['ozon']:
   if task['id']=='7ae1fd02bce8':task['campaign_ids']=[x['id'] for x in snapshot['campaigns'] if x['state']=='CAMPAIGN_STATE_RUNNING' and x['advObjectType']=='SKU']
   task['campaign_names']=[x['title']+' · '+x['id'] for x in snapshot['campaigns'] if x['id'] in task['campaign_ids']]
  scope=worker_request({'operation':'stock_scope'})
  wb['stocks'],wb['stocks_error']=load_stocks('wb',scope.get('campaigns',[]))
  snapshot['stocks'],snapshot['stocks_error']=load_stocks('ozon',snapshot['campaigns'])
  for campaign in snapshot['campaigns']:
   articles={str(size['sku']):group['article']+'_'+str(size['size']) for group in snapshot['stocks'].get('by_campaign',{}).get(campaign['id'],[]) for size in group.get('sizes',[]) if size.get('sku') and size.get('size') and group.get('article')} if snapshot.get('stocks') else {}
   for product in campaign['products']:
    if articles.get(product['sku']):product['article']=articles[product['sku']]

  snapshot.update(observed_at=datetime.now(ZoneInfo('UTC')).isoformat(),controls=c['ozon'])
  wb['observed_at']=datetime.now(ZoneInfo('UTC')).isoformat()
  checks={'history_cart_report':snapshot['history_error'] is None,'statistics':snapshot['statistics_error'] is None,'campaign_scope':all(x['id'] for x in snapshot['campaigns'])}
  order_state=Path.home()/'.hermes/state/pult-orders'
  for market in ['wb','ozon']:
   try:
    report=json.loads((order_state/(market+'-latest.json')).read_text());last=json.loads((order_state/'last-result.json').read_text())
    checks['orders_'+market]=report.get('complete') is True and (datetime.now(ZoneInfo('UTC'))-datetime.fromisoformat(report['observed_at'])).total_seconds()<2400 and any(x.get('market')==market and x.get('ok') is True for x in last['results'])
   except (OSError,ValueError,KeyError,TypeError):checks['orders_'+market]=False
  checks['cpo_activity']=all(c.get('activity') is not None for c in snapshot['campaigns'] if c.get('advObjectType')=='SEARCH_PROMO')
  checks['stock_campaign_scope']=all(p in {str(p['nm_id']) for c in scope.get('campaigns',[]) for p in c['products']} for p in (wb.get('stocks') or {}).get('by_product',{})) and all(str(size.get('sku')) in {str(p['sku']) for p in campaign.get('products',[])} for campaign in snapshot['campaigns'] for group in (snapshot.get('stocks') or {}).get('by_campaign',{}).get(campaign['id'],[]) for size in group.get('sizes',[]))
  checks['stock_sources']=bool(wb.get('stocks') and snapshot.get('stocks') and not wb.get('stocks_error') and not snapshot.get('stocks_error'))
  issues=[]
  for market in ['wb','ozon']:
   if not checks['orders_'+market]:issues.append('Заказы '+market.upper()+': нет подтверждённого обновления за последние 40 минут')
  if not checks['cpo_activity']:issues.append('Состав продвижения с оплатой за заказ не подтверждён')
  if not checks['stock_sources']:issues.extend([x for x in [wb.get('stocks_error'),snapshot.get('stocks_error')] if x])
  jobs=json.loads((Path.home()/'.hermes/cron/jobs.json').read_text())['jobs'];wb_job=next((j for j in jobs if j['id']=='a175a40989cc'),{})
  stamp=wb_job.get('last_run_at')
  checks['wb_collector']=bool(wb_job.get('enabled') and wb_job.get('last_status')=='ok' and stamp and (datetime.now(ZoneInfo('UTC'))-datetime.fromisoformat(stamp)).total_seconds()<1200)
  if not checks['wb_collector']:issues.append('Сборщик кампаний WB: ошибка или давно не было успешного обновления')
  try:
   with urlopen('https://radikrifatovichs-lang.github.io/pult-upravleniya/',timeout=20) as page:
    html=page.read().decode();checks['site_html']=page.status==200 and 'data-market="ozon"' in html and 'markets.js' in html
   with urlopen('https://radikrifatovichs-lang.github.io/pult-upravleniya/markets.js',timeout=20) as asset:checks['site_script']=asset.status==200 and 'PultMarkets' in asset.read().decode()
  except Exception:checks['site_html']=False
  if snapshot['statistics_error']:issues.append(snapshot['statistics_error'])
  if snapshot['history_error']:issues.append(snapshot['history_error'])
  if not checks.get('site_html') or not checks.get('site_script'):issues.append('Не пройдена проверка опубликованного сайта')
  snapshot['selfcheck']={'checked_at':datetime.now(ZoneInfo('UTC')).isoformat(),'passed':all(checks.values()),'checks':checks,'issues':issues}
  # Check the published UI with the actual normalized snapshot in an isolated browser.
  # All browser API responses are intercepted: no real session or advertising writes.
  checker=Path(__file__).resolve().parent/'check_site.py'
  input_file=ROOT/'site-check-input.json';input_file.write_text(json.dumps(snapshot,allow_nan=False));input_file.chmod(0o600)
  try:
   check_env={**os.environ,'PULT_TEST_URL':'https://radikrifatovichs-lang.github.io/pult-upravleniya/','PULT_ACTUAL_SNAPSHOT':str(input_file)}
   run=subprocess.run(['/opt/market-browser/venv/bin/python',str(checker)],env=check_env,capture_output=True,text=True,timeout=75)
   (ROOT/'site-check.log').write_text(run.stdout+run.stderr)
   checks['browser_metrics']=run.returncode==0
  except Exception:checks['browser_metrics']=False
  if not checks['browser_metrics']:issues.append('Проверка отображения показателей сайта не прошла')
  order_checker=Path.home()/'.hermes/scripts/pult-orders/check_site.py'
  try:
   run=subprocess.run(['/opt/market-browser/venv/bin/python',str(order_checker)],env={**os.environ,'PULT_TEST_URL':'https://radikrifatovichs-lang.github.io/pult-upravleniya/'},capture_output=True,text=True,timeout=90)
   (ROOT/'orders-site-check.log').write_text(run.stdout+run.stderr);checks['browser_orders']=run.returncode==0
  except Exception:checks['browser_orders']=False
  if not checks['browser_orders']:issues.append('Проверка раскрытия заказов и совпадения итогов не прошла')
  snapshot['selfcheck']['passed']=all(checks.values())
  wb['selfcheck']=snapshot['selfcheck']
  result_wb=publish('wb',wb)
  result=publish('ozon',snapshot)
  if result.get('finance_error'):
   snapshot['selfcheck']['passed']=False
   snapshot['selfcheck']['issues'].append('Автоматическое чтение финансов Ozon недоступно')
  p=ROOT/'last-result.json';p.write_text(json.dumps({'observed_at':snapshot['observed_at'],'wb':result_wb,'ozon':result,'selfcheck':snapshot['selfcheck']},ensure_ascii=False)+'\n')
  print(json.dumps({'ok':True,**result,'selfcheck':snapshot['selfcheck']},ensure_ascii=False))
  notify_selfcheck(snapshot['selfcheck'])
  if not snapshot['selfcheck']['passed']:raise SystemExit(1)
if __name__=='__main__':
 try:main()
 except Exception as e:print(json.dumps({'ok':False,'error':type(e).__name__}));raise SystemExit(1)
