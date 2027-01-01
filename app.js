"use strict";

const byId = (id) => document.getElementById(id);
const PULT_SUPABASE_URL = "https://zzcxyfgjkmpehuodreeu.supabase.co";
// Supabase publishable keys identify the project. The server still verifies every user's session.
const PULT_SUPABASE_PUBLIC_KEY = "sb_publishable_aBH1w5JzeRESNYOVoEiDPw_KoATGQ3S";
const PULT_SESSION_KEY = "pult-upravleniya:owner-session:v1";
let ownerRefresh = null;
// Remove Auth credentials from the address before rendering or loading remote data.
function takeRecoveryCallback() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.get("type") !== "recovery" && !params.has("access_token") && !params.has("error_code")) return null;
  history.replaceState(null, "", location.pathname + location.search);
  const access_token = params.get("access_token"), refresh_token = params.get("refresh_token");
  return access_token && refresh_token && params.get("type") === "recovery"
    ? {access_token, refresh_token, expires_at: Number(params.get("expires_at")) || Date.now()/1000 + Number(params.get("expires_in") || 3600)}
    : {invalid:true};
}
let initialRecovery = takeRecoveryCallback();

const DATA_KEY = "pult-upravleniya:demo:v1";
const SOURCE_KEY = "pult-upravleniya:sheet:v1";
const SHEET_SNAPSHOT_KEY = "pult-upravleniya:sheet-snapshot:v1";
const SALES_SNAPSHOT_KEY = "pult-upravleniya:sales-snapshot:v2";
const MONTHLY_SALES_KEY = "pult-upravleniya:monthly-sales:v2";
const DAY = 86_400_000;
const ZONE = "Asia/Yekaterinburg";
const fields = ["revenue", "profit", "costs", "ads"];
const forecastDetails = ["revenue-before", "commission", "cost"];
const RNP_FORMAT = "rnp-daily";
const RNP_SNAPSHOT_PROFIT_VERSION = 39;
// Dates, revenue after discount, margin after ads, ads, selling costs, revenue before discount,
// commission, and cost of goods.
const RNP_SOURCE_ROWS = [25, 47, 62, 74, 123, 46, 118, 122];
const SALES_RANGE = "'Недельная динамика'!B9:U96";
const MONTHLY_SALES_RANGES = ["'P&L26'!C3:Y3", "'P&L26'!C175:Y175"];
const SALES_FIRST_ROW = 9;
const labels = {
  profit: "Прогнозируемая прибыль с учетом рекламы", revenue: "Выручка после СПП",
  "revenue-before": "Выручка до СПП",
  costs: "Затраты", ads: "Реклама", commission: "Комиссия WB", cost: "Себестоимость", operations: "Операционные расходы",
};
const salesFields = {
  margin: 96, "revenue-before": 11, revenue: 12, commission: 18, ads: 28,
  cost: 29, operations: 33, penalties: 25, net: 96,
};
const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
const clockFormat = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: ZONE });
const moneyFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const rateFormat = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
const rateDateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" });
const rateUpdateFormat = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "short", timeStyle: "short", timeZone: ZONE,
});
const RATES_CACHE = "pult-upravleniya:public-rates:v1";
const PUBLIC_RATES_URL = "https://raw.githubusercontent.com/radikrifatovichs-lang/pult-upravleniya/main/data.json";
const entryDialog = byId("entry-dialog");
const entryForm = byId("entry-form");
const sourceDialog = byId("source-dialog");
const sourceForm = byId("source-form");

let days = 1;
const pulledWeek = history.state?.salesWeek === location.hash && ['#sales','#ozon/sales'].includes(location.hash);
let salesPeriod = pulledWeek && location.hash==='#sales' ? '7' : '1';
let editingDate = null;
let rows = [];
let googleRows = [];
let source = null;
let mode = "demo";
let googlePhase = "connect";
let googleMessage = "";
let lastRead = null;
let salesRows = [];
let salesReadAt = null;
let salesPhase = "connect";
let salesProblem = "";
let salesSaveFailed = false;
let monthlySales = null;
let monthlySalesPhase = "connect";
let monthlySalesProblem = "";
let monthlySalesSaveFailed = false;
let authorization = null;
let requestNumber = 0;
let googleScript = null;
let loadingRates = false;
let ratesCheckedAt = 0;

function dateKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONE,
  }).formatToParts(now);
  const part = (name) => parts.find(({ type }) => type === name).value;
  return [part("year"), part("month"), part("day")].join("-");
}

function shiftDate(key, offset) {
  return new Date(Date.parse(key) + offset * DAY).toISOString().slice(0, 10);
}

function yesterday() {
  return shiftDate(dateKey(), -1);
}

function currentMonthStart() {
  return dateKey().slice(0, 7) + "-01";
}

function periodLabel(start, end) {
  const last = dateFormat.format(new Date(end));
  return start === end ? last : dateFormat.format(new Date(start)) + " — " + last;
}

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && shiftDate(value, 0) === value;
}

function money(cents) {
  return cents === null ? "—" : moneyFormat.format(cents / 100) + "\u00a0₽";
}

function validRates(snapshot) {
  const isQuote = (value) => Number.isFinite(value) && value > 0;
  const isTable = (row) => typeof row?.effective_at === "string" && validDate(row.effective_at.slice(0, 10))
    && isQuote(row.buy_som) && isQuote(row.sell_som);
  return snapshot?.version === 1 && typeof snapshot.updated_at === "string"
    && Number.isFinite(Date.parse(snapshot.updated_at))
    && validDate(snapshot.cbr?.effective_on) && isQuote(snapshot.cbr.rate)
    && isTable(snapshot.mbank?.cash) && isTable(snapshot.mbank?.cashless);
}

function displayRates(snapshot, savedCopy) {
  const status = byId("rates-status");
  if (!snapshot) {
    status.textContent = "Курсы пока недоступны. Проверьте интернет и откройте приложение снова.";
    return;
  }
  const updated = new Date(snapshot.updated_at);
  const savedSources = Array.isArray(snapshot.saved_sources) ? snapshot.saved_sources : [];
  const sourceState = (key) => {
    const state = snapshot.source_status?.[key];
    const stamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value))
      ? rateUpdateFormat.format(new Date(value)) : null;
    if (state?.status === "unavailable") {
      const last = stamp(state.last_success_at);
      return " · банк недоступен, сохранённый курс · "
        + (last ? "последняя успешная проверка " + last : "последняя успешная проверка неизвестна");
    }
    if (state?.status === "stale") {
      return " · источник вернул более старый курс, сохранён предыдущий";
    }
    if (state?.status === "ok" && stamp(state.checked_at)) {
      return " · проверен " + stamp(state.checked_at);
    }
    return savedSources.includes(key) ? " · сохранённый курс, свежесть не подтверждена" : "";
  };
  const rate = (value) => rateFormat.format(value) + "\u00a0₽";
  byId("cbr-rate").textContent = rate(snapshot.cbr.rate);
  byId("cbr-date").textContent = "Курс на " + rateDateFormat.format(new Date(snapshot.cbr.effective_on))
    + sourceState("cbr");
  const effectiveDates = [];
  for (const [kind, title] of [["cash", "Наличные"], ["cashless", "Безналичные"]]) {
    const value = snapshot.mbank[kind];
    byId("mbank-" + kind).textContent = rate(value.buy_som) + " / " + rate(value.sell_som);
    effectiveDates.push([title, value.effective_at.slice(0, 10)]);
  }
  const mbankDate = effectiveDates[0][1] === effectiveDates[1][1]
    ? "Действует с " + rateDateFormat.format(new Date(effectiveDates[0][1]))
    : effectiveDates.map(([title, day]) => title + " — " + rateDateFormat.format(new Date(day))).join(" · ");
  byId("mbank-date").textContent = mbankDate
    + sourceState("mbank");
  const oldSnapshot = Date.now() - updated.getTime() > 36 * 60 * 60 * 1000;
  status.textContent = (savedCopy || oldSnapshot ? "Сохранённая копия · " : "")
    + (snapshot.source_status ? "Проверено " : "Файл обновлён ")
    + rateUpdateFormat.format(updated) + " (Екатеринбург)";
  byId("rates-values").hidden = false;
}

async function readRates(url) {
  const result = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(7000) });
  if (!result.ok) throw new Error("Не удалось загрузить файл курсов.");
  const rates = await result.json();
  if (!validRates(rates)) throw new Error("Файл курсов получен в неверном формате.");
  return rates;
}

async function loadRates() {
  if (loadingRates) return;
  if (location.protocol === "file:") {
    byId("rates-status").textContent = "Курсы доступны по ссылке на приложение.";
    return;
  }
  loadingRates = true;
  ratesCheckedAt = Date.now();
  let saved = null;
  try {
    const cached = JSON.parse(localStorage.getItem(RATES_CACHE));
    if (validRates(cached)) {
      saved = cached;
      displayRates(saved, true);
    }
  } catch {
    // Storage can be unavailable or have a damaged copy.
  }
  const site = location.origin === "https://radikrifatovichs-lang.github.io" || location.origin === "https://ranan.site";
  try {
    if (!navigator.onLine && saved) return;
    if (!navigator.onLine && site) throw new Error("Нет сети.");
    const latest = new URL(site ? PUBLIC_RATES_URL : "./data.json", location.href);
    if (site) latest.searchParams.set("checked", String(Math.floor(Date.now() / 60_000)));
    const snapshot = await readRates(latest);
    if (saved && Date.parse(saved.updated_at) > Date.parse(snapshot.updated_at)) {
      displayRates(saved, true);
      return;
    }
    displayRates(snapshot, !navigator.onLine);
    try { localStorage.setItem(RATES_CACHE, JSON.stringify(snapshot)); }
    catch { /* The rates can still be displayed. */ }
  } catch {
    if (!saved && site) {
      try { saved = await readRates(new URL("./data.json", location.href)); }
      catch { /* Show an unavailable state below. */ }
    }
    displayRates(saved, true);
  } finally {
    loadingRates = false;
  }
}

function validatedRows(records, format) {
  if (!Array.isArray(records) || records.length > 10000) throw new Error("Список записей повреждён или слишком большой.");
  const isRnp = format === RNP_FORMAT;
  const optionalFields = isRnp ? forecastDetails : [];
  const dates = new Set();
  return records.map((record) => {
    if (!record || !validDate(record.date) || dates.has(record.date)) {
      throw new Error("В списке есть неверные или повторяющиеся даты.");
    }
    dates.add(record.date);
    const row = { date: record.date };
    for (const field of fields) {
      const value = record[field];
      const canBeNegative = field === "profit" || (isRnp && field === "revenue");
      if (!Number.isInteger(value) || Math.abs(value) > 100_000_000_000 || (value < 0 && !canBeNegative)) {
        throw new Error("В списке есть неверные суммы.");
      }
      row[field] = value;
    }
    if (row.ads > row.costs) throw new Error("Реклама не может превышать общие затраты.");
    for (const field of optionalFields) {
      const value = record[field];
      row[field] = Number.isSafeInteger(value) ? value : null;
    }
    return row;
  });
}

function showNotice(message, error = false) {
  const notice = byId("notice");
  notice.textContent = message;
  notice.classList.toggle("error", error);
  notice.hidden = !message;
}

function readRows() {
  const raw = localStorage.getItem(DATA_KEY);
  return raw === null ? [] : validatedRows(JSON.parse(raw));
}

function persist(records) {
  try {
    const clean = validatedRows(records);
    localStorage.setItem(DATA_KEY, JSON.stringify(clean));
    rows = clean;
    render();
    return true;
  } catch (error) {
    showNotice(error.name === "QuotaExceededError" || error.name === "SecurityError"
      ? "Браузер не сохранил данные. Проверьте настройки хранения."
      : error.message, true);
    return false;
  }
}

function sourceText(count) {
  if (mode === "demo") return count || rows.length
    ? "Пробные данные · хранятся в этом браузере"
    : "Добавьте пробную запись или загрузите пример.";
  const snapshot = lastRead
    ? "Последняя загрузка: " + rateUpdateFormat.format(lastRead) + " (Екатеринбург). "
    : "";
  if (!navigator.onLine) return snapshot + "Нет интернета. Для обновления данных из Google Таблицы нужна сеть.";
  if (googlePhase === "ready") {
    return "Google Таблица · обновлено в " + clockFormat.format(lastRead) + " по Екатеринбургу";
  }
  return snapshot + googleMessage;
}

function updateChart(records, end) {
  const chart = byId("chart");
  const values = new Map(records.map(({ date, revenue }) => [date, revenue]));
  const series = Array.from({ length: 7 }, (_, index) => values.get(shiftDate(end, index - 6)));
  const highest = Math.max(1, ...series.map((value) => value ?? 0));
  const bars = series.map((value, index) => {
    const bar = document.createElement("span");
    const day = shortDate.format(new Date(shiftDate(end, index - 6)));
    bar.title = day + ": " + (value === undefined ? "нет данных" : money(value));
    if (value === undefined) bar.className = "missing";
    else bar.style.height = Math.max(3, value / highest * 100) + "%";
    return bar;
  });
  chart.replaceChildren(...bars);
  chart.setAttribute("aria-label", bars.map((bar) => bar.title).join(". "));
  const captions = [-6, -3, 0].map((offset) => {
    const caption = document.createElement("span");
    caption.textContent = shortDate.format(new Date(shiftDate(end, offset)));
    return caption;
  });
  byId("chart-labels").replaceChildren(...captions);
}

