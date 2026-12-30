(function(root){
'use strict'
const num=Number.isFinite
const names={wb:'WB',ozon:'Ozon'}
const requireOk=(value,message)=>{if(!value)throw Error(message)}
const ceil=x=>Math.ceil(x-Number.EPSILON*Math.abs(x)*4)
function calc(r){
 const {cost,handling,tax,fee,logistics,base,discount}=r
 const fixed=cost+handling+logistics, rate=tax+fee
 if(![cost,handling,tax,fee,logistics,base,discount].every(x=>num(x)&&x>=0)||discount>=100||base<=0||tax>1||fee>1)return null
 const price=ceil(base/100*(100-discount))
 if(!Number.isSafeInteger(price)||price<=0)return null
 const profit=price-fixed-price*rate
 const shelf=Array.isArray(r.ratios)?r.ratios.filter(x=>num(x)&&x>0).map(x=>Math.round(price*x)):[]
 return {price,profit,margin:profit/price,share:fixed/price+rate,costShare:(cost+handling)/price,shippingShare:logistics/price,shelf}
}
function goal(row,kind,value){
 requireOk(num(value)&&calc(row),'Недостаточно данных для расчёта')
 let target=value
 if(kind==='margin'){
  const net=1-row.tax-row.fee-value/100
  requireOk(net>0,'Маржа недостижима')
  target=ceil((row.cost+row.handling+row.logistics)/net)
 }else if(kind==='shelf'){
  requireOk(row.ratios?.length===1&&row.ratios[0]>0,'Нужна однозначная цена витрины для размера')
  target=Math.round(value/row.ratios[0])
 }else requireOk(kind==='price','Неизвестная цель')
 requireOk(target>0&&Number.isSafeInteger(target),'Нужна положительная цена в целых рублях')
 const base=Math.max(target,row.base),step=row.market==='wb'?1:0.00001
 const ideal=(1-target/base)*100/step
 const options=[Math.floor(ideal),Math.ceil(ideal),Math.floor(ideal)+1].map(x=>({...row,base,discount:+(x*step).toFixed(5)}))
 const possible=options.filter(x=>calc(x)&&(kind!=='margin'||calc(x).margin+1e-12>=value/100))
 requireOk(possible.length,'Недостижимая цель')
 return possible.sort((a,b)=>Math.abs(calc(a).price-target)-Math.abs(calc(b).price-target))[0]
}
const growth=(before,after)=>num(before)&&num(after)&&before>0&&after>0?before/after-1:null
function risks(before,after){
 requireOk(before&&after,'Нет исходных данных')
 return [after.profit<0?'Убыток':'',after.price*100<before.price*85?'Снижение более 15%':''].filter(Boolean)
}
function color(a){
 if(num(a.price)&&num(a.threshold)&&a.price<=a.threshold)return 'ok'
 const d=a.margin-a.nextMargin
 if(!num(a.margin)||!num(a.nextMargin))return ''
 return d>0&&d<.03-1e-12?'warn':d>.05+1e-12?'bad':''
}
function workbook(market,[prices,promos,formulas],stamp){
 const header=promos.findIndex(r=>r[0]==='План'&&r[26]==='Ключ')
 requireOk(names[market]&&prices[4][0]==='Артикул'&&prices[4][15].includes(names[market])&&header>=0,'Схема книги изменилась')
 const seen=new Set()
 const actions=promos.slice(header+1).filter(a=>a[26]&&a[3]).map(a=>{
  const key=a[26]
  requireOk(key.startsWith(names[market]+'|'+a[18]+'|'+a[17]+'|')&&!seen.has(key),'Конфликт ключа акции')
  seen.add(key)
  return {key,plan:a[0],slot:a[1],name:a[2],article:a[3],size:a[4],price:a[5],next:a[6],profit:a[7],nextProfit:a[8],margin:a[9],nextMargin:a[10],stock:a[13],total:a[14],start:a[15],end:a[16],sku:a[17],threshold:a[19],participation:a[20],limit:a[21],reason:a[22],source:a[23],status:a[24]}
 })
 const rows=[]
 prices.slice(5).forEach((r,index)=>{
  if(!r[0])return
  const key=market+'|'+r[0],f=formulas[index+1]||[]
  requireOk(!seen.has(key)&&f[0]===r[0],'Проверка артикула')
  seen.add(key)
  const row={market,key,article:r[0],category:r[1],id:r[2],cost:r[3],handling:market==='ozon'?r[4]:0,tax:r[7],fee:r[9],logistics:r[11],buyout:r[12],base:r[13],discount:r[14],shelf:r[16],stock:r[19],ad:String(r[20]||'').startsWith('Да'),orders:r.slice(21,23),dates:prices[4].slice(21,23),slots:Array.from({length:5},(_,i)=>r.slice(25+i*6,30+i*6)),fields:[],history:[],version:1}
  row.ratios=String(r[16]).split('–').map(x=>Number(x)/r[15]).filter(x=>num(x)&&x>0)
  const v=calc(row)
  row.verified=!!v&&v.price===r[15]&&Math.abs(v.profit-r[17])<.00001&&Math.abs(v.margin-r[18])<.000001
  for(const [k,j] of Object.entries({cost:3,tax:7,base:13,discount:14,...(market==='ozon'?{handling:4,logistics:11}:{})})){
   if(num(f[j]))row.fields.push(k)
  }
  rows.push(row)
 })
 return JSON.parse(JSON.stringify({market,rows,actions,stamp}))
}
const pricing={names,calc,goal,growth,risks,color,workbook,requireOk}
if(typeof module!=='undefined')module.exports=pricing
else root.Pricing=pricing
})(globalThis)
