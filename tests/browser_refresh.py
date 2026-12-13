"""Unified refresh with a real service-worker upgrade; all account data is fictional."""
import functools,http.server,json,threading
from pathlib import Path
from datetime import datetime,timezone
from playwright.sync_api import sync_playwright
from order_fixture import intercept as intercept_orders
ROOT=Path(__file__).resolve().parents[1]
class Handler(http.server.SimpleHTTPRequestHandler):
 version=38
 def do_GET(self):
  if self.path.split('?')[0]=='/sw.js':
   content=(ROOT/'sw.js').read_text().replace('const VERSION = 38;',f'const VERSION = {Handler.version};').encode();self.send_response(200);self.send_header('Content-Type','application/javascript');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(content)));self.end_headers();self.wfile.write(content)
  else:super().do_GET()
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);context=browser.new_context(viewport={'width':390,'height':844});errors=[];counts={'metrics':0,'markets':0,'campaigns':0};fail=[False];h={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}
  context.add_init_script("if(!localStorage.getItem('pult-upravleniya:owner-session:v1'))localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));")
  def metrics(r):
   if r.request.method=='OPTIONS':r.fulfill(status=204,headers=h);return
   counts['metrics']+=1;r.fulfill(json={'forecast':{'valueRanges':[{'values':[]} for _ in range(8)]},'sales':{'values':[[] for _ in range(86)]},'month':{'valueRanges':[{'values':[]},{'values':[]}]}},headers=h)
  def markets(r):
   if r.request.method=='OPTIONS':r.fulfill(status=204,headers=h);return
   counts['markets']+=1;r.fulfill(status=503 if fail[0] else 200,json={'market':'ozon','snapshot':{'observed_at':datetime.now(timezone.utc).isoformat(),'controls':[],'campaigns':[]}},headers=h)
  def campaigns(r):
   if r.request.method=='OPTIONS':r.fulfill(status=204,headers=h);return
   counts['campaigns']+=1;r.fulfill(json={'owner':True,'snapshot':{'observed_at':datetime.now(timezone.utc).isoformat(),'period':{'start':'2026-12-05','end':'2026-12-12'},'items':[]},'commands':[]},headers=h)
  context.route('**/functions/v1/pult-metrics*',metrics);context.route('**/functions/v1/pult-markets*',markets);context.route('**/functions/v1/pult-campaigns*',campaigns);context.route('**/functions/v1/pult-approvals*',lambda r:r.fulfill(json={'items':[]},headers=h));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
  page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(url+'#ozon/overview');page.wait_for_function('navigator.serviceWorker.controller !== null');page.reload();page.get_by_text('Состояние задач:',exact=False).wait_for();page.wait_for_function('!document.querySelector("#controls-refresh").disabled')
  intercept_orders(context,h)
  navigations=[];page.on('framenavigated',lambda f:navigations.append(f.url) if f==page.main_frame else None)
  before=dict(counts);page.locator('#update-app').click();page.wait_for_function('!document.querySelector("#update-app").disabled');assert counts['metrics']>before['metrics'] and counts['markets']>before['markets'];assert not navigations;assert page.locator('#update-app').inner_text()=='Обновить';assert 'Данные обновлены.' in page.locator('#app-update-status').inner_text()
  fail[0]=True;page.locator('#update-app').click();page.get_by_text('Часть данных недоступна',exact=False).wait_for();assert page.locator('#update-app').is_enabled();fail[0]=False
  context.set_offline(True);before=dict(counts);page.locator('#update-app').click();page.get_by_text('Нет интернета. Подключитесь к сети и попробуйте снова.',exact=True).wait_for();assert counts==before
  context.set_offline(False);Handler.version=39
  with page.expect_navigation(wait_until='load'):
   page.locator('#update-app').click()
  page.wait_for_function('caches.keys().then(names=>names.includes("pult-upravleniya-v39"))');page.get_by_role('heading',name='Прогноз по заказам Ozon').wait_for();assert navigations;assert '#ozon/overview' in page.url;assert page.evaluate("JSON.parse(localStorage.getItem('pult-upravleniya:owner-session:v1')).access_token")=='fictional'
  assert not errors,errors;print(json.dumps({'same_version_refreshes_data':True,'data_failure_reported':True,'offline_no_requests':True,'new_worker_reloads_app':True,'login_market_retained':True,'errors':errors}));browser.close()
finally:server.shutdown();server.server_close()
