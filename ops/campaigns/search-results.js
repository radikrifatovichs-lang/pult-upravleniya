(() => {
  // Read only a recognized city from the visible delivery selector.
  const cities = ['Москва', 'Санкт-Петербург', 'Екатеринбург', 'Казань', 'Новосибирск',
    'Нижний Новгород', 'Челябинск', 'Краснодар', 'Красноярск', 'Воронеж', 'Самара',
    'Уфа', 'Пермь', 'Омск', 'Тюмень', 'Ростов-на-Дону', 'Волгоград'];
  function deliveryCity() {
    const selectors = '.simple-menu__link--address, [data-wba-header-name="DLV_Adress"]';
    for (const element of document.querySelectorAll(selectors)) {
      if (!element.checkVisibility()) continue;
      const firstPart = element.textContent.trim().split(',')[0].replace(/^г\.\s*/iu, '').trim();
      const city = cities.find((name) => name.toLocaleLowerCase('ru') === firstPart.toLocaleLowerCase('ru'));
      if (city) return city;
    }
    return null;
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if(message?.type==='ranan:read-position'&&sender.id===chrome.runtime.id){
      const fold=x=>String(x??'').trim().toLocaleLowerCase('ru').replace(/\s+/g,' ');
      const expected=location.pathname==='/catalog/0/search.aspx'&&new URLSearchParams(location.search).get('search')===message.query;
      const heading=document.querySelector('main h1')?.textContent?.trim();
      if(!expected||!heading)return reply({ready:false});
      if(fold(heading)!==fold(message.query))return reply({ready:false,problem:'WB изменил поисковый запрос. Ставка не меняется.',problemCode:'query_changed'});
      const region=deliveryCity();if(region!=='Москва')return reply({ready:false,problem:'Регион выдачи не подтверждён как Москва.',problemCode:'wrong_region'});
      if(message.scroll)window.scrollBy(0,Math.max(500,innerHeight*.8));
      const cards=[...document.querySelectorAll('article.product-card, .product-card[data-nm-id]')].filter(c=>c.checkVisibility());
      const ids=cards.map(c=>Number(c.getAttribute('data-nm-id')||new URL(c.querySelector('a[href*=\"/detail.aspx\"]')?.href??location.href).pathname.match(/^\/catalog\/([1-9]\d*)\/detail\.aspx$/i)?.[1]));
      return reply({ready:ids.length>0&&ids.length<=500&&ids.every(n=>Number.isSafeInteger(n)&&n>0),ids,region,heading});
    }
    if (!['ranan:read-search', 'ranan:read-similar'].includes(message?.type) ||
        sender.id !== chrome.runtime.id) return;
    const params = new URLSearchParams(location.search);
    if (message.type === 'ranan:read-similar') {
      const expected = location.pathname === '/recommendation/catalog' &&
        params.get('type') === 'visuallysimilar' && params.get('forproduct') === String(message.item);
      const heading = [...document.querySelectorAll('main h1')].some((node) =>
        node.textContent.trim() === 'Похожие по фото');
      if (!expected || !heading) return reply({ ids: [] });
    } else if (location.pathname !== '/catalog/0/search.aspx' || params.get('search') !== message.query) {
      return reply({ ids: [] });
    }

    const ids = [...document.querySelectorAll('article.product-card, .product-card[data-nm-id]')]
      .filter((card) => card.checkVisibility())
      .map((card) => {
        const link = card.querySelector('a[href^="/catalog/"][href*="/detail.aspx"], a[href^="https://www.wildberries.ru/catalog/"][href*="/detail.aspx"]');
        if (!link) return 0;
        return Number(new URL(link.href).pathname.match(/^\/catalog\/([1-9]\d*)\/detail\.aspx$/i)?.[1]);
      }).filter((id) => Number.isSafeInteger(id) && id > 0);
    reply({ ids: [...new Set(ids)], ...(message.type === 'ranan:read-search' ? { region: deliveryCity() } : {}) });
  });
})();
