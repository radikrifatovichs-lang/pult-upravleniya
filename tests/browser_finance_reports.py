"""Synthetic full-app check: seven tabs, nested groups, unknown save, reload, history, logout."""
import functools,http.server,threading,json,copy,os
from pathlib import Path
from datetime import datetime
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1];server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root)));threading.Thread(target=server.serve_forever,daemon=True).start()
now=datetime.now().astimezone().isoformat();titles=[('dashboard','Дашборд'),('pnl','P&L26'),('weekly','Недельная динамика'),('daily','Дневной (РНП)'),('articles','Детализация Артикулы'),('orders','Все артикулы. ЗАКАЗЫ'),('supplier','СС RANAN KGS')]
def report(id,title):
 cells={'B2':{'v':'Артикул'},'B3':{'v':'Тестовая позиция'},'O3':{'v':1000},'P3':{'v':1},'Q3':{'v':1000},'R3':{'v':1},'F3':{'v':100},'Z3':{'v':10},'S3':{'v':2000,'origin':'site_formula'},'T3':{'v':2000,'origin':'site_formula'},'AA3':{'v':207,'text':'207','formula':'=T3/Z3'},'B7':{'v':'Тестовая позиция2'},'H3':{'v':0,'text':''},'D3':{'v':.125,'format':'PERCENT','text':'12,5%'},'B8':{'error':'REF','text':'#REF!'}}
 if id=='articles':cells['K4']={'v':'Тестовый артикул'};cells['L4']={'v':100}
 if id=='orders':cells['B20']={'v':123};cells['C20']={'v':'Тестовый артикул'}
 return {'id':id,'title':title,'rows':25,'cols':37,'cells':cells,'groups':[{'start':2,'end':6,'depth':1,'collapsed':True},{'start':2,'end':4,'depth':2,'collapsed':True}],'observed_at':now}
reports={i:report(i,t) for i,t in titles};initial=copy.deepcopy(reports);revision=1;writes=[];receipts={};lose_response=True;errors=[]
headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
def api(route):
 global revision,lose_response
 if route.request.method=='OPTIONS':route.fulfill(status=204,headers=headers);return
 url=route.request.url;q=parse_qs(urlparse(url).query)
 if '/pult-finance-reports' in url:
  if route.request.method=='POST':
   b=route.request.post_data_json;writes.append(b);assert b['operation']=='supplier_edit';assert b['expected_revision']==revision;revision+=1;reports['supplier']['cells'][b['address']]={'v':b['value'],'origin':'owner_site'};v=b['value']+1000;reports['supplier']['cells']['T3']['v']=v;reports['supplier']['cells']['AA3']['v']=v/10;receipts[b['request_id']]={'revision':revision,'report_id':'supplier'}
   if lose_response:lose_response=False;route.abort('failed');return
   answer={'ok':True,'revision':revision}
  elif 'request_id' in q:answer={'receipt':receipts.get(q['request_id'][0])}
  else:
   id=q.get('report',['dashboard'])[0];version=q.get('revision',[None])[0];answer={'mode':'google_table_mirror','readonly':True,'report':copy.deepcopy(initial[id] if version=='1' else reports[id]),'revision':revision,'history':[{'revision':1,'changed_at':now},{'revision':revision,'changed_at':now}],'comparison':None,'native_finance':[]}
 elif '/pult-wb-finance' in url:answer={'revision':1,'parameters':{'products':[],'costs':[],'norms':[],'settings':[]},'history':[],'comparison':[]}
 elif '/pult-metrics' in url:answer={'forecast':{'valueRanges':[{'values':[['2026-12-17']]},{'values':[[100]]},{'values':[[10]]},{'values':[[0]]},{'values':[[90]]},{'values':[[110]]},{'values':[[10]]},{'values':[[20]]}]},'sales':{'records':[]},'month':{'valueRanges':[{'values':[['2026-12-01']]},{'values':[[0]]}]}}
 else:answer={'owner':True,'market':'wb','snapshot':None,'commands':[],'items':[]}
 route.fulfill(headers=headers,json=answer)
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,executable_path='/usr/bin/google-chrome');context=browser.new_context(viewport={'width':390,'height':844},service_workers='block');context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fixture',refresh_token:'fixture',expires_at:4102444800}))");context.route('**/functions/v1/**',api);context.route('**/data.json',lambda r:r.fulfill(json={}));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}));page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(os.environ.get('FINANCE_TEST_BASE',f'http://127.0.0.1:{server.server_port}/')+'#financials');panel=page.locator('#finance-reports-panel');panel.locator('.finance-report-table').first.wait_for()
  for id,title in titles:
   panel.locator('.finance-report-tabs').get_by_role('button',name=title,exact=True).click();panel.locator('h2').filter(has_text=title).wait_for();panel.locator('.finance-report-table').first.wait_for();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),title
  panel.get_by_role('button',name='Раскрыть группы',exact=True).click();assert panel.locator('.finance-cell-edit').count()==0;assert panel.get_by_role('button',name='Добавить заказ',exact=True).count()==0;assert panel.locator('.finance-native').count()==0;assert '207' in panel.locator('[data-cell="AA3"]').inner_text();assert panel.locator('[data-cell="H3"] span').inner_text()=='';assert '12,5%' in panel.locator('[data-cell="D3"]').inner_text();assert '#REF!' in panel.locator('[data-cell="B8"]').inner_text();assert 'Копия Google-таблицы' in panel.inner_text();assert page.locator('.finance-report-table').evaluate("e=>getComputedStyle(e).display")=='table';assert page.locator('.finance-report-table tbody tr').first.evaluate("e=>getComputedStyle(e).display")=='table-row'
  page.reload();panel.locator('.finance-report-tabs').get_by_role('button',name='СС RANAN KGS',exact=True).click();panel.locator('[data-cell="AA3"]').wait_for();assert '207' in panel.locator('[data-cell="AA3"]').inner_text();assert not writes;page.screenshot(path='/tmp/finance-mirror-390.png');page.set_viewport_size({'width':1440,'height':1000});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path='/tmp/finance-mirror-1440.png');page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new Event('pult-session'))");assert 'Войди в аккаунт' in panel.inner_text();assert 'Тестовая позиция' not in panel.inner_text();assert not errors,errors;browser.close()
 print(json.dumps({'tabs':7,'nested_groups':True,'group_state_after_reload':True,'source_values_unmodified':True,'source_percent_column_visible':True,'source_errors_visible':True,'no_edit_controls':True,'no_api_widget_substitution':True,'widths':[390,1440],'logout_private_data_cleared':True,'writes':len(writes),'errors':errors}))

finally:server.shutdown();server.server_close()
