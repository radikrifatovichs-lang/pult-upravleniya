"""Run with the existing server Playwright environment; fictional data only."""
import copy
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright

URL=os.environ.get('PULT_TEST_URL','http://127.0.0.1:8765/')
OUT=Path(os.environ.get('PULT_TEST_OUTPUT','/tmp/pult-approvals-review'))
OUT.mkdir(parents=True,exist_ok=True)
NOW=datetime.now(timezone.utc)
def item(number,category,title,action):
    return {'id':f'00000000-0000-4000-8000-{number:012d}','revision':1,'content_hash':str(number)*64,
      'status':'pending','created_at':NOW.isoformat(),'expires_at':(NOW+timedelta(days=1)).isoformat(),
      'content':{'category':category,'title':title,'summary':'Пробные данные для проверки интерфейса.',
        'action':action,'details':[{'label':'Маркетплейс','value':'Пробный кабинет'},
          {'label':'Прибыль на штуку','value':'340 ₽ → 280 ₽'}]},'comment':'','result':''}
FIXTURES=[item(1,'promotions','Участие в акции · пробный товар',
    'Изменить цену продавца для пробного товара в акции. Все размеры и значения указаны ниже.'),
    item(2,'fines','Обращение по штрафу · пример',
    'Создать новое отдельное обращение в поддержку WB и отправить следующий текст:\n\nПросим проверить основание начисления штрафа по пробному отчёту. Сумма не соответствует акту сверки. Просим предоставить расчёт и подтверждающие документы.'),
    item(3,'other','Проверка остальных согласований','Подготовить пробный отчёт по согласованному списку.')]
FIXTURES[0]['content']['table']={'columns':['Размер','Сейчас','Предлагаю','Прибыль','Маржа'],
    'rows':[['44','1 490 ₽','1 390 ₽','280 ₽','20,1%'],['46','1 490 ₽','1 390 ₽','280 ₽','20,1%'],['48','1 590 ₽','1 490 ₽','300 ₽','20,1%']]}

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,
        args=['--no-sandbox','--disable-dev-shm-usage'])
    context=browser.new_context(viewport={'width':1280,'height':1000},service_workers='block')
    rows=copy.deepcopy(FIXTURES)
    decisions=[]
    conflict=[False]
    errors=[]
    def api(route):
        if route.request.method=='OPTIONS':
            route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'});return
        if route.request.method=='GET':
            route.fulfill(json={'items':rows,'history_limit':200},headers={'Access-Control-Allow-Origin':'*'});return
        body=route.request.post_data_json
        if conflict[0]:
            conflict[0]=False
            row=next(r for r in rows if r['id']==body['id']);row['status']='superseded'
            route.fulfill(status=409,json={'error':'state_conflict'},headers={'Access-Control-Allow-Origin':'*'});return
        row=next(r for r in rows if r['id']==body['id'])
        assert row['status']=='pending'
        row.update(status={'approve':'approved','reject':'rejected','revise':'changes_requested'}[body['decision']],
            comment=body.get('comment',''),decision=body['decision'])
        decisions.append(body)
        route.fulfill(json={'item':row},headers={'Access-Control-Allow-Origin':'*'})
    context.route('**/functions/v1/pult-approvals*',api)
    context.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}))
    context.route('**/data.json',lambda r:r.fulfill(status=200,json={}))
    context.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(status=200,json={}))
    context.add_init_script("""localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}));""")
    page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(URL)
    page.get_by_role('button',name='Согласования',exact=False).click()
    page.get_by_role('heading',name='Участие в акции · пробный товар').wait_for()
    page.screenshot(path=str(OUT/'desktop.png'),full_page=True)
    page.set_viewport_size({'width':390,'height':844})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=str(OUT/'mobile.png'),full_page=True)
    page.get_by_role('button',name='Делай',exact=True).click()
    page.get_by_text('Согласовано',exact=True).wait_for()
    assert len(decisions)==1
    page.reload();page.get_by_role('button',name='Согласования',exact=False).click()
    page.get_by_text('Согласовано',exact=True).wait_for()
    page.get_by_role('button',name='Штрафы',exact=False).click()
    page.get_by_role('button',name='Свой вариант',exact=True).click()
    page.get_by_role('button',name='Передать вариант',exact=True).click()
    assert len(decisions)==1
    page.get_by_label('Твои указания').fill('Сначала запросить акт сверки, обращение пока не отправлять.')
    page.get_by_role('button',name='Передать вариант',exact=True).click()
    page.get_by_text('На доработке',exact=True).wait_for();assert len(decisions)==2
    page.get_by_role('button',name='Прочее',exact=False).click()
    page.get_by_role('button',name='Не делай',exact=True).click()
    page.get_by_role('button',name='История',exact=True).click()
    page.get_by_text('Отклонено',exact=True).wait_for();assert len(decisions)==3
    # New request, network disappears: never send a queued decision on reconnection.
    rows.append(item(4,'other','Проверка без сети','Ничего не отправлять автоматически.'))
    page.get_by_role('button',name='Текущие',exact=True).click()
    page.get_by_role('button',name='Обновить',exact=True).click()
    page.get_by_role('heading',name='Проверка без сети').wait_for()
    context.set_offline(True)
    page.wait_for_function("!navigator.onLine")
    assert page.get_by_role('button',name='Делай',exact=True).is_disabled()
    context.set_offline(False)
    page.get_by_role('button',name='Делай',exact=True).wait_for(state='visible')
    page.wait_for_function("!document.querySelector('[data-decision=approve]').disabled")
    conflict[0]=True
    page.get_by_role('button',name='Делай',exact=True).click()
    page.get_by_text('Карточка изменилась',exact=False).wait_for()
    assert len(decisions)==3
    # Hostile strings render as text, never HTML.
    rows.append(item(5,'other','<img src=x onerror=alert(1)>','<script>window.pwned=1</script>'))
    page.get_by_role('button',name='Обновить',exact=True).click()
    page.get_by_role('heading',name='<img src=x onerror=alert(1)>').wait_for()
    assert page.evaluate('window.pwned') is None
    assert page.locator('#approvals-panel img').count()==0
    # Logout in another tab clears sensitive in-memory cards and blocks answers.
    page.evaluate("localStorage.removeItem('pult-upravleniya:owner-session:v1');window.dispatchEvent(new StorageEvent('storage',{key:'pult-upravleniya:owner-session:v1'}))")
    page.get_by_text('Для просмотра согласований войди через кнопку в шапке сайта.',exact=True).wait_for()
    assert page.get_by_role('button',name='Войти в Пульт',exact=True).count()==1
    assert page.locator('#approvals-panel').get_by_role('button',name='Войти в Пульт',exact=True).count()==0
    assert page.locator('.approval-card').count()==0
    page.screenshot(path=str(OUT/'single-sign-in-mobile.png'),full_page=True)
    page.set_viewport_size({'width':1280,'height':1000})
    page.screenshot(path=str(OUT/'single-sign-in-desktop.png'),full_page=True)
    page.get_by_role('button',name='Войти в Пульт',exact=True).click()
    assert page.locator('#owner-dialog').is_visible()
    assert not errors,errors
    print(json.dumps({'passed':True,'decisions':len(decisions),'page_errors':errors,'screenshots':str(OUT)}))
    context.close();browser.close()