function renderRows(selected, useForecastDetails, financial = false) {
  for (const header of document.querySelectorAll("#records-table [data-forecast-column]")) {
    header.hidden = (header.dataset.forecastColumn === "detail") !== useForecastDetails;
  }
  const columns = useForecastDetails
    ? ["profit", "revenue-before", "revenue", "commission", "cost", "operations"]
    : ["profit", "revenue", "costs", "ads"];
  const rowElements = selected.map((record) => {
    const row = document.createElement("tr");
    row.dataset.date = record.date;
    row.insertCell().textContent = shortDate.format(new Date(record.date));
    for (const field of columns) {
      const cell = row.insertCell();
      cell.textContent = money(record[field] ?? null);
      cell.dataset.label = financial && field === 'profit' ? 'Прибыль по продажам до операционных расходов' : labels[field];
    }
    const actions = row.insertCell();
    actions.className = "row-actions";
    if (mode === "demo") {
      for (const [action, title] of [["edit", "Изменить"], ["delete", "Удалить"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button button-quiet";
        button.dataset.action = action;
        button.textContent = title;
        button.setAttribute("aria-label", title + " запись за " + dateFormat.format(new Date(record.date)));
        actions.append(button);
      }
    }
    return row;
  });
  byId("records").replaceChildren(...rowElements);
}

function showSales(show) {
  showView(show ? "sales" : "overview");
}

let totalPending, totalPeriod='1', totalRequest=0, totalOzon=null, totalLoading=false;
const totalStamp=value=>value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat('ru-RU',{timeZone:ZONE,dateStyle:'short',timeStyle:'short'}).format(new Date(value)) : '—';
const totalDate=d=>d.split('-').reverse().join('.');
let wbProfitStamp=null;
function wbWaiting(range,proof=window.PultMarkets?.wbProof?.()){
  if(!source?.managed)return '';
  const rows=salesRows.filter(row=>row.date===range.end),row=rows[0];
  return window.PultFinanceCompleteness.pending('WB',range,proof,wbProfitStamp,
    salesPhase==='ready'&&rows.length===1&&Number.isSafeInteger(row.net)&&row.net===proof?.net_minor
    &&Array.isArray(row.gaps)&&!row.gaps.length);
}
function totalWB(records,r){
  const days=records.filter(d=>d.date>=r.start&&d.date<=r.end);
  const count=(Date.parse(r.end)-Date.parse(r.start))/DAY+1;
  if(days.length!==count||new Set(days.map(d=>d.date)).size!==count)return null;
  const sum=key=>days.every(d=>Number.isSafeInteger(d[key]))?days.reduce((s,d)=>s+d[key],0):null;
  return [sum('revenue-before'),sum('revenue'),sum('quantity'),sum('returns_quantity'),days.some(d=>d.gaps?.length)?null:sum('net')];
}
let totalDisplayOwner=null;
function renderTotal(){
  const panel=byId('total-panel');
  if(panel.hidden)return;
  const session=readOwnerSession(), area=byId('total-results'), status=byId('total-status');
  const loading = salesPhase==='loading' || totalLoading;
  const preserve = session?.user?.id && totalDisplayOwner===session.user.id && loading && source?.managed && area.childElementCount &&
    area.dataset.period===totalPeriod && area.dataset.day===shiftDate(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date()),-1) &&
    area.dataset.ready==='yes' && salesPhase!=='error';
  if(preserve){
    status.textContent=area.dataset.caption+' · Обновляем данные WB и Ozon. Пока показаны предыдущие значения.';
    return;
  }
  area.replaceChildren();
  totalDisplayOwner=null;
  area.dataset.ready='no';
  delete area.dataset.caption;
  if(!session){status.textContent='Для просмотра продаж нужен вход в Пульт.';return;}
  const yesterdayMSK=shiftDate(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date()),-1);
  const records=source?.managed && salesPhase==='ready'?salesRows:[];
  const last=records.map(x=>x.date).filter(d=>d<=yesterdayMSK).sort().at(-1);
  const end=totalPeriod==='latest'&&last?last:yesterdayMSK;
  const start=totalPeriod==='month'?end.slice(0,8)+'01':totalPeriod==='7'?shiftDate(end,-6):end;
  const r={start,end};
  for(const button of panel.querySelectorAll('[data-span]'))button.setAttribute('aria-pressed',String(button.dataset.span===totalPeriod));
  const wb=totalWB(records,r), oz=window.PultMarkets.totalSales(totalOzon,r);
  const waitWB=salesPhase==='loading'?'WB · обновляем данные':wbWaiting(r,totalOzon?.snapshot?.profit_proofs?.wb??null);
  const wbChecked=!!wb&&Number.isSafeInteger(wb[4])&&!waitWB&&start===end&&totalOzon?.snapshot?.profit_proofs?.wb?.day===end&&totalOzon.snapshot.profit_proofs.wb.net_minor===wb[4];
  if(waitWB&&wb&&(!Number.isFinite(Date.parse(wbProfitStamp))||Date.parse(wbProfitStamp)>Date.now()+60000||Date.parse(wbProfitStamp)<Date.parse(end+'T00:00:00+03:00')+DAY||records.some(d=>d.date>=start&&d.date<=end&&!Array.isArray(d.gaps))))wb[4]=null;
  const profitLabels=[wbChecked?'Со сверкой':'Без сверки с таблицей',oz.label,wbChecked&&oz.label==='Со сверкой'?'Со сверкой':'Без полной сверки с таблицей'];
  const profitStatus=(j,v)=>!Number.isSafeInteger(v)?'⚠️ Данные неполные':
    profitLabels[j]==='Со сверкой'?profitLabels[j]:'⚠️ '+(profitLabels[j]||'Без сверки с таблицей');
  const rows=Array.from({length:5},(_,i)=>{
    const a=wb?.[i],b=oz.values?.[i];
    return [a,b,Number.isSafeInteger(a)&&Number.isSafeInteger(b)?a+b:null];
  });
  rows.splice(4,0,rows[2].map((v,i)=>Number.isSafeInteger(v)&&Number.isSafeInteger(rows[3][i])?v-rows[3][i]:null));
  const el=(tag,txt)=>{const node=document.createElement(tag);node.textContent=txt;return node;};
  const date=totalDate(start)+(end===start?'':' – '+totalDate(end))+' · Москва';
  status.textContent=[date,window.PultFinanceCompleteness.differences(totalOzon?.snapshot?.profit_proofs?.wb_diff,r,wbProfitStamp,'WB'),Number.isSafeInteger(wb?.[4])?'WB · '+profitLabels[0]:waitWB,!wb&&salesPhase!=='loading'?(last?'WB · данные по '+totalDate(last):'WB · отчёт не получен'):'',totalLoading?'Загружаем Ozon…':oz.reason,rows[0][2]===null?'Общая выручка появится после подтверждения данных обеих площадок.':''].filter(Boolean).join(' · ');
  if(!loading && wb && oz.values){
    totalDisplayOwner=session.user?.id;
    area.dataset.period=totalPeriod;
    area.dataset.day=yesterdayMSK;
    area.dataset.caption=status.textContent;
    area.dataset.ready='yes';
  }
  const format=(v,i)=>Number.isSafeInteger(v)?(i>=2&&i<=4?v.toLocaleString('ru-RU'):new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(v/100)):'—';
  const labels=['Выручка до СПП','Выручка после СПП','Продано, шт.','Возвраты, шт.','После возвратов, шт.','Чистая прибыль'];
  const highlights=el('div','');highlights.className='ranan-kpis';
  for(const i of [0,4,5]){
    const card=el('article','');card.append(el('span',labels[i]),el('strong',format(rows[i][2],i)));if(i===5)card.append(el('small',[profitStatus(2,rows[i][2]),
      !loading&&profitLabels[2]!=='Со сверкой'&&window.PultFinanceCompleteness.confirmationTime(r)].filter(Boolean).join(' · ')));highlights.append(card);
  }
  const table=el('table',''),head=table.createTHead().insertRow(),body=table.createTBody();
  for(const text of ['Показатель','Wildberries','Ozon','Итого RANAN'])head.append(el('th',text));
  rows.forEach((row,i)=>{
    const tr=body.insertRow();tr.append(el('th',labels[i]));
    row.forEach((v,j)=>{const td=tr.insertCell();td.dataset.label=head.cells[j+1].textContent;td.textContent=format(v,i);if(i===5)td.append(el('br',''),el('small',profitStatus(j,v)));});
  });
  area.append(highlights,table,el('p','Возвраты уже вычтены из выручки. Прочерк означает, что показатель не подтверждён.'),
    el('p','Данные источников · ЕКБ · WB '+totalStamp(salesReadAt)+' · Ozon '+totalStamp(totalOzon?.snapshot?.buyouts?.observed_at)));
}
async function loadTotal(){
  const id=++totalRequest,current=()=>id===totalRequest&&!byId('total-panel').hidden&&!!readOwnerSession();
  totalOzon=null;totalLoading=current();renderTotal();
  if(!current())return false;
  try{
    const [data,ledger]=await Promise.all([requestOwnerQueue(undefined,current,'pult-markets?market=ozon'),window.PultFinanceReports.readOzonOperations().catch(()=>null)]);
    if(current())totalOzon={snapshot:data.snapshot,ledger:ledger?.report};
    return !!data.snapshot;
  }catch{return false;}
  finally{if(current()){totalLoading=false;renderTotal();}}
}
byId('show-total').addEventListener('click',()=>showView('total'));
byId('total-panel').querySelectorAll('[data-span]').forEach(b=>b.addEventListener('click',()=>{totalPeriod=b.dataset.span;renderTotal();}));
window.addEventListener('pult-session',()=>{if(!byId('total-panel').hidden)totalPending=loadTotal();});

window.addEventListener('storage',e=>{if(window.PultTraffic.sameSession(e))return;if(!e.key||e.key==='pult-upravleniya:owner-session:v1')void loadTotal();});

function showView(view) {
  const combined=view==='total';
  byId('total-panel').hidden=!combined;
  byId('show-total').setAttribute('aria-pressed',String(combined));
  if(combined)totalPending=loadTotal();
  else {totalRequest++;totalOzon=null;byId('total-results').replaceChildren();}
  const testsMarket = window.PultMarkets?.market() || 'wb';
  if(view==='booking' && testsMarket!=='ozon')view='overview';
  byId('show-booking').hidden=testsMarket!=='ozon';
  byId('show-booking').setAttribute('aria-pressed',String(view==='booking'));
  byId('booking-panel').hidden=view!=='booking';
  window.PultBooking.show(view==='booking');
  byId('show-tests').hidden = false;
  byId('tests-panel').querySelector('h1').textContent = 'А/Б тесты ' + (testsMarket === 'ozon' ? 'Ozon' : 'Wildberries');
  byId('show-tests').setAttribute('aria-pressed', String(view === 'tests'));
  byId('tests-panel').hidden = view !== 'tests';
  for(const section of ['prices','promotions'])byId('show-'+section).setAttribute('aria-pressed',String(section===view));
  window.PriceView.show(view,testsMarket,({action,command},current)=>requestOwnerQueue(command,current,action==='ads'?'pult-campaigns':'pult-prices?market='+testsMarket+(view==='prices'?'&mode=grid':'')));
  window.PultMarketTests.show(view === 'tests', testsMarket);
  byId('finance-reports-panel').hidden=view!=='financials';
  byId('show-financials').hidden=false;
  byId('show-financials').setAttribute('aria-pressed',String(view==='financials'));
  window.PultFinanceReports?.show(view==='financials',window.PultMarkets?.market()??'wb');
  if (view === "parameters" && window.PultMarkets?.market() === "ozon") view = "overview";
  byId("wb-parameters-panel").hidden = view !== "parameters";
  byId("show-parameters").hidden = window.PultMarkets?.market() === "ozon";
  byId("show-parameters").setAttribute("aria-pressed", String(view === "parameters"));
  window.PultWBFinance?.show(view === "parameters");
  window.PultOrders?.close(); window.PultProfit?.close(); window.PultWBOperations?.close();
  let ozon = window.PultMarkets?.market() === "ozon";
  if (ozon && view === "approvals") {
    if (location.hash.startsWith("#approvals")) { window.PultMarkets.globalApprovals(); ozon = false; }
    else view = "overview";
  }
  const financeTitle = ozon ? 'Финансы Ozon' : 'Финансы WB';
  byId('show-financials').textContent = financeTitle;
  byId('finance-reports-panel').setAttribute('aria-label', financeTitle);
  window.PultCampaigns.close(); window.PultApprovals.close();
  for (const name of ["overview", "sales", "approvals", "campaigns"]) {
    byId(name + "-panel").hidden = ozon || name !== view;
    byId("show-" + name).setAttribute("aria-pressed", String(name === view));
  }
  byId("ozon-panel").hidden = !ozon || combined || ['approvals','controls','financials','tests','booking','prices','promotions'].includes(view);
  byId("market-controls").hidden = view !== "controls";
  byId("show-controls").setAttribute("aria-pressed",String(view === "controls"));
  byId("show-approvals").hidden = true;
  window.PultMarkets?.show(view);
  window.PultTraffic.view(view,ozon?"ozon":"wb");
  if (view === "approvals") {
    byId("approvals-panel").hidden = false;
    window.PultApprovals.setMarketplace(ozon ? "ozon" : null);
    window.PultApprovals.open();
  } else if (view === "campaigns" && !ozon) window.PultCampaigns.open();
  const hash = combined ? "#total" : !ozon && view === "approvals" && location.hash.startsWith("#approvals/") ? location.hash : ozon ? "#ozon/" + view : "#" + view;
  history.replaceState(null, "", location.pathname + location.search + hash);
}

function renderTodaySales() {
  const report=readOwnerSession()?window.PultWBFinance?.state()?.calculation:null;
  const apiDay=report?.records?.find(r=>r.date===dateKey());
  const s = apiDay?{...apiDay,observed_at:report.observed_at}:window.PultOrders?.salesToday();
  byId("sales-ledger").hidden = false;
  byId("sales-net-title").textContent = "⚠️ Чистая прибыль — предварительная";
  byId("sales-net-coverage").hidden = true;
  byId("sales-period").textContent = periodLabel(dateKey(), dateKey());
  for (const toggle of document.querySelectorAll("[data-sales-days]")) toggle.setAttribute("aria-pressed", String(toggle.dataset.salesDays === "today"));
  byId("retry-sales").hidden = true;
  byId("sales-status").textContent = s ? "WB API · обновлено " + rateUpdateFormat.format(new Date(s.observed_at)) + " · Екатеринбург · каждый час" + (Date.now() - Date.parse(s.observed_at) > 75 * 60000 ? " · Сведения устарели" : "") : readOwnerSession() ? "Продажи за сегодня ещё не получены. Обновление каждый час." : "Войдите в Пульт, чтобы увидеть продажи за сегодня.";
  if(readOwnerSession()&&window.PultOrders?.paused()){
    const last=s||window.PultOrders.lastSales();
    byId('sales-status').textContent=window.PultOrders.pauseNote()+(last?' Последний срез WB за '+last.date+' на '+rateUpdateFormat.format(new Date(last.observed_at))+' ЕКБ.'+(s?'':' Продажи за этот срез · '+last.quantity+' шт., возвраты · '+last.returns_quantity+' шт.'):'');
  }
  for (const field of Object.keys(salesFields)) byId("sales-" + field).textContent = money(s?.fields[field] ?? null);
  wbRates(s ? [s.fields] : [],1,!!s?.gaps?.length);
  for (const item of document.querySelectorAll("#sales-panel .sales-coverage")) item.hidden = true;
  byId("sales-today-counts").hidden = !s;
  byId("sales-today-counts").textContent = s ? "Выкупы: " + s.quantity + " шт. · Возвраты: " + s.returns_quantity + " шт. Выручка указана за вычетом возвратов." : "";
  byId("sales-today-note").hidden = false;
  byId("sales-today-note").textContent = "Оценка по текущей себестоимости и нормативам расходов; общие расходы распределены по дням месяца. Цены и начисления WB ещё уточняются. " + (s?.gaps?.length ? s.gaps.join(". ") + "." : "") + " Реклама — календарный день Москвы.";
}

