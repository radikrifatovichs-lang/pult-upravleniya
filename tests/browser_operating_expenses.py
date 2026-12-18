"""Display existing operating amounts; verify periods, missing values and debt without new deductions."""
import functools,http.server,threading,json,os,calendar
from pathlib import Path
from datetime import datetime,timedelta,timezone
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
from order_fixture import fixture
root=Path(__file__).resolve().parents[1]
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(root)));threading.Thread(target=server.serve_forever,daemon=True).start()
now=datetime.now(timezone.utc);today=now.astimezone(ZoneInfo('Asia/Yekaterinburg')).date();day=str(today-timedelta(days=1));month=day[:7];days=calendar.monthrange(int(month[:4]),int(month[5:]))[1];headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
wbrows=[{'date':str(today-timedelta(days=i)),'quantity':2,'returns_quantity':0,'gaps':[],'fields':{'revenue-before':100000,'revenue':80000,'commission':10000,'cost':20000,'operations':(i+1)*10000,'profit':12345,'net':12345,'costs':67655,'ads':1000}} for i in range(8)]
history=[{'date':r['date'],**r['fields'],'net':54321,'quantity':2,'returns_quantity':0,'gaps':[]} for r in wbrows[1:]]
params={'version':1,'observed_at':now.isoformat(),'window':{'start':str(today-timedelta(days=30)),'end':day,'available_start':day,'available_end':day,'days':30},'items':{'PRIVATE_ORDER_SENTINEL':{'cost':200,'commission':.2,'acquiring':.02,'forward':50,'reverse':50,'tax_system':'УСН-доходы','usn':.01,'vat':.05}},'articles':{},'groups':{},'shop':{'sales':12,'returns':2,'refusals':8},'other_daily':100,'monthly':{month:{'operating':40000+days*100,'payment':40000,'interest':days*10,'payment_treatment':'debt_repayment'}},'history_start':day,'buyout_policy':{'mode':'planned_until_month','rate':.25,'actual_not_before':'2027-01-13'}}
buyouts={'version':1,'market':'ozon','observed_at':now.isoformat(),'period':{'start':day,'end':day,'timezone':'Europe/Moscow'},'price_basis':'seller_before_marketplace_discount','complete':True,'articles':{'123':'PRIVATE_ORDER_SENTINEL'},'rows':[{'date':day,'product_id':'123','sold_quantity':1,'returned_quantity':0,'sales_minor':100000,'returns_minor':0,'net_minor':100000}],'days':[{'date':day,'complete':True,'net_accrual_minor':62000,'finance':{'version':1,'net_accrual_minor':62000,'seller_minor':100000,'buyer_minor':80000,'commission_minor':30000,'logistics_minor':3000,'ads_minor':5000,'acquiring_minor':0,'products':[{'product_id':'123','quantity':1}]}}]}
ozon={'observed_at':now.isoformat(),'finance':{'observed_at':now.isoformat(),'profit':params,'daily':[],'scope':['Все группы','','','','Итого'],'month_dates':[],'month_net':[]},'buyouts':buyouts,'controls':[],'period':{'start':day,'end':day},'campaigns':[{'id':'1','advObjectType':'SKU','PaymentType':'CPC','statistics_available':True,'daily':[{'date':day,'expense':100}]}]}
errors=[];writes=[]
def api(route):
 if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
 if route.request.method!='GET':writes.append(route.request.url);route.fulfill(status=403,headers=headers,json={});return
 u=route.request.url
 if '/pult-wb-finance' in u:v={'revision':1,'parameters':{'products':[],'costs':[],'norms':[],'settings':[]},'calculation':{'observed_at':now.isoformat(),'records':wbrows},'history':[],'comparison':[]}
 elif '/pult-metrics' in u:v={'forecast':{'valueRanges':[{'values':[[x]]} for x in [day,800,123.45,10,676.55,1000,100,200]]},'sales':{'records':history,'observed_at':now.isoformat()},'month':{'valueRanges':[{'values':[[month+'-01']]},{'values':[[0]]}]}}
 elif '/pult-markets' in u:v={'market':'ozon' if 'market=ozon' in u else 'wb','snapshot':ozon if 'market=ozon' in u else {'controls':[],'observed_at':now.isoformat()},'commands':[]}
 elif '/pult-orders' in u:v=fixture('ozon' if 'market=ozon' in u else 'wb')
 else:v={'snapshot':None,'items':[],'commands':[]}
 route.fulfill(headers=headers,json=v)
