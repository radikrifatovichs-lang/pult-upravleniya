import {controlHash} from '../../supabase/functions/pult-campaigns/core.mjs';
import {readFileSync} from 'node:fs';
import {validateStrategy,evaluateStrategy,metrics} from '../../campaigns-model.mjs';
const {operation,campaign:c,strategy:s}=JSON.parse(readFileSync(0,'utf8'));
if(operation==='control')process.stdout.write(JSON.stringify(await controlHash(c)));
else if(operation==='validate')process.stdout.write(JSON.stringify(validateStrategy(c,s)));
else if(operation==='evaluate'){
 validateStrategy(c,s);
 const end=new Date();end.setUTCDate(end.getUTCDate()-1);
 // Moscow calendar dates, independent of host/user timezone.
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(end);
 const start=new Date(day+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-s.windowDays+1);
 const a=start.toISOString().slice(0,10),b=day;
 const p=c.products.find(p=>p.nm_id===s.nm_id);
 const rows=p?.rows?.filter(r=>r.date>=a&&r.date<=b&&(r.placement===s.placement||s.placement==='combined'&&['search','recommendations'].includes(r.placement)))??[];
 process.stdout.write(JSON.stringify(evaluateStrategy(c,s,metrics(rows))));
}else throw Error('Unknown operation');