// WB daily history stores net of tax and ledger expenses in kopecks.
// Legacy margin is pre-tax. Never use it to reconstruct the after-tax rate.
function wbAfterTax(row) {
  if (row.gaps?.length || !Number.isSafeInteger(row.net) || !Number.isSafeInteger(row.operations)) return null;
  const amount = row.net + row.operations;
  return Number.isSafeInteger(amount) ? amount : null;
}
function salesRate(amount, revenue) {
  return Number.isFinite(amount) && Number.isFinite(revenue) && revenue !== 0
    ? (amount/revenue).toLocaleString('ru-RU',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
}
function wbRates(rows, count, blocked, monthlyNet) {
  const complete = !blocked && rows.length === count && count > 0 &&
    new Set(rows.map(r=>r.date)).size === count && rows.every(r=>!r.gaps?.length);
  const sum = key => complete && rows.every(r=>Number.isSafeInteger(r[key]))
    ? rows.reduce((a,r)=>a+r[key],0) : null;
  const revenue = sum('revenue-before'), net = sum('net'), margin = sum('margin');
  const matches = monthlyNet === undefined || (Number.isSafeInteger(monthlyNet) &&
    Number.isSafeInteger(net) && Math.abs(monthlyNet-net)<=100);
  const note = byId('sales-net-rate');
  const rate = salesRate(margin,revenue);
  byId('sales-margin').dataset.rate = rate;
  note.textContent = 'Чистая маржа · '+salesRate(matches ? monthlyNet ?? net : null,revenue);
  if (monthlyNet !== undefined) {
    note.textContent += matches && Number.isSafeInteger(margin) ?
      ' · Маржа после рекламы и налогов '+money(margin)+' · Маржинальность '+rate :
      ' · Для расчёта долей нужны полные сопоставимые данные месяца';
  }
}
function wbReady(start,end){
  const stamp=Date.parse(wbProfitStamp), days=salesRows.filter(d=>start<=d.date&&d.date<=end);
  return salesPhase==='ready'&&stamp>=Date.parse(end+'T00:00:00+03:00')+DAY&&stamp<=Date.now()+60000&&
    days.length===(Date.parse(end)-Date.parse(start))/DAY+1&&new Set(days.map(d=>d.date)).size===days.length&&
    days.every(d=>Array.isArray(d.gaps)&&!d.gaps.length&&Number.isSafeInteger(d.net)&&Number.isSafeInteger(d.margin));
}
function renderSales() {
  renderTotal();
  const end = salesPeriod==='7'||(source?.managed&&salesPeriod==='1')
    ?shiftDate(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date()),-1):yesterday();
  const productEnd=salesPeriod==='today'?dateKey():end;
  const pendingProof=['today','month'].includes(salesPeriod)?'':wbWaiting({start:end,end});
  const waitProfit=source?.managed&&!['month','today'].includes(salesPeriod)&&!wbReady(shiftDate(end,1-Number(salesPeriod)),end)?'WB · Нет полных данных за закрытый период.':'';
  window.PultProducts?.configure('wb-sales-products',{market:'wb',waitProfit,mode:salesPeriod==='today'?'forecast':'sales',range:{start:salesPeriod==='month'?currentMonthStart():shiftDate(productEnd,1-(Number(salesPeriod)||1)),end:productEnd}});
  if (salesPeriod === "today") return renderTodaySales();
  byId("sales-net-title").textContent = "Чистая прибыль";
  byId("sales-today-note").hidden = true;
  byId("sales-today-counts").hidden = true;
  const isMonthly = salesPeriod === "month";
  byId("sales-ledger").hidden = isMonthly;
  const monthStart = isMonthly ? currentMonthStart() : null;
  const thisMonth = isMonthly && monthlySales?.date === monthStart ? monthlySales : null;
  const salesDays = isMonthly ? 1 : Number(salesPeriod);
  const start = shiftDate(end, 1 - salesDays);
  const selected = salesRows.filter(({ date }) => date >= start && date <= end);
  byId("sales-period").textContent = isMonthly ? monthFormat.format(new Date(monthStart)) : periodLabel(start, end);
  for (const toggle of document.querySelectorAll("[data-sales-days]")) {
    toggle.setAttribute("aria-pressed", String(toggle.dataset.salesDays === salesPeriod));
  }
  let phase = isMonthly ? monthlySalesPhase : salesPhase;
  if (isMonthly && phase === "ready" && !thisMonth) phase = "connect";
  const diff=source?.managed&&!isMonthly&&phase==='ready'?window.PultFinanceCompleteness.differences(window.PultMarkets?.wbDiff?.(),{start,end},wbProfitStamp,'WB'):'';
  if(source?.managed && phase!=='loading'){
    const proof=window.PultMarkets?.wbProof?.();
    const complete=phase==='ready'&&(isMonthly?Number.isSafeInteger(thisMonth?.net):
      selected.length===salesDays&&new Set(selected.map(row=>row.date)).size===salesDays&&
      selected.every(row=>Number.isSafeInteger(row.net)&&Array.isArray(row.gaps)&&!row.gaps.length));
    const checked=complete&&!isMonthly&&salesDays===1&&!waitProfit&&!pendingProof&&!diff&&proof?.day===end&&
      proof.net_minor===selected[0].net&&Date.parse(proof.source)===Date.parse(wbProfitStamp);
    if(checked)byId("sales-net-title").textContent='Чистая прибыль · сверено · данные WB от '+totalStamp(wbProfitStamp)+' ЕКБ';
    else byId("sales-net-title").textContent=!complete||waitProfit?'Чистая прибыль · данные неполные':diff?'Чистая прибыль · расчёт Пульта, есть расхождения':'Чистая прибыль · предварительно, без сверки с таблицей';
  }
  const readAt = isMonthly ? thisMonth?.loadedAt : salesReadAt;
  const saved = readAt
    ? "Последняя загрузка: " + rateUpdateFormat.format(readAt) + " (Екатеринбург). "
    : "";
  let status;
  if (mode !== "google") status = "Войдите в Пульт, чтобы увидеть рабочие показатели.";
  else if (source.format !== RNP_FORMAT) status = "Для продаж нужен формат таблицы «Дневной (РНП)».";
  else if (!navigator.onLine) status = saved + "Нет интернета.";
  else if (phase === "loading") status = saved + (isMonthly ? "Загружаем чистую прибыль за месяц…" : "Загружаем продажи…");
  else if (phase === "error") status = saved + (isMonthly ? monthlySalesProblem : salesProblem);
  else if (phase === "ready") {
    status = (isMonthly ? "P&L26" : "Дневные продажи WB") + " · обновлено " + totalStamp(readAt) + " по Екатеринбургу.";
    if (!isMonthly && source?.managed && (window.PultFinanceCompleteness.stale(wbProfitStamp,26*60) ||
        Date.parse(wbProfitStamp)<Date.parse(end+'T00:00:00+03:00')+DAY && salesPeriod!=='today'))
      status+=' Данные WB устарели или время не подтверждено.';
    if (isMonthly && thisMonth.net === null) status += " За этот месяц данных нет.";
    if (!isMonthly && !selected.length) {
      const through = salesRows.map(row => row.date).sort().at(-1);
      status += through ? " Отчёт за выбранный день ещё не получен. Последний доступный день — " + periodLabel(through, through) + "." : " Дневные отчёты ещё не получены.";
    } else if (!isMonthly && new Set(selected.map(row => row.date)).size < salesDays) status += " Не все дни периода получены; полный итог пока не рассчитывается.";
  } else status = saved + (source.managed
    ? "Для обновления войдите в Пульт."
    : "Для свежих цифр нажмите «Загрузить продажи», затем «Продолжить с Google».");
  if (isMonthly ? monthlySalesSaveFailed : salesSaveFailed) status += " Устройство не сохранило копию продаж.";
  byId("sales-status").textContent = waitProfit ? waitProfit+' '+status : status;
  if(readOwnerSession()&&window.PultOrders?.paused())byId('sales-status').prepend(window.PultOrders.pauseNote()+' ');
  byId('sales-differences')?.remove();
  if(diff){
    const box=document.createElement('aside');box.id='sales-differences';
    box.style.cssText='white-space:pre-line;overflow-wrap:anywhere;padding:12px;border-left:3px solid #ae762a;background:#fff8e9;color:#674415;font-size:14px;line-height:1.5';
    box.textContent=diff;byId('sales-status').after(box);
  }
  const retry = byId("retry-sales");
  retry.hidden = mode !== "google" || source?.format !== RNP_FORMAT || !navigator.onLine
    || (phase !== "error" && phase !== "connect");
  retry.textContent = (source?.managed ? readOwnerSession() : authorized()) ? "Повторить" : "Загрузить продажи";
  if (isMonthly) {
    const days = salesRows.filter(r=>r.date>=monthStart && r.date<=end);
    wbRates(days,Math.round((Date.parse(end)-Date.parse(monthStart))/86400000)+1,
      salesPhase!=='ready'||phase!=='ready',thisMonth?.net??null);
    byId("sales-net").textContent = money(thisMonth?.net ?? null);
    byId("sales-net-coverage").hidden = true;
    return;
  }

  wbRates(selected,salesDays,!!waitProfit);
  const distinctDays = new Set(selected.map(row => row.date)).size;
  for (const field of Object.keys(salesFields)) {
    const amounts = waitProfit&&['net','margin'].includes(field)?[]:selected.map((row) => row[field]).filter(Number.isInteger);
    const count = amounts.length;
    byId("sales-" + field).textContent = money(distinctDays === salesDays && selected.length === salesDays && count === salesDays ? amounts.reduce((total, value) => total + value, 0) : null);
    const coverage = byId("sales-" + field + "-coverage");
    coverage.hidden = (waitProfit && ["net","margin"].includes(field)) || (count === salesDays && distinctDays === selected.length) || !selected.length;
    coverage.textContent = distinctDays !== selected.length ? "Повтор даты в отчёте WB" : "Дней с данными: " + count + " из " + salesDays;
  }
}

