"""Queue-only Hermes client. No marketplace writes, no automatic network retries."""
import argparse
import json
import os
import re
import stat
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

API_URL='https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-approvals'
SITE_URL='https://radikrifatovichs-lang.github.io/pult-upravleniya/'
CONFIG=Path.home()/'.hermes/secrets/pult-approvals.json'
STATE=Path.home()/'.hermes/state/pult-approvals'
ID=re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',re.I)

GATE_MODE='gate-v1'
GATE_STATUSES={'pending','approved','changes_requested','executing','revising'}

class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None

def read_config(path=CONFIG):
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode & 0o077:
        raise ValueError('Queue credential must be an owner-only regular file')
    config=json.loads(path.read_text())
    if config.get('url')!=API_URL or not isinstance(config.get('token'),str) or not 32<=len(config['token'])<=512:
        raise ValueError('Invalid queue configuration')
    return config

def is_codex(row):
    return any(d['label']=='Codex thread' for d in row['content'].get('details',[]))

def work_state(items,now=None):
    now=now or datetime.now(timezone.utc)
    available=[];stale=[];expired=[]
    for row in items:
        if row.get('owner')=='codex' or ('content' in row and is_codex(row)):
            continue
        if row['status']=='changes_requested' or (row['status']=='approved' and datetime.fromisoformat(row['expires_at'].replace('Z','+00:00'))>now):
            available.append(row['id'])
        if row['status'] in ('executing','revising') and row.get('started_at'):
            started=datetime.fromisoformat(row['started_at'].replace('Z','+00:00'))
            if now-started>timedelta(minutes=30):stale.append(row['id'])
        if row['status'] in ('pending','approved') and datetime.fromisoformat(row['expires_at'].replace('Z','+00:00'))<=now:
            expired.append(row['id'])
    return {'wakeAgent':bool(available or stale or expired),'ready_ids':available,'stale_claims':stale,'expired_ids':expired}

