"""Private Hermes bridge. Never prints credentials or raw responses. No live activation on import."""
import argparse,fcntl,importlib.util,json,math,os,stat,subprocess,time,uuid
from datetime import datetime,timedelta,timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.error import HTTPError
from urllib.request import Request,build_opener,ProxyHandler,HTTPRedirectHandler

ROOT=Path(__file__).resolve().parents[2]
STATE=Path('/var/lib/hermes/.hermes/state/pult-campaigns')
CONFIG=Path('/var/lib/hermes/.hermes/secrets/pult-campaigns.json')
API_URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-campaigns'
OBSERVER=Path('/srv/workspace/Автоматизации/Агент рекламы WB/observer.py')
_cluster_spec=importlib.util.spec_from_file_location('pult_cluster_support',Path(__file__).with_name('clusters.py'))
cluster_support=importlib.util.module_from_spec(_cluster_spec);_cluster_spec.loader.exec_module(cluster_support)
_write_spec=importlib.util.spec_from_file_location('pult_bid_write_access',Path(__file__).with_name('write_access.py'));write_access=importlib.util.module_from_spec(_write_spec);_write_spec.loader.exec_module(write_access)
def placement(value):return 'recommendations' if value=='recommendation' else value
def numeric(value):
    if isinstance(value,bool) or value is None:return None
    try:n=float(value)
    except (ValueError,TypeError):return None
    return n if math.isfinite(n) and n>=0 else None

def buyout_report(response,start,end,expected):
    data=response['data']
    if data.get('currency')!='RUB' or not isinstance(data.get('products'),list):raise ValueError('Unknown analytics schema')
    result={}
    for row in data['products']:
        product=row['product'];nm=product['nmId'];selected=row['statistic']['selected']
        if nm not in expected or str(nm) in result or selected['period']!={'start':start,'end':end}:raise ValueError('Unexpected analytics scope')
        buy=numeric(selected.get('buyoutCount'));cancel=numeric(selected.get('cancelCount'));orders=numeric(selected.get('orderCount'))
        if buy is None or cancel is None or buy!=int(buy) or cancel!=int(cancel):raise ValueError('Unknown outcomes')
        result[str(nm)]={'source':'Воронка продаж WB: выкупы / (выкупы + отмены)','start':start,'end':end,'redeemed':buy,'settled':buy+cancel,
            'mature':True,'maturity_note':'Товары в пути исключены. Поздние возвраты могут изменить оценку.',
            'pending_estimate':max(0,orders-buy-cancel) if orders is not None else None,'observed_at':datetime.now(timezone.utc).isoformat(),
            'title':product.get('title'),'vendor_code':product.get('vendorCode')}
    return result

def transform(s,bidder_states=None,buyouts=None):
    bidder_states=bidder_states or {};buyouts=buyouts or {};stats={}
    if not s.get('advertising_pages_complete',True) or not s.get('advertising_stats_validated',True):raise ValueError('Incomplete campaign snapshot')
    for r in s.get('statistics',[]):
        if r.get('currency')!='RUB' or r.get('conversionType') not in ('direct','associated','multicard'):raise ValueError('Unknown currency or attribution')
        stats.setdefault((r['advertId'],r['nmId']),[]).append({'date':r['date'],'conversion':r['conversionType'],'placement':placement(r['placement']) if r.get('placement') else None,
            **{out:numeric(r.get(key)) for out,key in [('spend','sum'),('views','views'),('clicks','clicks'),('carts','atbs'),('orders','orders'),('revenue','sumPrice')]}})
    budgets={r['advertId']:numeric(r['total']) for r in s.get('budgets',[]) if r.get('currency')=='RUB'}
    limits={(r['campaign_id'],r['nm_id'],placement(r['placement'])):r for r in s.get('bid_limits',[])}
    items=[];seen=set()
    for a in s['campaigns']:
        cid=a['advertId']
        if cid in seen:raise ValueError('Duplicate campaign')
        seen.add(cid);settings=a['settings'];bids=[];products=[]
        for p in a['nms']:
            nm=p['nmId'];products.append({'nm_id':nm,'vendor_code':p.get('vendor_code') or buyouts.get(str(nm),{}).get('vendor_code'),'name':p.get('name') or buyouts.get(str(nm),{}).get('title'), 'rows':stats.get((cid,nm),[]),'buyouts':buyouts.get(str(nm)),'phrases':s.get('phrase_lists',{}).get(f'{cid}:{nm}'),'clusters':s.get('cluster_data',{}).get(f'{cid}:{nm}')})
            for b in p.get('bids',[]):
                zone=placement(b['type']);limit=limits.get((cid,nm,zone),{})
                bids.append({'nm_id':nm,'placement':zone,'value':b['value'],'min':limit.get('min'),'step':limit.get('step')})
        for stat_cid,nm in stats:
            if stat_cid==cid and not any(p['nm_id']==nm for p in products):
                products.append({'nm_id':nm,'name':'Товар из атрибуции / прежнего состава','rows':stats[(cid,nm)],'buyouts':buyouts.get(str(nm)),'phrases':None,'advertised':False})
        items.append({'id':cid,'name':settings['name'],'status':a['status'],'currency':a.get('currency'),'payment':settings['paymentType'],'placements':[placement(p) for p in settings.get('placements',[])],
            'products':products,'bids':bids,'budget':budgets.get(cid),'capabilities':{'bid':a.get('currency')=='RUB' and settings['paymentType'] in ('cpc','cpm'),'clusterBid':False,'minus':False},
            'bidder':bidder_states.get(str(cid),{'state':'unknown','revision':0}),'write_access':s.get('write_access',{'ready':False,'reason':'write_access_not_approved'})})
        if any(p.get('clusters') for p in products):
            items[-1]['cluster_config']=s.get('cluster_config')
            items[-1]['capabilities']['clusterBid']=bool(s.get('cluster_config') and any(p.get('clusters',{}).get('active_known') and p.get('clusters',{}).get('minus_known') and p.get('clusters',{}).get('bids_known') and any(b['nm_id']==p['nm_id'] and b['placement']=='search' and b.get('min') for b in bids) for p in products if p.get('clusters')))
    return {'observed_at':s['observed_at'],'statistics_observed_at':s.get('statistics_observed_at',s['observed_at']),'period':s['period'],'items':items,'warnings':s.get('warnings',[])}

