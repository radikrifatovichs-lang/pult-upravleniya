"""Fictional campaigns only; no marketplace API or real bids."""
import copy,json,os
from datetime import datetime,timezone,timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright
OUT=Path(os.environ.get('PULT_TEST_OUTPUT','/tmp/pult-campaigns-preview'));OUT.mkdir(parents=True,exist_ok=True)
now=datetime.now(timezone.utc);end=now.astimezone(timezone(timedelta(hours=3))).date().isoformat();start=(datetime.fromisoformat(end)-timedelta(days=29)).date().isoformat()
def item(cid,name,status,payment,zone):
 return {'id':cid,'name':name,'status':status,'payment':payment,'currency':'RUB','placements':[zone],'products':[{'nm_id':100+cid,'vendor_code':'sample-'+str(cid),'name':'Пробный товар','rows':[{'date':end,'conversion':'direct','spend':2500,'views':10000,'clicks':500,'carts':50,'orders':20,'revenue':25000}],'buyouts':{'source':'Выдуманный отчёт','start':start,'end':end,'mature':True,'settled':100,'redeemed':60},'phrases':{'active':['брюки'], 'minus':['образец минус-фразы']}}],'bids':[{'nm_id':100+cid,'placement':zone,'value':1000 if payment=='cpc' else 40000,'min':500 if payment=='cpc' else 10000,'step':1}],'capabilities':{'bid':True,'clusterBid':False,'minus':False},'bidder':{'state':'disconnected','revision':0}}
