"""Fictional campaigns only; no marketplace API or real bids."""
import copy,json,os
from datetime import datetime,timezone,timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright
OUT=Path(os.environ.get('PULT_TEST_OUTPUT','/tmp/pult-campaigns-preview'));OUT.mkdir(parents=True,exist_ok=True)
now=datetime.now(timezone.utc);end=(now-timedelta(days=1)).date().isoformat();start=(now-timedelta(days=7)).date().isoformat()
def item(cid,name,status,payment,zone):
 return {'id':cid,'name':name,'status':status,'payment':payment,'currency':'RUB','placements':[zone],'products':[{'nm_id':100+cid,'vendor_code':'sample-'+str(cid),'name':'Пробный товар','rows':[{'date':end,'conversion':'direct','spend':2500,'views':10000,'clicks':500,'carts':50,'orders':20,'revenue':25000}],'buyouts':{'source':'Выдуманный отчёт','start':start,'end':end,'mature':True,'settled':100,'redeemed':60},'phrases':{'active':['брюки'], 'minus':['образец минус-фразы']}}],'bids':[{'nm_id':100+cid,'placement':zone,'value':1000 if payment=='cpc' else 40000,'min':500 if payment=='cpc' else 10000,'step':1}],'capabilities':{'bid':True,'clusterBid':False,'minus':False},'bidder':{'state':'disconnected','revision':0}}
