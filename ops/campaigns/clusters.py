"""Verified CPM search-cluster reads and an exact, non-retrying bid writer."""
import json,time
from urllib.error import HTTPError
from datetime import datetime,timezone
from pathlib import Path

def integer(v,minimum=0):return type(v) is int and v>=minimum
def number(v):
    if v is None:return None
    if isinstance(v,bool):raise ValueError('Boolean metric')
    n=float(v)
    if n<0 or not __import__('math').isfinite(n):raise ValueError('Invalid metric')
    return n
def pairs(adverts):
    return [(a,p) for a in adverts if a.get('currency')=='RUB' and a['status'] in (9,11) and a['settings']['paymentType']=='cpm' for p in a['nms'] if any(b['type']=='search' for b in p.get('bids',[]))]
def normalize_stats(response,expected,start,end):
    if not isinstance(response.get('items'),list):raise ValueError('Cluster statistics missing')
    out={};seen=set()
    for item in response['items']:
        key=(item['advertId'],item['nmId'])
        if key not in expected or key in seen or not isinstance(item.get('dailyStats',[]),list):raise ValueError('Cluster statistics scope')
        seen.add(key);rows=[];dates=set()
        for row in item.get('dailyStats',[]):
            stat=row['stat'];q=stat['normQuery'];day=row['date']
            if not isinstance(q,str) or not q.strip() or not start<=day<=end or (day,q) in dates or stat.get('currency','RUB')!='RUB':raise ValueError('Cluster daily identity')
            dates.add((day,q));rows.append({'query':q,'date':day,**{field:number(stat.get(source)) for field,source in [('spend','spend'),('views','views'),('clicks','clicks'),('carts','atbs'),('orders','orders'),('revenue','sumPrice')]}})
        out[f'{key[0]}:{key[1]}']=rows
    return out
def batches(items,size=100):
    items=list(items)
    for i in range(0,len(items),size):yield items[i:i+size]
def config(wb):
    if hasattr(wb,'_cluster_config'):return wb._cluster_config
    r=wb.request('GET','/api/advert/v1/config')
    if r.get('currency')!='RUB' or not integer(r.get('cpmStep'),1) or not integer(r.get('cpmMaxBid'),1):raise ValueError('Cluster currency or limits')
    wb._cluster_config={'currency':'RUB','step':r['cpmStep'],'max':r['cpmMaxBid']};return wb._cluster_config
def load_controls(wb,adverts,phrase_lists=None,limits=None,statistics=None,stats_at=None,period=None):
    targets=pairs(adverts);expected={(a['advertId'],p['nmId']) for a,p in targets};stamp=datetime.now(timezone.utc).isoformat();result={};bids={};bid_ok=False
    if not expected:return {},None
    try:cfg=config(wb)
    except Exception:cfg=None
    lists={} if phrase_lists is None else phrase_lists
    if phrase_lists is None:
        for kind,path in [('active','/adv/v0/normquery/list'),('minus','/adv/v0/normquery/get-minus')]:
            try:
                body=[{'advertId':a,'nmId':n} if kind=='active' else {'advert_id':a,'nm_id':n} for a,n in sorted(expected)]
                response={'items':[]}
                for batch in batches(body):response['items'].extend(wb.request('POST',path,{}, {'items':batch})['items'])
                for item in response['items']:
                    a,n=(item['advertId'],item['nmId']) if kind=='active' else (item['advert_id'],item['nm_id'])
                    if (a,n) not in expected:raise ValueError('Cluster list scope')
                    target=lists.setdefault(f'{a}:{n}',{})
                    if kind=='active':target.update(active=item.get('normQueries',{}).get('active'),inactive=item.get('normQueries',{}).get('inactive'))
                    else:target['minus']=item.get('norm_queries')
            except Exception:pass
    try:
        response={'bids':[]}
        for batch in batches(sorted(expected)):
            part=wb.request('POST','/adv/v0/normquery/get-bids',{}, {'items':[{'advert_id':a,'nm_id':n} for a,n in batch]})
            if not isinstance(part.get('bids'),list):raise ValueError('Cluster bids missing')
            response['bids'].extend(part['bids'])
        if not isinstance(response.get('bids'),list):raise ValueError('Cluster bids missing')
        for item in response['bids']:
            a,n,q=item['advert_id'],item['nm_id'],item['norm_query'];key=(a,n,q)
            if (a,n) not in expected or key in bids or item.get('currency')!='RUB' or not integer(item.get('bid_kopecks'),1):raise ValueError('Cluster bid identity')
            bids[key]=item['bid_kopecks']
        bid_ok=True
    except Exception:pass
    minimums={(b['campaign_id'],b['nm_id'],b['placement']):b for b in limits or []}
    for a,p in targets:
        cid,nm=a['advertId'],p['nmId'];key=f'{cid}:{nm}';listing=lists.get(key,{})
        known={kind:set(v) for kind in ['active','minus','inactive'] if isinstance(v:=listing.get(kind),list) and all(isinstance(q,str) and q.strip() for q in v)}
        daily={}
        for r in (statistics or {}).get(key,[]):daily.setdefault(r['query'],[]).append({k:v for k,v in r.items() if k!='query'})
        queries=set(daily)|{q for c,n,q in bids if (c,n)==(cid,nm)}
        for v in known.values():queries.update(v)
        base=next(b['value'] for b in p['bids'] if b['type']=='search');minimum=minimums.get((cid,nm,'search'),{}).get('min');rows=[]
        for query in sorted(queries):
            state='minus' if query in known.get('minus',set()) else 'active' if query in known.get('active',set()) else 'inactive' if query in known.get('inactive',set()) else 'observed'
            explicit=(cid,nm,query) in bids;bid=None
            if bid_ok:
                bid={'value':bids.get((cid,nm,query),base),'explicit':explicit,'min':minimum,'max':cfg['max'] if cfg else None,'step':cfg['step'] if cfg else None}
            rows.append({'query':query,'state':state,'bid':bid,'daily':daily.get(query,[])})
        result[key]={'rows':rows,'observed_at':stamp,'statistics_observed_at':stats_at,'period':period,'active_known':'active' in known,'minus_known':'minus' in known,'bids_known':bid_ok,'revenue_available':False}
    return result,cfg