def save(path,value):
    path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    temporary=path.with_suffix('.tmp')
    with open(temporary,'w') as f:os.chmod(temporary,0o600);json.dump(value,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
    temporary.replace(path)

def execute_bid(command,read,write,journal,wait=time.sleep):
    path=journal/(command['id']+'.json')
    if path.exists():return 'needs_review','Запрос уже начинался. Требуется сверка; повтор запрещён.'
    a=command['action']
    try:
        c=read();b=next(b for b in c['bids'] if b['nm_id']==a['nm_id'] and b['placement']==a['placement'])
        if c['id']!=command['campaign_id'] or c['status'] not in (4,9,11) or c['currency']!='RUB' or c['payment']!=a['payment'] or b['value']!=a['old'] or 'query' in a:raise ValueError()
        value=a['value'];minimum=b['min'];step=b['step']
        if not isinstance(value,int) or isinstance(value,bool) or not minimum or not step or not minimum<=value<=100000000 or value%step or a['placement'] not in ('search','recommendations','combined'):raise ValueError()
    except Exception:return 'failed','Текущая кампания, ставка или допустимые значения изменились. Новое согласование.'
    journal.mkdir(parents=True,exist_ok=True,mode=0o700)
    try:
        with path.open('x') as f:os.chmod(path,0o600);json.dump({'command':command,'phase':'intent','at':datetime.now(timezone.utc).isoformat()},f);f.flush();os.fsync(f.fileno())
    except FileExistsError:return 'needs_review','Повтор исполнения заблокирован журналом.'
    payload={'bids':[{'advert_id':c['id'],'nm_bids':[{'nm_id':a['nm_id'],'bid_kopecks':value,'placement':a['placement']}]}]}
    try:write('PATCH','/api/advert/v1/bids',payload)
    except PermissionError:
        save(path,{'command':command,'phase':'blocked','reason':'write_access_not_approved'});return 'failed','Запись ставок WB не подключена. Запрос в WB не отправлялся.'
    except HTTPError as error:
        save(path,{'command':command,'phase':'response_error','http':error.code})
        if error.code in (400,401,403,404,409,422,429):return 'failed',f'WB отклонил ставку (HTTP {error.code}). Повтор не отправлялся.'
    except Exception:save(path,{'command':command,'phase':'response_unconfirmed'})
    # WB can reflect a successful bid update with a delay. Retry only reads.
    for delay in (0,2,5,10,15):
        if delay:wait(delay)
        try:
            checked=read();actual=next(b['value'] for b in checked['bids'] if b['nm_id']==a['nm_id'] and b['placement']==a['placement'])
            if actual==value:
                save(path,{'command':command,'phase':'verified','actual':actual})
                return 'completed',f'Ставка WB проверена: {a["old"]/100:.2f} → {actual/100:.2f} ₽.'
        except Exception:continue
    return 'needs_review','WB не подтвердил новую ставку после повторного чтения. Повтор записи запрещён; нужна сверка.'


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None

class WB:
    def __init__(self):
        spec=importlib.util.spec_from_file_location('approved_wb_observer',OBSERVER);self.observer=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.observer)
        self.reader=self.observer.API();self.last={}
    def request(self,method,path,query=None,body=None):
        if (method,path) not in {('POST','/api/advert/v1/bids/min'),('PATCH','/api/advert/v1/bids'),('GET','/api/advert/v1/config'),('POST','/api/advert/v1/normquery/bids')}:
            return self.reader.request(method,path,query,body)
        delay=(60 if path.endswith('/config') else .6 if path.endswith('/normquery/bids') else 3.1 if method=='POST' else .25)-(time.monotonic()-self.last.get(path,-1e9))
        if delay>0:time.sleep(delay)
        self.last[path]=time.monotonic()
        # No retry on a write, including HTTP errors or delayed WB reflection.
        token=write_access.token_for(method,path) if (method,path) in {('PATCH','/api/advert/v1/bids'),('POST','/api/advert/v1/normquery/bids')} else self.reader.token
        r=Request('https://advert-api.wildberries.ru'+path,data=json.dumps(body).encode() if body is not None else None,method=method,headers={'Authorization':token,'Content-Type':'application/json'})
        with self.reader.opener.open(r,timeout=40) as response:
            raw=response.read();return json.loads(raw) if raw else {}
    def analytics(self,body):
        delay=21-(time.monotonic()-self.last.get('analytics',-1e9))
        if delay>0:time.sleep(delay)
        self.last['analytics']=time.monotonic()
        req=Request('https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products',data=json.dumps(body).encode(),method='POST',headers={'Authorization':self.reader.token,'Content-Type':'application/json'})
        with self.reader.opener.open(req,timeout=40) as response:return json.load(response)
    def single(self,cid):
        r=self.request('GET','/api/advert/v3/adverts',{'advertIds':str(cid)})
        rows=r.get('adverts',[])
        if len(rows)!=1 or rows[0]['advertId']!=cid:raise ValueError('Campaign unavailable')
        a=rows[0];limits=self.minimums(a);cluster_data,cfg=cluster_support.load_controls(self,[a],limits=limits)
        return transform({'observed_at':datetime.now(timezone.utc).isoformat(),'period':{},'campaigns':[a],'bid_limits':limits,'cluster_data':cluster_data,'cluster_config':cfg,'write_access':write_access.info()})['items'][0]
    def minimums(self,a):
        if a.get('currency')!='RUB' or a['status'] not in (4,9,11):return []
        zones=sorted({b['type'] for n in a['nms'] for b in n.get('bids',[])})
        if not zones:return []
        out=[]
        for i in range(0,len(a['nms']),100):
            nms=a['nms'][i:i+100]
            r=self.request('POST','/api/advert/v1/bids/min',{}, {'advert_id':a['advertId'],'nm_ids':[n['nmId'] for n in nms],'payment_type':a['settings']['paymentType'],'placement_types':['recommendation' if x=='recommendations' else x for x in zones]})
            for n in r['bids']:
                for b in n['bids']:
                    if b.get('currency')=='RUB':out.append({'campaign_id':a['advertId'],'nm_id':n['nm_id'],'placement':placement(b['type']),'min':b['value'],'step':1})
        return out

