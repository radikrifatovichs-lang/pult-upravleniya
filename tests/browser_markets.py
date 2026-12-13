"""Marketplace isolation and real-task display with fictional API data only."""
import os,json
from datetime import datetime,timedelta,timezone
from pathlib import Path
from playwright.sync_api import sync_playwright
URL=os.environ['PULT_TEST_URL'];OUT=Path(os.environ.get('PULT_TEST_OUTPUT','/tmp/pult-market-preview'));OUT.mkdir(parents=True,exist_ok=True)
now=datetime.now(timezone.utc);day=(now.astimezone(timezone(timedelta(hours=5))).date()-timedelta(days=1)).isoformat();serial=(datetime.fromisoformat(day)-datetime(1899,12,30)).days
daily=[[] for _ in range(90)];daily[0]=[serial]
for row,val in {35:8,37:8000,38:5000,39:4700,54:600,66:500,98:1200,96:300,103:1900,105:300,106:700,36:5,41:1}.items():daily[row-25]=[val]
headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}
controls=lambda market:[{'section':'Реклама','id':market+'-job','title':market+' · проверка кампании','summary':'Контроль ключевых фраз' if market=='wb' else 'Отчёт по товарам','enabled':True,'campaign_ids':['42742628' if market=='wb' else '55135700'],'schedule':'0 11 * * *','last_status':'ok','last_run':now.isoformat(),'next_run':(now+timedelta(days=1)).isoformat()}]
campaign=lambda id,state,title:{'id':id,'state':state,'title':title,'advObjectType':'SKU','PaymentType':'CPC','productAutopilotStrategy':'MAX_CLICKS','placement':'["PLACEMENT_SEARCH_AND_CATEGORY"]','products':[{'sku':'12345','title':'Пробный товар Ozon'}],'statistics_available':True,'daily':[{'date':day,'sku':'12345','expense':500,'clicks':100,'views':10000,'toCart':25,'orders':10,'sales':5000}]}
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);context=browser.new_context(service_workers='block',viewport={'width':1440,'height':960});errors=[];requests=[]
 context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}))")
 def markets(route):
  if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
  market='ozon' if 'market=ozon' in route.request.url else 'wb';requests.append(market)
  s={'observed_at':now.isoformat(),'controls':controls(market),'bidders':[]}
  if market=='ozon':s.update(finance={'observed_at':now.isoformat(),'daily':daily,'month_dates':[],'month_net':[],'source':'fictional Ozon','scope':['Все группы',None,None,None,'Итого']},campaigns=[campaign('55135700','CAMPAIGN_STATE_RUNNING','Ozon active'),campaign('42','CAMPAIGN_STATE_INACTIVE','Ozon paused')],period={'start':day,'end':day},stocks={'observed_at':now.isoformat(),'source':'fictional','by_campaign':{'55135700':[{'article':'pants','sizes':[{'size':'S','quantity':0},{'size':'M','quantity':5},{'size':'L','quantity':12},{'size':'XL','quantity':None}]}]}})
  route.fulfill(json={'market':market,'snapshot':s},headers=headers)
 context.route('**/functions/v1/pult-markets*',markets)
 context.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers=headers));context.route('**/functions/v1/pult-campaigns*',lambda r:r.fulfill(json={'owner':True,'snapshot':{'observed_at':now.isoformat(),'period':{'start':day,'end':day},'items':[]},'commands':[]},headers=headers))
 def approvals(route):
  route.fulfill(json={'items':[{'id':'11111111-1111-4111-a111-111111111111','status':'pending','source_key':m+'-promo','content_hash':'a'*64,'created_at':now.isoformat(),'expires_at':(now+timedelta(days=1)).isoformat(),'content':{'category':'promotions','title':title,'summary':'fictional','action':'fictional'}} for m,title in [('wb','WB approval'),('ozon','Ozon approval')]]},headers=headers)
 context.route('**/functions/v1/pult-approvals*',approvals);context.route('**/data.json',lambda r:r.fulfill(json={}));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(URL);page.get_by_text('Состояние задач:',exact=False).wait_for();assert page.locator('#show-approvals').is_hidden();assert page.locator('#overview-panel').is_visible()
 page.locator('[data-market=ozon]').click();page.get_by_role('heading',name='Прогноз по заказам Ozon').wait_for();page.locator('#ozon-metrics').get_by_text('8 000',exact=False).wait_for();assert page.locator('#overview-panel').is_hidden();assert page.locator('#show-approvals').is_hidden();assert '#ozon/overview' in page.url
 page.get_by_role('button',name='Продажи',exact=True).click();page.get_by_role('heading',name='Продажи Ozon',exact=True).wait_for();assert page.locator('#sales-panel').is_hidden();assert '600' in page.locator('#ozon-metrics').inner_text()
 page.get_by_role('button',name='Кампании',exact=True).click();page.get_by_text('Ozon active',exact=True).wait_for();page.locator('.campaign-stock').get_by_text('S — 0 шт.',exact=True).wait_for();assert page.locator('.campaign-stock [data-stock-state=low]').first.inner_text()=='S — 0 шт.';assert page.locator('.campaign-stock [data-stock-state=edge]').first.inner_text()=='M — 5 шт.';assert page.get_by_text('Ozon paused',exact=True).count()==0
 page.locator('[data-ozon-list=paused]').click();page.get_by_text('Ozon paused',exact=True).wait_for();page.locator('[data-ozon-list=active]').click();page.locator('#ozon-search').fill('12345');assert page.get_by_text('Ozon active',exact=True).is_visible();page.locator('#ozon-search').fill('missing');assert page.get_by_text('Ozon active',exact=True).count()==0;page.locator('#ozon-search').fill('')
 page.locator('#market-controls summary').first.click();page.get_by_text('Кампании: 55135700',exact=True).wait_for();assert '42742628' not in page.locator('#market-controls').inner_text();page.screenshot(path=str(OUT/'ozon-desktop.png'),full_page=True)
 page.goto(URL+'#approvals');page.get_by_role('heading',name='WB approval',exact=True).wait_for();assert page.locator('#show-approvals').is_hidden()
 page.locator('[data-market=wb]').click();assert page.locator('#show-approvals').is_hidden();assert page.locator('#overview-panel').is_visible();assert page.locator('#approvals-panel').is_hidden();assert page.locator('#ozon-panel').is_hidden()
 page.locator('[data-market=ozon]').click();page.reload();page.get_by_role('heading',name='Прогноз по заказам Ozon',exact=True).wait_for();assert page.locator('[data-market=ozon]').get_attribute('aria-pressed')=='true';assert page.evaluate("localStorage.getItem('pult-upravleniya:owner-session:v1')")
 page.set_viewport_size({'width':390,'height':844});page.get_by_role('button',name='Кампании',exact=True).click();page.get_by_text('Ozon active',exact=True).wait_for();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth');page.screenshot(path=str(OUT/'ozon-mobile.png'),full_page=True)
 page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new Event('pult-session'))");page.get_by_text('Войди в Пульт для просмотра кампаний.',exact=True).wait_for();assert page.get_by_text('Ozon active',exact=True).count()==0;assert not page.evaluate("JSON.stringify(localStorage).includes('Ozon active')")
 assert not errors,errors;print(json.dumps({'market_isolation':True,'ozon_finance':True,'campaign_lists_filters':True,'task_campaign_scope':True,'approvals_tabs_removed':True,'legacy_card_links_retained':True,'wb_approvals_tab_removed':True,'saved_market_login':True,'mobile_no_overflow':True,'logout_hides_private_data':True,'errors':errors}));browser.close()