function render() {
  if(!readOwnerSession())byId('wb-order-forecast-detail')?.remove();
  const forecastToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const end = readOwnerSession() ? (days===0?forecastToday:shiftDate(forecastToday,-1)) : days===0?dateKey():yesterday();
  const start = days === 0 ? end : shiftDate(end, 1 - days);
  window.PultProducts?.configure('wb-overview-products',{market:'wb',forecastView:true,mode:'order_forecast',range:{start,end}});
  window.PultOrders?.renderWB(days === 0 ? 'today' : String(days),'Europe/Moscow');
  const apiReport = readOwnerSession() ? window.PultWBFinance?.state()?.calculation : null;
  const apiRows = apiReport?.records?.filter(r=>r.date>=start&&r.date<=end);
  // Closed days use the same financial history as Sales. Never replace a missing
  // financial day with sales API quantities and rolling expense estimates.
  const useFinancial = Boolean(readOwnerSession()) && days > 0;
  const useApi = !useFinancial && apiRows?.length === (days || 1) && (days === 0 || apiRows.every(r=>!r.gaps?.length));
  const beforeOperations=(net,op)=>Number.isSafeInteger(net)&&Number.isSafeInteger(op)?net+op:null;
  const records = useFinancial ? salesRows.map(r=>({...r,operations:null,profit:r.gaps?.length||(source?.managed&&!wbReady(r.date,r.date))?null:beforeOperations(r.net,r.operations)})) : useApi ? apiReport.records.map(r=>({date:r.date,...r.fields,profit:beforeOperations(r.fields.net,r.fields.operations),operations:null,gaps:r.gaps,operations_basis:r.operations_basis})) : mode === "demo" ? rows : googleRows;
  const selected = records.filter(({ date }) => date >= start && date <= end)
    .sort((left, right) => right.date.localeCompare(left.date));
  const count = selected.length;
  const useForecastDetails = useFinancial || useApi || mode === "google" && source?.format === RNP_FORMAT;

  byId("period-label").textContent = periodLabel(start, end);
  for (const toggle of document.querySelectorAll("[data-days]")) {
    toggle.setAttribute("aria-pressed", String(Number(toggle.dataset.days) === days));
  }
  byId("source-status").textContent = sourceText(count);
  byId("retry").hidden = mode !== "google" || googlePhase !== "error";
  byId("return-demo").hidden = mode !== "google";
  byId("return-demo").textContent = source?.managed ? "Выйти и удалить сохранённые цифры" : "Удалить копию и перейти к пробным данным";
  byId("open-source").textContent = readOwnerSession() ? "Аккаунт" : "Войти в Пульт";

  const gaps = [];
  const apiGaps = useApi ? [...new Set(selected.flatMap(r=>r.gaps??[]))] : [];
  const costIncomplete = useFinancial ? selected.some(r=>!Number.isSafeInteger(r.cost)) : useApi ? selected.some(r=>r.cost===null) : useForecastDetails && selected.some(missingForecastCost);
  if (costIncomplete) gaps.push("Себестоимость продаж не подтверждена. Прибыль пока не рассчитана.");
  for (const field of ["profit", "revenue", ...forecastDetails]) {
    const amounts = costIncomplete && ["profit", "cost"].includes(field) ? [] : selected.map((row) => row[field]).filter(Number.isInteger);
    byId("metric-" + field).textContent = money(amounts.length && (!useFinancial || amounts.length===days) ? amounts.reduce((total, value) => total + value, 0) : null);
    if (useForecastDetails && count && forecastDetails.includes(field) && amounts.length < days) {
      gaps.push(labels[field] + ": " + amounts.length + " из " + days + " дней");
    }
  }
  const operationAmounts=selected.map(row=>row.operations);
  byId("metric-operations").textContent=money(operationAmounts.length===(days||1)&&operationAmounts.every(Number.isSafeInteger)?operationAmounts.reduce((sum,value)=>sum+value,0):null);
  byId("metric-operations").closest("article").hidden=true;
  byId("metric-details").textContent = gaps.join(" · ");
  byId("metric-details").hidden = gaps.length === 0;
  const through = count ? " · по " + dateFormat.format(new Date(selected[0].date)) : "";
  byId("coverage").textContent = costIncomplete ? "Расчёт неполный: не подтверждена себестоимость" : count === 0 ? "Нет данных за период"
    : count < days ? "Неполный итог · дней с данными: " + count + " из " + days + through
      : "Данные" + through;
  if (useApi) {
    const stale = Date.now() - Date.parse(apiReport.observed_at) > 75*60000;
    byId("source-status").textContent = "WB API · продажи и возвраты · обновлено " + rateUpdateFormat.format(new Date(apiReport.observed_at)) + " (Екатеринбург)" + (stale ? " · данные устарели" : "");
    document.querySelector("#overview-panel .profit h2").textContent = "Оценка по продажам до операционных расходов";
    byId("coverage").textContent = apiGaps.length ? "Расчёт неполный: " + apiGaps.slice(0,3).join("; ") : "Оценка текущих продаж по нормативам · не прогноз прибыли по заказам и не итог реализации";
    byId("metric-details").hidden = false;
    byId("metric-details").textContent = "Выкупы: " + apiRows.reduce((a,r)=>a+r.quantity,0) + " · возвраты: " + apiRows.reduce((a,r)=>a+r.returns_quantity,0) + ". Себестоимость — по месяцам. Комиссия, логистика и эквайринг — нормативы по артикулам; реклама — день Москвы. Окончательная прибыль уточняется по отчётам реализации WB." + ' Операционные расходы здесь не вычитаются.';
    if (apiGaps.length) byId("metric-profit").textContent = "—";
  } else document.querySelector("#overview-panel .profit h2").textContent = "Оценка по продажам до операционных расходов";
  if (useFinancial) {
    document.querySelector('#overview-panel .profit h2').textContent = 'Прибыль по продажам до операционных расходов';
    byId('source-status').textContent = 'Дневные отчёты реализации WB · день Москвы' + (salesReadAt ? ' · источник обновлён ' + rateUpdateFormat.format(salesReadAt) + ' (Екатеринбург)' : ' · ожидаем источник');
    byId('coverage').textContent = count===days ? 'Продажи по отчёту реализации · не прогноз прибыли по заказам · без повторного вычитания комиссии и эквайринга' : 'Отчёт получен за ' + count + ' из ' + days + ' дней. Полный итог пока не рассчитан.';
    byId('metric-details').hidden = false;
    byId('metric-details').textContent = 'Выкупы: ' + selected.reduce((s,r)=>s+(r.quantity??0),0) + ' · возвраты: ' + selected.reduce((s,r)=>s+(r.returns_quantity??0),0) + '. Выручка и себестоимость — за вычетом возвратов. Комиссия включает эквайринг: он уже удержан из суммы к перечислению. Операционные расходы здесь не вычитаются. Фактическая чистая прибыль с ними — в разделе «Продажи». Начисления WB могут уточняться.';
  }
  document.querySelector('#records-table thead th:nth-child(2)').textContent = 'Прибыль по продажам до операционных расходов';
  for(const cell of document.querySelectorAll('#records-table [data-forecast-column="detail"]'))if(cell.textContent==='Операционные расходы')cell.hidden=true;
  if(useFinancial&&wbWaiting({start,end}))byId('coverage').textContent=wbReady(start,end)?'Предварительный расчёт Пульта · без подтверждения таблицей':wbWaiting({start,end});
  updateChart(records, end);

  byId("journal-note").textContent = mode === "demo" ? "Пробные данные хранятся в этом браузере."
    : source?.format === RNP_FORMAT
      ? "Данные из вкладки «Дневной (РНП)»."
      : "Данные читаются из Google Таблицы.";
  byId("entry-actions").hidden = mode !== "demo";
  byId("backup").hidden = mode !== "demo";
  byId("empty").hidden = count > 0;
  byId("empty-note").textContent = mode === "demo"
    ? "Загрузите выдуманный пример или добавьте пробную запись."
    : "Проверьте выбранный период и состояние подключения.";
  byId("records-table").hidden = count === 0;
  if (useApi) byId("journal-note").textContent = "Оценка по текущим продажам и возвратам. Это не прогноз прибыли по заказам. Прогноз прибыли по заказам этим экраном не рассчитывается.";
  if (useFinancial) byId('journal-note').textContent = 'Отчёт реализации WB и месячная себестоимость. Операционные расходы исключены; чистая прибыль с ними — в разделе «Продажи». Период — Москва.';
  if(readOwnerSession()){
    byId('metric-details').hidden=false;
    byId('metric-details').textContent+=' Этот экран показывает результат продаж. Прогноз прибыли по заказам WB здесь не рассчитывается; показатели заказов выше приведены отдельно.';
  }
  renderRows(selected, useForecastDetails, useFinancial);
  for(const cell of document.querySelectorAll('#records-table th'))if(cell.textContent==='Операционные расходы')cell.hidden=true;
  for(const cell of document.querySelectorAll('#records td[data-label="Операционные расходы"]'))cell.hidden=true;
  renderSales();
  if(readOwnerSession())renderWBOrderForecast(start,end);
}

let wbOrderForecastModel=null;
import('./wb-order-forecast.mjs').then(m=>{wbOrderForecastModel=m;render();});
function renderWBOrderForecast(start,end){
  const state=window.PultWBFinance?.state(),orders=window.PultOrders?.summary('wb',days===0?'today':String(days)),range={start,end};
  const result=wbOrderForecastModel?.forecastWBOrders(state?.parameters,state?.order_forecast_source,orders?.history,range,orders?.snapshot?.advertising)??{net:null,lines:{},rows:[],days:[],gaps:['Загружаем прогноз прибыли по заказам…']};
  document.querySelector('#overview-panel .profit h2').textContent='Прогноз прибыли по заказам до операционных расходов';
  byId('overview-title').textContent='Прогноз прибыли по заказам Wildberries';
  const mapping={profit:result.net,'revenue-before':result.lines.revenue,revenue:result.lines.buyer,commission:result.lines.commission,cost:result.lines.cost};
  for(const [key,value]of Object.entries(mapping))byId('metric-'+key).textContent=money(result.net===null?null:value);
  for(const [id,title]of [['revenue-before','Ожидаемая выручка до СПП'],['revenue','Ожидаемая выручка после СПП'],['cost','Себестоимость ожидаемых выкупов']])byId('metric-'+id).previousElementSibling.textContent=title;
  byId('metric-operations').closest('article').hidden=true;
  byId('coverage').textContent=result.paused?result.gaps[0]:result.net===null?'Прогноз прибыли не рассчитан: '+result.gaps.slice(0,3).join('; '):'Ожидается '+new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(result.expected)+' продаж после возвратов по прогнозу выкупа';
  byId('source-status').textContent='Заказы WB · день Москвы · '+(orders?.note??'ожидаем источник')+' · параметры таблицы '+(result.observed_at?rateUpdateFormat.format(new Date(result.observed_at)):'ещё не получены');
  byId('metric-details').hidden=false;
  const forecastExplanation='Заказы × процент выкупа каждого артикула из «ЮнитТехничкаРНП», с ограничением по уже известным отменам. Возвраты после выкупа оценены по последним 30 завершённым дням (при отсутствии выкупов — по той же категории, затем доступной истории артикула; выборка указана в разборе): выручка и себестоимость уменьшаются, обратная доставка учтена один раз. Выручка — по ценам заказов. Логистика уже включает невыкупы; второй раз не вычитается. Скидка СПП для налогов — по фактическому соотношению цен за 30 дней, при отсутствии истории — по ценам таблицы. Себестоимость — по месяцам, при пустом месяце берётся предыдущий. Некорректный резерв 100% выкупа заменён фактическим средним той же категории; связанная логистика пересчитана по тарифам доставки. Источник указан в разборе. Реклама — фактическая за московский день, хранение — дневной норматив. Налоги учтены. Операционные расходы исключены. Это прогнозная оценка; фактическая прибыль — в «Продажах».';
  byId('metric-details').textContent='Прогноз прибыли по заказам с учётом выкупа, возвратов, рекламы и налогов. До операционных расходов. Фактическая прибыль — в разделе «Продажи».';
  let detail=byId('wb-order-forecast-detail');if(!detail){detail=document.createElement('details');detail.id='wb-order-forecast-detail';byId('metric-details').after(detail);}detail.hidden=!!result.paused;detail.replaceChildren();const summary=document.createElement('summary');summary.textContent='Как рассчитан прогноз прибыли WB';detail.append(summary);const explanation=document.createElement('p');explanation.textContent=forecastExplanation;detail.append(explanation);
  const dl=document.createElement('dl');dl.className='profit-totals';for(const [key,label]of [['revenue','Ожидаемая выручка до СПП'],['commission','Комиссия WB'],['cost','Себестоимость ожидаемых выкупов'],['logistics','Логистика с невыкупами'],['acquiring','Эквайринг'],['tax','НДС и УСН'],['storage','Хранение — норматив'],['ads','Реклама — факт']]){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=money(result.net===null?null:result.lines[key]);dl.append(dt,dd);}detail.append(dl);
  if(result.rows.length){const scroll=document.createElement('div');scroll.className='wb-parameters-scroll';const table=document.createElement('table'),head=table.createTHead().insertRow();for(const title of ['Артикул','Заказы','Выкуп, %','Возвраты, %','Выборка выкупов','Ожидается после возвратов','Месяц себестоимости']){const th=document.createElement('th');th.textContent=title;head.append(th);}const body=table.createTBody();for(const r of result.rows){const tr=body.insertRow();for(const v of [r.article,r.quantity,r.buyout===undefined?'—':(r.buyout*100).toFixed(2)+(r.buyout_basis?.startsWith('category:')?' · '+r.buyout_basis.slice(9):''),r.return_rate===undefined?'—':(r.return_rate*100).toFixed(2),r.return_sample===undefined?'—':r.return_sample+(r.return_basis==='available_history'?' · история артикула':r.return_basis?.startsWith('category:')?' · '+r.return_basis.slice(9)+' · 30 дней':' · артикул · 30 дней'),r.expected.toFixed(2),r.cost_month??'—'])tr.insertCell().textContent=v;}scroll.append(table);detail.append(scroll);}
  const rows=result.days.map(d=>({date:d.date,profit:d.net,'revenue-before':result.net===null?null:d.lines.revenue,revenue:result.net===null?null:d.lines.buyer,commission:result.net===null?null:d.lines.commission,cost:result.net===null?null:d.lines.cost,operations:null}));
  renderRows(rows,true);document.querySelector('#records-table thead th:nth-child(2)').textContent='Прогноз прибыли по заказам до операционных расходов';for(const cell of document.querySelectorAll('#records-table th,#records-table td'))if(cell.textContent==='Операционные расходы'||cell.dataset.label==='Операционные расходы')cell.hidden=true;
  byId('records-table').hidden=!rows.length;byId('journal-note').textContent='Прогноз прибыли по заказам. Дни и статьи не заменяются фактической прибылью продаж.';
  const chartStart=shiftDate(end,-6),chart=wbOrderForecastModel?.forecastWBOrders(state?.parameters,state?.order_forecast_source,orders?.history,{start:chartStart,end},orders?.snapshot?.advertising);
  updateChart(chart?.net!==null?chart?.days.map(d=>({date:d.date,revenue:d.lines.buyer}))??[]:[],end);document.querySelector('#overview-panel .trend figcaption').textContent='Ожидаемая выручка после СПП за 7 дней';
}

function exampleRows() {
  return Array.from({ length: 30 }, (_, index) => {
    const revenue = (index === 0 ? 126400 : 79500 + ((index * 8167) % 51000)) * 100;
    const costs = (index === 0 ? 92750 : 57900 + ((index * 5623) % 39000)) * 100;
    return {
      date: shiftDate(yesterday(), -index), revenue, costs,
      ads: (index === 0 ? 12400 : 6700 + ((index * 975) % 7000)) * 100,
      profit: revenue - costs,
    };
  });
}

function mergedRows(base, incoming) {
  return [...new Map([...base, ...incoming].map((row) => [row.date, row])).values()];
}

function editEntry(record) {
  editingDate = record?.date ?? null;
  entryForm.reset();
  byId("entry-title").textContent = record ? "Изменить запись" : "Добавить запись";
  byId("entry-error").textContent = "";
  entryForm.elements.date.max = yesterday();
  entryForm.elements.date.value = record?.date ?? yesterday();
  for (const field of fields) {
    entryForm.elements[field].value = record ? record[field] / 100 : "";
  }
  entryDialog.showModal();
}

function askConfirmation(title, message, action, callback) {
  const dialog = byId("confirm-dialog");
  const form = dialog.querySelector("form");
  byId("confirm-title").textContent = title;
  byId("confirm-text").textContent = message;
  byId("confirm-action").textContent = action;
  const submit = (event) => {
    event.preventDefault();
    if (event.submitter?.value === "confirm") callback();
    dialog.close();
  };
  form.addEventListener("submit", submit, { once: true });
  dialog.addEventListener("close", () => form.removeEventListener("submit", submit), { once: true });
  dialog.showModal();
}

entryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(entryForm);
  const date = data.get("date");
  const otherRows = rows.filter((record) => record.date !== editingDate);
  const record = { date };
  for (const field of fields) record[field] = Math.round(Number(data.get(field)) * 100);

  if (otherRows.some((row) => row.date === date)) {
    byId("entry-error").textContent = "Запись за эту дату уже есть. Измените её в списке.";
    return;
  }
  try {
    validatedRows([record]);
  } catch (error) {
    byId("entry-error").textContent = error.message;
    return;
  }
  const age = Math.round((Date.parse(yesterday()) - Date.parse(date)) / DAY) + 1;
  if (persist([...otherRows, record])) {
    if (age > days && age <= 30) days = age <= 7 ? 7 : 30;
    render();
    entryDialog.close();
    showNotice(age > 30 ? "Запись сохранена. Она за пределами последних 30 дней и входит в резервную копию." : "Запись сохранена.");
  }
});

byId("records").addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || mode !== "demo") return;
  const date = button.closest("tr").dataset.date;
  if (button.dataset.action === "edit") {
    editEntry(rows.find((row) => row.date === date));
    return;
  }
  askConfirmation("Удалить запись?", "Запись за " + dateFormat.format(new Date(date)) + " будет удалена.", "Удалить запись", () => {
    if (persist(rows.filter((row) => row.date !== date))) showNotice("Запись удалена.");
  });
});

document.querySelectorAll("[data-days]").forEach((button) => {
  button.addEventListener("click", () => {
    days = Number(button.dataset.days);
    render();
  });
});
document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});
byId("add-entry").addEventListener("click", () => editEntry());
byId("load-demo").addEventListener("click", () => {
  const added = mergedRows(exampleRows(), rows);
  if (persist(added)) showNotice("Пример загружен. Существующие записи сохранены.");
});

