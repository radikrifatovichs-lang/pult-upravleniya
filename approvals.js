"use strict";

window.PultApprovals = (() => {
  const $ = id => document.getElementById(id);
  const categories = {promotions:"Акции", fines:"Штрафы", other:"Прочее"};
  const statuses = {pending:"Ждёт решения", approved:"Согласовано", rejected:"Отклонено",
    changes_requested:"На доработке", executing:"Выполняется", revising:"Готовится новый вариант",
    completed:"Выполнено", failed:"Ошибка выполнения", needs_review:"Требует проверки", superseded:"Заменено новой версией"};
  const closed = new Set(["completed", "rejected", "superseded"]);
  const dates = new Intl.DateTimeFormat("ru-RU", {dateStyle:"short", timeStyle:"short", timeZone:"Asia/Yekaterinburg"});
  let api, active=false, items=[], category="promotions", filter="current", ready=false, busy=false, loading=false;
  let cached=[], snapshotTime=0;
  let generation=0, message="", loadedAt=null, needsSignIn=false;
  let marketplace=null;
  const drafts=new Map();
  function belongs(item){return marketplace!=="ozon" || /ozon|озон/i.test([item.source_key,item.content?.title,item.content?.summary,...(item.content?.details??[]).flatMap(x=>[x.label,x.value])].join(" "));}
  const el=(tag,cls,value) => {
    const node=document.createElement(tag);if(cls)node.className=cls;
    if(value!==undefined)node.textContent=value;return node;
  };
  const button=(label,cls,action) => {
    const node=el("button","button "+cls,label);node.type="button";node.addEventListener("click",action);return node;
  };
  const time=value=>{try{return dates.format(new Date(value));}catch{return "—";}};
  const expired=item=>Date.parse(item.expires_at)<=Date.now();
  const mayAnswer=item=>ready && !busy && !loading && navigator.onLine && api.hasSession() && !needsSignIn && item.status==="pending" && !expired(item);

  function card(item) {
    const content=item.content, node=el("article","approval-card");node.id="approval-"+item.id;
    const needsRefresh=["pending","approved"].includes(item.status)&&expired(item);
    const top=el("div","approval-card-top");
    top.append(el("span","approval-category",categories[content.category]??categories.other),
      el("span","approval-state approval-state-"+item.status, needsRefresh?"Срок истёк":statuses[item.status]??item.status));
    node.append(top,el("h2","",content.title),el("p","approval-summary",content.summary));
    if(content.details?.length) {
      const details=el("dl","approval-details");
      for(const field of content.details) {const entry=el("div");entry.append(el("dt","",field.label),el("dd","",field.value));details.append(entry);}
      node.append(details);
    }
    node.append(el("h3","approval-action-title","Что сделать"),el("p","approval-action",content.action));
    if(content.table) {
      const scroll=el("div","approval-table-wrap");scroll.tabIndex=0;scroll.setAttribute("role","region");scroll.setAttribute("aria-label","Расчёты по всем размерам");
      const table=el("table","approval-table"),head=el("thead"),tr=el("tr");
      for(const column of content.table.columns) {const th=el("th","",column);th.scope="col";tr.append(th);}head.append(tr);
      const tbody=el("tbody");
      for(const values of content.table.rows) {const row=el("tr");for(const value of values)row.append(el("td","",value));tbody.append(row);}
      table.append(head,tbody);scroll.append(table);node.append(scroll);
    }
    if(content.attachments?.length) {
      const files=el("div","approval-files");
      for(const file of content.attachments) {
        let url;try{url=new URL(file.url);}catch{continue;}
        if(url.protocol!=="https:" || url.username || url.password)continue;
        const link=el("a","",file.name);link.href=url.href;link.target="_blank";link.rel="noopener noreferrer";
        const entry=el("div");entry.append(link,el("p","approval-fingerprint","Версия файла: SHA-256 "+file.sha256));files.append(entry);
      }
      node.append(files);
    }
    node.append(el("p","approval-meta","Создано "+time(item.created_at)+" · Версия "+item.revision+" · Екатеринбург"));
    if(item.status==="pending") {
      node.append(el("p","approval-deadline",expired(item)?"Гермесу нужно заново проверить предложение и подготовить новую версию.":"Ответить до "+time(item.expires_at)));
      const actions=el("div","approval-actions");
      for(const [decision,label,cls] of [["approve","Выполнить","approval-approve"],["reject","Отклонить","approval-reject"],["revise","Свой вариант","approval-revise"]]) {
        const b=button(label,cls,()=>decision==="revise"?openDraft(item,node):decide(item,decision));
        b.dataset.decision=decision;b.disabled=!mayAnswer(item);actions.append(b);
      }
      node.append(actions,el("p","approval-hint","Кнопка «Выполнить» разрешает только действие и значения из этой карточки."));
      if(drafts.has(item.id)) appendDraft(item,node);
    }
    if(item.comment)node.append(el("h3","approval-action-title","Ваш вариант"),el("p","approval-comment",item.comment));
    if(item.status==="approved")node.append(el("p","approval-receipt",needsRefresh?"Срок согласования истёк. Действие не начато; Гермес заново проверит предложение.":"Решение сохранено. Гермес ещё не начал выполнение."));
    if(item.status==="changes_requested")node.append(el("p","approval-receipt","Гермес подготовит новое предложение. Изменения ещё не разрешены."));
    if(item.status==="executing")node.append(el("p","approval-receipt","Гермес начал выполнение "+time(item.started_at)+". Ожидаем результат проверки."));
    if(item.result)node.append(el("h3","approval-action-title","Результат"),el("p","approval-result",item.result));
    return node;
  }
  function openDraft(item,node) {
    if(!mayAnswer(item))return;
    if(!drafts.has(item.id)) {drafts.set(item.id,"");appendDraft(item,node);}
    node.querySelector("textarea").focus();
  }
  function appendDraft(item,node) {
    const form=el("form","approval-draft"),id="approval-comment-"+item.id;
    const label=el("label","","Ваши указания");label.htmlFor=id;
    const textarea=el("textarea");textarea.id=id;textarea.required=true;textarea.maxLength=4000;textarea.rows=4;
    textarea.value=drafts.get(item.id);textarea.disabled=!mayAnswer(item);
    textarea.placeholder="Что изменить в предложении?";
    textarea.addEventListener("input",()=>drafts.set(item.id,textarea.value));
    const submit=el("button","button button-primary","Передать вариант");submit.type="submit";submit.disabled=!mayAnswer(item);
    form.append(label,textarea,submit);
    form.addEventListener("submit",event=>{event.preventDefault();if(!textarea.value.trim()){textarea.setCustomValidity("Напишите, что нужно изменить.");textarea.reportValidity();return;}textarea.setCustomValidity("");void decide(item,"revise",textarea.value.trim());});
    textarea.addEventListener("input",()=>textarea.setCustomValidity(""));node.append(form);
  }
  function render() {
    if(!api)return;
    const signed=api.hasSession() && !needsSignIn;
    if(!signed){cached=[];items=[];drafts.clear();ready=false;}
    $("approvals-refresh").disabled=loading||busy||!navigator.onLine||!signed;
    $("approvals-status").textContent=!signed?"Для просмотра согласований войдите через кнопку в шапке сайта.":
      !navigator.onLine?"Нет интернета. Решения недоступны до подключения и обновления.":message;
    $("approvals-status").classList.toggle("approval-error",signed && !ready && !loading);
    const pending=items.filter(item=>item.status==="pending"&&!expired(item));
    $("approvals-count").textContent=String(pending.length);$("approvals-count").hidden=!pending.length;
    for(const b of document.querySelectorAll("[data-approval-category]")) {
      b.setAttribute("aria-pressed",String(category===b.dataset.approvalCategory));
      b.querySelector("span").textContent=String(pending.filter(i=>i.content.category===b.dataset.approvalCategory).length);
    }
    for(const b of document.querySelectorAll("[data-approval-filter]"))b.setAttribute("aria-pressed",String(filter===b.dataset.approvalFilter));
    $("approvals-list").setAttribute("aria-busy",String(loading||busy));
    const selected=items.filter(i=>i.content.category===category && (filter==="history"?closed.has(i.status):!closed.has(i.status)));
    if(!signed)$("approvals-list").replaceChildren();
    else if(selected.length)$("approvals-list").replaceChildren(...selected.map(card));
    else $("approvals-list").replaceChildren(el("p","approval-empty",loading?"Загружаем согласования…":ready?
      filter==="history"?"Здесь появятся отклонённые, выполненные и заменённые предложения. Показаны последние 200 записей истории.":"В этом разделе пока нет согласований. Новые предложения Гермеса появятся здесь.":"Нажмите «Обновить», чтобы загрузить согласования."));
  }
  let pendingLoad=null;
 function load(keepMessage){if(loading&&pendingLoad)return pendingLoad;const pending=performLoad(keepMessage);pendingLoad=pending;return pending.finally(()=>{if(pendingLoad===pending)pendingLoad=null;});}
 async function performLoad(keepMessage,quiet=false) {
    let redraw=!quiet;
    if(!active||busy||loading||!api.hasSession()||!navigator.onLine)return render();
    const attempt=++generation;if(!quiet){loading=true;ready=false;message="Загружаем согласования…";render();}
    try {
      const old=Date.now()-snapshotTime<3600000?cached:[];
      const data=await api.request({operation:"delta-v1",known:old.map(x=>x.tag)},()=>attempt===generation);
      if(attempt!==generation||!api.hasSession())return;
      if(data.mode!=="delta-v1"||!Array.isArray(data.entries)||data.count!==data.entries.length||data.count>1200)
        throw new Error("invalid_queue");
      const next=data.entries.map(x=>Number.isInteger(x)?old[x]:x);
      if(next.some(x=>!x?.item?.id||!x.item.content||!/^[a-f0-9]{64}$/.test(x.tag))||
        new Set(next.map(x=>x.item.id)).size!==next.length)throw new Error("invalid_queue");
      if(quiet){
        if(!active||busy||!window.PultTraffic.idle())return;
        if(ready&&window.PultTraffic.same(next,cached))return true;
        redraw=true;
      }
      if(old!==cached) snapshotTime=Date.now();
      cached=next;
      items=next.map(x=>x.item).filter(belongs);
      needsSignIn=false;ready=true;loadedAt=new Date();
      message=keepMessage??"Обновлено "+time(loadedAt)+" · Екатеринбург";
      return true;
    }catch(error){
      if(attempt!==generation)return;
      redraw=true;if([400,401,403].includes(error.status)){needsSignIn=true;cached=[];items=[];message="Войдите в Пульт заново.";}
      else message="Не удалось загрузить согласования. Нажмите «Обновить». Ответы пока недоступны.";
      return false;
    }finally{if(attempt===generation){loading=false;if(redraw){if(quiet)window.PultTraffic.stable(render);else{render();focusLinkedCard();}}}}
  }
  async function decide(item,decision,comment="") {
    if(!mayAnswer(item))return;
    const attempt=generation;busy=true;message="Сохраняем решение…";render();
    try{
      const data=await api.request({operation:"decide",id:item.id,content_hash:item.content_hash,decision,comment},()=>attempt===generation);
      if(attempt!==generation||!api.hasSession())return;
      cached=[];items=items.map(i=>i.id===item.id?data.item:i);drafts.delete(item.id);
      message=decision==="approve"?"Решение сохранено. Ожидаем выполнения Гермесом.":decision==="reject"?"Решение сохранено. Предложение отклонено и перенесено в историю.":"Ваш вариант сохранён. Ожидаем нового предложения.";
    }catch(error){
      if(attempt!==generation)return;
      ready=false;
      if(error.status===409){busy=false;await load("Карточка изменилась или решение уже сохранено. Проверьте актуальный результат.");return;}
      if([400,401,403].includes(error.status))needsSignIn=true;
      message="Ответ сервера не получен. Нажмите «Обновить» и проверьте решение перед повторной попыткой.";
    }finally{if(attempt===generation){busy=false;render();}}
  }
  function focusLinkedCard() {
    const id=location.hash.match(/^#approvals\/([0-9a-f-]{36})$/i)?.[1];
    const item=items.find(i=>i.id===id);
    if(item && (category!==item.content.category || (filter==="history")!==closed.has(item.status))) {
      category=item.content.category;filter=closed.has(item.status)?"history":"current";render();
    }
  }
  function clear() {cached=[];generation++;items=[];drafts.clear();busy=false;loading=false;ready=false;render();}
  return {
    refresh:()=>load(),
    mount(options){
      api=options;
      $("approvals-refresh").addEventListener("click",()=>load());
      for(const b of document.querySelectorAll("[data-approval-category]"))b.addEventListener("click",()=>{category=b.dataset.approvalCategory;history.replaceState(null,"","#approvals");render();});
      for(const b of document.querySelectorAll("[data-approval-filter]"))b.addEventListener("click",()=>{filter=b.dataset.approvalFilter;history.replaceState(null,"","#approvals");render();});
      window.addEventListener("offline",()=>{ready=false;render();});
      

      window.addEventListener("pult-session",()=>{if(!api.hasSession())clear();else{needsSignIn=false;void load();}});
      window.addEventListener("storage",event=>{if(window.PultTraffic.sameSession(event))return;if(event.key===null||event.key==="pult-upravleniya:owner-session:v1"){clear();needsSignIn=false;void load();}});
      window.PultTraffic.subscribe((v,quiet)=>{if(quiet&&active&&!busy&&!loading&&api.hasSession())window.PultTraffic.live('approvals',()=>performLoad(undefined,true));});
      render();
    },
    setMarketplace(value){if(marketplace!==value){marketplace=value;clear();}},
    open(){active=true;void load();},
    close(){active=false;},
  };
})();
