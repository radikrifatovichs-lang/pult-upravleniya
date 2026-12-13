"""Short-lived, read-only bridge to the existing RANAN extension on server Chrome :47."""
import json,re,time,uuid,threading
from datetime import datetime,timezone
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
ORIGIN='chrome-extension://daibodfnjjepnbehnibefdjoaocodfkb'
HOST='127.0.0.1';PORT=19625
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def permitted(self):return self.headers.get('Origin')==ORIGIN and self.headers.get('Host')==f'{HOST}:{self.server.server_port}' and self.path in ('/next','/finish')
 def reply(self,data,status=200):
  body=json.dumps(data,ensure_ascii=False).encode();self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.send_header('Access-Control-Allow-Origin',ORIGIN);self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(body)
 def do_OPTIONS(self):
  if not self.permitted():return self.reply({},403)
  self.send_response(204);self.send_header('Access-Control-Allow-Origin',ORIGIN);self.send_header('Access-Control-Allow-Methods','POST');self.send_header('Access-Control-Allow-Headers','Content-Type');self.end_headers()
 def do_POST(self):
  if not self.permitted():return self.reply({},403)
  try:
   length=int(self.headers.get('Content-Length','0'))
   if not 0<length<=16000:raise ValueError('Length')
   body=json.loads(self.rfile.read(length));s=self.server
   if self.path=='/next':
    with s.condition:
     deadline=time.monotonic()+20
     while not s.closing and (s.job is None or s.outcome is not None) and time.monotonic()<deadline:s.condition.wait(max(0,deadline-time.monotonic()))
     job={'done':True} if s.closing else s.job if s.job is not None and s.outcome is None else {'idle':True}
    return self.reply(job)
   with s.condition:job=dict(s.job) if s.job is not None else None
   if not job or body.get('id')!=job['id']:raise ValueError('Run id')
   if body.get('status')=='unavailable':result={'status':'unavailable','reason':str(body.get('reason','Выдача недоступна'))[:200],'code':body.get('code') if body.get('code') in ['chrome_unavailable','reader_busy','wrong_region','chrome_error','query_changed','partial_sample','changed_prefix'] else 'unavailable'}
   else:
    if body.get('query')!=job['query'] or body.get('item')!=job['item'] or body.get('region')!='Москва' or body.get('source')!='visible_search' or body.get('profile')!='server Chrome :47 · RANAN':raise ValueError('Scope')
    n=body.get('sampleSize');rank=body.get('rank');stamp=datetime.fromisoformat(body['observed_at'].replace('Z','+00:00'))
    if type(n) is not int or not 1<=n<=500 or stamp.tzinfo is None or not -10<=(datetime.now(timezone.utc)-stamp).total_seconds()<=120:raise ValueError('Freshness')
    if body['status']=='found':
     if type(rank) is not int or not 1<=rank<=n:raise ValueError('Rank')
    elif body['status']!='not_found' or rank is not None:raise ValueError('Unknown rank')
    result={k:body[k] for k in ['status','rank','sampleSize','region','query','item','observed_at','profile','source']}
   with s.condition:
    if s.job is None or body['id']!=s.job['id']:raise ValueError('Expired run')
    s.outcome=result;s.condition.notify_all()
   return self.reply({'accepted':True})
  except Exception:return self.reply({},400)
class Server(ThreadingHTTPServer):
 daemon_threads=True
 def get_request(self):
  connection,address=super().get_request();connection.settimeout(4);return connection,address
class Session:
 def __enter__(self):self.server=None;self.thread=None;return self
 def __exit__(self,*args):
  if not self.server:return
  with self.server.condition:self.server.closing=True;self.server.condition.notify_all()
  self.server.shutdown();self.server.server_close();self.thread.join(2)
 def measure(self,item,query,region='Москва',timeout=105,minimum=100):
  if type(item) is not int or item<=0 or not isinstance(query,str) or not query.strip() or len(query)>200 or region!='Москва' or type(minimum) is not int or not 1<=minimum<=100:return {'status':'unavailable','reason':'Не подтверждены фраза, товар или Москва.'}
  if self.server is None:
   try:
    server=Server((HOST,PORT),Handler);server.condition=threading.Condition();server.job=None;server.outcome=None;server.closing=False;self.server=server
    self.thread=threading.Thread(target=server.serve_forever,kwargs={'poll_interval':.25},daemon=True);self.thread.start()
   except OSError:return {'status':'unavailable','reason':'Измеритель выдачи занят или недоступен.','code':'reader_busy'}
  server=self.server
  with server.condition:
   server.job={'id':uuid.uuid4().hex,'item':item,'query':query,'region':region,'minimumSample':minimum};server.outcome=None;server.condition.notify_all();deadline=time.monotonic()+timeout
   while server.outcome is None and time.monotonic()<deadline:server.condition.wait(max(0,deadline-time.monotonic()))
   result=server.outcome or {'status':'unavailable','reason':'Серверный Chrome не подтвердил свежую выдачу Москвы.','code':'chrome_unavailable'};server.job=None;server.outcome=None;server.condition.notify_all();return result

def measure(item,query,region='Москва',timeout=105):
 with Session() as session:return session.measure(item,query,region,timeout)
