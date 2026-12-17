"""Regression for real Ozon zero-sales/known-sales mismatch, using local fixtures only."""
import functools,http.server,json,os,threading
from pathlib import Path
from datetime import datetime,timedelta,date,timezone
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
today=datetime.now(timezone.utc).date();day=today-timedelta(days=1);epoch=date(1899,12,30)
daily=[[0] for _ in range(90)];daily[0]=[(day-epoch).days];daily[104-25]=[1569.51]
now=datetime.now(timezone.utc).isoformat()
finance={'daily':daily,'observed_at':now,'scope':['Все группы','','','','Итого'],'profit':{'monthly':{day.strftime('%Y-%m'):{'operating':0,'payment':0,'interest':0,'payment_treatment':'expense'}}},'month_dates':[],'month_net':[]}
finance['profit']['items']={'fixture':{'usn':0,'vat':0,'tax_system':'УСН-доходы'}}
buyouts={'version':1,'market':'ozon','complete':True,'observed_at':now,'period':{'start':str(day),'end':str(day),'timezone':'Europe/Moscow'},'price_basis':'seller_before_marketplace_discount','days':[{'date':str(day),'complete':True,'net_accrual_minor':1441203}],'rows':[{'date':str(day),'product_id':'123','sold_quantity':9,'returned_quantity':0,'sales_minor':3267600,'returns_minor':0,'net_minor':3267600}]}
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=os.environ.get('PULT_TEST_URL',f'http://127.0.0.1:{server.server_port}/')
errors=[];writes=[]
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
  ctx=browser.new_context(service_workers='block',viewport={'width':1440,'height':960})
  ctx.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));")
  def api(route):
   headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
   if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
   if route.request.method!='GET':writes.append(route.request.method);route.fulfill(status=403,headers=headers,json={});return
   route.fulfill(headers=headers,json={'market':'ozon','snapshot':{'observed_at':now,'finance':finance,'buyouts':buyouts,'campaigns':[],'controls':[]},'commands':[]})
  ctx.route('**/functions/v1/**',api);ctx.route('**/data.json',lambda r:r.fulfill(json={}));ctx.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
  page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(url+'#ozon/sales');page.locator('[data-ozon-period="1"]').click()
  def value(label):return page.locator('#ozon-metrics article').filter(has=page.get_by_role('heading',name=label,exact=True)).locator('strong').inner_text()
  page.get_by_role('heading',name='Чистая прибыль',exact=True).wait_for()
  assert value('Чистая прибыль')=='—',('incomplete day exposed as profit',value('Чистая прибыль'))
  assert value('Продажи, шт.')=='—';assert value('Выручка до СПП')=='—'
  assert value('Логистика')=='—';assert value('Реклама по начислениям')=='—'
  assert 'непол' in page.locator('#ozon-note').inner_text().lower()
  for width in [1440,390]:
   page.set_viewport_size({'width':width,'height':960});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  # A real zero-net day with equal sales/returns is valid and retains its expenses.
  buyouts['rows'][0].update(sold_quantity=3,returned_quantity=3,sales_minor=100000,returns_minor=100000,net_minor=0)
  buyouts['days'][0]['net_accrual_minor']=-156951
  daily[36-25]=[3];daily[41-25]=[3]
  page.reload();page.locator('[data-ozon-period="1"]').click();page.wait_for_timeout(200)
  assert value('Продажи, шт.')=='3';assert value('Выручка до СПП').startswith('0');assert value('Чистая прибыль')!='—'
  assert not errors,errors;assert not writes,writes
  print(json.dumps({'incomplete_profit_withheld':True,'zero_net_returns_preserved':True,'desktop_mobile':True,'errors':errors,'writes':writes}))
  browser.close()
finally:server.shutdown();server.server_close()