class Queue:
    def __init__(self,config=CONFIG):
        st=config.lstat()
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode&0o077:raise ValueError('Private credential ownership/mode required')
        c=json.loads(config.read_text())
        if c.get('url')!=API_URL or not isinstance(c.get('token'),str) or not 32<=len(c['token'])<=512:raise ValueError('Invalid private configuration')
        self.token=c['token'];self.opener=build_opener(ProxyHandler({}),NoRedirects())
    def request(self,body=None):
        r=Request(API_URL,data=json.dumps(body).encode() if body else None,headers={'x-worker-token':self.token,'Content-Type':'application/json'})
        try:
            with self.opener.open(r,timeout=40) as response:return json.load(response)
        except Exception:raise RuntimeError('Pult response unconfirmed; inspect journal before retry') from None

def existing_bidder():
    """Presence of a strategy file alone never proves a running job."""
    jobs=json.loads(Path('/var/lib/hermes/.hermes/cron/jobs.json').read_text())['jobs'];job=next((j for j in jobs if j['id']=='be600927b2cb'),None)
    latest=Path('/var/lib/hermes/.hermes/state/wb-phrase-watch/latest.json')
    if not job or not latest.exists():return {}
    r=json.loads(latest.read_text());authorization=json.loads((latest.parent/'authorization.json').read_text())
    if authorization.get('campaign_id')!=r['campaign']['advertId']:return {}
    import re
    policy=authorization.get('policy','')
    cart=re.search(r'views>=(\d+) AND \(atbs==0 OR spend/atbs>([\d.]+)\)',policy)
    order=re.search(r'views>=(\d+) AND orders>0 AND spend/orders>=([\d.]+)',policy)
    summary=(f'Минусовка: от {cart[1]} показов — нет корзин или цена корзины >{cart[2]} ₽; от {order[1]} показов и есть заказы — CPO ≥{order[2]} ₽.' if cart and order else 'Параметры действующего правила не распознаны; автоматическое редактирование недоступно.')
    verified=[json.loads(p.read_text()) for p in (latest.parent/'transactions').glob('*.json')]
    last_action=max((t['at'] for t in verified if t.get('phase')=='verified' and t.get('at')),default=None)
    state='paused' if not job.get('enabled') or not authorization.get('writer_enabled') else 'running' if job.get('last_status')=='ok' else 'error'
    return {str(r['campaign']['advertId']):{'state':state,'managed_by':'wb-phrase-watch','revision':1,'strategy':{'mode':'minus','intervalMinutes':60,'summary':summary},'last_success':r.get('checked_at') if job.get('last_status')=='ok' else None,'next_check':job.get('next_run_at'),'last_action':last_action}}

