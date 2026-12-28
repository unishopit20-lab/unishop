// UNISHOP FOOD landing page: search, categories, featured vendors, popular and new meals.
(() => {
  const { api, esc, money, img, header, basket } = window.Food;
  const root = document.querySelector('#food-root');
  document.querySelector('#food-header').innerHTML = header('home');
  let data;
  const view = { kind: 'meal', category: '', area: localStorage.getItem('unishop-food-area') || '', search: '' };

  const vendorCard = (vendor) => `
    <a class="f-card" href="/food-vendor.html?id=${encodeURIComponent(vendor.id)}">
      <div class="f-card-cover"><img src="${esc(img(vendor.cover, 640))}" alt="" loading="lazy">
        ${vendor.featured ? '<span class="f-pill featured">Featured</span>' : ''}
        <img class="f-card-logo" src="${esc(img(vendor.logo, 120))}" alt="">
      </div>
      <div class="f-card-body">
        <h3>${esc(vendor.businessName)}</h3>
        <div class="f-card-meta"><span class="f-pill ${vendor.open ? 'open' : 'closed'}">${esc(vendor.open ? 'Open' : 'Closed')}</span><span>${vendor.rating.average ? `★ ${vendor.rating.average} (${vendor.rating.count})` : 'New'}</span><span>${esc(vendor.categoryName)}</span></div>
        <div class="f-card-meta"><span>${vendor.prepMinMinutes}–${vendor.prepMaxMinutes} min</span><span>${vendor.fulfilment.delivery ? `Delivery ${vendor.deliveryFeeNaira ? money(vendor.deliveryFeeNaira) : 'free'}` : 'Pickup only'}</span>${vendor.fulfilment.delivery && vendor.fulfilment.pickup ? '<span>Pickup</span>' : ''}</div>
        <div class="f-card-meta"><span>${esc(vendor.label)}</span></div>
      </div>
    </a>`;
  const itemCard = (item) => `
    <a class="f-card f-item-card" href="/food-vendor.html?id=${encodeURIComponent(item.vendorId)}&item=${encodeURIComponent(item.id)}">
      <div class="f-card-cover"><img src="${esc(img(item.image, 400))}" alt="" loading="lazy">${item.vendorOpen ? '' : '<span class="f-pill closed">Vendor closed</span>'}</div>
      <div class="f-card-body"><h3>${esc(item.name)}</h3><strong>${item.hasOptions ? 'From ' : ''}${money(item.fromPrice)}</strong><div class="f-card-meta"><span>${esc(item.vendorName)}</span></div></div>
    </a>`;
  const section = (title, body, note = '') => body ? `<section class="f-section"><div class="f-section-head"><h2>${title}</h2>${note ? `<span class="f-muted f-small">${note}</span>` : ''}</div>${body}</section>` : '';
  const grid = (cards, kind = '') => cards.length ? `<div class="f-grid ${kind}">${cards.join('')}</div>` : '';

  function render() {
    const kindCategories = data.categories.filter((category) => category.kind === view.kind);
    const kindIds = new Set(kindCategories.map((category) => category.id));
    const words = view.search.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (...values) => words.every((word) => values.join(' ').toLowerCase().includes(word));
    const categoryName = (id) => (data.categories.find((category) => category.id === id) || {}).name || '';
    const servesArea = (vendor) => !view.area || vendor.serviceAreas.includes(view.area) || vendor.fulfilment.pickup;
    const items = data.items.filter((item) => kindIds.has(item.categoryId) && (!view.category || item.categoryId === view.category) && matches(item.name, item.vendorName, categoryName(item.categoryId)));
    const vendorIdsWithItems = new Set(items.map((item) => item.vendorId));
    const vendors = data.vendors.filter((vendor) => servesArea(vendor) && (vendorIdsWithItems.has(vendor.id) || (!words.length && !view.category && vendor.kind === view.kind) || (words.length && !view.category && vendor.kind === view.kind && matches(vendor.businessName, vendor.categoryName, vendor.description))));
    const vendorOk = new Set(vendors.map((vendor) => vendor.id));
    const shownItems = items.filter((item) => vendorOk.has(item.vendorId));
    const delivers = (vendor) => view.area && vendor.serviceAreas.includes(view.area);
    const featured = vendors.filter((vendor) => vendor.featured);
    const nearby = view.area ? vendors.filter(delivers) : [];
    const popular = shownItems.filter((item) => item.sold > 0).sort((left, right) => right.sold - left.sold).slice(0, 8);
    const recent = [...shownItems].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)).slice(0, 8);
    const filtering = Boolean(words.length || view.category);
    const results = document.querySelector('#food-results');
    document.querySelector('#food-chips').innerHTML = `<button class="f-chip" type="button" data-category="" aria-pressed="${!view.category}">All</button>${kindCategories.map((category) => `<button class="f-chip" type="button" data-category="${esc(category.id)}" aria-pressed="${view.category === category.id}" title="${esc(category.description)}">${esc(category.name)}</button>`).join('')}`;
    document.querySelectorAll('[data-kind]').forEach((tab) => tab.setAttribute('aria-pressed', String(tab.dataset.kind === view.kind)));
    if (!data.vendors.length) {
      results.innerHTML = '<div class="f-empty"><strong>Food vendors are joining Unishop Food.</strong>The first kitchens are being approved. Check back soon, or <a href="/food-dashboard.html">open your own food store</a>.</div>';
      return;
    }
    if (!vendors.length && !shownItems.length) {
      results.innerHTML = `<div class="f-empty"><strong>Nothing matches yet.</strong>${view.area ? `No ${view.kind === 'grocery' ? 'grocery seller' : 'vendor'} serves ${esc(view.area)} for this search. Try another area or clear the search.` : 'Try a different search or category.'}</div>`;
      return;
    }
    results.innerHTML = [
      filtering ? section(`Meals and items (${shownItems.length})`, grid(shownItems.slice(0, 60).map(itemCard), 'items')) : '',
      !filtering ? section('Featured vendors', grid(featured.map(vendorCard)), 'Featured placements are chosen by Unishop') : '',
      !filtering && view.area ? section(`Delivering to ${esc(view.area)}`, grid(nearby.map(vendorCard)) || '<div class="f-empty">No vendor delivers here yet. Vendors below offer pickup.</div>') : '',
      !filtering ? section(view.kind === 'grocery' ? 'Best-selling groceries' : 'Popular meals', grid(popular.map(itemCard), 'items')) : '',
      !filtering ? section(view.kind === 'grocery' ? 'Recently added groceries' : 'Recently added meals', grid(recent.map(itemCard), 'items')) : '',
      section(filtering ? `Vendors (${vendors.length})` : view.kind === 'grocery' ? 'All grocery and foodstuff sellers' : 'All restaurants and food vendors', grid(vendors.map(vendorCard)), view.area ? 'Open vendors first' : 'Choose your area to see who delivers to you')
    ].join('');
  }

  function shell() {
    const current = basket();
    root.innerHTML = `
      <section class="f-hero"><div class="f-wrap">
        <h1>${esc(data.tagline)}</h1>
        <p>Order from restaurants, home cooks, bakeries and food sellers around Uyo. Pay securely, then get it delivered or pick it up.</p>
        <form class="f-search" role="search" id="food-search">
          <input id="food-q" type="search" placeholder="Search meals, vendors or categories" aria-label="Search meals, vendors and food categories" autocomplete="off">
          <select id="food-area" aria-label="Your delivery area"><option value="">All areas</option>${data.areas.map((area) => `<option${area === view.area ? ' selected' : ''}>${esc(area)}</option>`).join('')}</select>
        </form>
        ${current.lines.length ? `<p class="f-note" style="margin-top:14px">You have ${current.lines.reduce((sum, line) => sum + line.quantity, 0)} item(s) from <strong>${esc(current.vendorName)}</strong> in your basket. <a href="/food-vendor.html?id=${encodeURIComponent(current.vendorId)}&basket=1">Finish your order</a></p>` : ''}
        <div class="f-tabs" role="group" aria-label="What are you looking for?"><button class="f-tab" type="button" data-kind="meal">Prepared meals</button><button class="f-tab" type="button" data-kind="grocery">Groceries and foodstuff</button></div>
        <div class="f-chips" id="food-chips" role="group" aria-label="Food categories"></div>
      </div></section>
      <div class="f-wrap" id="food-results" aria-live="polite"></div>
      <div class="f-wrap f-section"><div class="f-panel"><h2>Own a food business?</h2><p class="f-muted">Restaurants, home kitchens, caterers, bakeries and foodstuff sellers can open a branded store, publish a menu and receive paid orders.</p><p><a class="f-button accent" href="/food-dashboard.html">Open your food store</a></p></div></div>`;
    document.querySelector('#food-q').addEventListener('input', (event) => { view.search = event.target.value; render(); });
    document.querySelector('#food-search').addEventListener('submit', (event) => event.preventDefault());
    document.querySelector('#food-area').addEventListener('change', (event) => { view.area = event.target.value; localStorage.setItem('unishop-food-area', view.area); render(); });
    root.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-kind]');
      if (tab) { view.kind = tab.dataset.kind; view.category = ''; render(); }
      const chip = event.target.closest('[data-category]');
      if (chip) { view.category = chip.dataset.category; render(); }
    });
    render();
  }

  api('/api/food/home').then((result) => {
    data = result;
    if (!data.areas.includes(view.area)) view.area = '';
    shell();
  }).catch((error) => { root.innerHTML = `<div class="f-wrap f-page"><div class="f-empty"><strong>Unishop Food could not load.</strong>${esc(error.message)}</div></div>`; });
})();