byId("download").addEventListener("click", () => {
  const json = JSON.stringify({ version: 1, records: rows }, null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "pult-upravleniya-" + dateKey() + ".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showNotice("Резервная копия скачивается.");
});

byId("upload").addEventListener("click", () => byId("backup-file").click());

byId("backup-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  let incoming;
  try {
    if (file.size > 4_000_000) throw new Error("Файл слишком большой.");
    const backup = JSON.parse(await file.text());
    if (backup?.version !== 1) throw new Error("Это не резервная копия «Пульта управления».");
    incoming = validatedRows(backup.records);
  } catch (error) {
    showNotice(error instanceof SyntaxError ? "Не удалось прочитать файл JSON." : error.message, true);
    return;
  }

  const apply = () => {
    if (persist(mergedRows(rows, incoming))) showNotice("Копия загружена. Записей в файле: " + incoming.length + ".");
  };
  if (incoming.some((entry) => rows.some((row) => row.date === entry.date))) {
    askConfirmation("Загрузить копию?", "Записи с совпадающими датами будут заменены версиями из файла.", "Загрузить", apply);
  } else {
    apply();
  }
});

function sheetDate(value) {
  if (typeof value === "number" && Number.isInteger(value)) return shiftDate("1899-12-30", value);
  if (typeof value !== "string") return null;
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value.trim());
  return match ? [match[3], match[2].padStart(2, "0"), match[1].padStart(2, "0")].join("-") : value.trim();
}

function parseSheet(values, format) {
  const optionalFields = format === RNP_FORMAT ? forecastDetails : [];
  const records = [];
  let skipped = 0;
  for (const line of values) {
    if (line.every((cell) => cell === "")) continue;
    const cells = line.slice(1, 5);
    if (cells.length !== 4 || cells.some((value) => typeof value !== "number" || !Number.isFinite(value))) {
      skipped += 1;
      continue;
    }
    const record = { date: sheetDate(line[0]) };
    fields.forEach((field, index) => { record[field] = Math.round(cells[index] * 100); });
    optionalFields.forEach((field, index) => {
      const value = line[fields.length + 1 + index];
      record[field] = Number.isFinite(value) ? Math.round(value * 100) : null;
    });
    records.push(record);
  }
  return { records: validatedRows(records, format), skipped };
}

function missingForecastCost(row) {
  return row["revenue-before"] > 0 && (!Number.isInteger(row.cost) || row.cost === 0);
}

function parseRnpSheet(valueRanges) {
  if (valueRanges?.length !== RNP_SOURCE_ROWS.length) {
    throw new Error("Google Таблица вернула неполный набор показателей РНП.");
  }
  const [dates, revenue, profit, ads, sellingCosts, revenueBefore, commission, cost] =
    valueRanges.map((range) => range.values?.[0] ?? []);
  const rows = dates.map((date, index) => {
    const adSpend = ads[index];
    const baseCost = sellingCosts[index];
    const total = Number.isFinite(adSpend) && Number.isFinite(baseCost) ? baseCost + adSpend : null;
    return date === "" || date == null
      ? []
      : [date, revenue[index], profit[index], total, adSpend, revenueBefore[index], commission[index], cost[index]];
  });
  return parseSheet(rows, RNP_FORMAT);
}

function parseSalesSheet(rows) {
  const [starts = [], ends = []] = rows;
  const records = new Map();
  starts.forEach((value, index) => {
    const date = sheetDate(value);
    // The sheet also has period totals, which would duplicate daily amounts.
    if (!validDate(date) || date !== sheetDate(ends[index]) || records.has(date)) return;
    const record = { date };
    for (const [field, row] of Object.entries(salesFields)) {
      const amount = rows[row - SALES_FIRST_ROW]?.[index];
      record[field] = Number.isFinite(amount) ? Math.round(amount * 100) : null;
    }
    // B33 controls whether the sheet subtracts overhead in row 96.
    const enabled = rows[33-SALES_FIRST_ROW]?.[0];
    record.margin = enabled === true ? wbAfterTax(record) : enabled === false ? record.net : null;
    if (enabled !== true || !Number.isSafeInteger(record.operations)) record.net = null;
    records.set(date, record);
  });
  return [...records.values()];
}

function googleStatus(phase, message) {
  googlePhase = phase;
  googleMessage = message;
  render();
}

function loadGoogleLibrary() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!googleScript) {
    googleScript = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      const fail = () => {
        clearTimeout(timeout);
        script.remove();
        googleScript = null;
        reject(new Error("Не удалось открыть окно Google. Проверьте подключение к интернету."));
      };
      const timeout = setTimeout(fail, 12000);
      script.onload = () => {
        if (!window.google?.accounts?.oauth2) return fail();
        clearTimeout(timeout);
        resolve();
      };
      script.onerror = fail;
      document.head.append(script);
    });
  }
  return googleScript;
}

function authorized() {
  return authorization && authorization.expires > Date.now();
}

function saveSourcePreference() {
  try {
    localStorage.setItem(SOURCE_KEY, JSON.stringify({ ...source, active: mode === "google" }));
  } catch {
    showNotice("Браузер не сохранил настройки подключения.", true);
  }
}

function sourceIdentity({ client, sheetId, format, range }) {
  const identity = [client, sheetId, format, range];
  // Keep snapshots when the same profit metric moves to a different row.
  if (format === RNP_FORMAT) identity.push(RNP_SNAPSHOT_PROFIT_VERSION);
  return JSON.stringify(identity);
}

function readSheetSnapshot(key) {
  const snapshot = JSON.parse(localStorage.getItem(key));
  if (snapshot?.source !== sourceIdentity(source) || !Array.isArray(snapshot.records)) return null;
  const savedAt = new Date(snapshot.loadedAt);
  if (!snapshot.loadedAt || !Number.isFinite(savedAt.getTime())) return null;
  return { savedAt, records: snapshot.records };
}

function restoreSheetSnapshot() {
  const overview = readSheetSnapshot(SHEET_SNAPSHOT_KEY);
  if (overview) {
    googleRows = validatedRows(overview.records, source.format);
    lastRead = overview.savedAt;
  }
  const sales = readSheetSnapshot(SALES_SNAPSHOT_KEY);
  if (sales) {
    salesRows = sales.records.filter((row) => validDate(row?.date));
    salesReadAt = sales.savedAt;
  }
  const month = readSheetSnapshot(MONTHLY_SALES_KEY);
  const latest = month?.records.find((row) => row?.date === currentMonthStart());
  if (latest) {
    monthlySales = { date: latest.date, net: Number.isSafeInteger(latest.net) ? latest.net : null, loadedAt: month.savedAt };
  }
}

function saveSheetSnapshot(key, records, loadedAt, daysToKeep) {
  const latestDate = dateKey(loadedAt);
  const oldestDate = shiftDate(latestDate, -daysToKeep);
  localStorage.setItem(key, JSON.stringify({
    source: sourceIdentity(source),
    loadedAt: loadedAt.toISOString(),
    records: records.filter(({ date }) => date >= oldestDate && date <= latestDate),
  }));
}

function clearSheetSnapshot() {
  googleRows = [];
  lastRead = null;
  salesRows = [];
  salesReadAt = null;
  salesPhase = "connect";
  salesProblem = "";
  salesSaveFailed = false;
  monthlySales = null;
  monthlySalesPhase = "connect";
  monthlySalesProblem = "";
  monthlySalesSaveFailed = false;
  try {
    localStorage.removeItem(SHEET_SNAPSHOT_KEY);
    localStorage.removeItem(SALES_SNAPSHOT_KEY);
    localStorage.removeItem(MONTHLY_SALES_KEY);
  } catch {
    return false;
  }
  return true;
}

async function fetchSales(valuesUrl, request, token) {
  const url = new URL(valuesUrl + "/" + encodeURIComponent(SALES_RANGE));
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
  let httpStatus;
  try {
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      httpStatus = response.status;
      throw new Error("Google Sheets request failed");
    }
    const values = await response.json();
    if (request !== requestNumber || mode !== "google") return;
    salesRows = parseSalesSheet(values.values ?? []);
    salesReadAt = new Date();
    salesPhase = "ready";
  } catch {
    if (request !== requestNumber || mode !== "google") return;
    salesPhase = "error";
    if (httpStatus === 401) {
      authorization = null;
      salesProblem = "Разрешение Google истекло. Нажмите «Загрузить продажи».";
    } else if (httpStatus === 403) {
      salesProblem = "Google не дал доступ к таблице. Проверьте, какой аккаунт Google подключён.";
    } else {
      salesProblem = "Не удалось прочитать «Недельную динамику»"
        + (httpStatus ? " (ошибка Google " + httpStatus + ")." : ". Проверьте интернет и попробуйте снова.");
    }
  }
  if (salesPhase === "ready") {
    salesSaveFailed = false;
    try {
      saveSheetSnapshot(SALES_SNAPSHOT_KEY, salesRows, salesReadAt, 7);
    } catch {
      salesSaveFailed = true;
    }
  }
  renderSales();
}

async function fetchMonthlySales(valuesUrl, request, token) {
  const date = currentMonthStart();
  const url = new URL(valuesUrl + ":batchGet");
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
  for (const range of MONTHLY_SALES_RANGES) url.searchParams.append("ranges", range);
  monthlySalesPhase = "loading";
  renderSales();
  let httpStatus;
  try {
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      httpStatus = response.status;
      throw new Error("Google Sheets request failed");
    }
    const values = await response.json();
    if (request !== requestNumber || mode !== "google") return;
    const [starts, profits] = values.valueRanges ?? [];
    if (!starts || !profits) throw new Error("Monthly rows not returned");
    const index = (starts.values?.[0] ?? []).findIndex((value) => sheetDate(value) === date);
    const value = profits.values?.[0]?.[index];
    const net = Number.isFinite(value) ? Math.round(value * 100) : null;
    const loadedAt = new Date();
    monthlySales = { date, net, loadedAt };
    monthlySalesPhase = "ready";
    monthlySalesSaveFailed = false;
    try {
      saveSheetSnapshot(MONTHLY_SALES_KEY, [{ date, net }], loadedAt, 31);
    } catch {
      monthlySalesSaveFailed = true;
    }
  } catch {
    if (request !== requestNumber || mode !== "google") return;
    monthlySalesPhase = "error";
    if (httpStatus === 401) {
      authorization = null;
      monthlySalesProblem = "Разрешение Google истекло. Нажмите «Загрузить продажи».";
    } else {
      monthlySalesProblem = "Не удалось прочитать «P&L26»"
        + (httpStatus ? " (ошибка Google " + httpStatus + ")." : ". Проверьте интернет и попробуйте снова.");
    }
  }
  renderSales();
}

function refreshMonthlySales() {
  if (source?.managed) return void refreshOwnerDashboard();
  if (!authorized() || mode !== "google" || source.format !== RNP_FORMAT || !navigator.onLine) return;
  const valuesUrl = "https://sheets.googleapis.com/v4/spreadsheets/" + source.sheetId + "/values";
  void fetchMonthlySales(valuesUrl, requestNumber, authorization.token);
}

function readOwnerSession() {
  try {
    const session = JSON.parse(localStorage.getItem(PULT_SESSION_KEY));
    return session?.refresh_token && session?.access_token ? session : null;
  } catch {
    return null;
  }
}

