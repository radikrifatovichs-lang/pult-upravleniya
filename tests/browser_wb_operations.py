import functools,http.server,threading,json
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1];server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root)));threading.Thread(target=server.serve_forever,daemon=True).start()
now=datetime.now(ZoneInfo('UTC')).isoformat();day=datetime.now(ZoneInfo('Asia/Yekaterinburg')).date().isoformat();month=day[:7]
def operation(i,**kw):return {'id':'00000000-0000-0000-0000-'+str(i).zfill(12),'payment_date':'2026-01-10','pnl_month':'2026-01','article':'(-) Аренда','kind':'expense','accounting':'pnl','amount_rub':'100',**kw}
state={'revision':1,'active':True,'import_year':2026,'updated_at':now,'operations':[operation(1),operation(2,accounting='dds',article='(-) Поставщик',amount_rub='200'),operation(3,amount_rub='-20')],'history':[{'revision':1,'changed_at':now}],'source_audit':{'observed_at':now,'monthly':[{'month':'2026-01','pnl_minor':8000}]}}
receipts={};versions={1:list(state['operations'])};writes=[];errors=[];lose_response=True
headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
def api(route):
 global lose_response
 if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
 url=route.request.url
 if '/pult-wb-operations' in url:
  if route.request.method=='POST':
   b=route.request.post_data_json;assert b['operation']=='save';assert b['expected_revision']==state['revision'];writes.append(b);state['revision']+=1;state['operations']=b['operations'];versions[state['revision']]=list(b['operations']);state['history'].insert(0,{'revision':state['revision'],'changed_at':now});receipts[b['request_id']]={'request_id':b['request_id'],'revision':state['revision']}
   if lose_response:lose_response=False;route.abort('failed');return
   answer={'ok':True,'revision':state['revision']}
  else:
   from urllib.parse import urlparse,parse_qs
   q=parse_qs(urlparse(url).query);rid=q.get('request_id',[''])[0];rev=int(q.get('revision',['1'])[0]);answer={**state,'receipt':receipts.get(rid),'version':{'revision':rev,'operations':versions.get(rev,[])}}
 elif '/pult-wb-finance' in url:answer={'revision':1,'parameters':{'products':[],'costs':[],'norms':[],'settings':[]},'history':[],'comparison':[],'operations_ledger':{'active':True}}
 elif '/pult-metrics' in url:answer={'forecast':{'valueRanges':[{'values':[[x]]} for x in [day,100,10,0,90,110,10,20]]},'sales':{'records':[]},'month':{'valueRanges':[{'values':[[month+'-01']]},{'values':[[0]]}]}}
 else:answer={'owner':True,'market':'wb','snapshot':None,'commands':[],'items':[]}
 route.fulfill(headers=headers,json=answer)
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,executable_path='/usr/bin/google-chrome');context=browser.new_context(viewport={'width':390,'height':844},service_workers='block');context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}))");context.route('**/functions/v1/**',api);context.route('**/data.json',lambda r:r.fulfill(json={}));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}));page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{server.server_port}/#parameters');page.get_by_role('button',name='Операции WB · ПНЛ и ДДС',exact=True).click();page.locator('.wb-operations-dialog').get_by_text('Операций: 3',exact=False).wait_for();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert page.locator('.wb-operations-totals dd').evaluate_all('(items)=>items.every(e=>e.getBoundingClientRect().right<=innerWidth && e.getBoundingClientRect().left>=0)');page.locator('.wb-operations-dialog').get_by_role('button',name='Только ДДС',exact=True).click();assert 'Операций: 1' in page.locator('.wb-operations-dialog').inner_text();page.locator('.wb-operations-dialog').get_by_role('button',name='ПНЛ',exact=True).click();assert 'Операций: 2' in page.locator('.wb-operations-dialog').inner_text();
  page.locator('.wb-operations-dialog').get_by_role('button',name='Добавить операцию',exact=True).click();box=page.locator('.wb-operation-edit');box.locator('[name=payment_date]').fill('2026-02-10');box.locator('[name=pnl_month]').fill('2026-01');box.locator('[name=article]').fill('(-) Софт');box.locator('[name=amount_rub]').fill('25');box.get_by_role('button',name='Сохранить операцию',exact=True).click();box.get_by_text('Исход сохранения',exact=False).wait_for();assert len(writes)==1;assert page.evaluate("localStorage.getItem('pult:wb-operations:pending:v1')!==null");box.get_by_role('button',name='Отмена',exact=True).click();
  page.reload();page.get_by_role('button',name='Операции WB · ПНЛ и ДДС',exact=True).click();page.wait_for_function("document.querySelector('#wb-operations-status').textContent.includes('Версия 2')");page.wait_for_function("localStorage.getItem('pult:wb-operations:pending:v1')===null");assert len(writes)==1;assert len(state['operations'])==4;page.locator('.wb-operations-dialog').get_by_role('button',name='ПНЛ',exact=True).click();assert 'Операций: 3' in page.locator('.wb-operations-dialog').inner_text();page.locator('.wb-operations-dialog').get_by_text('История операций',exact=True).click();page.locator('.wb-operations-dialog').get_by_role('button',name='Версия 1',exact=False).click();assert '100' in page.locator('.wb-operation-edit').inner_text();page.locator('.wb-operation-edit').get_by_role('button',name='Закрыть историю').click();
  page.screenshot(path='/tmp/wb-operations-fixture-390.png');assert not errors,errors;page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new Event('pult-session'))");assert page.locator('.wb-operations-dialog').count()==0;browser.close()
 print(json.dumps({'mobile390':True,'filters_pnl_dds':True,'unknown_outcome_no_repeat':True,'reload_receipt_check':True,'history':True,'logout_closes_private_data':True,'fixture_writes':len(writes),'js_errors':errors}))
finally:server.shutdown();server.server_close()
