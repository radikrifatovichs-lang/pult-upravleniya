"""First password setup, fictional sessions only; no real mail/password changes."""
import json,os
from playwright.sync_api import sync_playwright
URL=os.environ['PULT_TEST_URL'];KEY='pult-upravleniya:owner-session:v1'
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 context=browser.new_context(service_workers='block',viewport={'width':390,'height':844});changes=[];mails=[];errors=[];allowed=[True]
 headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}
 def auth(route):
  if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
  if '/recover?' in route.request.url:
   mails.append(route.request.post_data_json);assert route.request.post_data_json=={'email':'fictional@example.com'};route.fulfill(json={},headers=headers)
  elif route.request.method=='PUT':
   changes.append(route.request.post_data_json);assert route.request.headers['authorization']=='Bearer fictional-recovery';route.fulfill(json={'id':'fictional'},headers=headers)
  else:route.fulfill(status=400,json={},headers=headers)
 def campaign(route):
  if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
  if 'session=1' in route.request.url:route.fulfill(status=200 if allowed[0] else 403,json={'owner':allowed[0]},headers=headers);return
  route.fulfill(json={'snapshot':{'items':[]},'commands':[]},headers=headers)
 context.route('**/auth/v1/**',auth);context.route('**/functions/v1/pult-campaigns*',campaign)
 context.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers=headers));context.route('**/functions/v1/pult-approvals*',lambda r:r.fulfill(json={'items':[]},headers=headers));context.route('**/data.json',lambda r:r.fulfill(json={}));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(URL);page.locator('#open-source').click();page.get_by_label('Электронная почта').fill('fictional@example.com');page.locator('#owner-recover').click();page.get_by_text('Если адрес подключён',exact=False).wait_for();assert len(mails)==1 and changes==[]
 callback='#access_token=fictional-recovery&refresh_token=fictional-refresh&type=recovery&expires_in=3600'
 # Same-tab callback while the sign-in dialog is already open.
 page.evaluate('(hash)=>location.hash=hash',callback);page.locator('#owner-recovery-form [type=submit]:enabled').wait_for();assert 'access_token' not in page.url;assert page.evaluate(f"localStorage.getItem('{KEY}')") is None
 page.get_by_label('Новый пароль',exact=True).fill('fictional-password');page.get_by_label('Повтори пароль').fill('wrong-password');page.get_by_role('button',name='Сохранить и войти').click();page.get_by_text('Пароли не совпадают.',exact=True).wait_for();assert changes==[]
 page.get_by_label('Повтори пароль').fill('fictional-password');page.get_by_role('button',name='Сохранить и войти').click();page.locator('#owner-recovery-dialog').wait_for(state='hidden');page.get_by_role('button',name='Аккаунт',exact=True).wait_for();assert len(changes)==1
 assert not page.evaluate("JSON.stringify(localStorage).includes('fictional-password')");assert page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}')).access_token")=='fictional-recovery'
 page.evaluate('localStorage.clear()');allowed[0]=False;page.goto(URL+callback);page.get_by_text('Ссылка недействительна',exact=False).wait_for();assert page.locator('#owner-recovery-form [type=submit]').is_disabled();assert len(changes)==1 and page.evaluate(f"localStorage.getItem('{KEY}')") is None
 page.goto(URL+'#error_code=otp_expired&error=access_denied');page.get_by_text('Ссылка недействительна',exact=False).wait_for();assert not page.url.endswith('access_denied');assert not errors,errors
 print(json.dumps({'recovery_email':True,'url_credentials_removed':True,'password_confirmation':True,'verified_owner_only':True,'session_saved_after_password':True,'expired_link':True,'errors':errors}));browser.close()
