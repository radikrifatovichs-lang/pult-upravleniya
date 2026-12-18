"""Read only the seven owner-approved tabs. Private input, never public site assets."""
import sys,json,re,os,hashlib,gzip,base64
from pathlib import Path
from datetime import datetime,timezone,date,timedelta
from urllib.parse import urlencode
sys.path.insert(0,'/srv/workspace/Рабочий сбор/scripts')
sys.path.insert(0,'/srv/workspace/Приложения/pult-upravleniya/ops/orders')
from rnp_google import GoogleSheets,access_token,COST_BOOK,request_json
ROOT=Path.home()/'.hermes/state/pult-finance-migration'
TABS=[('dashboard','Дашборд'),('pnl','P&L26'),('weekly','Недельная динамика'),('daily','Дневной (РНП)'),('articles','Детализация Артикулы'),('orders','Все артикулы. ЗАКАЗЫ'),('supplier','СС RANAN KGS')]
def col(n):
 s=''
 while n:n,r=divmod(n-1,26);s=chr(65+r)+s
 return s
def capture(client=None,target_dir=None):
 c=client or GoogleSheets(access_token());ROOT.mkdir(mode=0o700,parents=True,exist_ok=True)
 meta=request_json(c._base(COST_BOOK)+'?'+urlencode({'fields':'properties(title),sheets(properties(sheetId,title,gridProperties),rowGroups(range,depth,collapsed),merges)'}),token=c._token)
 byname={s['properties']['title']:s for s in meta['sheets']};out=[];destination=Path(target_dir) if target_dir else ROOT;destination.mkdir(mode=0o700,parents=True,exist_ok=True)
 storage_grid=byname['Платное хранение']['properties']['gridProperties'];storage=c.values(COST_BOOK,"'Платное хранение'!F18:"+col(storage_grid['columnCount'])+'19').get('values',[]);storage_by_day={}
 if len(storage)==2:
  for i,v in enumerate(storage[0]):
   if isinstance(v,(int,float)) and i<len(storage[1]) and isinstance(storage[1][i],(int,float)):
    storage_by_day[str(date(1899,12,30)+timedelta(days=int(v)))]=storage[1][i]
 real_grid=byname['Реализация_дейли']['properties']['gridProperties'];dates=c.values(COST_BOOK,"'Реализация_дейли'!G2:G"+str(real_grid['rowCount'])).get('values',[]);serials=[r[0] for r in dates if r and isinstance(r[0],(int,float))];last_financial_day=str(date(1899,12,30)+timedelta(days=int(max(serials)))) if serials else None
 for ident,title in TABS:
  sh=byname[title];g=sh['properties']['gridProperties'];N=g['rowCount'];M=g['columnCount'];cells={};observed=datetime.now(timezone.utc).isoformat()
  for start in range(1,N+1,max(1,150000//M)):
   end=min(N,start+150000//M-1);area=f"'{title}'!A{start}:{col(M)}{end}"
   q={'ranges':area,'includeGridData':'true','fields':'sheets(data(startRow,startColumn,rowData(values(userEnteredValue,effectiveValue,formattedValue,effectiveFormat(numberFormat,textFormat(bold))))))'}
   raw=request_json(c._base(COST_BOOK)+'?'+urlencode(q),token=c._token)
   for sheet in raw.get('sheets',[]):
    for data in sheet.get('data',[]):
     for r,row in enumerate(data.get('rowData',[]),data.get('startRow',0)+1):
      for j,v in enumerate(row.get('values',[]),data.get('startColumn',0)+1):
       eff=v.get('effectiveValue',{});entered=v.get('userEnteredValue',{});text=v.get('formattedValue','');formula=entered.get('formulaValue')
       if not eff and not entered and not text:continue
       cell={'text':text,'origin':'daily_table_fallback' if target_dir else 'initial_table_import'}
       for key in ['numberValue','stringValue','boolValue']:
        if key in eff:cell['v']=eff[key]
       if 'errorValue' in eff:cell['error']=eff['errorValue'].get('type','source_error')
       if formula:cell['formula']=formula
       if any(k in entered for k in ['numberValue','stringValue','boolValue']):cell['literal']=True
       fmt=v.get('effectiveFormat',{});cell['format']=fmt.get('numberFormat',{}).get('type','TEXT')
       if fmt.get('textFormat',{}).get('bold'):cell['bold']=True
       cells[col(j)+str(r)]=cell
  groups=[{'start':x['range']['startIndex'],'end':x['range']['endIndex'],'depth':x['depth'],'collapsed':x.get('collapsed',False)} for x in sh.get('rowGroups',[])]
  report={'id':ident,'title':title,'rows':N,'cols':M,'cells':cells,'groups':groups,'merges':sh.get('merges',[]),'frozen_rows':g.get('frozenRowCount',0),'frozen_cols':g.get('frozenColumnCount',0),'observed_at':observed,'book':meta['properties']['title'],'source_kind':'initial_table_import','source_sheet_id':sh['properties']['sheetId']}
  if ident=='daily':
   from collect import publish
   bundle=publish({'operation':'rnp_capture','market':'wb'},'https://zzcxyfgjkmpehuodreeu.supabase.co/functions/v1/pult-finance-reports')['inputs']
   report=bundle.pop('template');report['rnp_inputs_gzip']=base64.b64encode(gzip.compress(json.dumps(bundle,ensure_ascii=False,separators=(',',':')).encode(),mtime=0)).decode()
  report['financial_last_date']=last_financial_day
  if ident=='daily':report['rnp_storage_by_day']=storage_by_day
  target=destination/(ident+'-source.json');target.write_text(json.dumps(report,ensure_ascii=False,separators=(',',':')));target.chmod(0o600)
  print(json.dumps({'id':ident,'cells':len(cells),'groups':len(groups),'source_errors':sum(bool(x.get('error')) for x in cells.values()),'sha256':hashlib.sha256(target.read_bytes()).hexdigest()}),flush=True);out.append(report)
 # Do not publish a mixed snapshot while the external importer is replacing its financial day.
 final_meta=c.metadata(COST_BOOK);final_rows=next(s['properties']['gridProperties']['rowCount'] for s in final_meta['sheets'] if s['properties']['title']=='Реализация_дейли')
 final_dates=c.values(COST_BOOK,"'Реализация_дейли'!G2:G"+str(final_rows)).get('values',[]);final_serials=[r[0] for r in final_dates if r and isinstance(r[0],(int,float))]
 if final_rows!=real_grid['rowCount'] or (max(final_serials) if final_serials else None)!=(max(serials) if serials else None):raise ValueError('source_moved_during_capture')
 return out
if __name__=='__main__':
 os.umask(0o077);capture()
