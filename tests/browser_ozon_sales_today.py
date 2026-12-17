"""Today sales, source freshness, missing values and mobile layout; all API calls intercepted."""
import os,json
from pathlib import Path
from datetime import datetime,date,timedelta,timezone
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
now=datetime.now(ZoneInfo('Asia/Yekaterinburg'));today=now.date();yesterday=today-timedelta(days=1);epoch=date(1899,12,30);rows=[[None,None] for _ in range(90)];rows[0]=[(yesterday-epoch).days,(today-epoch).days]
for row,val in {36:1,38:3493,39:704.3,41:0,54:793,96:250,98:300,103:1000,104:2000,105:200,106:500}.items():rows[row-25]=[val*2,val]
finance={'observed_at':now.isoformat(),'daily':rows,'scope':['Все группы','','','','Итого'],'month_dates':[],'month_net':[],'source':'fictional','profit':{'monthly':{today.strftime('%Y-%m'):{'operating':3100,'payment':0,'interest':0,'payment_treatment':'expense'}}}}
# Fictional rates keep the original fixture's explicitly provided tax amount consistent.
finance['profit']['items']={'fixture':{'cost':1000,'usn':200/704.3,'vat':0,'tax_system':'УСН-доходы'}}
buyouts={'version':1,'market':'ozon','complete':True,'observed_at':now.isoformat(),'period':{'start':str(yesterday),'end':str(today),'timezone':'Europe/Moscow'},'price_basis':'seller_before_marketplace_discount','days':[{'date':str(d),'complete':True} for d in [yesterday,today]],'rows':[{'date':str(d),'product_id':'123','sold_quantity':q,'returned_quantity':0,'sales_minor':q*349300,'returns_minor':0,'net_minor':q*349300} for d,q in [(yesterday,2),(today,1)]]}
for confirmation in buyouts['days']:
 i=0 if confirmation['date']==str(yesterday) else 1
 confirmation['net_accrual_minor']=round((rows[38-25][i]-(rows[104-25][i]-rows[103-25][i])-rows[106-25][i])*100)
buyouts['articles']={'123':'fixture'}
for d in buyouts['days']:
 i=0 if d['date']==str(yesterday) else 1;q=2 if i==0 else 1
 d['finance']={'version':1,'net_accrual_minor':d['net_accrual_minor'],'seller_minor':round(rows[38-25][i]*100),'buyer_minor':round(rows[39-25][i]*100),'commission_minor':30000*q,'logistics_minor':25000*q,'ads_minor':50000*q,'acquiring_minor':0,'products':[{'product_id':'123','quantity':q}]}
errors=[];missing=False
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);c=b.new_context(service_workers='block',viewport={'width':1440,'height':960});c.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));window.polls=[];const native=setInterval;window.setInterval=(fn,ms,...a)=>{if(ms===60000)window.polls.push(fn);return native(fn,ms,...a)}")
 def api(r):
  if r.request.method=='OPTIONS':r.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'});return
  assert r.request.method=='GET'
  f=finance
  report={**buyouts,'days':[{**d,'finance':None} if d['date']==str(today) else d for d in buyouts['days']]} if missing else buyouts
  r.fulfill(headers={'Access-Control-Allow-Origin':'*'},json={'market':'ozon','snapshot':{'observed_at':(now-timedelta(hours=2)).isoformat(),'finance':f,'buyouts':report,'campaigns':[],'controls':[],'bidders':[]},'commands':[]})
 c.route('**/functions/v1/**',api);c.route('**/data.json',lambda r:r.fulfill(json={}));c.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(os.environ['PULT_TEST_URL']+'#ozon/sales');page.locator('[data-ozon-period=today]').wait_for(state='visible');page.locator('[data-ozon-period=today]').click();assert page.locator('#ozon-period-label').inner_text().startswith(str(today)+' — '+str(today));assert now.strftime('%H:%M') in page.locator('#ozon-status').inner_text()
 def value(label):return page.locator('#ozon-metrics article').filter(has=page.get_by_role('heading',name=label,exact=True)).locator('strong').inner_text().replace('\u00a0',' ').replace('\u202f',' ')
 assert value('Продажи, шт.')=='1';assert value('Выручка до СПП')=='3 493 ₽';assert value('Чистая прибыль')=='693 ₽';assert 'предварительные' in page.locator('#ozon-note').inner_text()
 for width in [1440,390]:
  page.set_viewport_size({'width':width,'height':960 if width==1440 else 844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path='/tmp/ozon-sales-today-'+str(width)+'.png',full_page=True)
 page.locator('[data-ozon-period="1"]').click();assert value('Продажи, шт.')=='2';page.locator('[data-ozon-period=today]').click();assert page.locator('[data-ozon-period=today]').get_attribute('aria-pressed')=='true'
 missing=True;page.evaluate('window.polls.forEach(fn=>fn())');page.wait_for_timeout(700);assert value('Продажи, шт.')=='—';assert value('Выручка до СПП')=='—';assert not errors,errors;print(json.dumps({'today_sales':True,'source_timestamp':True,'yesterday_preserved':True,'missing_is_not_zero':True,'desktop_mobile':True,'errors':errors}));b.close()