async function requestOwnerSession(grant, body) {
  const response = await fetch(PULT_SUPABASE_URL + "/auth/v1/token?grant_type=" + grant, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { apikey: PULT_SUPABASE_PUBLIC_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error("Supabase Auth request failed");
    error.status = response.status;
    throw error;
  }
  const { access_token, refresh_token, expires_at, expires_in } = await response.json();
  if (!access_token || !refresh_token) throw new Error("Supabase Auth token missing");
  return { access_token, refresh_token, expires_at: expires_at ?? Date.now() / 1000 + expires_in };
}

async function renewOwnerSession(previous, attempt) {
  const renew = async () => {
    const latest = readOwnerSession();
    if (attempt !== requestNumber || !latest) return null;
    if (latest.refresh_token !== previous.refresh_token && latest.expires_at > Date.now() / 1000 + 30) return latest;
    const session = await requestOwnerSession("refresh_token", { refresh_token: latest.refresh_token });
    if (attempt !== requestNumber || readOwnerSession()?.refresh_token !== latest.refresh_token) return null;
    localStorage.setItem(PULT_SESSION_KEY, JSON.stringify(session));
    return session;
  };
  return navigator.locks ? navigator.locks.request(PULT_SESSION_KEY, renew) : renew();
}

async function fetchOwnerDashboard(session) {
  const response = await fetch(PULT_SUPABASE_URL + "/functions/v1/pult-metrics", {
    cache: "no-store", signal: AbortSignal.timeout(30000),
    headers: { apikey: PULT_SUPABASE_PUBLIC_KEY, Authorization: "Bearer " + session.access_token },
  });
  if (!response.ok) {
    const error = new Error("Supabase dashboard request failed");
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function requestOwnerQueue(body, isCurrent = () => true, endpoint = "pult-approvals", snapshotTag = null) {
  if (!navigator.onLine) throw Object.assign(new Error("offline"), { status: 0 });
  let session = readOwnerSession();
  if (!session) throw Object.assign(new Error("sign_in_required"), { status: 401 });
  const attempt = requestNumber;
  if (session.expires_at <= Date.now() / 1000 + 30) session = await renewOwnerSession(session, attempt);
  if (!session) throw Object.assign(new Error("sign_in_required"), { status: 401 });
  for (let retry = 0; retry < 2; retry++) {
    if (attempt !== requestNumber || !readOwnerSession() || !isCurrent()) {
      throw Object.assign(new Error("session_changed"), { status: 401 });
    }
    const response = await fetch(PULT_SUPABASE_URL + "/functions/v1/" + endpoint, {
      method: body ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(25000),
      headers: { apikey: PULT_SUPABASE_PUBLIC_KEY, Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json", ...(snapshotTag ? {"If-None-Match":snapshotTag} : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 401 && retry === 0) {
      if (attempt !== requestNumber || !isCurrent()) throw Object.assign(new Error("session_changed"), { status: 401 });
      session = await renewOwnerSession(session, attempt);
      if (session) continue;
    }
    const view = endpoint === "pult-approvals?mode=view-v1";
    const etag = view ? (response.headers.get("ETag") || "").replace(/^W\//,"") : "";
    if (view && response.status === 304 && snapshotTag && etag === snapshotTag) return {unchanged:true};
    if (!response.ok) throw Object.assign(new Error("queue_request_failed"), { status: response.status });
    const text = await response.text();
    window.PultTraffic.record(new TextEncoder().encode(text).length);
    const payload = JSON.parse(text);
    if (view && payload.mode !== "view-v1") throw new Error("invalid_approval_snapshot");
    return view ? {...payload,etag:/^"[a-f0-9]{64}"$/.test(etag) ? etag : ""} : payload;
  }
  throw Object.assign(new Error("sign_in_required"), { status: 401 });
}

let dashboardSignature='';
function dashboardKey(data) {
  return JSON.stringify([data.forecast.valueRanges,data.sales.records??data.sales.values,
    data.sales.source_observed_at??data.sales.observed_at,data.sales.error,data.month.valueRanges,currentMonthStart()]);
}
function applyOwnerDashboard(data) {
  const overview = parseRnpSheet(data.forecast.valueRanges);
  const sales = Array.isArray(data.sales.records) ? data.sales.records.filter(row => validDate(row.date)).map(row=>({
    ...row, margin: wbAfterTax(row)
  })) : parseSalesSheet(data.sales.values);
  const monthStart = currentMonthStart();
  const [starts, profits] = data.month.valueRanges;
  const monthIndex = (starts.values?.[0] ?? []).findIndex((value) => sheetDate(value) === monthStart);
  const monthProfit = profits.values?.[0]?.[monthIndex];
  const net = Number.isFinite(monthProfit) ? Math.round(monthProfit * 100) : null;
  const loadedAt = new Date();

  source = { client: "supabase", sheetId: "owner", format: RNP_FORMAT, range: "", managed: true };
  mode = "google";
  authorization = null;
  googleRows = overview.records;
  if (!data.sales.error) {
    wbProfitStamp = data.sales.source_observed_at??null;
    salesRows = sales;
    salesReadAt = data.sales.source_observed_at || data.sales.observed_at ? new Date(data.sales.source_observed_at || data.sales.observed_at) : loadedAt;
  }
  lastRead = loadedAt;
  monthlySales = { date: monthStart, net, loadedAt };
  monthlySalesPhase = "ready";salesPhase = data.sales.error ? "error" : "ready";salesProblem = data.sales.error || "";
  salesSaveFailed = monthlySalesSaveFailed = false;
  try {
    saveSheetSnapshot(SHEET_SNAPSHOT_KEY, googleRows, loadedAt, 30);
    if (!data.sales.error) saveSheetSnapshot(SALES_SNAPSHOT_KEY, salesRows, salesReadAt, 7);
    saveSheetSnapshot(MONTHLY_SALES_KEY, [{ date: monthStart, net }], loadedAt, 31);
    showNotice("");
  } catch {
    showNotice("Устройство не сохранило показатели для следующего запуска.", true);
  }
  saveSourcePreference();
  googleStatus("ready", "");
  dashboardSignature=dashboardKey(data);
}

async function refreshOwnerDashboard(newSession) {
  if (!navigator.onLine) return false;
  if (ownerRefresh && !newSession) return ownerRefresh;
  const session = newSession ?? readOwnerSession();
  if (!session) return false;
  const attempt = ++requestNumber;
  if (source?.managed) {
    salesPhase = monthlySalesPhase = "loading";
    googleStatus("loading", "Обновляем показатели…");
  }
  const pending = (async () => {
    let active = session;
    try {
      if (!newSession && active.expires_at <= Date.now() / 1000 + 30) active = await renewOwnerSession(active, attempt);
      if (!active || attempt !== requestNumber) return false;
      let data;
      try {
        data = await fetchOwnerDashboard(active);
      } catch (error) {
        if (newSession || error.status !== 401) throw error;
        active = await renewOwnerSession(active, attempt);
        if (!active || attempt !== requestNumber) return false;
        data = await fetchOwnerDashboard(active);
      }
      if (attempt !== requestNumber) return false;
      applyOwnerDashboard(data);
      if (newSession) localStorage.setItem(PULT_SESSION_KEY, JSON.stringify(active));
      return true;
    } catch (error) {
      if (attempt !== requestNumber) return false;
      if (!newSession && [400, 401, 403].includes(error.status)) {
        // A forecast failure is not proof that the owner's saved login expired.
        let denied = false;
        try { await verifyOwnerAccess(active); }
        catch (accessError) { denied = [400, 401, 403].includes(accessError.status); }
        if (attempt !== requestNumber) return false;
        if (denied) localStorage.removeItem(PULT_SESSION_KEY);
      }
      if (source?.managed) {
        const signIn = !readOwnerSession();
        salesPhase = monthlySalesPhase = signIn ? "connect" : "error";
        const message = signIn ? "Для обновления войдите в Пульт." : "Сервис обновления временно недоступен. Пульт покажет последнюю копию.";
        salesProblem = monthlySalesProblem = message;
        googleStatus(signIn ? "connect" : "error", message);
      }
      return false;
    }
  })();
  ownerRefresh = pending;
  try {
    return await pending;
  } finally {
    if (ownerRefresh === pending) ownerRefresh = null;
    window.dispatchEvent(new CustomEvent("pult-session", {
      detail: { dashboardOnly: !newSession && (readOwnerSession()?.access_token === session.access_token ||
        window.PultTraffic.sameSession({ key: PULT_SESSION_KEY, oldValue: JSON.stringify(session),
          newValue: JSON.stringify(readOwnerSession()) })) }
    }));
  }
}

async function refreshSheet() {
  if (source?.managed) return refreshOwnerDashboard();
  if (!authorized()) {
    salesPhase = "connect";
    monthlySalesPhase = "connect";
    googleStatus("connect", "Для свежих цифр откройте ручное подключение и нажмите «Продолжить с Google».");
    return;
  }
  const request = ++requestNumber;
  const { sheetId, range, format } = source;
  const token = authorization.token;
  const rnp = format === RNP_FORMAT;
  const valuesUrl = "https://sheets.googleapis.com/v4/spreadsheets/" + sheetId + "/values";
  if (rnp) {
    salesPhase = "loading";
    void fetchSales(valuesUrl, request, token);
    if (salesPeriod === "month") void fetchMonthlySales(valuesUrl, request, token);
    else if (monthlySalesPhase === "loading") monthlySalesPhase = "connect";
  }
  googleStatus("loading", "Загружаем данные из Google Таблицы…");
  try {
    const url = new URL(valuesUrl + (rnp ? ":batchGet" : "/" + encodeURIComponent(range)));
    url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
    if (rnp) {
      for (const row of RNP_SOURCE_ROWS) {
        url.searchParams.append("ranges", "'Дневной (РНП)'!G" + row + ":BR" + row);
      }
    }
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(12000),
    });
    if (request !== requestNumber || mode !== "google") return;
    if (response.status === 401) {
      authorization = null;
      googleStatus("connect", "Разрешение Google истекло. Подключите таблицу снова.");
      return;
    }
    if (!response.ok) {
      const message = response.status === 403 ? "Google не дал доступ к таблице. Проверьте разрешение и выбранный аккаунт."
        : "Не удалось прочитать Google Таблицу. Проверьте ссылку, диапазон и подключение.";
      throw new Error(message);
    }
    const values = await response.json();
    const data = rnp ? parseRnpSheet(values.valueRanges) : parseSheet(values.values ?? []);
    if (request !== requestNumber || mode !== "google") return;
    googleRows = data.records;
    lastRead = new Date();
    try {
      saveSheetSnapshot(SHEET_SNAPSHOT_KEY, googleRows, lastRead, 30);
    } catch {
      googleStatus("ready", "");
      showNotice("Устройство не сохранило показатели для следующего запуска.", true);
      return;
    }
    googleStatus("ready", "");
    showNotice(data.skipped ? "Дней с неполными суммами пропущено: " + data.skipped + "." : "");
  } catch (error) {
    if (request === requestNumber && mode === "google") {
      googleStatus("error", error.name === "TimeoutError" || error instanceof TypeError
        ? "Google Таблица не ответила. Проверьте интернет и повторите попытку."
        : error.message);
    }
  }
}

function renderSourceFormat() {
  const rnp = sourceForm.elements.format.value === RNP_FORMAT;
  byId("source-range").hidden = rnp;
  sourceForm.elements.range.disabled = rnp;
  byId("source-format-note").textContent = rnp
    ? "Сводка читает вкладку «Дневной (РНП)», а продажи — «Недельную динамику»."
    : "Порядок столбцов: дата, выручка, прибыль, общие затраты, реклама. Суммы в рублях.";
}

function fillSheetSetup(settings) {
  sourceForm.elements.client.value = settings.client;
  sourceForm.elements.sheet.value = "https://docs.google.com/spreadsheets/d/" + settings.sheetId + "/edit";
  sourceForm.elements.format.value = settings.format ?? "rows";
  sourceForm.elements.range.value = settings.range ?? "";
  renderSourceFormat();
}

sourceForm.elements.format.addEventListener("change", renderSourceFormat);
function openSheetSetup() {
  // Old Google setup links and recovery buttons now use the saved Pult login.
  openOwnerDialog();
}

function sheetSetupFromLink(url = new URL(location.href)) {
  const appRoot = new URL("./", location.href);
  if (url.origin !== appRoot.origin
    || (url.pathname !== appRoot.pathname && url.pathname !== new URL("index.html", appRoot).pathname)) {
    return null;
  }
  const parameters = new URLSearchParams(url.hash.slice(1));
  if (parameters.get("connect") !== "rnp") return null;
  const client = parameters.get("client") ?? "";
  const sheetId = parameters.get("sheet") ?? "";
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(client) || !/^[\w-]{1,128}$/.test(sheetId)) {
    return null;
  }
  return { client, sheetId, format: RNP_FORMAT };
}

byId("apply-setup-link").addEventListener("click", () => {
  let imported = null;
  const pasted = sourceForm.elements.setup.value;
  const address = pasted.match(/https?:\/\/[^\s<>"']+/i)?.[0];
  try {
    if (address) imported = sheetSetupFromLink(new URL(address));
  } catch {
    // The text was not a URL.
  }
  byId("source-setup-status").textContent = "";
  if (!imported) {
    byId("source-error").textContent = "Вставьте ссылку подключения «Пульта управления».";
    return;
  }
  byId("source-error").textContent = "";
  fillSheetSetup(imported);
  sourceForm.elements.setup.value = "";
  byId("source-setup-status").textContent = "Настройки подставлены. Нажмите «Продолжить с Google».";
});

const ownerDialog = byId("owner-dialog");
const ownerForm = byId("owner-form");
let ownerLoginGeneration = 0;
function openOwnerDialog() {
  ownerLoginGeneration += 1;
  if (sourceDialog.open) sourceDialog.close();
  const signed = Boolean(readOwnerSession());
  ownerForm.hidden = signed;
  byId("owner-account").hidden = !signed;
  ownerDialog.setAttribute("aria-labelledby", signed ? "owner-account-title" : "owner-title");
  byId("owner-error").textContent = "";
  ownerForm.querySelector('[type="submit"]').disabled = false;
  if (!ownerDialog.open) ownerDialog.showModal();
}
ownerDialog.addEventListener("close", () => {
  ownerLoginGeneration += 1;
  ownerForm.elements.password.value = "";
});
byId("open-source").addEventListener("click", openOwnerDialog);
byId("owner-refresh").addEventListener("click", () => {
  ownerDialog.close();
  void refreshOwnerDashboard();
});
byId("owner-logout").addEventListener("click", () => {
  ownerDialog.close();
  byId("return-demo").click();
});
async function verifyOwnerAccess(session) {
  const response = await fetch(PULT_SUPABASE_URL + "/functions/v1/pult-campaigns?session=1", {
    cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { apikey: PULT_SUPABASE_PUBLIC_KEY, Authorization: "Bearer " + session.access_token },
  });
  if (!response.ok) throw Object.assign(new Error("owner_access_denied"), {status:response.status});
  if ((await response.json()).owner !== true) throw new Error("invalid_owner_access");
}
function finishOwnerLogin(session) {
  requestNumber += 1;
  localStorage.setItem(PULT_SESSION_KEY, JSON.stringify(session));
  source = {client:"supabase", sheetId:"owner", format:RNP_FORMAT, range:"", managed:true};
  mode = "google";
  googleRows = []; salesRows = []; monthlySales = null;
  try { restoreSheetSnapshot(); } catch { /* A broken metric copy must not cancel sign-in. */ }
  saveSourcePreference();
  ownerDialog.close();
  render();
  window.PultMarkets?.start();
  // Authentication is independent of forecast/Google availability.
  void refreshOwnerDashboard();
  window.dispatchEvent(new Event("pult-session"));
}
let recoverySession = null;
let recoveryGeneration = 0;
const recoveryDialog = byId("owner-recovery-dialog");
const recoveryForm = byId("owner-recovery-form");
recoveryDialog.addEventListener("close", () => {
  recoveryGeneration += 1;
  recoverySession = null;
  recoveryForm.reset();
});
async function openRecovery(session) {
  if (ownerDialog.open) ownerDialog.close();
  const attempt = ++recoveryGeneration;
  recoverySession = null;
  recoveryForm.reset();
  recoveryForm.querySelector('[type="submit"]').disabled = true;
  byId("recovery-error").textContent = "Проверяем ссылку…";
  recoveryDialog.showModal();
  try {
    if (session.invalid || session.expires_at <= Date.now()/1000) throw Error("expired");
    await verifyOwnerAccess(session);
    if (attempt !== recoveryGeneration || !recoveryDialog.open) return;
    recoverySession = session;
    byId("recovery-error").textContent = "";
    recoveryForm.querySelector('[type="submit"]').disabled = false;
  } catch {
    if (attempt !== recoveryGeneration) return;
    byId("recovery-error").textContent = "Ссылка недействительна или истекла. Закройте окно и запросите новую ссылку через «Создать или восстановить пароль».";
  }
}
byId("owner-recover").addEventListener("click", async () => {
  const email = ownerForm.elements.email;
  if (!email.reportValidity()) return;
  const attempt = ownerLoginGeneration;
  const button = byId("owner-recover");
  button.disabled = true;
  byId("owner-error").textContent = "";
  try {
    const target = new URL("./", location.href).href;
    const response = await fetch(PULT_SUPABASE_URL + "/auth/v1/recover?redirect_to=" + encodeURIComponent(target), {
      method:"POST", cache:"no-store", signal:AbortSignal.timeout(15000),
      headers:{apikey:PULT_SUPABASE_PUBLIC_KEY,"Content-Type":"application/json"},
      body:JSON.stringify({email:email.value.trim()}),
    });
    if (!response.ok) throw Error("recovery_failed");
    if (attempt === ownerLoginGeneration) byId("owner-error").textContent = "Если адрес подключён к Пульту, на него придёт письмо. Откройте ссылку и задайте свой пароль. Проверьте также папку «Спам».";
  } catch {
    if (attempt === ownerLoginGeneration) byId("owner-error").textContent = "Не удалось запросить письмо. Проверьте интернет и попробуйте позже.";
  } finally {button.disabled = false;}
});
recoveryForm.addEventListener("submit", async event => {
  event.preventDefault();
  const session = recoverySession;
  if (!session) return;
  const password = recoveryForm.elements.password.value;
  if (password !== recoveryForm.elements.confirm.value) {
    byId("recovery-error").textContent = "Пароли не совпадают.";
    return;
  }
  const attempt = recoveryGeneration;
  const button = recoveryForm.querySelector('[type="submit"]');
  button.disabled = true;
  byId("recovery-error").textContent = "";
  try {
    const response = await fetch(PULT_SUPABASE_URL + "/auth/v1/user", {
      method:"PUT", cache:"no-store", signal:AbortSignal.timeout(15000),
      headers:{apikey:PULT_SUPABASE_PUBLIC_KEY,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},
      body:JSON.stringify({password}),
    });
    if (!response.ok) throw Error("password_change_failed");
    if (attempt !== recoveryGeneration || !recoveryDialog.open) return;
    recoveryDialog.close();
    finishOwnerLogin(session);
  } catch {
    if (attempt === recoveryGeneration) byId("recovery-error").textContent = "Не удалось подтвердить сохранение пароля. Попробуйте войти с новым паролем; если не получится — запросите новую ссылку.";
  } finally {
    recoveryForm.reset();
    if (attempt === recoveryGeneration) button.disabled = false;
  }
});
ownerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = ownerForm.querySelector('[type="submit"]');
  const attempt = ++ownerLoginGeneration;
  button.disabled = true;
  byId("owner-error").textContent = "";
  try {
    const form = new FormData(ownerForm);
    const session = await requestOwnerSession("password", {
      email: String(form.get("email")).trim(), password: form.get("password"),
    });
    await verifyOwnerAccess(session);
    if (attempt !== ownerLoginGeneration || !ownerDialog.open) return;
    finishOwnerLogin(session);
  } catch (error) {
    if (attempt !== ownerLoginGeneration) return;
    byId("owner-error").textContent = error.status === 403
      ? "Этот аккаунт не имеет доступа к Пульту."
      : "Вход не удался. Проверьте почту, пароль и интернет.";
  } finally {
    if (attempt === ownerLoginGeneration) {
      ownerForm.elements.password.value = "";
      button.disabled = false;
    }
  }
});

sourceForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!window.google?.accounts?.oauth2) return;
  const input = new FormData(sourceForm);
  const client = input.get("client").trim();
  const sheetUrl = new URL(input.get("sheet").trim());
  const sheetId = /^\/spreadsheets\/d\/([\w-]+)(?:\/|$)/.exec(sheetUrl.pathname)?.[1];
  const format = input.get("format") === RNP_FORMAT ? RNP_FORMAT : "rows";
  const range = (input.get("range") ?? "").trim();
  if (sheetUrl.origin !== "https://docs.google.com" || !sheetId || (format !== RNP_FORMAT && !range.includes("!"))
      || !/^[\w-]+\.apps\.googleusercontent\.com$/.test(client)) {
    byId("source-error").textContent = "Проверьте ссылку, идентификатор Google и диапазон с названием вкладки.";
    return;
  }
  const pendingSource = { client, sheetId, range, format };
  const attempt = ++requestNumber;
  const submit = sourceForm.querySelector("[type=submit]");
  submit.disabled = true;
  byId("source-error").textContent = "";

  function fail() {
    submit.disabled = false;
    if (attempt === requestNumber && sourceDialog.open) {
      byId("source-error").textContent = "Google не выдал разрешение. Выберите аккаунт с доступом к таблице и повторите попытку.";
    }
  }

  try {
    window.google.accounts.oauth2.initTokenClient({
      client_id: client,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      error_callback: fail,
      callback: (response) => {
        if (attempt !== requestNumber || !sourceDialog.open) {
          submit.disabled = false;
          return;
        }
        if (!response.access_token) return fail();
        submit.disabled = false;
        if (!source || sourceIdentity(source) !== sourceIdentity(pendingSource)) clearSheetSnapshot();
        source = pendingSource;
        authorization = {
          token: response.access_token,
          expires: Date.now() + Math.max(0, Number(response.expires_in) - 15) * 1000,
        };
        mode = "google";
        saveSourcePreference();
        if (sheetSetupFromLink()) history.replaceState(history.state, "", location.pathname + location.search);
        sourceDialog.close();
        refreshSheet();
      },
    }).requestAccessToken();
  } catch {
    fail();
  }
});

