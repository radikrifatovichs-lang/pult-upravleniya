// Source rows are one-based; groups retain the original zero-based Sheets ranges.
export const REPORTS=[['dashboard','Дашборд'],['pnl','P&L26'],['weekly','Недельная динамика'],['daily','Дневной (РНП)'],['articles','Детализация Артикулы'],['orders','Все артикулы. ЗАКАЗЫ'],['supplier','СС RANAN KGS']];
export const OZON_REPORTS=[['ozon_dashboard','Дашборд'],['ozon_pnl','P&L26'],['ozon_weekly','Недельная динамика'],['ozon_daily','Дневной (РНП)'],['ozon_articles','Детализация Артикулы'],['ozon_orders','Все артикулы'],['ozon_operations','Операции Ozon']];
export const ALL_REPORTS=[...REPORTS,...OZON_REPORTS];
export const column=n=>{let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
export const cellKey=(r,c)=>column(c)+r;
export function validateReport(r){
 if(!ALL_REPORTS.some(([id,title])=>id===r?.id&&title===r.title)||!Number.isInteger(r.rows)||r.rows<1||r.rows>5000||!Number.isInteger(r.cols)||r.cols<1||r.cols>200||!r.cells||typeof r.cells!=='object'||Array.isArray(r.cells)||Object.keys(r.cells).length>200000)throw Error('invalid_report');
 for(const [a,c] of Object.entries(r.cells)){if(!/^[A-Z]{1,3}[1-9]\d{0,3}$/.test(a)||!c||typeof c!=='object'||(c.v!=null&&!['string','number','boolean'].includes(typeof c.v))||(typeof c.v==='number'&&!Number.isFinite(c.v))||typeof(c.text??'')!=='string'||(c.text??'').length>20000||typeof(c.formula??'')!=='string'||(c.formula??'').length>30000)throw Error('invalid_cell');}
 for(const g of r.groups??[]){if(!Number.isInteger(g.start)||!Number.isInteger(g.end)||g.start<0||g.end<=g.start||g.end>r.rows||!Number.isInteger(g.depth)||g.depth<1||g.depth>8)throw Error('invalid_group');}
 return r;
}
export function visibleRows(report,collapsed=new Set(),search=''){
 const query=search.trim().toLocaleLowerCase('ru');const result=[];
 for(let row=1;row<=report.rows;row++){
  if(!query&&(report.groups??[]).some((g,i)=>collapsed.has(i)&&row>g.start&&row<=g.end))continue;
  if(query&&!Object.entries(report.cells).some(([a,c])=>Number(a.match(/\d+$/)?.[0])===row&&String(c.v??c.text??'').toLocaleLowerCase('ru').includes(query)))continue;
  result.push(row);
 }return result;
}
export function arithmetic(formula,read){
 // Deliberately no eval/Function, external links, names or general spreadsheet code.
 const text=formula.replace(/^=/,'').replace(/(\d),(\d)/g,'$1.$2').replace(/\$/g,'').replace(/\s+/g,'');
 const tokens=text.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Z]{1,3}[1-9]\d*|[()+\-*/^]/g)??[];
 if(tokens.join('')!==text||tokens.length>300)throw Error('unsupported_formula');let at=0;
 const atom=()=>{const t=tokens[at++];if(t==='+')return atom();if(t==='-')return -atom();if(t==='('){const v=expr();if(tokens[at++]!==')')throw Error('invalid_formula');return v;}if(/^[A-Z]/.test(t??'')){const v=read(t);if(v===undefined||v===null||v==='')return 0;if(typeof v!=='number')throw Error('not_numeric');return v;}if(t===undefined||!Number.isFinite(Number(t)))throw Error('invalid_formula');return Number(t);};
 const power=()=>{let v=atom();if(tokens[at]==='^'){at++;v=v**power();}return v;};
 const term=()=>{let v=power();while(['*','/'].includes(tokens[at])){const op=tokens[at++],w=power();if(op==='/'&&w===0)throw Error('division_by_zero');v=op==='*'?v*w:v/w;}return v;};
 const expr=()=>{let v=term();while(['+','-'].includes(tokens[at])){const op=tokens[at++],w=term();v=op==='+'?v+w:v-w;}return v;};
 const value=expr();if(at!==tokens.length||!Number.isFinite(value))throw Error('invalid_formula');return value;
}
export function calculateSupplier(report){
 validateReport(report);if(report.id!=='supplier')throw Error('supplier_only');const result=structuredClone(report),active=new Set(),done=new Set();
 const read=a=>{
  const c=result.cells[a];if(!c)return 0;if(done.has(a))return c.error?null:c.v;if(active.has(a))throw Error('circular_formula');
  if(!c.formula)return c.error?null:c.v;
  if(a==='S2'||a==='T2'||a==='AA2')return c.v;
  active.add(a);try{c.v=arithmetic(c.formula,read);c.error=null;c.origin='site_formula';c.text='';}catch(e){c.v=null;c.error=e.message;c.origin='site_formula';c.text='';}finally{active.delete(a);done.add(a);}return c.v;
 };
 for(const a of Object.keys(result.cells))read(a);
 for(let row=3;row<=result.rows;row++){
  // Only real source order rows. Secondary supplier/status rows are not invented orders.
  const exists=['F','N','O','Q','Z'].some(col=>typeof read(col+row)==='number'&&read(col+row)!==0);if(!exists)continue;
  for(const [col,formula] of [['S',`=O${row}+Q${row}`],['T',`=O${row}/P${row}+Q${row}/R${row}`],['AA',`=((O${row}/P${row}+Q${row}/R${row})+U${row}+V${row}+W${row}+Y${row})/Z${row}`]]){
   const a=col+row,c=result.cells[a]??={};c.origin='site_formula';c.calculation=formula;c.text='';
   try{c.v=arithmetic(formula,read);c.error=null;}catch(e){c.v=null;c.error=e.message;}
  }
 }return result;
}
export function editableSupplierCell(report,address){
 const m=/^([A-Z]+)(\d+)$/.exec(address);if(report.id!=='supplier'||!m||Number(m[2])<3||Number(m[2])>report.rows)return false;
 return ['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','U','V','W','X','Y','Z','AB','AC','AD','AE','AF','AH','AI','AJ','AK'].includes(m[1])&&!report.cells[address]?.formula;
}
export function editSupplier(report,address,value){
 if(!editableSupplierCell(report,address)||!['string','number','boolean'].includes(typeof value)||(typeof value==='string'&&value.length>2000)||(typeof value==='number'&&(!Number.isFinite(value)||Math.abs(value)>1e12)))throw Error('invalid_edit');
 const r=structuredClone(report);r.cells[address]={...(r.cells[address]??{}),v:value,text:'',error:null,origin:'owner_site'};return calculateSupplier(r);
}
export function addSupplier(report,entry){
 validateReport(report);if(report.id!=='supplier'||typeof entry?.article!=='string'||!entry.article.trim()||entry.article.length>200||typeof(entry.supplier??'')!=='string'||(entry.supplier??'').length>500||!Number.isInteger(entry.quantity)||entry.quantity<1||entry.quantity>1000000||!Number.isFinite(entry.unit_kgs)||entry.unit_kgs<0||entry.unit_kgs>1e9)throw Error('invalid_order');
 let last=2;for(const [a,c] of Object.entries(report.cells))if(c.v&& !/^(S|T|AA)\d+$/.test(a))last=Math.max(last,Number(a.match(/\d+$/)[0]));const row=last+2;if(row+1>5000)throw Error('too_many_rows');
 const r=structuredClone(report);r.rows=Math.max(r.rows,row+1);for(const [col,v] of Object.entries({A:entry.supplier??'',B:entry.article.trim(),F:entry.unit_kgs,Z:entry.quantity}))r.cells[col+row]={v,text:'',origin:'owner_site',literal:true};
 r.cells['N'+row]={formula:'=F'+row+'*Z'+row,text:'',origin:'site_formula'};
 return {report:calculateSupplier(r),row};
}
export function compareReports(site,source){
 validateReport(site);validateReport(source);if(site.id!==source.id)throw Error('different_reports');
 const changed=[],errors=[];let checked=0;
 for(const [a,t] of Object.entries(source.cells)){
  if(t.error){errors.push({cell:a,error:t.error});continue;}
  const s=site.cells[a];if(!s||s.error||typeof t.v==='undefined')continue;
  checked++;const delta=typeof s.v==='number'&&typeof t.v==='number'?s.v-t.v:null;
  if(delta!==null?Math.abs(delta)>.005:s.v!==t.v){
   const col=a.match(/^[A-Z]+/)[0],dateCell=source.cells[col+(source.id==='daily'?25:source.id==='weekly'?9:3)]?.v;
   const start=typeof dateCell==='number'?new Date(Date.UTC(1899,11,30)+dateCell*86400000).toISOString().slice(0,10):null;
   const endCell=source.cells[col+(source.id==='weekly'?10:4)]?.v,end=source.id==='daily'?start:typeof endCell==='number'?new Date(Date.UTC(1899,11,30)+endCell*86400000).toISOString().slice(0,10):start;
   const sourceDelayed=source.financial_last_date&&site.native_financial_last_date>source.financial_last_date&&start&&end&&end>source.financial_last_date&&start<=site.native_financial_last_date;
   changed.push({cell:a,site:s.v,source:t.v,delta,origin:s.origin??'initial_import',reason:s.origin==='owner_site'?'owner_change':sourceDelayed?'source_delayed':'requires_review'});
  }
 }
 const site_only=Object.entries(site.cells).filter(([a,c])=>!source.cells[a]&&c.origin==='owner_site').map(([cell,c])=>({cell,value:c.v}));
 return {report_id:site.id,checked,changed,site_only,source_errors:errors,source_observed_at:source.observed_at,site_observed_at:site.observed_at};
}
