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
campaign=lambda id,state,title:{'id':id,'state':state,'title':title,'advObjectType':'SKU','PaymentType':'CPC','productAutopilotStrategy':'MAX_CLICKS','placement':'["PLACEMENT_SEARCH_AND_CATEGORY"]','products':[{'sku':str(x),'title':'Пробный товар Ozon'} for x in [12345,12346,12347,12348]],'budget_config':{'currency':'RUB','daily':'0','weekly':'2000000000','total':'0'},'products_complete':True,'statistics_available':True,'daily':[{'date':day,'sku':'12345','expense':500,'clicks':100,'views':10000,'toCart':25,'orders':10,'sales':5000}]}
commands=[];calls=[]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);context=browser.new_context(service_workers='block',viewport={'width':1440,'height':960});errors=[];requests=[]
 context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}))")
 def markets(route):
  if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
  if route.request.method=='POST':
   a=route.request.post_data_json;calls.append(a)
   if a['operation']=='preview':
    action=a['action']
    if action['kind']=='ozon_budget':action.update(old='2000000000',currency='RUB')
    else:action.update(products=[{'sku':x,'title':'Пробный товар Ozon','article':None} for x in action['skus']],removes_all=False)
    c={'id':'11111111-1111-4111-8111-'+str(len(commands)+1).zfill(12),'content_hash':'a'*64,'campaign_id':55135700,'campaign_name':'Ozon active','status':'preview','action':action,'expires_at':(now+timedelta(minutes=15)).isoformat()};commands.append(c)
   else:c=next(c for c in commands if c['id']==a['id']);c['status']='queued'
   route.fulfill(json={'command':c},headers=headers);return
  market='ozon' if 'market=ozon' in route.request.url else 'wb';requests.append(market)
  s={'observed_at':now.isoformat(),'controls':controls(market),'bidders':[]}
  if market=='ozon':s.update(finance={'observed_at':now.isoformat(),'daily':daily,'month_dates':[],'month_net':[],'source':'fictional Ozon','scope':['Все группы',None,None,None,'Итого']},campaigns=[campaign('55135700','CAMPAIGN_STATE_RUNNING','Ozon active'),campaign('42','CAMPAIGN_STATE_INACTIVE','Ozon paused'),{**campaign('53939773','CAMPAIGN_STATE_RUNNING','Empty CPO'),'advObjectType':'SEARCH_PROMO','PaymentType':'CPO','products':[],'statistics_available':False,'activity':{'state':'inactive','reason':'no_promoted_products'}}],period={'start':day,'end':day},stocks={'observed_at':now.isoformat(),'source':'fictional','by_campaign':{'55135700':[{'article':'pants','sizes':[{'sku':'12345','size':'S','quantity':0},{'sku':'12346','size':'M','quantity':5},{'sku':'12347','size':'L','quantity':12},{'sku':'12348','size':'XL','quantity':None},{'sku':'99999','size':'FOREIGN_SIZE','quantity':999}]}]}})
  route.fulfill(json={'market':market,'snapshot':s,'commands':commands},headers=headers)
 context.route('**/functions/v1/pult-markets*',markets)
 context.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers=headers));context.route('**/functions/v1/pult-campaigns*',lambda r:r.fulfill(json={'owner':True,'snapshot':{'observed_at':now.isoformat(),'period':{'start':day,'end':day},'items':[]},'commands':[]},headers=headers))
 def approvals(route):
  route.fulfill(json={'items':[{'id':'11111111-1111-4111-a111-111111111111','status':'pending','source_key':m+'-promo','content_hash':'a'*64,'created_at':now.isoformat(),'expires_at':(now+timedelta(days=1)).isoformat(),'content':{'category':'promotions','title':title,'summary':'fictional','action':'fictional'}} for m,title in [('wb','WB approval'),('ozon','Ozon approval')]]},headers=headers)
 context.route('**/functions/v1/pult-approvals*',approvals);context.route('**/data.json',lambda r:r.fulfill(json={}));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(URL+'#ozon/campaigns');manage=page.get_by_role('button',name='Управление',exact=True);manage.first.wait_for();page.wait_for_function("!document.querySelector('.ozon-campaign-table button').disabled")
 manage.first.click();d=page.locator('.ozon-action-dialog');d.get_by_label('Недельный бюджет, ₽').fill('');d.get_by_role('button',name='Закрыть без сохранения').click();assert calls==[]
 manage.first.click();d.get_by_label('Недельный бюджет, ₽').fill('2500.01');d.get_by_role('button',name='Показать изменение бюджета').click();d.get_by_role('button',name='Подтверждаю изменение').wait_for();assert calls[0]['action']['value']=='2500010000';assert len(calls)==1;assert '2 500,01' in d.inner_text();d.get_by_role('button',name='Закрыть без изменения').click();assert len(calls)==1
 manage.first.click();assert d.locator('input[type=checkbox]').count()==4;d.get_by_label('Поиск товаров кампании').fill('12345');assert d.locator('.ozon-product-list label:visible').count()==1;d.locator('input[value="12345"]').check();d.get_by_role('button',name='Показать выбранные товары').click();d.get_by_role('button',name='Подтверждаю изменение').wait_for();assert calls[-1]['action']['skus']==['12345'];assert 'SKU 12345' in d.inner_text() and 'SKU 12346' not in d.inner_text();d.get_by_role('button',name='Подтверждаю изменение').click();d.wait_for(state='hidden');page.get_by_text('Ожидает выполнения',exact=False).wait_for();assert len([x for x in calls if x['operation']=='confirm'])==1;assert manage.first.is_disabled()
 page.screenshot(path=str(OUT/'ozon-management-desktop.png'),full_page=True)
 commands.clear();page.reload();manage.first.wait_for();manage.first.click();page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path=str(OUT/'ozon-management-mobile.png'),full_page=True)
 context.set_offline(True);d.wait_for(state='hidden');assert len([x for x in calls if x['operation']=='confirm'])==1;context.set_offline(False);page.reload();manage.first.wait_for();manage.first.click();page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new Event('pult-session'))");d.wait_for(state='hidden');assert d.inner_text()=='';assert not errors,errors
 print(json.dumps({'owner_confirmation':True,'only_campaign_products':True,'exact_micro_units':True,'close_invalid_without_request':True,'offline_logout':True,'mobile':True,'errors':errors}));browser.close()