def node_contract(operation,campaign,strategy,observation=None):
    r=subprocess.run(['node',str(ROOT/'ops/campaigns/engine.mjs')],input=json.dumps({'operation':operation,'campaign':campaign,'strategy':strategy,'observation':observation}),text=True,capture_output=True,timeout=15)
    if r.returncode:raise ValueError('Strategy or current capabilities not confirmed')
    return json.loads(r.stdout)

def collect(wb,state):
    now=datetime.now(timezone.utc);raw_file=state/'source.json'
    raw=json.loads(raw_file.read_text()) if raw_file.exists() else {}
    adverts=wb.observer.campaigns(wb.request)
    today=now.astimezone(wb.observer.MSK).date();end=(today-timedelta(days=1)).isoformat();start=(today-timedelta(days=31)).isoformat()
    if raw.get('period',{}).get('end')!=end or (now-datetime.fromisoformat(raw.get('statistics_observed_at','2000-01-01T00:00:00+00:00'))).total_seconds()>3600:
        rows=[];ids=[a['advertId'] for a in adverts if a['status'] in (7,9,11)]
        for i in range(0,len(ids),50):
            batch=ids[i:i+50];r=wb.request('GET','/api/advert/v4/fullstats',{'advertIds':','.join(map(str,batch)),'beginDate':start,'endDate':end});wb.observer.aggregate(r['rows'],batch,start,end);rows.extend(r['rows'])
        raw={'statistics':rows,'statistics_observed_at':now.isoformat(),'period':{'start':start,'end':end,'timezone':'Europe/Moscow'}}
    raw.update(write_access=write_access.info(),observed_at=datetime.now(timezone.utc).isoformat(),campaigns=adverts,bid_limits=[],budgets=[],phrase_lists={})
    for a in adverts:
        if a['status'] not in (4,9,11):continue
        try:raw['bid_limits'].extend(wb.minimums(a))
        except Exception:pass # Unknown minimum blocks editing; never make one up.
    live=[a['advertId'] for a in adverts if a['status'] in (4,9,11)]
    for i in range(0,len(live),50):
        try:raw['budgets'].extend(wb.request('POST','/api/advert/v2/budget',{}, {'advertIds':live[i:i+50]})['adverts'])
        except Exception:pass
    pairs=[{'advertId':a['advertId'],'nmId':p['nmId']} for a in adverts if a['status'] in (4,9,11) and any(z in a['settings'].get('placements',[]) for z in ('search','combined')) for p in a['nms']]
    for i in range(0,len(pairs),100):
        batch=pairs[i:i+100];expected={(p['advertId'],p['nmId']) for p in batch}
        try:
            r=wb.request('POST','/adv/v0/normquery/list',{}, {'items':batch})
            for p in r['items']:
                pair=(p['advertId'],p['nmId'])
                if pair not in expected:raise ValueError('Unknown phrase scope')
                raw['phrase_lists'].setdefault(f'{pair[0]}:{pair[1]}',{}).update(active=p.get('normQueries',{}).get('active'),inactive=p.get('normQueries',{}).get('inactive'))
        except Exception:pass
        try:
            r=wb.request('POST','/adv/v0/normquery/get-minus',{}, {'items':[{'advert_id':p['advertId'],'nm_id':p['nmId']} for p in batch]})
            for p in r['items']:
                pair=(p['advert_id'],p['nm_id'])
                if pair not in expected:raise ValueError('Unknown minus scope')
                raw['phrase_lists'].setdefault(f'{pair[0]}:{pair[1]}',{})['minus']=p.get('norm_queries')
        except Exception:pass
    cluster_support.collect_clusters(wb,raw,state)
    save(raw_file,raw)
    runtime=json.loads((state/'strategies.json').read_text()) if (state/'strategies.json').exists() else {}
    bidders={**existing_bidder(),**runtime}
    buyout_file=state/'buyouts.json';cache=json.loads(buyout_file.read_text()) if buyout_file.exists() else {}
    if cache.get('checked_day')!=today.isoformat():
        try:
            report_end=(today-timedelta(days=14)).isoformat();report_start=(today-timedelta(days=43)).isoformat()
            ids=sorted({n['nmId'] for a in adverts for n in a['nms']}|{r['nmId'] for r in raw['statistics']});values={}
            for i in range(0,len(ids),1000):
                batch=ids[i:i+1000];offset=0
                while True:
                    response=wb.analytics({'selectedPeriod':{'start':report_start,'end':report_end},'nmIds':batch,'skipDeletedNm':False,'limit':1000,'offset':offset})
                    part=buyout_report(response,report_start,report_end,set(batch))
                    if set(values)&set(part):raise ValueError('Repeated analytics page')
                    values.update(part)
                    if len(response['data']['products'])<1000:break
                    offset+=1000
                    if offset>len(batch):raise ValueError('Analytics pagination did not end')
            cache={'checked_day':today.isoformat(),'items':values};save(buyout_file,cache)
        except Exception:raw.setdefault('warnings',[]).append('Выкуп WB не обновлён: доступ/ответ аналитики не подтверждён.')
    buyouts=cache.get('items',{}) if cache.get('checked_day') and (today-datetime.fromisoformat(cache['checked_day']).date()).days<=7 else {}
    snapshot=transform(raw,bidders,buyouts)
    registry=state/'cluster-strategies.json';cluster_states=json.loads(registry.read_text()) if registry.exists() else {}
    for c in snapshot['items']:
        if str(c['id']) in cluster_states:c['cluster_bidder']=cluster_states[str(c['id'])]
    return snapshot

