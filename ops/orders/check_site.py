"""Actual private order snapshots, fictional browser session, read-only rendering."""
import os,json
from pathlib import Path
from datetime import datetime,timedelta,timezone
from playwright.sync_api import sync_playwright
root=Path('/var/lib/hermes/.hermes/state/pult-orders');url=os.environ['PULT_TEST_URL'];out=Path(os.environ.get('PULT_TEST_OUTPUT','/var/lib/hermes/.hermes/state/pult-orders/browser'));out.mkdir(parents=True,exist_ok=True)
reports={m:json.loads((root/(m+'-latest.json')).read_text()) for m in ['wb','ozon']};today=datetime.now(timezone(timedelta(hours=5))).date();headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);c=b.new_context(service_workers='block',viewport={'width':1440,'height':1000});errors=[];checked=[]
 c.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));")
 def orders(r):
  market='ozon' if 'market=ozon' in r.request.url else 'wb';r.fulfill(json={'market':market,'snapshot':reports[market],'last_error':None},headers=headers)
 c.route('**/functions/v1/pult-orders*',orders);c.route('**/functions/v1/pult-campaigns*',lambda r:r.fulfill(json={'owner':True,'snapshot':{'observed_at':datetime.now(timezone.utc).isoformat(),'period':{'start':str(today),'end':str(today)},'items':[]},'commands':[]},headers=headers));c.route('**/functions/v1/pult-markets*',lambda r:r.fulfill(json={'market':'ozon','snapshot':{'observed_at':datetime.now(timezone.utc).isoformat(),'controls':[],'campaigns':[]}},headers=headers));c.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers=headers));c.route('**/functions/v1/pult-approvals*',lambda r:r.fulfill(json={'items':[]},headers=headers));c.route('**/data.json',lambda r:r.fulfill(json={}));c.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(url+'#overview')
 for market in ['wb','ozon']:
  page.locator('[data-market="'+market+'"]').click()
  for period in ['today','1','7','30']:
   selector=f'[data-days="{0 if period=="today" else period}"]' if market=='wb' else f'[data-ozon-period="{period}"]';page.locator(selector).click();root_selector='#wb-orders-summary' if market=='wb' else '#ozon-metrics';card=page.locator(root_selector).get_by_role('button',name='Заказано на сумму',exact=False);card.wait_for();card.click();dialog=page.locator('#order-detail-dialog');dialog.wait_for(state='visible')
   end=today if period=='today' else today-timedelta(days=1);start=end if period=='today' else end-timedelta(days=int(period)-1);rows=[r for r in reports[market]['rows'] if str(start)<=r['date']<=str(end)];qty=sum(r['quantity'] for r in rows);amount=None if any(r['price_minor'] is None for r in rows) else sum(r['price_minor']*r['quantity'] for r in rows)
   assert dialog.locator('tfoot td').nth(1).inner_text()==str(qty)
   expected='—' if amount is None else page.evaluate("v=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(v/100)",amount)
   assert dialog.locator('tfoot td').nth(3).inner_text()==expected
   checked.append({'market':market,'period':period,'quantity':qty,'amount_minor':amount})
   if period=='today':
    page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path=str(out/(market+'-today-mobile.png')),full_page=True);page.set_viewport_size({'width':1440,'height':1000})
   dialog.get_by_role('button',name='Закрыть',exact=True).first.click();dialog.wait_for(state='hidden')
 assert not errors,errors;print(json.dumps({'real_snapshots_checked':checked,'errors':errors,'advertising_mutations':0},ensure_ascii=False));b.close()
