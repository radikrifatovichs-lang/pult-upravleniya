"""One-time read-only source import preparation. Never writes a spreadsheet."""
import json,sys,uuid
from pathlib import Path
from datetime import date,timedelta,datetime,timezone
sys.path.insert(0,str(Path(__file__).resolve().parent))
from wb_finance import money,STATE,URL

def prepare():
 source=json.loads((STATE/'wb-monthly-cost-source-20261217.json').read_text());values=source['values'];header=values[2]
 raw=json.loads((STATE/'wb-parameters-source-20261217.json').read_text());tech=raw['valueRanges'][0]['values'];lookup={r[0]:r for r in tech if r}
 params={'products':[],'costs':[],'norms':[],'settings':[]};unknown=[]
 for rowno,row in enumerate(values[3:],4):
  if len(row)<4 or not isinstance(row[2],(int,float)):continue
  sku=str(int(row[2]));name=str(row[3]);params['products'].append({'product_id':sku,'article':name})
  for col,h in enumerate(header):
   if col<16 or not isinstance(h,(int,float)):continue
   d=date(1899,12,30)+timedelta(days=int(h));value=row[col] if col<len(row) else None
   if value=='' or value is None:continue
   if not isinstance(value,(int,float)) or value<0:unknown.append({'product_id':sku,'month':str(d)[:7],'reason':'invalid_source_cost'});continue
   params['costs'].append({'product_id':sku,'month':str(d)[:7],'value':money(value),'source':{'book':source['source_book'],'tab':'Себестоимость','row':rowno,'column':col+1,'observed_at':source['retrieved_at']}})
  n=lookup.get(name)
  for key,col,scale in [('commission',7,.01),('logistics',10,None),('acquiring',12,None)]:
   v=n[col] if n and col<len(n) else None
   if not isinstance(v,(int,float)) or v<0:unknown.append({'product_id':sku,'key':key,'reason':'unknown_norm'});continue
   # Do not invent historical dates for current rolling norms.
   params['norms'].append({'product_id':sku,'key':key,'value':v*scale if scale else money(v),'effective_from':'2026-12-17','source':{'book':source['source_book'],'tab':'ЮнитТехничкаРНП','observed_at':source['retrieved_at'],'basis':'Текущий норматив; не фактическое начисление'}})
 taxes=raw['tax']['values'][0]
 for key,value in [('vat',taxes[0]),('usn',taxes[1])]:params['settings'].append({'key':key,'value':value,'effective_from':'2026-12-17','source':{'book':'1oYBB3GmL9a1DLbWwCxrpM-RAprFU2O5t_QcFTviEFpA','tab':'Вводные','range':'B10:D10'}})
 # Daily storage is the same preliminary daily amount used by the existing RNP.
 grid=raw['valueRanges'][3].get('values',[])
 storage=grid[5][1] if len(grid)>5 and len(grid[5])>1 else None # F:BR, G121
 if isinstance(storage,(int,float)) and storage>=0:params['settings'].append({'key':'daily_storage','value':money(storage),'effective_from':'2026-12-17','source':{'book':source['source_book'],'tab':'Дневной (РНП)','range':'G121','basis':'Норматив в день; не фактическое начисление'}})
 from collect import publish
 from wb_sales import monthly_overhead
 basis=publish({'operation':'wb_sales_basis'},URL.replace('pult-wb-finance','pult-markets'))
 daily=monthly_overhead(basis,date(2026,12,17))
 if daily is not None:params['settings'].append({'key':'monthly_operations','value':money(daily*31),'effective_from':'2026-12-01','source':{'tab':'P&L26','basis':'Операционные расходы за декабрь; распределение по календарным дням'}})
 return {'operation':'parameters_save','request_id':str(uuid.UUID('fe656e40-e7ce-4f22-8f94-c69f99260479')),'expected_revision':0,'parameters':params,'unknown':unknown}
if __name__=='__main__':
 from collect import save,publish
 data=prepare();save(STATE/'wb-parameters-initial-import.json',data)
 if '--apply' in sys.argv:
  state=publish({'operation':'state'},URL)
  if state['revision']!=0:raise ValueError('already_imported_do_not_overwrite')
  result=publish({k:v for k,v in data.items() if k!='unknown'},URL);assert result.get('ok');print(json.dumps(result))
 else:print(json.dumps({'products':len(data['parameters']['products']),'costs':len(data['parameters']['costs']),'norms':len(data['parameters']['norms']),'unknown':len(data['unknown'])}))