def process(queue,wb,state,command):
    claim_id=str(uuid.uuid4());receipt=state/'claims'/(command['id']+'.json');receipt.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    if receipt.exists():return
    record={'id':command['id'],'campaign_id':str(command['campaign_id']),'claim_id':claim_id,'phase':'claim_intent'};save(receipt,record)
    claimed=queue.request({'operation':'claim','id':command['id'],'claim_id':claim_id})['command']
    if claimed['id']!=command['id'] or claimed['status']!='executing' or claimed['content_hash']!=command['content_hash']:raise ValueError('Claim not confirmed')
    record['phase']='claimed';save(receipt,record)
    a=claimed['action'];registry=state/'strategies.json';runtime=json.loads(registry.read_text()) if registry.exists() else {};key=str(command['campaign_id'])
    try:
        cluster_registry=state/'cluster-strategies.json';cluster_runtime=json.loads(cluster_registry.read_text()) if cluster_registry.exists() else {}
        if runtime.get(key,{}).get('pending_auto') and a['kind']!='disable':raise ValueError('Unresolved automatic outcome')
        if cluster_runtime.get(key,{}).get('pending_auto') and a['kind']!='cluster_disable':raise ValueError('Unresolved automatic cluster outcome')
        current=wb.single(command['campaign_id']);current['bidder']=runtime.get(key,existing_bidder().get(key,{'revision':0}))
        if key in cluster_runtime:current['cluster_bidder']=cluster_runtime[key]
        if node_contract('control',current,None)!=claimed['expected_control_hash'] or datetime.fromisoformat(claimed['expires_at'].replace('Z','+00:00'))<=datetime.now(timezone.utc):raise ValueError('Control changed or expired')
        if a['kind']=='bid':status,result=execute_bid(claimed,lambda:wb.single(command['campaign_id']),lambda method,path,body:wb.request(method,path,{},body),state/'writes')
        elif a['kind']=='cluster_bid':status,result=cluster_support.execute_cluster_bid(claimed,lambda:wb.single(command['campaign_id']),lambda method,path,body:wb.request(method,path,{},body),state/'cluster-writes',save)
        elif a['kind'] in ('cluster_strategy','cluster_disable'):
            if current.get('bidder',{}).get('managed_by') not in (None,'pult','wb-phrase-watch'):raise ValueError('Unknown external controller')
            old=cluster_runtime.get(key,{'revision':0})
            if old['revision']!=a['old_revision']:raise ValueError('Cluster strategy version changed')
            if a['kind']=='cluster_strategy':
                s=node_contract('validate_cluster',current,a['strategy']);cluster_runtime[key]={**old,'managed_by':'pult','strategy':s,'revision':old['revision']+1,'state':'running' if s['enabled'] else 'paused','last_success':None,'next_check':datetime.now(timezone.utc).isoformat() if s['enabled'] else None}
            else:cluster_runtime[key]={**old,'revision':old['revision']+1,'state':'paused','strategy':{**old['strategy'],'enabled':False},'next_check':None}
            save(cluster_registry,cluster_runtime);status,result='completed','Стратегия ставок кластеров сохранена. Действующая минусовка продолжает работать отдельно.'
        else:
            if key in existing_bidder() or current['status'] not in (4,9,11) or current['currency']!='RUB':raise ValueError('External or unavailable campaign')
            old=runtime.get(key,{'revision':0})
            if old['revision']!=a['old_revision']:raise ValueError('Strategy version changed')
            if a['kind']=='strategy':
                s=node_contract('validate',current,a['strategy']);runtime[key]={**old,'managed_by':'pult','strategy':s,'revision':old['revision']+1,'state':'running' if s['enabled'] else 'paused','last_success':None,'next_check':datetime.now(timezone.utc).isoformat() if s['enabled'] else None}
            elif a['kind']=='disable':runtime[key]={**old,'revision':old['revision']+1,'state':'paused','strategy':{**old['strategy'],'enabled':False},'next_check':None}
            else:raise ValueError('Unknown action')
            save(registry,runtime);status,result='completed','Точная версия стратегии сохранена и проверена в реестре Бидера ВБ.'
    except Exception:status,result='failed','Текущие значения или версия стратегии не совпали. Действие не разрешено.'
    if status=='needs_review' and key in runtime:
        runtime[key]['state']='error';runtime[key]['strategy']['enabled']=False;save(registry,runtime)
    if status=='needs_review' and key in cluster_runtime:
        cluster_runtime[key]['state']='error';cluster_runtime[key]['strategy']['enabled']=False;save(cluster_registry,cluster_runtime)
    queue.request({'operation':'finish','id':command['id'],'claim_id':claim_id,'status':status,'result':result});record['phase']='finished';save(receipt,record)

