"""Read-only rendering of private externally supplied WB snapshot; all APIs intercepted."""
import os,json
from pathlib import Path
from playwright.sync_api import sync_playwright
s=json.loads(Path(os.environ['PULT_ACTUAL_SNAPSHOT']).read_text());headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}
c=next(c for c in s['items'] if c['status']==9 and c['capabilities']['clusterBid'] and any(q['daily'] for p in c['products'] if p.get('clusters') for q in p['clusters']['rows'] if q['state']=='active'))
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);ctx=b.new_context(viewport={'width':1440,'height':1050},service_workers='block');errors=[]
 ctx.add_init_script("localStorage.setItem('pult-upravleniya:owner-session:v1',JSON.stringify({access_token:'fictional',refresh_token:'fictional',expires_at:4102444800}))")
 def api(r):
  assert r.request.method=='GET','A real-data rendering check cannot change advertising'
  r.fulfill(json={'snapshot':s,'commands':[]},headers=headers)
 ctx.route('**/functions/v1/pult-campaigns*',api)
 ctx.route('**/functions/v1/pult-markets*',lambda r:r.fulfill(json={'market':'wb','snapshot':{'controls':[]}},headers=headers));ctx.route('**/functions/v1/pult-metrics*',lambda r:r.fulfill(status=503,json={},headers=headers));ctx.route('**/functions/v1/pult-approvals*',lambda r:r.fulfill(json={'items':[]},headers=headers));ctx.route('**/data.json',lambda r:r.fulfill(json={}));ctx.route('https://raw.githubusercontent.com/**',lambda r:r.fulfill(json={}))
 page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(os.environ['PULT_TEST_URL']+'#campaigns');page.get_by_label('Поиск',exact=True).fill(str(c['id']));page.get_by_role('button',name='Фразы',exact=True).click();d=page.locator('.cluster-dialog');d.wait_for(state='visible');d.get_by_role('button',name='Все ·',exact=False).click();checked=0
 for tr in d.locator('tbody tr').all():
  cells=tr.locator('td');query=cells.first.locator('strong').inner_text();nm=int(d.get_by_label('Товар фраз').input_value());product=next(p for p in c['products'] if p['nm_id']==nm);q=next(q for q in product['clusters']['rows'] if q['query']==query)
  period=page.locator('#campaigns-start').input_value(),page.locator('#campaigns-end').input_value();rows=[r for r in q['daily'] if period[0]<=r['date']<=period[1]]
  for key,col in [('views',1),('spend',2),('clicks',3),('carts',4),('orders',5)]:
   values=[r[key] for r in rows];v=sum(values) if values and all(isinstance(x,(int,float)) for x in values) else None;expected='—' if v is None else page.evaluate("v=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(v)",v)+(' ₽' if key=='spend' else '')
   assert cells.nth(col).locator('strong').inner_text()==expected,(query,key);checked+=1
  assert cells.nth(6).inner_text()=='—'
 page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert not errors,errors
 print(json.dumps({'real_snapshot':True,'metric_cells_checked':checked,'no_writes':True,'mobile':True,'errors':errors}));b.close()