class Client:
    def __init__(self,config,state=STATE,transport=None):
        self.config=config;self.state=state;self.transport=transport

    def request(self,body=None,work=False,query=None):
        if self.transport:return self.transport(body)
        query=query or ('work=1' if work else '')
        opener=build_opener(ProxyHandler({}),NoRedirects())
        headers={'x-worker-token':self.config['token'],'Content-Type':'application/json'}
        if query=='mode='+GATE_MODE:headers['User-Agent']='Pult-Hermes-Approvals-Gate/1'
        request=Request(self.config['url']+('?' + query if query else ''),
            data=None if body is None else json.dumps(body,ensure_ascii=False).encode(),headers=headers)
        try:
            with opener.open(request,timeout=35) as response:
                result=json.load(response)
            if not isinstance(result,dict):raise ValueError('Invalid queue response')
            return result
        except HTTPError as error:
            raise RuntimeError('Queue HTTP '+str(error.code)+'; inspect state before retry') from None
        except Exception as error:
            # Never include credential values or urllib request representations in logs.
            raise RuntimeError('Queue response unconfirmed: '+type(error).__name__) from None

    def publish(self,proposal):
        content=proposal.get('content',{})
        if content.get('category') not in ('promotions','fines','other') or any(
            not isinstance(content.get(k),str) or not content[k].strip() for k in ('title','summary','action')):
            raise ValueError('A complete concrete proposal is required')
        if not re.fullmatch(r'[A-Za-z0-9._:-]{1,180}',proposal.get('source_key','')):
            raise ValueError('Stable source_key is required')
        expires=proposal.get('expires_at') or (datetime.now(timezone.utc)+timedelta(hours=24)).isoformat()
        result=self.request({'operation':'publish','source_key':proposal['source_key'],'content':content,'expires_at':expires})
        if not result.get('item',{}).get('id'):raise ValueError('Publication not confirmed')
        return dict(result,url=SITE_URL+'#approvals/'+result['item']['id'])

    def list(self,work=False):
        result=self.request(work=work)
        if not isinstance(result.get('items'),list):raise ValueError('Queue listing not confirmed')
        if work:
            result['items']=[row for row in result['items'] if not is_codex(row)]
        return result

    def sync(self):
        """Reuse the verified full snapshot in this process. Delivery still runs on every tick."""
        import time
        cache=getattr(self,'_sync_cache',None)
        headers={'x-worker-token':self.config['token'],'User-Agent':'Pult-Codex-Sync/1'}
        if cache and time.monotonic()-cache[0]<3600:
            headers['If-None-Match']=cache[1]
        req=Request(self.config['url']+'?mode=sync-v1',headers=headers)
        try:
            with build_opener(ProxyHandler({}),NoRedirects()).open(req,timeout=35) as response:
                result=json.load(response)
                tag=response.headers.get('ETag','').removeprefix('W/')
            if result.get('mode')!='sync-v1' or not isinstance(result.get('items'),list) or not re.fullmatch(r'"[a-f0-9]{64}"',tag):
                raise ValueError('Queue snapshot unconfirmed')
            self._sync_cache=(time.monotonic(),tag,result)
            return result
        except HTTPError as error:
            if error.code==304 and cache and headers.get('If-None-Match')==cache[1] and error.headers.get('ETag','').removeprefix('W/')==cache[1]:
                return cache[2]
            raise RuntimeError('Queue sync HTTP '+str(error.code)) from None

    def gate(self,now=None):
        result=self.request(query='mode='+GATE_MODE)
        rows=result.get('items')
        total=result.get('total')
        if (result.get('mode')!=GATE_MODE or result.get('complete') is not True
            or not isinstance(rows,list) or type(total) is not int or total!=len(rows) or total>1000):
            raise ValueError('Compact queue response not confirmed')
        seen=set()
        for row in rows:
            if not isinstance(row,dict):
                raise ValueError('Invalid compact queue item')
            identifier=row.get('id')
            status=row.get('status')
            if (not isinstance(identifier,str) or not ID.fullmatch(identifier) or identifier in seen
                or row.get('owner') not in ('hermes','codex')
                or status not in GATE_STATUSES or not isinstance(row.get('expires_at'),str)
                or 'started_at' not in row or
                (row['started_at'] is not None and not isinstance(row['started_at'],str))):
                raise ValueError('Invalid compact queue item')
            if status in ('executing','revising') and not row['started_at']:
                raise ValueError('Compact queue claim time not confirmed')
            for stamp in (row['expires_at'],row['started_at']):
                if stamp is not None and datetime.fromisoformat(stamp.replace('Z','+00:00')).tzinfo is None:
                    raise ValueError('Time zone required')
            seen.add(identifier)
        return work_state(rows,now)

    def get(self,identifier):
        if not ID.fullmatch(identifier):raise ValueError('Invalid exact card id')
        result=self.request(query='item='+identifier)
        item=result.get('item')
        if not isinstance(item,dict) or item.get('id')!=identifier:
            raise ValueError('Exact card not confirmed')
        return result

    def claim(self,identifier,content_hash,allow_codex=False):
        if not ID.fullmatch(identifier) or not re.fullmatch(r'[a-f0-9]{64}',content_hash):raise ValueError('Invalid exact version')
        if allow_codex is not True:
            row=self.get(identifier)['item']
            if is_codex(row):
                raise ValueError('Codex approval is owned by the Telegram gateway')
            if row.get('content_hash')!=content_hash:
                raise ValueError('Approval version changed')
        self.state.mkdir(mode=0o700,parents=True,exist_ok=True)
        journal=self.state/(identifier+'.json')
        record={'id':identifier,'content_hash':content_hash,'claim_id':str(uuid.uuid4()),'outcome':'unknown',
            'attempted_at':datetime.now(timezone.utc).isoformat()}
        try:fd=os.open(journal,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        except FileExistsError:raise ValueError('Claim was already attempted; reconcile journal, never execute again') from None
        with os.fdopen(fd,'w') as stream:
            json.dump(record,stream);stream.flush();os.fsync(stream.fileno())
        result=self.request(dict(operation='claim',**{k:record[k] for k in ('id','content_hash','claim_id')}))
        item=result.get('item',{})
        if item.get('id')!=identifier or item.get('content_hash')!=content_hash or item.get('status') not in ('executing','revising'):
            raise ValueError('Claim did not authorize execution')
        record.update(outcome='claimed',kind=item['status'])
        self.save(journal,record)
        return result

    def save(self,path,record):
        temporary=path.with_suffix('.tmp')
        fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
        with os.fdopen(fd,'w') as stream:
            json.dump(record,stream,ensure_ascii=False);stream.flush();os.fsync(stream.fileno())
        temporary.replace(path)

    def finish(self,identifier,status,result):
        if not ID.fullmatch(identifier) or status not in ('completed','failed','needs_review') or not result.strip():
            raise ValueError('Exact request, status and nonempty verification receipt required')
        journal=self.state/(identifier+'.json')
        record=json.loads(journal.read_text())
        # An unknown claim may be closed as needs_review only; it is never permission to execute.
        if record['outcome']=='unknown' and status!='needs_review':raise ValueError('Unknown claim requires reconciliation')
        body={k:record[k] for k in ('id','content_hash','claim_id')}
        response=self.request(dict(body,operation='finish',status=status,result=result))
        if response.get('item',{}).get('status')!=status:raise ValueError('Finish not confirmed')
        record.update(outcome=status,result=result);self.save(journal,record)
        return response

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest='command',required=True)
    publish=commands.add_parser('publish');publish.add_argument('file',type=Path)
    listing=commands.add_parser('list');listing.add_argument('--work',action='store_true')
    claim=commands.add_parser('claim');claim.add_argument('id');claim.add_argument('content_hash')
    finish=commands.add_parser('finish');finish.add_argument('id');finish.add_argument('--status',choices=['completed','failed','needs_review'],required=True);finish.add_argument('--result-file',type=Path,required=True)
    detail=commands.add_parser('get');detail.add_argument('id')
    commands.add_parser('gate')
    args=parser.parse_args(argv);client=Client(read_config())
    if args.command=='publish':result=client.publish(json.loads(args.file.read_text()))
    elif args.command=='list':result=client.list(args.work)
    elif args.command=='claim':result=client.claim(args.id,args.content_hash)
    elif args.command=='finish':result=client.finish(args.id,args.status,args.result_file.read_text())
    elif args.command=='get':result=client.get(args.id)
    else:result=client.gate()
    print(json.dumps(result,ensure_ascii=False,indent=2))

if __name__=='__main__':
    try:main()
    except Exception as error:
        print(json.dumps({'error_type':type(error).__name__,'error':str(error)},ensure_ascii=False),file=sys.stderr)
        sys.exit(1)