def automate(wb,state,snapshot):
    file=state/'strategies.json';runtime=json.loads(file.read_text()) if file.exists() else {};now=datetime.now(timezone.utc)
    cluster_file=state/'cluster-strategies.json';cluster_runtime=json.loads(cluster_file.read_text()) if cluster_file.exists() else {}
    for key,b in runtime.items():
        s=b['strategy']
        if cluster_runtime.get(key,{}).get('pending_auto'):
            b['state']='error';s['enabled']=False;b['next_check']=None;save(file,runtime);continue
        if b.get('pending_auto'):
            b['state']='error';s['enabled']=False;b['next_check']=None
            b.setdefault('history',[]).append({'at':now.isoformat(),'reason':'Прерванное автоматическое изменение','result':'Исход нужно сверить только чтением; повтор заблокирован.'})
            b['history']=b['history'][-100:];save(file,runtime);continue
        if not s.get('enabled') or b['state']!='running' or b.get('next_check') and datetime.fromisoformat(b['next_check'])>now:continue
        try:
            c=next(c for c in snapshot['items'] if str(c['id'])==key);fresh=wb.single(c['id']);c.update(bids=fresh['bids'],status=fresh['status'],capabilities=fresh['capabilities'])
            if c['status'] not in (9,11,4):raise ValueError()
            action=node_contract('evaluate',c,s)
            if action:
                cmd={'id':str(uuid.uuid4()),'campaign_id':c['id'],'action':action}
                b['pending_auto']={'command':cmd,'revision':b['revision'],'at':now.isoformat()}
                save(file,runtime) # durable campaign intent before any external mutation
                status,result=execute_bid(cmd,lambda:wb.single(c['id']),lambda method,path,body:wb.request(method,path,{},body),state/'writes')
                b.setdefault('history',[]).append({'at':now.isoformat(),'reason':'Подтверждённая стратегия, версия '+str(b['revision']),'result':result});b['history']=b['history'][-100:]
                if status=='needs_review':raise ValueError()
                if status=='completed':
                    b['last_action']=datetime.now(timezone.utc).isoformat()
                b.pop('pending_auto',None)
            b['last_success']=datetime.now(timezone.utc).isoformat();b['next_check']=(datetime.now(timezone.utc)+timedelta(minutes=s['intervalMinutes'])).isoformat()
        except Exception:b['state']='error';s['enabled']=False;b['next_check']=None
        save(file,runtime)