def clean(t):return t.replace('\u00a0',' ').replace('\u202f',' ')
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,executable_path='/usr/bin/google-chrome');ctx=browser.new_context(viewport={'width':1440,'height':1000},service_workers='block');ctx.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fixture',refresh_token:'fixture',expires_at:4102444800}))");ctx.route('**/functions/v1/**',api);ctx.route('**/data.json',lambda r:r.fulfill(json={}));ctx.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}));page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)));url=os.environ.get('PULT_TEST_URL',f'http://127.0.0.1:{server.server_port}/');page.goto(url+'#overview');page.wait_for_function("document.getElementById('metric-operations').textContent.includes('200')")
  assert clean(page.locator('#metric-profit').inner_text())=='543,21 ₽';assert 'отчёту реализации' in page.locator('#overview-panel .profit h2').inner_text();assert clean(page.locator('#metric-cost').inner_text())=='200 ₽';assert clean(page.locator('#metric-operations').inner_text())=='200 ₽';assert clean(page.locator('#records tr').first.locator('td[data-label="Операционные расходы"]').inner_text())=='200 ₽'
  page.locator('[data-days="7"]').click();assert clean(page.locator('#metric-operations').inner_text())=='3 500 ₽';assert clean(page.locator('#metric-profit').inner_text())=='3 802,47 ₽';page.locator('[data-days="0"]').click();assert clean(page.locator('#metric-operations').inner_text())=='100 ₽';assert clean(page.locator('#metric-profit').inner_text())=='123,45 ₽'
  for width in [1440,390]:
   page.set_viewport_size({'width':width,'height':1000});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.locator('.metric-strip').screenshot(path=f'/tmp/operating-wb-{width}.png')
  history.pop();page.reload();page.locator('[data-days="7"]').click();page.wait_for_function("document.getElementById('coverage').textContent.includes('6 из 7')");assert page.locator('#metric-profit').inner_text()=='—';assert page.locator('#metric-operations').inner_text()=='—'
  wbrows[0]['fields']['operations']=None;page.reload();page.locator('[data-days="0"]').click();page.wait_for_function("document.getElementById('source-status').textContent.includes('WB API')");assert page.locator('#metric-operations').inner_text()=='—'
  page.locator('[data-market="ozon"]').click();page.locator('#show-overview').click();card=page.locator('#ozon-metrics article').filter(has=page.get_by_role('heading',name='Операционные расходы',exact=True));card.wait_for();assert clean(card.locator('strong').inner_text())=='100 ₽';assert 'оценка' in card.inner_text();assert page.get_by_role('heading',name='Себестоимость ожидаемых продаж',exact=True).count()==1
  page.locator('#show-sales').click();page.locator('[data-ozon-period="1"]').click();page.wait_for_function("document.querySelector('#ozon-metrics').textContent.includes('Себестоимость продаж')");assert clean(card.locator('strong').inner_text())=='100 ₽';net=page.locator('#ozon-metrics article').filter(has=page.get_by_role('heading',name='Чистая прибыль',exact=True)).locator('strong');assert clean(net.inner_text())=='264,29 ₽',net.inner_text()
  for width in [1440,390]:
   page.set_viewport_size({'width':width,'height':1000});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.locator('#ozon-metrics').screenshot(path=f'/tmp/operating-ozon-{width}.png')
  params['monthly']={};page.reload();page.locator('[data-ozon-period="1"]').click();assert card.locator('strong').inner_text()=='—';assert not writes,writes;assert not errors,errors;browser.close()
 print(json.dumps({'wb_daily_and_period_totals':True,'wb_daily_table':True,'ozon_forecast_and_sales':True,'debt_excluded':True,'interest_not_mislabeled':True,'profit_unchanged':True,'missing_not_zero':True,'widths':[390,1440],'writes':writes,'errors':errors}))
finally:server.shutdown();server.server_close()