items=[item(1,'Поиск · пробные брюки',9,'cpc','search'),item(2,'Рекомендации · пробная рубашка',9,'cpm','recommendations'),item(3,'Пауза · пробная юбка',11,'cpm','search')]
items[0]['products'].append({'nm_id':999,'advertised':False,'name':'Чужой товар из атрибуции','rows':[]})
items[1]['name']='БВБ | Поиск | брюки_палаццо_шоколадный | 200:0/50₽ | 400:3/≥110₽ | '+('длинный_артикул_без_пробелов_'*5)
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
   if a['kind']=='bid':a.update(old=c['bids'][0]['value'],payment=c['payment'])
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
 page.locator('#campaigns-start').wait_for();page.wait_for_function("document.getElementById('campaigns-start').value!==''");assert page.locator('#campaigns-start').input_value()==start;assert page.locator('#campaigns-end').input_value()==end
 page.locator('.campaign-stock').get_by_text('S — 0 шт.',exact=True).wait_for();assert page.locator('.campaign-stock [data-stock-state=low]').first.inner_text()=='S — 0 шт.';assert page.locator('.campaign-stock [data-stock-state=edge]').first.inner_text()=='M — 5 шт.';assert page.locator('.campaign-stock').get_by_text('XL — нет данных',exact=True).count()==1
 assert 'FOREIGN_ARTICLE' not in ' '.join(page.locator('.campaign-stock').all_inner_texts());assert page.locator('.campaign-identity').first.get_by_text('ID 1 · WB 101',exact=True).is_visible();page.get_by_role('button',name='Поиск · пробные брюки',exact=True).wait_for();assert page.get_by_role('button',name='Пауза · пробная юбка',exact=True).count()==0
 def assert_name_bounds():
  failures=page.locator('.campaign-identity .campaign-name').evaluate_all('''(buttons)=>buttons.flatMap(b=>{const cell=b.closest('td').getBoundingClientRect(),range=document.createRange();range.selectNodeContents(b);return [...range.getClientRects()].filter(r=>r.width>0&&(r.left<cell.left-1||r.right>cell.right+1)).map(r=>({name:b.textContent,left:r.left,right:r.right,cellRight:cell.right}))})''')
  assert not failures,failures
 for width in [1920,1280,768,390,360]:
  page.set_viewport_size({'width':width,'height':900});assert page.locator('main.shell').evaluate('(e)=>e.getBoundingClientRect().width>=innerWidth-50');assert_name_bounds();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path=str(OUT/f'campaign-name-{width}.png'),full_page=True)
 page.set_viewport_size({'width':1440,'height':1050})
 assert_name_bounds()
 page.screenshot(path=str(OUT/'campaigns-desktop.png'),full_page=True)
 page.get_by_role('button',name='Приостановленные',exact=False).click();page.get_by_role('button',name='Пауза · пробная юбка',exact=True).wait_for();assert page.get_by_role('button',name='Поиск · пробные брюки',exact=True).count()==0
 page.get_by_role('button',name='Активные',exact=False).click();page.get_by_label('Зона',exact=True).select_option('recommendations');assert page.get_by_role('button',name='Поиск · пробные брюки',exact=True).count()==0
 page.get_by_label('Зона',exact=True).select_option('all');page.get_by_role('button',name='Поиск · пробные брюки',exact=True).click()
 page.locator('.campaign-details .campaign-product').first.wait_for();assert len([s for s in page.locator('.campaign-details p').all_inner_texts() if 'Артикул WB ' in s])==1;assert 'Чужой товар из атрибуции' not in page.locator('.campaign-details').inner_text();assert 'Связанный товар · Артикул WB 999' not in page.locator('.campaign-details').inner_text();assert page.locator('.campaign-daily-table tbody tr:not([data-daily-total])').count()==30;assert page.locator('.campaign-daily-table tbody tr:not([data-daily-total])').first.locator('td').nth(1).inner_text()=='10 000';assert page.locator('.campaign-daily-table tbody tr:not([data-daily-total])').nth(1).locator('td').nth(1).inner_text()=='—';page.get_by_label('С',exact=True).fill(end);page.locator('#campaigns-start').dispatch_event('input');assert f'Статистика WB: {end} — {end}' in page.locator('.campaign-details').inner_text();assert page.locator('.campaign-daily-table tbody tr:not([data-daily-total])').count()==1;assert page.locator('.campaign-daily-table [data-daily-total] td').nth(7).inner_text()=='20';page.get_by_role('button',name='Изменить ставку',exact=True).click();page.get_by_label('Новая ставка, ₽').fill('12');page.get_by_role('button',name='Показать изменение').click();page.get_by_role('button',name='Подтверждаю изменение').wait_for();assert len(calls)==1
 page.get_by_role('button',name='Подтверждаю изменение').click();page.get_by_role('dialog').wait_for(state='hidden');assert len(calls)==2
 page.get_by_role('button',name='Настроить стратегию').click();page.get_by_label('Целевое значение',exact=True).fill('');page.get_by_role('button',name='Закрыть без сохранения').click();page.locator('#campaign-action-dialog').wait_for(state='hidden');assert len(calls)==2;page.get_by_role('button',name='Настроить стратегию').click();page.keyboard.press('Escape');page.locator('#campaign-action-dialog').wait_for(state='hidden');assert len(calls)==2;page.get_by_role('button',name='Настроить стратегию').click();page.get_by_label('Действие',exact=True).select_option('bid');page.get_by_label('Минимальная ставка, ₽').fill('5');page.get_by_label('Максимальная ставка, ₽').fill('20');page.get_by_role('button',name='Проверить и показать стратегию').click();page.get_by_role('button',name='Подтверждаю изменение').wait_for();assert calls[-1]['action']['strategy']['minBid']==500
 page.get_by_role('button',name='Закрыть окно',exact=True).click();assert len([x for x in calls if x['operation']=='confirm'])==1
 assert page.locator('[data-campaign-view]').count()==0;page.get_by_role('columnheader',name='Ставки',exact=True).wait_for();assert page.locator('.campaign-table > thead > tr > th').all_inner_texts()==['Кампания','Расход','Клики / цена клика','Корзины / цена корзины','Заказы с рекламы / расход на заказ','ДРР по рекламным заказам','Все заказы / реклама на заказ','Общий ДРР по заказам','Общий ДРР по выкупам','Выкуп товара / ≈ реклама на продажу','Ставки','Бидер ВБ','Остатки по размерам'];assert all(count==13 for count in page.locator('.campaign-table > tbody>tr:not(.campaign-detail-row)').evaluate_all('(rows)=>rows.map(r=>r.cells.length)'));page.screenshot(path=str(OUT/'campaigns-management.png'),full_page=True)
 page.set_viewport_size({'width':390,'height':844});assert_name_bounds();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert page.evaluate("Math.abs(document.querySelector('.campaign-table > thead > tr > th').getBoundingClientRect().width-document.querySelector('.campaign-identity').getBoundingClientRect().width)<2");assert page.locator('.campaign-details').first.evaluate('(e)=>e.getBoundingClientRect().width<=innerWidth-30');assert page.locator('.campaign-view-unified > thead > tr > th:visible').count()==13;assert page.locator('.campaign-table-scroll').first.evaluate('(e)=>e.scrollWidth>e.clientWidth');page.screenshot(path=str(OUT/'campaigns-mobile.png'),full_page=True)
 context.set_offline(True);page.wait_for_function('!navigator.onLine');assert page.get_by_role('button',name='Изменить ставку').is_disabled();context.set_offline(False);page.wait_for_function('navigator.onLine');page.wait_for_function('!document.getElementById("campaigns-refresh").disabled')
 page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new StorageEvent('storage',{key:'pult-upravleniya:owner-session:v1'}))")
 page.get_by_text('Для просмотра кампаний войди через кнопку в шапке сайта.',exact=True).wait_for();assert page.locator('.campaign-table').count()==0
 assert not errors,errors
 print(json.dumps({'passed':True,'commands_sent':len(calls),'page_errors':errors,'screenshots':str(OUT)},ensure_ascii=False));context.close();browser.close()
