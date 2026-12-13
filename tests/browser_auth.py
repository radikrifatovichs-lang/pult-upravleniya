"""Persistent owner sign-in with fictional credentials; no real account changes."""
import json,os,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
OUT=Path(os.environ.get('PULT_TEST_OUTPUT','/tmp/pult-auth-preview'));OUT.mkdir(parents=True,exist_ok=True)
METRICS_STATUS=int(os.environ.get('PULT_TEST_METRICS_STATUS','503'))
URL=os.environ['PULT_TEST_URL'];KEY='pult-upravleniya:owner-session:v1'
with tempfile.TemporaryDirectory(prefix='pult-auth-') as profile, sync_playwright() as p:
 context=p.chromium.launch_persistent_context(profile,executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage'],viewport={'width':390,'height':844},service_workers='block');counts={'password':0,'refresh':0,'verify':0};errors=[]
 def auth(route):
  if route.request.method=='OPTIONS':route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'});return
  grant='refresh' if 'refresh_token' in route.request.url else 'password';counts[grant]+=1
  route.fulfill(json={'access_token':'fictional-owner-token','refresh_token':'fictional-refresh-token-renewed' if grant=='refresh' else 'fictional-refresh-token','expires_at':4102444800},headers={'Access-Control-Allow-Origin':'*'})
 def campaigns(route):
  headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
  if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
  if 'session=1' in route.request.url:counts['verify']+=1;route.fulfill(json={'owner':True},headers=headers);return
  route.fulfill(json={'snapshot':{'observed_at':'2026-12-12T17:00:00Z','period':{'start':'2026-12-05','end':'2026-12-11'},'items':[]},'commands':[]},headers=headers)
 def wire(target):
  target.route('**/auth/v1/token*',auth);target.route('**/auth/v1/logout*',lambda r:r.fulfill(json={},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}));target.route('**/functions/v1/pult-campaigns*',campaigns)
  target.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=METRICS_STATUS,json={},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}))
  target.route('**/functions/v1/pult-approvals*',lambda r:r.fulfill(json={'items':[]},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}));target.route('**/data.json',lambda r:r.fulfill(json={}));target.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 wire(context)
 page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(URL+'#campaigns');page.get_by_role('button',name='Войти в Пульт',exact=True).click()
 assert page.get_by_role('button',name='Ручное подключение Google').count()==0
 page.get_by_label('Электронная почта').fill('fictional@example.com');page.get_by_label('Пароль Пульта',exact=True).fill('fictional-password');page.get_by_role('button',name='Войти',exact=True).click();page.locator('#owner-dialog').wait_for(state='hidden');assert counts['password']==1 and counts['verify']>=1
 assert page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}')).refresh_token").startswith('fictional-refresh-token');assert not page.evaluate("JSON.stringify(localStorage).includes('fictional-password')")
 # Reload and a second tab use saved credentials even while forecast metrics are down.
 page.reload();page.get_by_role('button',name='Аккаунт',exact=True).wait_for();assert not page.locator('#owner-dialog').is_visible();assert counts['password']==1
 refresh_before=counts['refresh'];session=page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}'))");session['expires_at']=1;page.evaluate('([k,s])=>localStorage.setItem(k,JSON.stringify(s))',[KEY,session]);page.reload();page.wait_for_function("JSON.parse(localStorage.getItem('pult-upravleniya:owner-session:v1')).expires_at>2000000000");assert counts['refresh']>refresh_before and counts['password']==1
 second=context.new_page();second.goto(URL+'#campaigns');second.get_by_role('button',name='Аккаунт',exact=True).wait_for();assert not second.locator('#owner-dialog').is_visible();second.close()
 # A real browser shutdown/restart retains the login in this isolated test profile.
 context.close()
 context=p.chromium.launch_persistent_context(profile,executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage'],viewport={'width':390,'height':844},service_workers='block');wire(context)
 page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(URL+'#campaigns');page.get_by_role('button',name='Аккаунт',exact=True).wait_for();assert counts['password']==1
 page.get_by_role('button',name='Аккаунт',exact=True).click();page.get_by_role('heading',name='Вход сохранён').wait_for();assert not page.get_by_label('Пароль Пульта',exact=True).is_visible();page.screenshot(path=str(OUT/'remembered-mobile.png'),full_page=True)
 page.get_by_role('button',name='Выйти',exact=True).click();page.get_by_role('button',name='Войти в Пульт',exact=True).wait_for();assert page.evaluate(f"localStorage.getItem('{KEY}')") is None
 # A legacy setup link must lead to Pult sign-in, never Google technical fields.
 page.goto(URL+'#connect=rnp&client=fictional.apps.googleusercontent.com&sheet=fictional');page.get_by_role('heading',name='Войти в Пульт').wait_for();assert not page.locator('#source-dialog').is_visible()
 assert not errors,errors
 print(json.dumps({'persistent_login':True,'cold_browser_restart':True,'renewal_without_password':True,'metrics_outage_keeps_login':True,'counts':counts,'errors':errors}));context.close()