items=[item(1,'Поиск · пробные брюки',9,'cpc','search'),item(2,'Рекомендации · пробная рубашка',9,'cpm','recommendations'),item(3,'Пауза · пробная юбка',11,'cpm','search')]
items[0]['products'].append({'nm_id':999,'advertised':False,'name':'Чужой товар из атрибуции','rows':[]})
items=[item(2,'Поиск CPM · пробные брюки',9,'cpm','search')]
items[0]['capabilities']['clusterBid']=True
items[0]['cluster_config']={'currency':'RUB','step':100,'max':4000000}
items[0]['products'][0]['clusters']={'active_known':True,'minus_known':True,'bids_known':True,'statistics_observed_at':now.isoformat(),'period':{'start':start,'end':end},'rows':[{'query':q,'state':state,'bid':{'value':v,'min':10000,'max':4000000,'step':100,'explicit':explicit},'daily':[{'date':end,'spend':600,'views':1000,'clicks':30,'carts':12,'orders':6,'revenue':None}]} for q,state,v,explicit in [('брюки классические','active',40000,False),('брюки женские','active',55000,True),('ненужная фраза','minus',40000,False)]]}
items[0]['cluster_bidder']={'managed_by':'pult','revision':1,'state':'paused','strategy':{'mode':'cluster_position','enabled':False,'nm_id':102,'query':'брюки классические','targetPosition':10,'maxBid':60000,'step':1000,'intervalMinutes':15,'region':'Москва','timezone':'Asia/Yekaterinburg'},'position_history':[{'checked_at':now.isoformat(),'observation':{'status':'found','rank':4,'sampleSize':40},'bid_before':40000}]}
commands=[];calls=[]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);context=browser.new_context(viewport={'width':1440,'height':1050},service_workers='block')
 def api(route):
  headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Cache-Control':'no-store'}
  if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
  if route.request.method=='GET':route.fulfill(json={'snapshot':{'observed_at':datetime.now(timezone.utc).isoformat(),'period':{'start':start,'end':end,'timezone':'Europe/Moscow'},'items':items},'commands':commands},headers=headers);return
  b=route.request.post_data_json;calls.append(b)
  if b['operation']=='preview':
   c=next(x for x in items if x['id']==b['campaign_id']);a=copy.deepcopy(b['action'])
   if a['kind']=='cluster_bid':a.update(old=40000,old_override=None,payment='cpm')
   command={'id':'00000000-0000-4000-8000-'+str(len(commands)+1).zfill(12),'content_hash':'a'*64,'campaign_id':c['id'],'action':a,'status':'preview','created_at':now.isoformat(),'expires_at':(now+timedelta(minutes=10)).isoformat()};commands.append(command);route.fulfill(json={'command':command},headers=headers)
  else:
   c=next(x for x in commands if x['id']==b['id']);c['status']='queued';route.fulfill(json={'command':c},headers=headers)
 context.route('**/functions/v1/pult-markets*',lambda r:r.fulfill(json={'market':'wb','snapshot':{'observed_at':now.isoformat(),'controls':[],'stocks':{'observed_at':now.isoformat(),'source':'fictional','by_product':{'999':{'article':'FOREIGN_ARTICLE','sizes':[{'size':'XXL','quantity':999}]},'101':{'article':'sample-1','sizes':[{'size':'S','quantity':0},{'size':'M','quantity':5},{'size':'L','quantity':8},{'size':'XL','quantity':None}]}}}}},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}))
 context.route('**/functions/v1/pult-campaigns*',api)
 context.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={}))
 context.route('**/data.json',lambda r:r.fulfill(json={}))
 context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));")
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(os.environ['PULT_TEST_URL']+'#campaigns')
 page.get_by_role('button',name='Фразы',exact=True).click()
 phrase=page.locator('.cluster-dialog');phrase.wait_for(state='visible')
 assert 'Место 4 из 40' in phrase.inner_text();assert 'Москва' in phrase.locator('.cluster-strategy-state').inner_text();assert phrase.locator('tbody tr').count()==2
 assert 'По ставке товара' in phrase.inner_text() and 'Своя ставка' in phrase.inner_text()
 assert phrase.locator('tbody tr').first.locator('td').nth(6).inner_text()=='—'
 phrase.get_by_role('button',name='В минусах',exact=False).click();assert phrase.locator('tbody tr').count()==1;assert phrase.get_by_role('button',name='Изменить ставку',exact=True).is_disabled()
 phrase.get_by_role('button',name='Активные',exact=False).click();phrase.get_by_label('Поиск по фразам',exact=True).fill('классические');assert phrase.locator('tbody tr').count()==1
 phrase.get_by_role('button',name='Изменить ставку',exact=True).click()
 action=page.locator('#campaign-action-dialog');action.get_by_label('Новая ставка кластера, ₽').fill('450');action.get_by_role('button',name='Показать изменение').click();action.get_by_role('button',name='Подтверждаю изменение').wait_for()
 assert len(calls)==1 and calls[0]['action']=={'kind':'cluster_bid','nm_id':102,'query':'брюки классические','value':45000}
 assert 'брюки классические' in action.inner_text();action.get_by_role('button',name='Подтверждаю изменение').click();action.wait_for(state='hidden');assert len(calls)==2
 phrase.get_by_role('button',name='Настроить желаемое место').click();assert action.get_by_label('Минимум показов').count()==0;action.get_by_label('Желаемое место',exact=True).fill('8');action.get_by_label('Максимальная ставка, ₽').fill('600');action.get_by_label('Шаг повышения и понижения, ₽').fill('10');action.get_by_label('Проверять и регулировать каждые').select_option('5');page.screenshot(path=str(OUT/'position-strategy-desktop.png'),full_page=True);page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path=str(OUT/'position-strategy-mobile.png'),full_page=True);page.set_viewport_size({'width':1440,'height':1050});action.get_by_role('button',name='Показать стратегию').click();action.get_by_role('button',name='Подтверждаю изменение').wait_for();assert calls[-1]['action']['strategy']['query']=='брюки классические';assert calls[-1]['action']['strategy']['mode']=='cluster_position';assert calls[-1]['action']['strategy']['targetPosition']==8;assert calls[-1]['action']['strategy']['region']=='Москва'
 action.get_by_role('button',name='Закрыть окно',exact=True).click();assert len([x for x in calls if x['operation']=='confirm'])==1
 phrase.get_by_label('Поиск по фразам',exact=True).fill('');phrase.get_by_label('Сортировка фраз').select_option('bid');assert phrase.locator('tbody tr').first.locator('td').first.inner_text().startswith('брюки женские')
 page.screenshot(path=str(OUT/'phrases-desktop.png'),full_page=True)
 page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path=str(OUT/'phrases-mobile.png'),full_page=True)
 phrase.get_by_role('button',name='Закрыть',exact=True).click();items[0]['write_access']={'ready':False};page.reload();page.get_by_role('button',name='Фразы',exact=True).click();phrase.wait_for(state='visible');assert phrase.get_by_role('button',name='Изменить ставку',exact=True).first.is_disabled();phrase.get_by_role('button',name='Настроить желаемое место').click();assert not action.get_by_label('Включить после подтверждения').is_checked();assert action.get_by_label('Включить после подтверждения').is_disabled();action.get_by_role('button',name='Закрыть без сохранения').click()
 context.set_offline(True);page.wait_for_function('!navigator.onLine');assert phrase.get_by_role('button',name='Изменить ставку',exact=True).first.is_disabled();context.set_offline(False)
 page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new StorageEvent('storage',{key:'pult-upravleniya:owner-session:v1'}))")
 phrase.wait_for(state='hidden');assert phrase.inner_text()==''
 assert not errors,errors
 print(json.dumps({'passed':True,'commands_sent':len(calls),'page_errors':errors,'screenshots':str(OUT)},ensure_ascii=False));context.close();browser.close()
