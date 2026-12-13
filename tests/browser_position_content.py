"""Actual-content parser checks using fictional WB markup; no marketplace requests."""
from pathlib import Path
from playwright.sync_api import sync_playwright
script=(Path(__file__).parents[1]/'ops/campaigns/search-results.js').read_text()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);ctx=b.new_context();page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 ctx.route('**/*',lambda r:r.fulfill(content_type='text/html;charset=utf-8',body='<header><span class="simple-menu__link--address">Москва</span></header><main><h1>брюки</h1><article class="product-card" data-nm-id="11"><a href="/catalog/11/detail.aspx">A</a></article><article class="product-card" data-nm-id="10"><a href="/catalog/10/detail.aspx">B</a></article></main>'))
 page.goto('https://www.wildberries.ru/catalog/0/search.aspx?search=%D0%B1%D1%80%D1%8E%D0%BA%D0%B8');page.evaluate("window.chrome={runtime:{id:'fixture',onMessage:{addListener:fn=>window.reader=fn}}}");page.add_script_tag(content=script)
 def read():return page.evaluate("()=>new Promise(reply=>window.reader({type:'ranan:read-position',query:'брюки',item:10},{id:'fixture'},reply))")
 assert read()['ids']==[11,10];assert read()['region']=='Москва';assert read()['ready']
 page.locator('h1').evaluate("e=>e.textContent='исправленный запрос'");assert not read()['ready']
 page.locator('h1').evaluate("e=>e.textContent='брюки'");page.locator('.simple-menu__link--address').evaluate("e=>e.textContent='Казань'");assert not read()['ready']
 page.locator('.simple-menu__link--address').evaluate("e=>e.textContent='Москва'");page.locator('article').first.evaluate("e=>{e.removeAttribute('data-nm-id');e.querySelector('a').remove()}");assert not read()['ready']
 assert not errors,errors;print({'position_order':True,'wrong_query_blocked':True,'wrong_region_blocked':True,'missing_card_does_not_shift_rank':True,'errors':errors});b.close()
