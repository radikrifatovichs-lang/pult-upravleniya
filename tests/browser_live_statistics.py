"""Render an externally supplied private snapshot; never store real data in the repo."""
import os,json
from pathlib import Path
from datetime import date,timedelta
from playwright.sync_api import sync_playwright
snapshot=json.loads(Path(os.environ['PULT_ACTUAL_SNAPSHOT']).read_text());url=os.environ['PULT_TEST_URL'];headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);context=b.new_context(service_workers='block',viewport={'width':1440,'height':960});errors=[]
 context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}))")
 context.route('**/functions/v1/pult-markets*',lambda r:r.fulfill(json={'market':'ozon','snapshot':snapshot},headers=headers));context.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers=headers));context.route('**/functions/v1/pult-campaigns*',lambda r:r.fulfill(json={'owner':True},headers=headers));context.route('**/functions/v1/pult-approvals*',lambda r:r.fulfill(json={'items':[]},headers=headers));context.route('**/data.json',lambda r:r.fulfill(json={}));context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(url+'#ozon/campaigns');page.locator('.ozon-campaign-table').wait_for();checked=0
 for period in [1,7,30]:
  page.locator(f'[data-ozon-period="{period}"]').click();end=snapshot['period']['end'];start=(date.fromisoformat(end)-timedelta(days=period-1)).isoformat()
  assert page.locator('#ozon-period-label').inner_text()==start+' — '+end+' · Москва'
  for c in snapshot['campaigns']:
   if c['state']!='CAMPAIGN_STATE_RUNNING' or not c['statistics_available']:continue
   tr=page.locator('.ozon-campaign-table tbody tr').filter(has=page.get_by_text('ID '+c['id'],exact=True));cells=tr.locator('td');assert cells.count()==8
   rows=[r for r in c['daily'] if start<=r['date']<=end]
   for field,col in [('expense',1),('clicks',2),('toCart',3),('orders',4)]:
    values=[r[field] for r in rows];expected=sum(values) if values and all(isinstance(x,(int,float)) for x in values) else None
    actual=cells.nth(col).locator('strong').first.inner_text()
    if expected is None:assert actual=='—'
    else:
     formatted=page.evaluate("x=>new Intl.NumberFormat('ru-RU', x.money?{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2}:{maximumFractionDigits:2}).format(x.value)",{'value':expected,'money':field=='expense'})
     assert actual==formatted,(field,period);checked+=1
  if period==1:
   heights=page.locator('.ozon-campaign-table tbody tr').evaluate_all('(rows)=>rows.map(r=>r.getBoundingClientRect().height)');assert max(heights)<200,heights
 for c in snapshot['campaigns']:
  if c.get('activity',{}).get('reason')!='no_promoted_products':continue
  assert page.locator('.ozon-campaign-table').get_by_text(c['title'],exact=True).count()==0
  page.locator('[data-ozon-list=other]').click();page.locator('.ozon-campaign-table').get_by_text(c['title'],exact=True).wait_for();page.get_by_text('Неактивна — нет товаров в продвижении',exact=True).wait_for();page.locator('[data-ozon-list=active]').click()
 page.get_by_text('Самопроверка: пройдена',exact=False).wait_for();page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert not errors,errors
 print(json.dumps({'private_real_api_snapshot':True,'metric_cells_checked':checked,'periods':[1,7,30],'compact_rows':True,'selfcheck_visible':True,'mobile_no_overflow':True,'errors':errors}));b.close()