byId("retry").addEventListener("click", refreshSheet);
byId("retry-sales").addEventListener("click", () => {
  if (source?.managed && !readOwnerSession()) openOwnerDialog();
  else if (source?.managed) void refreshOwnerDashboard();
  else if (!authorized()) openSheetSetup();
  else if (salesPeriod === "month") refreshMonthlySales();
  else refreshSheet();
});
byId("show-overview").addEventListener("click", () => showSales(false));
byId("show-sales").addEventListener("click", () => showSales(true));
byId("show-parameters").addEventListener("click", () => showView("parameters"));
byId('show-booking').addEventListener('click',()=>showView('booking'));
window.PultBooking.mount((body,current)=>requestOwnerQueue(body,current,'pult-booking'),()=>Boolean(readOwnerSession()));
for(const section of ['prices','promotions'])byId('show-'+section).addEventListener('click',()=>showView(section));
window.addEventListener('pult-session',e=>{if(!e.detail?.dashboardOnly && !byId('pricing-panel').hidden)showView('overview')});
byId('show-tests').addEventListener('click',()=>showView('tests'));
window.PultMarketTests.mount((query,current,body)=>requestOwnerQueue(body,current,'pult-abtests'+query),()=>Boolean(readOwnerSession()),
  (market,body,current)=>requestOwnerQueue(body,current,market==='wb'?'pult-campaigns':'pult-markets?market=ozon'));
byId('show-financials').addEventListener('click',()=>showView('financials'));
byId("show-controls").addEventListener("click", () => showView("controls"));
byId("show-campaigns").addEventListener("click", () => showView("campaigns"));
byId("show-approvals").addEventListener("click", () => showView("approvals"));
document.querySelector(".brand").addEventListener("click", e => { e.preventDefault(); showSales(true); });
for (const toggle of document.querySelectorAll("[data-sales-days]")) {
  toggle.addEventListener("click", () => {
    salesPeriod = toggle.dataset.salesDays;
    if (salesPeriod === "month" && monthlySalesPhase !== "loading"
      && (monthlySalesPhase !== "ready" || monthlySales?.date !== currentMonthStart())) refreshMonthlySales();
    renderSales();
  });
}
byId("return-demo").addEventListener("click", () => {
  requestNumber += 1;
  const owner = readOwnerSession();
  localStorage.removeItem(PULT_SESSION_KEY);
  window.dispatchEvent(new Event("pult-session"));
  if (owner) {
    void fetch(PULT_SUPABASE_URL + "/auth/v1/logout?scope=local", {
      method: "POST", headers: { apikey: PULT_SUPABASE_PUBLIC_KEY, Authorization: "Bearer " + owner.access_token },
    }).catch(() => {});
  }
  const cleared = clearSheetSnapshot();
  authorization = null;
  mode = "demo";
  render();
  showNotice(cleared ? "" : "Не удалось удалить сохранённые рабочие показатели.", !cleared);
  saveSourcePreference();
});
window.addEventListener("focus", () => {
  if (Date.now() - ratesCheckedAt > 15 * 60_000) loadRates();
  if (readOwnerSession()) return; // PultTraffic wakes the current view without resetting the session.
  if (mode === "google" && !source?.managed && googlePhase === "ready"
    && (!authorized() || Date.now() - lastRead.getTime() > 60_000)) {
    refreshSheet();
  } else {
    render();
  }
});
window.addEventListener("pult-session", render);
window.addEventListener('pult-stocks',()=>{
  if(source?.managed&&window.PultMarkets?.market()==='wb'&&
    (!byId('sales-panel').hidden||!byId('overview-panel').hidden))render();
});
window.addEventListener("storage", (event) => {
  if(window.PultTraffic.sameSession(event)){window.PultTraffic.wake();return;}
  if (event.key === PULT_SESSION_KEY || event.key === null) {
    requestNumber += 1;
    render();
    if (ownerDialog.open) openOwnerDialog();
  }
  if (event.key === DATA_KEY || event.key === null) {
    try {
      rows = readRows();
      render();
    } catch {
      showNotice("Не удалось прочитать сохранённые пробные записи.", true);
    }
  }
});
window.addEventListener("online", () => {
  if(!readOwnerSession())render();
  loadRates();
});
window.addEventListener("offline", render);

try {
  rows = readRows();
  const saved = localStorage.getItem(SOURCE_KEY);
  if (saved) {
    source = JSON.parse(saved);
    if (source?.active) {
      mode = "google";
      googleMessage = source.managed ? "Для обновления войдите в Пульт."
        : "Для свежих цифр откройте ручное подключение и нажмите «Продолжить с Google».";
      restoreSheetSnapshot();
    }
  }
} catch {
  showNotice("Не удалось прочитать сохранённые записи или настройки.", true);
}
window.addEventListener("pult-wb-finance", () => render());
window.addEventListener("pult-operations", () => {if(readOwnerSession())void refreshOwnerDashboard();});
window.addEventListener("pult-orders", () => render());
// One local wake-up per boundary, including tabs resumed after sleep.
(()=>{
 const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Yekaterinburg',hour:'2-digit',hourCycle:'h23'});
 let open,timer;
 function sync(){
  clearTimeout(timer);
  const now=new Date(),h=Number(hour.format(now)),active=h>=9&&h<23;
  const delay=((h<9?9:h<23?23:33)-h)*3600000-now.getUTCMinutes()*60000-now.getUTCSeconds()*1000-now.getUTCMilliseconds();
  timer=setTimeout(sync,delay+20);
  const changed=open!==undefined&&active!==open;open=active;
  if(changed){
   window.PultProfit?.close();
   if(active&&['overview','sales'].includes(window.PultTraffic?.current()?.name))window.PultTraffic.wake();
   window.dispatchEvent(new Event('pult-orders'));
  }
 }
 document.addEventListener('visibilitychange',sync);
 window.addEventListener('pageshow',sync);
 sync();
})();
window.PultWBOperations.mount({request:(body,query="")=>requestOwnerQueue(body,()=>true,"pult-wb-operations"+query),hasSession:()=>Boolean(readOwnerSession())});
window.PultFinanceReports.mount({request:(body,query='')=>requestOwnerQueue(body,()=>true,'pult-finance-reports'+query),hasSession:()=>Boolean(readOwnerSession()),parameters:()=>showView('parameters')});
window.PultWBFinance.mount({request:(body,query="")=>requestOwnerQueue(body,()=>true,"pult-wb-finance"+query),hasSession:()=>Boolean(readOwnerSession())});
window.PultOrders.mount({request:(market,current)=>requestOwnerQueue(undefined,current,"pult-orders?market="+market),hasSession:()=>Boolean(readOwnerSession())});
window.PultMarkets.mount({action:(body,current)=>requestOwnerQueue(body,current,"pult-markets?market=ozon"),request:(market,current)=>requestOwnerQueue(undefined,current,"pult-markets?market="+market),hasSession:()=>Boolean(readOwnerSession()),show:showView});
window.PultCampaigns.mount({ stocks:()=>window.PultMarkets.stockState(), request: (body,current) => requestOwnerQueue(body,current,"pult-campaigns"), hasSession: () => Boolean(readOwnerSession()) });
if(location.hash.startsWith("#parameters")) showView("parameters");
if(location.hash.startsWith('#financials'))showView('financials');
if(location.hash.startsWith("#campaigns")) showView("campaigns");
if(location.hash.startsWith("#controls")) showView("controls");
window.addEventListener("hashchange", () => {if(location.hash.startsWith("#controls")) showView("controls");if(location.hash.startsWith("#campaigns")) showView("campaigns");
if(location.hash.startsWith("#controls")) showView("controls");});
window.PultApprovals.mount({ request: requestOwnerQueue, snapshot:(tag,current)=>requestOwnerQueue(undefined,current,"pult-approvals?mode=view-v1",tag), hasSession: () => Boolean(readOwnerSession()), signIn: openOwnerDialog });
if (location.hash.startsWith("#approvals")) showView("approvals");
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#approvals")) showView("approvals");
});
render();
loadRates();
window.addEventListener("hashchange", () => { if (sheetSetupFromLink()) openOwnerDialog(); });
const sheetSetup = sheetSetupFromLink();
if (initialRecovery) { void openRecovery(initialRecovery); initialRecovery = null; }
else if (sheetSetup) openSheetSetup(sheetSetup);
else if (readOwnerSession() || (mode === "google" && source?.managed)) void refreshOwnerDashboard();

// Read only the visible dashboard. Never simulate the global refresh button:
 // that action may start a campaign scan, reset child views or reload the page.
window.PultTraffic.subscribe((v,quiet)=>{
  if(!readOwnerSession()||ownerRefresh||(!quiet&&(!lastRead||v.name==='total'))||!(v.name==='total'||v.market==='wb'&&['overview','sales'].includes(v.name)))return;
  window.PultTraffic.live('dashboard',async valid=>{
    const seq=requestNumber, totalSeq=totalRequest;
    const current=()=>valid()&&seq===requestNumber&&!ownerRefresh&&!!readOwnerSession();
    const combined=v.name==='total';
    if(combined&&totalLoading)return false;
    const [data,ozon,ledger]=await Promise.all([
      requestOwnerQueue(undefined,current,'pult-metrics'),
      combined?requestOwnerQueue(undefined,current,'pult-markets?market=ozon'):null,
      combined?window.PultFinanceReports.readOzonOperations():null
    ]);
    if(!current()||!window.PultTraffic.idle()||data.sales.error)return false;
    if(combined&&(totalRequest!==totalSeq||!ozon?.snapshot||!ledger?.report))return false;
    const next=combined?{snapshot:ozon.snapshot,ledger:ledger.report}:null;
    const wbChanged=dashboardSignature!==dashboardKey(data)||salesPhase!=='ready';
    if(wbChanged||combined&&!window.PultTraffic.same(next,totalOzon)){
      window.PultTraffic.stable(()=>{
        if(wbChanged)applyOwnerDashboard(data);
        if(combined){totalOzon=next;renderTotal();}else render();
      });
    }
    return true;
  });
});
if (!byId("owner-recovery-dialog").open) window.PultMarkets.start(pulledWeek);