def automate_clusters(wb,state,snapshot,position_reader=None):
    file=state/'cluster-strategies.json';runtime=json.loads(file.read_text()) if file.exists() else {};now=datetime.now(timezone.utc)
    item_file=state/'strategies.json';item_runtime=json.loads(item_file.read_text()) if item_file.exists() else {}
    spec=importlib.util.spec_from_file_location('pult_positions',ROOT/'ops/campaigns/positions.py');positions=importlib.util.module_from_spec(spec);spec.loader.exec_module(positions)
    browser_blocked=False
    with positions.Session() as position_session:
        for key,b in runtime.items():
            s=b['strategy']
            if b.get('pending_auto') or item_runtime.get(key,{}).get('pending_auto'):
                b.update(state='error',next_check=None,last_reason='Исход предыдущего изменения не подтверждён. Повтор заблокирован.');s['enabled']=False;save(file,runtime);continue
            if not s.get('enabled') or b['state']!='running' or b.get('next_check') and datetime.fromisoformat(b['next_check'])>now:continue
            if s.get('mode')=='cluster_position' and browser_blocked:
                b['last_reason']='Выдача Chrome недоступна в этом цикле. Ставка не меняется.';b['next_check']=(datetime.now(timezone.utc)+timedelta(minutes=s['intervalMinutes'])).isoformat();save(file,runtime);continue
            try:
                c=next(c for c in snapshot['items'] if str(c['id'])==key);current=wb.single(c['id'])
                for p in current['products']:
                    original=next((old for old in c['products'] if old['nm_id']==p['nm_id']),None)
                    if s.get('mode')!='cluster_position' and p.get('clusters') and original and original.get('clusters'):
                        old=original['clusters'];p['clusters'].update(statistics_observed_at=old.get('statistics_observed_at'),period=old.get('period'))
                        for q in p['clusters']['rows']:q['daily']=next((r['daily'] for r in old['rows'] if r['query']==q['query']),[])
                observation=None
                if s.get('mode')=='cluster_position':
                    if current['status']!=9:
                        b['last_reason']='Кампания не активна. Ставка не меняется.';b['next_check']=(now+timedelta(minutes=s['intervalMinutes'])).isoformat();save(file,runtime);continue
                    node_contract('validate_cluster',current,s)
                    observation=position_reader(s) if position_reader else position_session.measure(s['nm_id'],s['query'],s['region'],minimum=s['targetPosition'])
                    if observation.get('code') in ('chrome_unavailable','reader_busy','wrong_region','chrome_error'):browser_blocked=True
                    b['last_observation']=observation;b.setdefault('position_history',[]).append({'checked_at':datetime.now(timezone.utc).isoformat(),'observation':observation,'bid_before':cluster_support.find(current,s['nm_id'],s['query'])['bid']['value']});b['position_history']=b['position_history'][-100:]
                    action=node_contract('evaluate_position',current,s,observation);actions=[action] if action else []
                else:actions=node_contract('evaluate_clusters',current,s)
                b['last_reason']='Изменение не требуется или статистики недостаточно.'
                if observation is not None:b['last_reason']=observation.get('reason') or ('Место '+str(observation.get('rank'))+' из '+str(observation.get('sampleSize')) if observation.get('status')=='found' else 'Не найден в первых '+str(observation.get('sampleSize'))+' карточках')
                for action in actions[:5]:
                    command={'id':str(uuid.uuid4()),'campaign_id':c['id'],'action':action};b['pending_auto']={'command':command,'revision':b['revision'],'at':now.isoformat()};save(file,runtime)
                    status,result=cluster_support.execute_cluster_bid(command,lambda:wb.single(c['id']),lambda method,path,body:wb.request(method,path,{},body),state/'cluster-writes',save)
                    b.setdefault('history',[]).append({'at':now.isoformat(),'query':action['query'],'result':result});b['history']=b['history'][-100:];b['last_reason']=result
                    if status=='needs_review':raise ValueError('Unconfirmed cluster write')
                    if status=='completed':
                        b['last_action']=datetime.now(timezone.utc).isoformat()
                        if observation is not None:b['position_history'][-1].update(bid_after=action['value'],result=result)
                    b.pop('pending_auto',None);save(file,runtime)
                b['last_success']=datetime.now(timezone.utc).isoformat();b['next_check']=(datetime.now(timezone.utc)+timedelta(minutes=s['intervalMinutes'])).isoformat()
            except Exception:b['state']='error';s['enabled']=False;b['next_check']=None;b['last_reason']='Проверка не подтверждена. Автоуправление ставками кластеров приостановлено.'
            save(file,runtime)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('command',choices=['collect','tick']);args=parser.parse_args()
    STATE.mkdir(mode=0o700,parents=True,exist_ok=True)
    with (STATE/'cycle.lock').open('a') as lock:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:return
        queue=Queue();wb=WB()
        if args.command=='tick':
            # Execute only explicitly owner-confirmed Ozon commands, in a separate queue.
            try:
                spec=importlib.util.spec_from_file_location('pult_ozon_actions',ROOT/'ops/markets/ozon_actions.py');ozon_actions=importlib.util.module_from_spec(spec);spec.loader.exec_module(ozon_actions)
                def market_worker(body):
                    req=Request('https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-markets',data=json.dumps(body).encode(),headers={'x-worker-token':queue.token,'Content-Type':'application/json'},method='POST')
                    with queue.opener.open(req,timeout=40) as response:return json.load(response)
                ozon_actions.tick(market_worker)
            except Exception as error:
                save(STATE/'ozon-worker-error.json',{'at':datetime.now(timezone.utc).isoformat(),'error':type(error).__name__})
            # Interrupted claims never resume execution. Close conservatively, no repeat writes.
            for receipt in (STATE/'claims').glob('*.json'):
                r=json.loads(receipt.read_text())
                if r['phase']!='finished':
                    registry=STATE/'strategies.json';runtime=json.loads(registry.read_text()) if registry.exists() else {}
                    key=r.get('campaign_id')
                    if key and key in runtime:
                        runtime[key]['state']='error';runtime[key]['strategy']['enabled']=False;save(registry,runtime)
                    cluster_registry=STATE/'cluster-strategies.json';cluster_runtime=json.loads(cluster_registry.read_text()) if cluster_registry.exists() else {}
                    if key and key in cluster_runtime:
                        cluster_runtime[key]['state']='error';cluster_runtime[key]['strategy']['enabled']=False;save(cluster_registry,cluster_runtime)
                    try:queue.request({'operation':'finish','id':r['id'],'claim_id':r['claim_id'],'status':'needs_review','result':'Предыдущий цикл прервался. Повтор запрещён, нужна сверка.'});r['phase']='finished';save(receipt,r)
                    except Exception:pass
            commands=queue.request()['commands']
            for c in commands:process(queue,wb,STATE,c)
        snapshot=collect(wb,STATE)
        if args.command=='tick':
            automate(wb,STATE,snapshot)
            automate_clusters(wb,STATE,snapshot)
            runtime=json.loads((STATE/'strategies.json').read_text()) if (STATE/'strategies.json').exists() else {}
            for c in snapshot['items']:
                if str(c['id']) in runtime:c['bidder']=runtime[str(c['id'])]
            cluster_file=STATE/'cluster-strategies.json';cluster_runtime=json.loads(cluster_file.read_text()) if cluster_file.exists() else {}
            for c in snapshot['items']:
                if str(c['id']) in cluster_runtime:
                    c['cluster_bidder']=cluster_runtime[str(c['id'])]
                    if cluster_runtime[str(c['id'])].get('last_action'):
                        try:
                            fresh=wb.single(c['id'])
                            for p in c['products']:
                                actual=next((x for x in fresh['products'] if x['nm_id']==p['nm_id']),None)
                                if actual and actual.get('clusters'):
                                    daily=p.get('clusters') or {};p['clusters']={**actual['clusters'],'statistics_observed_at':daily.get('statistics_observed_at'),'period':daily.get('period')}
                                    for q in p['clusters']['rows']:q['daily']=next((x['daily'] for x in daily.get('rows',[]) if x['query']==q['query']),[])
                        except Exception:c['capabilities']['clusterBid']=False
            # Automatic writes are followed by per-campaign readback, never stale prewrite bids.
            for c in snapshot['items']:
                if str(c['id']) in runtime and runtime[str(c['id'])].get('last_action'):
                    try:c['bids']=wb.single(c['id'])['bids']
                    except Exception:c['capabilities']['bid']=False
        queue.request({'operation':'publish','snapshot':snapshot})
        print(json.dumps({'ok':True,'campaign_count':len(snapshot['items']),'observed_at':snapshot['observed_at']}))
if __name__=='__main__':
    try:main()
    except Exception as e:print(json.dumps({'ok':False,'error':type(e).__name__}));raise SystemExit(1)