def collect_clusters(wb,raw,state):
    targets=pairs(raw['campaigns']);expected={(a['advertId'],p['nmId']) for a,p in targets};cache=state/'cluster-statistics.json';start,end=raw['period']['start'],raw['period']['end'];old=json.loads(cache.read_text()) if cache.exists() else {};stats={};stamp=None
    if expected:
        scope=[list(x) for x in sorted(expected)]
        try:
            fresh=old.get('scope')==scope and old.get('period')==raw['period'] and (datetime.now(timezone.utc)-datetime.fromisoformat(old['observed_at'])).total_seconds()<900
            if not fresh:
                stats={}
                for batch in batches(sorted(expected)):
                    response=wb.request('POST','/adv/v1/normquery/stats',{}, {'from':start,'to':end,'items':[{'advertId':a,'nmId':n} for a,n in batch]})
                    stats.update(normalize_stats(response,set(batch),start,end))
                stamp=datetime.now(timezone.utc).isoformat()
                old={'scope':scope,'period':raw['period'],'observed_at':stamp,'statistics':stats};cache.write_text(json.dumps(old));cache.chmod(0o600)
            else:stats,stamp=old['statistics'],old['observed_at']
        except Exception:
            if old.get('scope')==scope and old.get('period')==raw['period']:stats,stamp=old.get('statistics',{}),old.get('observed_at')
    raw['cluster_data'],raw['cluster_config']=load_controls(wb,raw['campaigns'],raw['phrase_lists'],raw['bid_limits'],stats,stamp,raw['period'])
def find(c,nm,query):
    if c.get('currency')!='RUB' or c.get('payment')!='cpm' or c.get('status') not in (9,11) or not c.get('capabilities',{}).get('clusterBid'):raise ValueError('Cluster campaign unavailable')
    p=next(p for p in c['products'] if p['nm_id']==nm and p.get('advertised') is not False)
    if not all(p['clusters'].get(k) for k in ['active_known','minus_known','bids_known']):raise ValueError('Cluster control unknown')
    q=next(q for q in p['clusters']['rows'] if q['query']==query and q['state']=='active')
    return q
def execute_cluster_bid(command,read,write,journal,save,wait=time.sleep):
    path=journal/(command['id']+'.json');a=command['action']
    if path.exists():return 'needs_review','Изменение уже начиналось. Повтор запрещён.'
    try:
        c=read();q=find(c,a['nm_id'],a['query']);b=q['bid'];value=a['value']
        if c['id']!=command['campaign_id'] or b['value']!=a['old'] or (b['value'] if b['explicit'] else None)!=a['old_override'] or not all(integer(b[k],1) for k in ['min','max','step']) or not integer(value,b['min']) or value>b['max'] or value%b['step']:raise ValueError('Cluster changed')
    except Exception:return 'failed','Кластер, его ставка или доступные границы изменились. Обнови данные.'
    journal.mkdir(parents=True,exist_ok=True,mode=0o700)
    try:
        with path.open('x') as f:
            __import__('os').chmod(path,0o600);json.dump({'phase':'intent','command':command,'at':datetime.now(timezone.utc).isoformat()},f);f.flush();__import__('os').fsync(f.fileno())
    except FileExistsError:return 'needs_review','Повтор изменения заблокирован.'
    payload={'bids':[{'advertId':c['id'],'nmId':a['nm_id'],'normQuery':a['query'],'bidMinorUnits':value}]}
    try:
        response=write('POST','/api/advert/v1/normquery/bids',payload)
        matching=lambda r:str(r.get('advertId'))==str(c['id']) and str(r.get('nmId'))==str(a['nm_id']) and r.get('normQuery')==a['query']
        if any(matching(r) for r in response.get('failed',[])) and not any(matching(r) for r in response.get('success',[])):
            save(path,{'phase':'rejected','command':command});return 'failed','WB отклонил ставку кластера. Другие ставки не отправлялись.'
    except PermissionError:
        save(path,{'phase':'blocked','command':command,'reason':'write_access_not_approved'});return 'failed','Запись ставок WB не подключена. Запрос в WB не отправлялся.'
    except HTTPError as error:
        save(path,{'phase':'response_error','command':command,'http':error.code})
        if error.code in (400,401,403,404,409,422,429):return 'failed',f'WB отклонил ставку кластера (HTTP {error.code}). Повтор не отправлялся.'
    except Exception:save(path,{'phase':'response_unconfirmed','command':command})
    for delay in (0,2,5,10,15):
        if delay:wait(delay)
        try:
            actual=find(read(),a['nm_id'],a['query'])['bid']
            if actual['explicit'] and actual['value']==value:
                save(path,{'phase':'verified','command':command,'actual':value});return 'completed',f'Кластер «{a["query"]}»: ставка {value/100:.2f} ₽ проверена в WB.'
        except Exception:pass
    return 'needs_review','Новая ставка кластера не подтверждена чтением WB. Повтор записи запрещён.'