function waitForAppActivation(worker) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error("Activation timed out")), 20_000);
    function finish(error) {
      clearTimeout(timeout);
      worker.removeEventListener("statechange", onStateChange);
      if (error) reject(error);
      else resolve();
    }
    function onStateChange() {
      if (worker.state === "activated") finish();
      if (worker.state === "redundant") finish(new Error("App update was not installed"));
    }
    worker.addEventListener("statechange", onStateChange);
    onStateChange();
  });
}

const appWorkers = location.protocol !== "file:" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
const pageWorker = appWorkers?.controller;
const registerAppWorker = () => appWorkers.register("./sw.js", { updateViaCache: "none" });
// One manual refresh for the whole app. Never trigger a campaign scan or replay a form.
let manualUpdate = false;
(() => {
  const status = byId('app-update-status');
  const drafts = new Set();
  let start, ready = false, pulling = false, hideTimer, revision = 0;
  function monitorInput(e) {
    revision++;
    const el = e.target;
    if (el.closest('dialog') || el.type === 'search') return;
    if (el.matches('textarea,[contenteditable],input[type=number],input[type=file]') ||
        el.closest('form')) drafts.add(el);
  }
  document.addEventListener('input', monitorInput, true);
  document.addEventListener('change', monitorInput, true);
  function unsafe() {
    for (const el of drafts) {
      if (!el.isConnected) { drafts.delete(el); continue; }
      if (el.isContentEditable || el.tagName === 'SELECT' ||
          (['checkbox','radio'].includes(el.type) ? el.checked !== el.defaultChecked :
            el.value !== el.defaultValue)) return true;
    }
    return !!document.querySelector('dialog[open],form[aria-busy="true"],[contenteditable]:focus');
  }
  function show(text, temporary = false) {
    clearTimeout(hideTimer);
    status.textContent = text;
    if (temporary) hideTimer = setTimeout(() => { status.textContent = ''; }, 4500);
  }
  const atTop = () => window.scrollY <= 1 && !document.hidden &&
    !document.querySelector('dialog[open]') && Math.abs((window.visualViewport?.scale ?? 1)-1)<0.02;
  function reset() {
    start = null;
    if (pulling) show('');
    ready = pulling = false;
  }
  function rememberWeek() {
      const week = location.hash==='#sales' ? salesPeriod==='7' :
        location.hash==='#ozon/sales' && document.querySelector('[data-ozon-period="7"][aria-pressed="true"]');
      if (week) history.replaceState({...history.state,salesWeek:location.hash},'',location.href);
  }
  if (appWorkers) {
    let checking=false, reloading=false, lastCheck=0;
    function useNewVersion() {
      if (!pageWorker || !appWorkers.controller || appWorkers.controller===pageWorker ||
          reloading || manualUpdate || document.hidden || !navigator.onLine) return;
      if (unsafe()) return show('Новая версия доступна. Обновление отложено до завершения правок.',true);
      reloading=true;
      rememberWeek();
      location.reload();
    }
    async function checkVersion(initial=false) {
      useNewVersion();
      if (checking || reloading || manualUpdate || (!initial &&
          (document.hidden || !navigator.onLine || Date.now()-lastCheck<3000))) return;
      checking=true;
      lastCheck=Date.now();
      try {
        const reg=initial ? await registerAppWorker() : await appWorkers.getRegistration();
        if (!reg) await registerAppWorker();
        else if (!initial && !reg.installing && !reg.waiting) await reg.update();
        useNewVersion();
      } catch(error) { console.warn('Не удалось проверить версию Пульта.',error); }
      finally { checking=false; }
    }
    appWorkers.addEventListener('controllerchange',useNewVersion);
    document.addEventListener('visibilitychange',()=>checkVersion());
    window.addEventListener('pageshow',e=>{if(e.persisted)checkVersion();});
    window.addEventListener('online',()=>checkVersion());
    window.addEventListener('focus',()=>checkVersion());
    checkVersion(true);
  }
  async function refresh() {
    if (manualUpdate) return;
    if (unsafe()) return show('Есть несохранённые изменения. Обновление отложено.', true);
    if (!navigator.onLine) return show('Нет связи. Сохранённые данные остаются на экране.', true);
    manualUpdate = true;
    const path = location.href, initial = revision;
    show('Обновляем Пульт…');
    let timeout;
    try {
      if (appWorkers) {
        async function activate() {
          const reg = (await appWorkers.getRegistration()) || await registerAppWorker();
          if (!reg.installing && !reg.waiting) await reg.update();
          const next = reg.installing || reg.waiting || reg.active;
          if (!next) throw Error('Worker unavailable');
          if (next.state !== 'activated') await waitForAppActivation(next);
        }
        await Promise.race([activate(), new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error('Update timed out')), 3000);
        })]).catch(() => {}); // Data reload is independent of worker update availability.
      }
      if (!navigator.onLine || !atTop() || unsafe() || initial !== revision || path !== location.href) {
        manualUpdate = false;
        return show('Обновление прервано. Текущий экран сохранён.', true);
      }
      rememberWeek();
      show('Обновляем сайт и данные…');
      location.reload();
    } catch {
      manualUpdate = false;
      show('Не удалось проверить версию. Текущий экран сохранён.', true);
    } finally { clearTimeout(timeout); }
  }
  document.addEventListener('touchstart', e => {
    reset();
    if (manualUpdate || !atTop() || e.touches.length !== 1 ||
        e.target.closest('input,textarea,select,[contenteditable],dialog,iframe') ||
        window.getSelection()?.toString()) return;
    for (let el=e.target; el && el!==document.body; el=el.parentElement)
      if (el.scrollTop > 0) return;
    const t = e.touches[0];
    start = {x:t.clientX,y:t.clientY,id:t.identifier};
  }, {passive:true,capture:true});
  document.addEventListener('touchmove', e => {
    if (!start) return;
    const t=e.touches[0];
    if (!atTop() || e.touches.length !== 1 || t.identifier !== start.id) return reset();
    const dx = Math.abs(t.clientX-start.x), dy = t.clientY-start.y;
    if (!pulling && Math.max(dx,Math.abs(dy))<8) return;
    if (dy<=0 || dx>=dy) return reset();
    if (e.cancelable) e.preventDefault();
    pulling = true;
    ready = dy >= 64;
    show(ready ? 'Обновление при отпускании' : 'Ещё немного вниз для обновления');
  }, {passive:false,capture:true});
  document.addEventListener('touchcancel', reset,true);
  document.addEventListener('touchend', e => {
    const reload = ready && !e.touches.length && atTop();
    reset();
    if (reload) void refresh();
  },true);
  window.addEventListener('hashchange', reset);
  window.addEventListener('pageshow', e => {
    if (e.persisted) { manualUpdate = false; reset(); show(''); }
  });
})();

window.addEventListener("hashchange", () => { const recovery = takeRecoveryCallback(); if (recovery) void openRecovery(recovery); });

window.addEventListener("storage", event => { if ((event.key === PULT_SESSION_KEY || event.key === null) && recoveryDialog.open) recoveryDialog.close(); });

// Emerald navigation and read-only projections of the rendered sales report.
(() => {
  const menu = byId('sections-menu'), toggle = byId('sections-toggle');
  const setOpen = open => toggle.setAttribute('aria-expanded', String(open));
  toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', e => { if (!toggle.contains(e.target)) setOpen(false); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });
  const paths = {
    overview:'M3 18l7-8 4 4 7-10M14 4h7v7',
    sales:'M4 20V10h3v10zM11 20V4h3v16zM18 20V8h3v12z',
    campaigns:'M3 10v5h5l12 5V4L8 10zM8 10v5m-3 0 2 6h3l-2-6',
    parameters:'M3 7h6m4 0h8M3 17h10m4 0h4M9 5h4v4H9zM13 15h4v4h-4z',
    booking:'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4',
    tests:'M3 7h17l-4-4m5 14H4l4 4',
    financials:'M7 21V4h7a5 5 0 0 1 0 10H4m0 4h11',
    controls:'M21 12a9 9 0 1 1-9-9m-4 8 4 4 9-11',
    approvals:'M5 4h14v17H5zM9 2h6v4H9zM8 13l3 3 5-6'
  };
  for (const [key,path] of Object.entries(paths)) {
    const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="'+path+'"/></svg>';
    byId('show-'+key).style.setProperty('--symbol','url("data:image/svg+xml,'+encodeURIComponent(icon)+'")');
  }
  const amount = node => {
    const raw = node.textContent.replace(/[\s₽]/g,'').replace('−','-').replace(',','.');
    return raw && Number.isFinite(Number(raw)) ? Number(raw) : null;
  };
  function tint(node) {
    const n=amount(node);
    node.dataset.sign = n<0?'loss':n>0?'gain':'neutral';
  }
  function block(tag,text) {
    const node=document.createElement(tag);
    node.textContent=text;
    return node;
  }
  const ledger=byId('sales-ledger'), charts=byId('sales-comparison');
  function refresh() {
    for (const id of ['sales-net','metric-profit']) tint(byId(id));
    for (const field of ['margin','revenue']) {
      const card=byId('summary-'+field), value=byId('sales-'+field);
      const strong=block('strong',value.textContent);
      if(field==='margin') tint(strong);
      card.replaceChildren(block('h2',value.previousElementSibling.textContent),strong);
      if(field==='margin') card.append(block('small','Маржинальность · '+(value.dataset.rate||'—')));
      const note=byId('sales-'+field+'-coverage');
      if(!note.hidden) card.append(block('small',note.textContent));
    }
    charts.replaceChildren();
    function compare(title,keys) {
      const group=block('article','');
      group.append(block('h2',title));
      const nodes=keys.map(k=>byId('sales-'+k));
      const max=Math.max(...nodes.map(n=>Math.abs(amount(n))));
      for(const node of nodes) {
        const row=block('div',''), value=amount(node);
        row.append(block('span',node.previousElementSibling.textContent),block('strong',node.textContent));
        if(value!==null && max>0) {
          const bar=block('i','');
          bar.style.setProperty('--fill',100*Math.abs(value)/max+'%');
          row.append(bar);
        }
        group.append(row);
      }
      charts.append(group);
    }
    compare('Выручка',['revenue-before','revenue']);
    compare('Основные расходы',['commission','cost','ads']);
  }
  const observer=new MutationObserver(refresh);
  for(const el of [ledger,byId('sales-net'),byId('metric-profit')])
    observer.observe(el,{childList:true,subtree:true,characterData:true,attributeFilter:['hidden']});
  const ozon=byId('ozon-metrics');
  function tintOzon(){
    for(const card of ozon.querySelectorAll('.ozon-metric')) {
      const value=card.querySelector('strong');
      if(value && /^(Чистая прибыль|Маржа|Прогнозируемая прибыль)/.test(card.textContent)) tint(value);
    }
  }
  new MutationObserver(tintOzon).observe(ozon,{childList:true,subtree:true});
  tintOzon();
  refresh();
})();

// Follow only committed versions for the owner's visible section.
(()=>{
 const traffic=window.PultTraffic;
 const views=new Set(['sales','overview','total','financials','parameters','campaigns','tests','booking','prices','promotions']);
 let previous,revision='',pending,errors=0;
 function notice(message){
   let node=document.getElementById('sync-notice');
   if(!node&&message){
     node=document.createElement('p');node.id='sync-notice';node.setAttribute('role','status');
     document.querySelector('main')?.prepend(node);
   }
   if(node){node.hidden=!message;node.textContent=message;}
 }
 function reset(){previous=null;revision='';errors=0;notice('');}
 // Share only a short-lived revision hint. Never use it to authorize or cache a data request.
 async function probe(v,current,force){
   const read=()=>requestOwnerQueue(undefined,current,'pult-markets?market='+v.market+'&sync='+v.name);
   if(force||!navigator.locks||!crypto.subtle)return read();
   const token=readOwnerSession()?.access_token;
   const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
   const scope=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
   const key='pult:revision:202:'+v.market+':'+v.name;
   return navigator.locks.request(key,async()=>{
     if(!current()||token!==readOwnerSession()?.access_token)throw Error('session_changed');
     try{
       const cached=JSON.parse(localStorage.getItem(key));
       const age=Date.now()-cached?.time;
       if(cached?.scope===scope&&age>=0&&age<14000)return cached.reply;
     }catch{}
     const reply=await read();
     if(current()&&token===readOwnerSession()?.access_token&&reply?.view===v.name&&reply.market===v.market&&/^[a-f0-9]{64}$/.test(reply.revision)){
       const {view,market,revision,at,intervals}=reply;
       try{localStorage.setItem(key,JSON.stringify({scope,time:Date.now(),reply:{view,market,revision,at,intervals}}));}catch{}
     }
     return reply;
   });
 }
 async function check(force=false){
   const v=traffic.current();
   if(!v||!views.has(v.name)||!readOwnerSession()||!traffic.idle()||pending===v)return;
   const current=()=>traffic.current()===v&&!!readOwnerSession()&&navigator.onLine&&!document.hidden;
   if(!force&&['overview','sales'].includes(v.name)&&window.PultOrders?.paused())return;
   pending=v;
   try{
     const reply=await probe(v,current,force===true);
     if(!current())return;
     if(reply.market!==v.market||reply.view!==v.name||!/^[a-f0-9]{64}$/.test(reply.revision))throw Error('sync_response');
     errors=0;notice('');
     if(v.name==='tests'){
       window.PultMarketTests.intervals(v.market,reply.intervals,reply.at);
     }
     if(!traffic.idle())return;
     if(previous!==v){previous=v;revision=reply.revision;return;}
     if(revision===reply.revision)return;
     if(v.name==='prices'||v.name==='promotions'){
       if(!await window.PriceView.sync())return;
     }else if(v.name==='booking'){
       if(!await window.PultBooking.sync())return;
     }else traffic.wake();
     if(current())revision=reply.revision;
   }catch{
     if(current()&&++errors>=2){
       notice('Не удалось проверить обновления. Показан последний полученный срез.');
       if(v.name==='tests')window.PultMarketTests.intervals(v.market,null,null);
     }
   }finally{if(pending===v)pending=null;}
 }
 traffic.subscribe((v,quiet)=>{if(!quiet){reset();void check();}});
 window.addEventListener('pult-session',reset);
 window.addEventListener('online',check);
 document.addEventListener('visibilitychange',check);
 // Retry failed refreshes and catch missed initial snapshots without a full poll every minute.
 setInterval(check,15000);
 setInterval(()=>{if(views.has(traffic.current()?.name)&&traffic.idle()){
   if(['overview','sales'].includes(traffic.current().name)&&window.PultOrders?.paused())return;
   if(traffic.current().name==='booking')void window.PultBooking.sync();
   else traffic.wake();
 }},300000);
 traffic.versioned=name=>views.has(name);
 void check();
})();
