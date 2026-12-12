"""Offline shell and private-data cache checks in a fresh server Chrome profile."""
import json
import os
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright

URL=os.environ['PULT_TEST_URL']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    context=browser.new_context(viewport={'width':390,'height':844})
    now=datetime.now(timezone.utc)
    item={'id':'00000000-0000-4000-8000-000000000001','content_hash':'a'*64,'revision':1,'status':'pending',
        'created_at':now.isoformat(),'expires_at':(now+timedelta(days=1)).isoformat(),
        'content':{'category':'promotions','title':'PRIVATE_QUEUE_SENTINEL','summary':'Проверка кеша','action':'Пробное действие'}}
    def api(route):
        if route.request.method=='OPTIONS':route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'});return
        route.fulfill(json={'items':[item]},headers={'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'})
    context.route('**/functions/v1/pult-approvals*',api)
    context.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}))
    campaign={'id':1,'name':'PRIVATE_CAMPAIGN_SENTINEL','currency':'RUB','payment':'cpc','status':9,'placements':['search'],'products':[],'bids':[],'capabilities':{},'bidder':{'state':'unknown'}}
    def campaigns(route):
        if route.request.method=='OPTIONS':route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'});return
        route.fulfill(json={'snapshot':{'observed_at':now.isoformat(),'period':{'start':'2026-12-05','end':'2026-12-11'},'items':[campaign]},'commands':[]},headers={'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'})
    context.route('**/functions/v1/pult-campaigns*',campaigns)
    context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(status=200,json={}))
    context.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));")
    page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(URL+'#approvals')
    page.get_by_role('heading',name='PRIVATE_QUEUE_SENTINEL').wait_for()
    page.wait_for_function('navigator.serviceWorker.controller !== null')
    page.get_by_role('button',name='Кампании',exact=True).click();page.get_by_role('button',name='PRIVATE_CAMPAIGN_SENTINEL').wait_for()
    caches=page.evaluate('''async()=>{
      const names=await caches.keys();const urls=[];
      for(const name of names){const cache=await caches.open(name);for(const request of await cache.keys()){
        urls.push(request.url);const response=await cache.match(request);
        if((response.headers.get('content-type')||'').includes('text') && /PRIVATE_(QUEUE|CAMPAIGN)_SENTINEL/.test(await response.text()))throw Error('Private queue cached');
      }}return {names,urls};
    }''')
    assert any('v22' in name for name in caches['names'])
    assert any('approvals.js' in url for url in caches['urls'])
    assert any('campaigns-model.mjs' in url for url in caches['urls'])
    assert not any('pult-approvals' in url or 'pult-campaigns' in url for url in caches['urls'])
    context.set_offline(True)
    page.reload()
    page.get_by_text('Нет интернета. Изменения недоступны.',exact=True).wait_for()
    assert page.locator('.campaign-table').count()==0
    page.get_by_role('button',name='Согласования',exact=False).click()
    page.get_by_text('Нет интернета. Решения недоступны',exact=False).wait_for()
    assert page.locator('.approval-card').count()==0
    assert not page.evaluate("JSON.stringify(localStorage).includes('PRIVATE_QUEUE_SENTINEL')")
    page.get_by_role('button',name='Продажи',exact=True).click()
    assert page.locator('#sales-panel').is_visible()
    page.get_by_role('button',name='Прогноз по заказам',exact=True).click()
    assert page.locator('#overview-panel').is_visible()
    assert not errors,errors
    print(json.dumps({'offline_shell':True,'private_queue_cached':False,'service_worker':22,'private_campaign_cached':False,'errors':errors}))
    context.close();browser.close()
