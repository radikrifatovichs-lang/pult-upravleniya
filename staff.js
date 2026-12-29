(()=>{
  const root=document.getElementById('staff-access');
  const status=root.querySelector('[role=status]');
  const titles={grant:'Доступ выдан',revoke:'Доступ отозван',cancel:'Остановлено при отзыве',start:'Поиск запущен',edit:'Условия поиска изменены',stop:'Поиск остановлен'};
  const when=t=>new Date(t).toLocaleString('ru-RU',{timeZone:'Asia/Yekaterinburg',dateStyle:'short',timeStyle:'short'})+' ЕКБ';
  const list=root.querySelector('ul'),history=root.querySelector('ol');
  let version,busy=false,epoch=0;
  const reset=()=>{epoch++;version=null;list.replaceChildren();history.replaceChildren();status.textContent=''};
  async function load(body){
    if(busy)return;
    const n=epoch;
    busy=true;list.replaceChildren();history.replaceChildren();status.textContent='Сверка доступа…';
    try{
      const data=await requestOwnerQueue(body,()=>n===epoch,'pult-booking-staff');
      if(n!==epoch)return;
      version=data.version;
      for(const g of data.grants.filter(x=>!x.revoked&&Date.parse(x.until)>Date.now())){
        const li=document.createElement('li'),button=document.createElement('button');
        li.textContent=g.name+' · до '+when(g.until)+' ';
        button.type='button';button.className='button';button.textContent='Отозвать и остановить поиск';
        button.onclick=()=>load({action:'revoke',version,id:g.id});
        li.append(button);list.append(li);
      }
      for(const e of data.log){
        const li=document.createElement('li');
        li.textContent=when(e.at)+' · '+e.name+' · '+titles[e.action]+(e.number?' · № '+e.number:'');
        history.append(li);
      }
      status.textContent=list.children.length?'Доступ подключён':'Подключённых браузеров нет';
      
    }catch(e){if(n===epoch)status.textContent=e.status===409?'Список изменился или доступ уже отозван. Нужна сверка.':'Не удалось подтвердить результат. Нужна сверка без повторной отправки.'}
    finally{busy=false}
  }
  root.ontoggle=()=>root.open?load():reset();
  root.querySelector('#staff-read').onclick=()=>load();
  window.addEventListener('pult-session',()=>{root.open=false;reset()});
  window.addEventListener('storage',e=>{if(!e.key||e.key==='pult-upravleniya:owner-session:v1'){root.open=false;reset()}});
})();
