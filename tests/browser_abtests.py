"""Fictional A/B data, no owner decisions or marketplace writes."""
import os,json,hashlib,base64
from pathlib import Path
from playwright.sync_api import sync_playwright
from order_fixture import intercept
URL=os.environ['PULT_TEST_URL'];headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
report={'source':'Тестовый источник','timezone':'Europe/Moscow','loaded_at':'2026-12-15T12:00:00Z','period':{'start':'2026-12-15','end':'2026-12-15'},'granularity':'INTERVAL','photo_attribution_verified':True,'rows':[{'variant':v,'start':f'2026-12-15T{10+i}:00:00Z','end':f'2026-12-15T{10+i}:30:00Z','views':100,'clicks':i+1} for i,v in enumerate('ABCDE')]}
d={'schema_version':1,'id':'fictional-test','test_number':'001','title':'Проверочный тест','created_at':'2026-12-15T10:00:00Z','revision':1,'status':'draft','market':'ozon','plan_sha256':'a'*64,'plan':{'product':{'sku':'123','color':'Тестовый цвет','size':'50'},'variants':{v:{} for v in 'ABCDE'},'requested_interval_minutes':30,'impression_limit_per_photo':100,'affected_cards':[],'original_gallery':[]},'events':[],'statistics':[report,{'source':'Накопленные счётчики','timezone':'Europe/Moscow','loaded_at':'2026-12-15T12:00:00Z','period':{'start':'2026-12-15','end':'2026-12-15'},'granularity':'CUMULATIVE_DELTA','photo_attribution_verified':False,'rows':[{'views':20,'clicks':2}]}]}
asset='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII='
asset_hash=hashlib.sha256(base64.b64decode(asset)).hexdigest();d['plan']['variants']['A']['asset_sha256']=asset_hash
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);c=b.new_context(service_workers='block',viewport={'width':1440,'height':1000});errors=[];requests=[]
 c.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));")
 def route(r):
  requests.append((r.request.method,r.request.url));
  if '?file=' in r.request.url:r.fulfill(json={'sha256':asset_hash,'name':'fixture.png','mime':'image/png','data_base64':asset},headers=headers);return
  r.fulfill(json={'experiments':[{'document':d}],'history':[],'observed_at':'2026-12-15T12:00:00Z'},headers=headers)
 c.route('**/functions/v1/pult-abtests*',route)
 c.route('**/functions/v1/pult-campaigns*',lambda r:r.fulfill(json={'owner':True,'snapshot':{'items':[]},'commands':[]},headers=headers));c.route('**/functions/v1/pult-markets*',lambda r:r.fulfill(json={'market':'ozon','snapshot':{'controls':[],'campaigns':[]}},headers=headers));c.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers=headers));c.route('**/functions/v1/pult-approvals*',lambda r:r.fulfill(json={'items':[]},headers=headers));c.route('**/data.json',lambda r:r.fulfill(json={}));c.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}));intercept(c,headers)
 page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(URL+'#abtests');page.get_by_text('Лидер по CTR: фото E',exact=True).wait_for();assert page.locator('#abtests-panel').is_visible();assert page.locator('.ab-photos figure').count()==5;page.wait_for_function('document.querySelector("[data-ab-image]").naturalWidth===1')
 assert page.get_by_text('Прирост полученных данных; привязка к фото не подтверждена',exact=True).is_visible();assert page.locator('#abtests-content').get_by_role('button').count()==0
 assert not page.locator('#overview-panel').is_visible()
 page.get_by_role('button',name='Кампании',exact=True).click();assert not page.locator('#abtests-panel').is_visible();page.get_by_role('button',name='АБ тест',exact=True).click();page.get_by_text('Лидер по CTR: фото E',exact=True).wait_for()
 for details in page.locator('#abtests-content details').all():details.locator('summary').click()
 page.set_viewport_size({'width':390,'height':844});page.wait_for_timeout(300);Path('/tmp/pult-ab-preview').mkdir(exist_ok=True);page.screenshot(path='/tmp/pult-ab-preview/mobile.png',full_page=True);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 page.reload();page.get_by_text('Лидер по CTR: фото E',exact=True).wait_for();assert page.locator('#abtests-panel').is_visible()
 page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');dispatchEvent(new Event('pult-session'))");page.get_by_text('Войдите в Пульт, чтобы увидеть тесты.',exact=True).wait_for();assert page.locator('.ab-card').count()==0
 assert all(m=='GET' for m,u in requests);assert not errors,errors;print(json.dumps({'five_photos':True,'weighted_ctr_winner':True,'deltas_separate':True,'mobile_no_overflow':True,'reload_route':True,'logout_clears':True,'read_only':True,'errors':errors}));b.close()
