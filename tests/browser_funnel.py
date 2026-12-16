"""Fictional funnel versus advertising/order scope; never marketplace mutations."""
import json,os
from datetime import datetime,timedelta,timezone
from playwright.sync_api import sync_playwright
now=datetime.now(timezone.utc);stamp=now.isoformat();end=now.astimezone(timezone(timedelta(hours=3))).date();start=end-timedelta(days=1);r={'start':str(start),'end':str(end)}
source=lambda market:{'version':1,'market':market,'status':'ready','timezone':'Europe/Moscow','observed_at':stamp,'source':'fictional funnel','reason':'','period':r,'rows':[{'product_id':'11','date':str(end),'visits':100,'carts':10,'orders':5,'amount':5000},{'product_id':'11','date':str(start),'visits':400,'carts':20,'orders':10,'amount':10000}]}
funnels={m:source(m) for m in ['wb','ozon']}
def orders(market):
 rows=[{'date':day,'article':'pants_50','product_id':'11','price_minor':100000,'quantity':n,'cancelled_quantity':0} for day,n in [(str(end),5),(str(start),10)]]
 s={'market':market,'complete':True,'observed_at':stamp,'as_of':stamp,'period':{**r,'timezone':'Asia/Yekaterinburg'},'source':'fictional orders','price_basis':'seller_price_before_marketplace_subsidy','includes_cancelled':True,'rows':rows,'totals':{'quantity':15,'cancelled_quantity':0,'amount_minor':1500000,'unpriced_quantity':0}}
 s['campaign_orders']={**s,'period':{**r,'timezone':'Europe/Moscow'}};return s
ad=[{'date':str(end),'conversion':'direct','spend':100,'views':10000,'clicks':50,'carts':2,'orders':1,'revenue':1000}]
wb={'observed_at':stamp,'period':r,'items':[{'id':1,'name':'Fictional WB','status':9,'payment':'cpc','currency':'RUB','placements':['recommendations'],'bids':[],'capabilities':{},'products':[{'nm_id':11,'vendor_code':'pants','rows':ad}]}]}
oz={'observed_at':stamp,'period':r,'controls':[],'campaigns':[{'id':'1','title':'Fictional Ozon','state':'CAMPAIGN_STATE_RUNNING','PaymentType':'CPC','advObjectType':'SKU','statistics_available':True,'ad_order_version':2,'products':[{'sku':'11','article':'pants_50'}],'daily':[{'date':str(end),'expense':100,'views':10000,'clicks':50,'toCart':2,'orders':1,'sales':1000}]}],'stocks':{'scope':'campaign_sizes_v3','observed_at':stamp,'by_campaign':{'1':[{'article':'pants','sizes':[{'sku':'11','size':'50','quantity':10}]}]}}}
headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);c=b.new_context(service_workers='block',viewport={'width':1440,'height':1000});errors=[];writes=[]
 c.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}))")
 def api(req):
  if req.request.method=='OPTIONS':req.fulfill(status=204,headers=headers);return
  if req.request.method!='GET':writes.append(req.request.url)
  u=req.request.url;m='ozon' if 'market=ozon' in u else 'wb'
  data={'market':m,'snapshot':orders(m),'funnel':funnels[m]} if 'pult-orders' in u else {'owner':True,'snapshot':wb,'commands':[]} if 'pult-campaigns' in u else {'market':m,'snapshot':oz if m=='ozon' else {'observed_at':stamp,'controls':[]}} if 'pult-markets' in u else {'items':[]}
  req.fulfill(json=data,headers=headers)
 c.route('**/functions/v1/**',api);c.route('**/data.json',lambda req:req.fulfill(json={}));c.route('https://raw.githubusercontent.com/**',lambda req:req.fulfill(json={}))
 page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(os.environ['PULT_TEST_URL']+'#campaigns');page.get_by_role('button',name='Fictional WB',exact=True).click()
 for market,title in [('wb','Fictional WB'),('ozon','Fictional Ozon')]:
  if market=='ozon':page.locator('[data-market=ozon]').click();page.locator('#show-campaigns').click();page.get_by_role('button',name=title,exact=True).click()
  table=page.locator('.campaign-daily-table:visible')
  if market=='ozon':
   assert table.get_by_role('columnheader',name='Переходы в карточку',exact=True).count()==0;assert table.locator('thead th[scope=colgroup]').all_inner_texts()==['Статистика рекламы','Все заказы товара'];continue
  page.wait_for_function("document.querySelector('.campaign-daily-total td:nth-child(14)')?.textContent==='500'")
  t=table.locator('[data-daily-total] td');assert t.nth(13).inner_text()=='500';assert t.nth(14).inner_text()=='30';assert t.nth(15).inner_text()=='6 %';assert t.nth(16).inner_text()=='15';assert t.nth(17).inner_text()=='50 %';assert t.nth(18).inner_text()=='15'
  for width in [1440,390]:
   page.set_viewport_size({'width':width,'height':1000});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');table.locator('[data-daily-total]').scroll_into_view_if_needed();page.screenshot(path='/tmp/funnel-'+market+'-'+str(width)+'.png')
  page.set_viewport_size({'width':1440,'height':1000})
 funnels['ozon']={**funnels['ozon'],'status':'unavailable','rows':[],'reason':'API did not return funnel metrics'};page.evaluate('window.PultOrders.refresh()');page.wait_for_timeout(100);assert page.locator('.ozon-day-content').get_by_role('columnheader',name='Переходы в карточку',exact=True).count()==0
 assert 'API did not return' not in page.locator('.ozon-day-content').inner_text();assert not errors,errors;assert not writes,writes
 print(json.dumps({'same_source_weighted_conversions':True,'advertising_not_used_as_funnel':True,'both_markets':True,'unavailable_not_zero':True,'widths':[1440,390],'errors':errors,'api_writes':writes}));b.close()
