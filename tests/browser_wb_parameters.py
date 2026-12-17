import functools,http.server,threading,json,copy
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1];server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root)));threading.Thread(target=server.serve_forever,daemon=True).start()
day=datetime.now(ZoneInfo('Asia/Yekaterinburg')).date().isoformat();month=day[:7];year=day[:4];observed=datetime.now(ZoneInfo('UTC')).isoformat()
p={'products':[{'product_id':'1','article':'Проверочный товар'}],'costs':[{'product_id':'1','month':year+'-01','value':10000}],'norms':[],'settings':[]}
state={'revision':1,'parameters':p,'history':[{'revision':1,'changed_at':observed}],'comparison':[],'calculation':{'observed_at':observed,'records':[{'date':day,'quantity':2,'returns_quantity':0,'fields':{'revenue-before':100000,'revenue':80000,'commission':20000,'cost':20000,'profit':10000,'net':10000,'operations':0,'margin':10000},'gaps':[]}]}}
writes=[];errors=[]
def route_api(route):
 headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
 if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
 url=route.request.url
 if '/pult-wb-finance' in url:
  if route.request.method=='POST':
   b=route.request.post_data_json;assert b['operation']=='parameters_save';assert b['expected_revision']==state['revision'];writes.append(b);state['revision']+=1;state['parameters']=b['parameters'];state['history'].insert(0,{'revision':state['revision'],'changed_at':observed});answer={'ok':True,'revision':state['revision']}
  else:answer={**state,'version':{'parameters':state['parameters']}}
 elif '/pult-metrics' in url:
  answer={'forecast':{'valueRanges':[{'values':[[v]]} for v in [day,800,100,0,700,1000,200,200]]},'sales':{'records':[]},'month':{'valueRanges':[{'values':[[month+'-01']]},{'values':[[0]]}]}}
 else:answer={'market':'wb','owner':True,'snapshot':None,'commands':[],'items':[]}
 route.fulfill(headers=headers,json=answer)
try:
 with sync_playwright() as playwright:
  browser=playwright.chromium.launch(headless=True,executable_path='/usr/bin/google-chrome');context=browser.new_context(viewport={'width':390,'height':844},service_workers='block');context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}))");context.route('**/functions/v1/**',route_api);context.route('**/data.json',lambda r:r.fulfill(json={}));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}));page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{server.server_port}/#parameters');page.get_by_role('heading',name='Себестоимость по месяцам').wait_for();assert page.locator('#wb-parameters-panel').is_visible();assert '↪' in page.locator('#wb-parameters-panel').inner_text();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),page.evaluate('JSON.stringify([...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1).map(e=>({tag:e.tagName,id:e.id,cls:e.className,width:e.getBoundingClientRect().width})).slice(0,12))');
  page.locator('#wb-parameters-panel').get_by_role('button',name='Изменить',exact=True).click();page.locator('.wb-param-dialog input[type=number]').fill('125.50');page.locator('.wb-param-dialog').get_by_role('button',name='Сохранить',exact=True).click();page.wait_for_function("document.querySelector('#wb-parameters-status').textContent.includes('Версия 2')");assert state['parameters']['costs'][-1]['value']==12550;assert writes[0]['parameters']['costs'][0]['value']==10000
  page.locator('#wb-parameters-panel').get_by_role('button',name='Операционные расходы, ₽ в месяц:',exact=False).click();page.locator('.wb-param-dialog input[type=number]').fill('6000');page.locator('.wb-param-dialog').get_by_role('button',name='Сохранить',exact=True).click();page.wait_for_function("document.querySelector('#wb-parameters-status').textContent.includes('Версия 3')");assert state['parameters']['settings'][-1]['key']=='monthly_operations';assert state['parameters']['settings'][-1]['value']==600000
  page.reload();page.get_by_role('heading',name='Себестоимость по месяцам').wait_for();assert '125,5' in page.locator('#wb-parameters-panel').inner_text();assert '6 000' in page.locator('#wb-parameters-panel').inner_text().replace('\u00a0',' ');page.get_by_text('История изменений',exact=True).click();page.get_by_role('button',name='Версия 3',exact=False).click();page.locator('.wb-param-dialog').get_by_role('button',name='Закрыть').click();
  page.locator('#show-overview').click();page.locator('[data-days="0"]').click();page.wait_for_function("document.querySelector('#source-status').textContent.includes('WB API')");assert 'Предварительная прибыль по продажам' in page.locator('#overview-panel').inner_text();assert not errors,errors;assert len(writes)==2
  page.screenshot(path='/tmp/wb-finance-preview-390.png',full_page=True)
  page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new Event('pult-session'))");page.locator('#show-parameters').click();assert 'Войди в Пульт' in page.locator('#wb-parameters-panel').inner_text();assert '125,5' not in page.locator('#wb-parameters-panel').inner_text();browser.close()
 print(json.dumps({'mobile390':True,'monthly_carry':True,'save_verified':True,'operations_manual_input':True,'reload':True,'history':True,'api_summary':True,'logout_private':True,'fixture_writes':len(writes),'js_errors':errors}))
finally:server.shutdown();server.server_close()
