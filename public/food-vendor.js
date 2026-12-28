// Vendor storefront: brand, opening hours, menu, item options, basket and checkout.
(() => {
  const { api, esc, money, img, stars, when, user, signIn, toast, basket, saveBasket, clearBasket, header, openDialog, closeDialog } = window.Food;
  const root = document.querySelector('#food-root');
  document.querySelector('#food-header').innerHTML = header('home');
  const params = new URLSearchParams(location.search);
  const vendorId = params.get('id') || '';
  const dayNames = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
  let data;
  let items = new Map();
  let checkoutKey = '';

  const myLines = () => { const current = basket(); return current.vendorId === vendorId ? current.lines : []; };
  const lineKey = (line) => [line.itemId, line.size || '', [...(line.addons || [])].sort().join('|'), line.note || ''].join('::');
  // Prices shown in the basket come from the menu on screen; the server works out the real total at checkout.
  function linePrice(line) {
    const item = items.get(line.itemId);
    if (!item) return 0;
    const size = item.sizes.find((entry) => entry.label === line.size);
    const extras = (line.addons || []).reduce((sum, label) => sum + ((item.addons.find((entry) => entry.label === label) || {}).price || 0), 0);
    return ((size ? size.price : item.price) + extras) * line.quantity;
  }
  const subtotal = () => myLines().reduce((sum, line) => sum + linePrice(line), 0);

  function basketHtml() {
    const lines = myLines();
    if (!lines.length) return '<h2>Your basket</h2><p class="f-muted">Choose something from the menu to start your order.</p>';
    const vendor = data.vendor;
    const short = subtotal() < vendor.minOrderNaira;
    return `<h2>Your basket</h2>
      ${lines.map((line, index) => `<div class="f-basket-line"><div><strong>${esc(line.name)}</strong><small>${esc([line.size, ...(line.addons || [])].filter(Boolean).join(' · '))}</small>${line.note ? `<small>“${esc(line.note)}”</small>` : ''}</div><strong>${money(linePrice(line))}</strong>
        <div class="f-qty" role="group" aria-label="Quantity of ${esc(line.name)}"><button type="button" data-line="${index}" data-step="-1" aria-label="Remove one">−</button><span>${line.quantity}</span><button type="button" data-line="${index}" data-step="1" aria-label="Add one">+</button></div></div>`).join('')}
      <div class="f-totals"><div><span>Items subtotal</span><strong>${money(subtotal())}</strong></div></div>
      ${short ? `<p class="f-note warn">Add ${money(vendor.minOrderNaira - subtotal())} more to reach the ${money(vendor.minOrderNaira)} minimum order.</p>` : ''}
      ${vendor.open ? '' : `<p class="f-note warn">${esc(vendor.label)}. You can order when the vendor is open.</p>`}
      <button class="f-button accent block" type="button" data-checkout ${short || !vendor.open ? 'disabled' : ''}>Go to checkout</button>
      <p class="f-small f-muted">Delivery fee and any service charge are shown before you pay.</p>`;
  }
  function paintBasket() {
    const lines = myLines();
    const count = lines.reduce((sum, line) => sum + line.quantity, 0);
    document.querySelectorAll('[data-basket-panel]').forEach((panel) => { panel.innerHTML = basketHtml(); });
    const bar = document.querySelector('#basket-bar');
    bar.hidden = !count;
    bar.querySelector('button').textContent = `View basket · ${count} item${count === 1 ? '' : 's'} · ${money(subtotal())}`;
  }
  function changeLine(index, step) {
    const current = basket();
    const line = current.lines[index];
    if (!line) return;
    line.quantity = Math.min(20, line.quantity + step);
    if (line.quantity < 1) current.lines.splice(index, 1);
    saveBasket(current);
    paintBasket();
  }

  function openItem(item) {
    const off = !item.available;
    const dialog = openDialog(`
      <img class="f-dialog-image" src="${esc(img(item.images[0], 800))}" alt="${esc(item.name)}">
      ${item.images.length > 1 ? `<div class="f-thumbs" style="margin-bottom:10px">${item.images.slice(1).map((src) => `<img src="${esc(img(src, 200))}" alt="" width="64" height="64" style="border-radius:8px;object-fit:cover">`).join('')}</div>` : ''}
      <h2>${esc(item.name)}</h2>
      <p class="f-muted">${esc(item.description)}</p>
      <p class="f-small f-muted">Sold by <strong>${esc(data.vendor.businessName)}</strong> · ready in about ${item.prepMinutes || data.vendor.prepMaxMinutes} minutes</p>
      ${item.ingredients ? `<p class="f-small"><strong>Ingredients:</strong> ${esc(item.ingredients)}</p>` : ''}
      ${item.allergens ? `<p class="f-note warn f-small"><strong>Allergens:</strong> ${esc(item.allergens)}</p>` : ''}
      <form id="item-form">
        ${item.sizes.length ? `<fieldset class="f-fieldset"><legend>Portion size</legend>${item.sizes.map((size, index) => `<label class="f-choice"><input type="radio" name="size" value="${esc(size.label)}" ${index === 0 ? 'checked' : ''}><span>${esc(size.label)}</span><strong>${money(size.price)}</strong></label>`).join('')}</fieldset>` : ''}
        ${item.addons.length ? `<fieldset class="f-fieldset"><legend>Extras <span class="f-muted f-small">optional</span></legend>${item.addons.map((addon) => `<label class="f-choice"><input type="checkbox" name="addon" value="${esc(addon.label)}"><span>${esc(addon.label)}</span><strong>${addon.price ? `+${money(addon.price)}` : 'Free'}</strong></label>`).join('')}</fieldset>` : ''}
        <label class="f-field">Special instructions <small>Optional. For example: no pepper, sauce on the side.</small><textarea name="note" rows="2" maxlength="200"></textarea></label>
        <div class="f-row between">
          <div class="f-qty" role="group" aria-label="Quantity"><button type="button" data-qty="-1" aria-label="Fewer">−</button><output id="item-qty">1</output><button type="button" data-qty="1" aria-label="More">+</button></div>
          <button class="f-button accent" type="submit" ${off ? 'disabled' : ''} id="item-add">${off ? 'Not available right now' : 'Add to basket'}</button>
        </div>
      </form>`, item.name);
    const form = dialog.querySelector('#item-form');
    let quantity = 1;
    const price = () => {
      const size = item.sizes.find((entry) => entry.label === (form.elements.size ? form.elements.size.value : ''));
      const extras = [...form.querySelectorAll('[name=addon]:checked')].reduce((sum, box) => sum + item.addons.find((entry) => entry.label === box.value).price, 0);
      return ((size ? size.price : item.price) + extras) * quantity;
    };
    const paint = () => { dialog.querySelector('#item-qty').textContent = String(quantity); if (!off) dialog.querySelector('#item-add').textContent = `Add to basket · ${money(price())}`; };
    form.addEventListener('change', paint);
    form.addEventListener('click', (event) => {
      const step = event.target.closest('[data-qty]');
      if (!step) return;
      quantity = Math.max(1, Math.min(20, quantity + Number(step.dataset.qty)));
      paint();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      let current = basket();
      if (current.lines.length && current.vendorId !== vendorId) {
        if (!window.confirm(`Your basket has items from ${current.vendorName}. Each order comes from one vendor. Start a new basket with ${data.vendor.businessName}?`)) return;
        current = { vendorId: '', vendorName: '', lines: [] };
      }
      current.vendorId = vendorId;
      current.vendorName = data.vendor.businessName;
      const line = { itemId: item.id, name: item.name, size: form.elements.size ? form.elements.size.value : '', addons: [...form.querySelectorAll('[name=addon]:checked')].map((box) => box.value), note: form.elements.note.value.trim(), quantity };
      const same = current.lines.find((entry) => lineKey(entry) === lineKey(line));
      if (same) same.quantity = Math.min(20, same.quantity + quantity); else current.lines.push(line);
      saveBasket(current);
      closeDialog();
      paintBasket();
      toast(`${item.name} added to your basket.`);
    });
    paint();
  }

  function openBasketSheet() {
    openDialog('<div class="f-basket sheet" data-basket-panel></div>', 'Your basket');
    paintBasket();
  }

  function openCheckout() {
    const signedIn = user();
    if (!signedIn || signedIn.role !== 'customer') {
      openDialog(`<h2>Sign in to order</h2><p class="f-muted">${signedIn ? 'Food orders are placed from a customer account. Sign out of your current account on the marketplace, then sign in or create a customer account.' : 'Use your Unishop customer account. You do not need a separate food account.'}</p><p><button class="f-button accent" type="button" data-sign-in>${signedIn ? 'Go to sign in' : 'Sign in or create an account'}</button></p>`, 'Sign in to order');
      return;
    }
    const vendor = data.vendor;
    checkoutKey = `food-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const both = vendor.fulfilment.delivery && vendor.fulfilment.pickup;
    const savedArea = localStorage.getItem('unishop-food-area') || '';
    const dialog = openDialog(`
      <h2>Checkout</h2>
      <p class="f-muted f-small">Order from <strong>${esc(vendor.businessName)}</strong></p>
      <form id="checkout-form" novalidate>
        <fieldset class="f-fieldset"><legend>How do you want it?</legend>
          ${vendor.fulfilment.delivery ? `<label class="f-choice"><input type="radio" name="fulfilment" value="delivery" checked><span>Delivery<br><small class="f-muted">Delivered by ${esc(vendor.businessName)}</small></span><strong>${vendor.deliveryFeeNaira ? money(vendor.deliveryFeeNaira) : 'Free'}</strong></label>` : ''}
          ${vendor.fulfilment.pickup ? `<label class="f-choice"><input type="radio" name="fulfilment" value="pickup" ${both ? '' : 'checked'}><span>Pickup<br><small class="f-muted">Collect from ${esc(vendor.address)}</small></span><strong>Free</strong></label>` : ''}
        </fieldset>
        <div id="delivery-fields">
          <label class="f-field">Delivery area<select name="area"><option value="">Choose your area</option>${vendor.serviceAreas.map((area) => `<option${area === savedArea ? ' selected' : ''}>${esc(area)}</option>`).join('')}</select><small>${vendor.fulfilment.pickup ? 'Area not listed? This vendor does not deliver there yet. Choose pickup instead.' : 'This vendor only delivers to the areas listed.'}</small></label>
          <label class="f-field">Delivery address<input name="address" autocomplete="street-address" maxlength="200" placeholder="House number, street and a landmark"></label>
        </div>
        <div id="pickup-fields" hidden><p class="f-note"><strong>Pickup location:</strong> ${esc(vendor.address)}${vendor.pickupInstructions ? `<br>${esc(vendor.pickupInstructions)}` : ''}<br>You will be notified when your order is ready.</p></div>
        <label class="f-field">Phone number<input name="phone" type="tel" autocomplete="tel" maxlength="20" value="${esc(signedIn.phone || '')}" placeholder="080 0000 0000"></label>
        <label class="f-field">Note for the vendor <small>Optional</small><textarea name="instructions" rows="2" maxlength="500"></textarea></label>
        <div id="checkout-totals" aria-live="polite"><p class="f-muted">Working out your total…</p></div>
        <p class="f-note bad" id="checkout-error" role="alert" hidden></p>
        <button class="f-button accent block" type="submit" id="checkout-pay" disabled>Pay securely with Paystack</button>
        <p class="f-small f-muted">You pay on Paystack. Unishop never sees or stores your card details. The vendor is paid after you receive your order.</p>
      </form>`, 'Checkout');
    const form = dialog.querySelector('#checkout-form');
    const errorBox = dialog.querySelector('#checkout-error');
    const payButton = dialog.querySelector('#checkout-pay');
    const showError = (message) => { errorBox.textContent = message; errorBox.hidden = !message; };
    const payload = () => ({ vendorId, fulfilment: form.elements.fulfilment.value, area: form.elements.area.value, address: form.elements.address.value.trim(), phone: form.elements.phone.value.trim(), instructions: form.elements.instructions.value.trim(), items: myLines().map(({ itemId, size, addons, quantity, note }) => ({ itemId, size, addons, quantity, note })) });
    let quoteRun = 0;
    async function quote() {
      const run = ++quoteRun;
      const delivery = form.elements.fulfilment.value === 'delivery';
      dialog.querySelector('#delivery-fields').hidden = !delivery;
      dialog.querySelector('#pickup-fields').hidden = delivery;
      showError('');
      try {
        const result = await api('/api/food/quote', { method: 'POST', body: JSON.stringify(payload()) });
        if (run !== quoteRun) return;
        const totals = result.totals;
        dialog.querySelector('#checkout-totals').innerHTML = `
          <div class="f-lines">${result.items.map((line) => `<div class="f-line"><img src="${esc(img(line.image, 120))}" alt=""><div><strong>${line.quantity} × ${esc(line.name)}</strong><br><small class="f-muted">${esc([line.size, ...line.addons.map((addon) => addon.label)].filter(Boolean).join(' · '))}</small></div><strong>${money(line.lineTotal)}</strong></div>`).join('')}</div>
          <div class="f-totals">
            <div><span>Items subtotal</span><span>${money(totals.subtotalNaira)}</span></div>
            <div><span>${delivery ? 'Delivery fee' : 'Pickup'}</span><span>${totals.deliveryFeeNaira ? money(totals.deliveryFeeNaira) : 'Free'}</span></div>
            ${totals.serviceChargeNaira ? `<div><span>Service charge</span><span>${money(totals.serviceChargeNaira)}</span></div>` : ''}
            ${totals.discountNaira ? `<div><span>Referral discount</span><span>−${money(totals.discountNaira)}</span></div>` : ''}
            <div class="total"><span>Total to pay</span><span>${money(totals.totalNaira)}</span></div>
          </div>
          <p class="f-small f-muted">Estimated preparation: ${result.estimate.prepMinMinutes}–${result.estimate.prepMaxMinutes} minutes${delivery ? ', plus delivery time' : ''}.</p>`;
        if (result.problems.length) showError(result.problems.join(' '));
        payButton.disabled = result.problems.length > 0;
        payButton.textContent = `Pay ${money(totals.totalNaira)} securely with Paystack`;
      } catch (error) {
        if (run !== quoteRun) return;
        showError(error.message);
        payButton.disabled = true;
      }
    }
    form.addEventListener('change', (event) => { if (['fulfilment', 'area'].includes(event.target.name)) quote(); });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const body = payload();
      if (body.fulfilment === 'delivery' && !body.area) return showError('Choose your delivery area.');
      if (body.fulfilment === 'delivery' && body.address.length < 5) return showError('Enter your delivery address: house number and street.');
      if (!/^[0-9+()\s-]{7,20}$/.test(body.phone)) return showError('Enter a phone number the vendor can reach you on.');
      payButton.disabled = true;
      payButton.textContent = 'Opening Paystack…';
      try {
        const result = await api('/api/food/checkout', { method: 'POST', body: JSON.stringify({ ...body, idempotencyKey: checkoutKey }) });
        if (body.area) localStorage.setItem('unishop-food-area', body.area);
        clearBasket();
        location.assign(result.authorizationUrl || `/food-order.html?ref=${encodeURIComponent(result.reference)}`);
      } catch (error) {
        if (error.status === 401) return signIn();
        showError(error.message);
        payButton.disabled = false;
        payButton.textContent = 'Pay securely with Paystack';
      }
    });
    quote();
  }

  function render() {
    const vendor = data.vendor;
    document.title = `${vendor.businessName} | Unishop Food`;
    items = new Map(data.menu.flatMap((group) => group.items).map((item) => [item.id, item]));
    const fulfil = [vendor.fulfilment.delivery ? `Delivery ${vendor.deliveryFeeNaira ? money(vendor.deliveryFeeNaira) : '(free)'}` : '', vendor.fulfilment.pickup ? 'Pickup' : ''].filter(Boolean).join(' · ');
    root.innerHTML = `
      <div class="f-cover" style="background-image:url('${esc(img(vendor.cover, 1400)).replace(/'/g, '%27')}')" role="img" aria-label="${esc(vendor.businessName)} cover photo"></div>
      <div class="f-wrap">
        <div class="f-store-head">
          <img class="f-store-logo" src="${esc(img(vendor.logo, 240))}" alt="${esc(vendor.businessName)} logo">
          <div><h1>${esc(vendor.businessName)}</h1>
            <div class="f-row" style="margin-top:6px"><span class="f-pill ${vendor.open ? 'open' : 'closed'}">${esc(vendor.label)}</span>${vendor.featured ? '<span class="f-pill featured">Featured</span>' : ''}<span>${vendor.rating.average ? `<span class="f-stars">${stars(vendor.rating.average)}</span> ${vendor.rating.average} (${vendor.rating.count} review${vendor.rating.count === 1 ? '' : 's'})` : 'No reviews yet'}</span></div>
          </div>
        </div>
        <p>${esc(vendor.description)}</p>
        <div class="f-store-facts">
          <div class="f-fact"><small>Location</small>${esc(vendor.address)}</div>
          <div class="f-fact"><small>Ordering</small>${esc(fulfil)}${vendor.minOrderNaira ? `<br>Minimum order ${money(vendor.minOrderNaira)}` : ''}</div>
          <div class="f-fact"><small>Preparation time</small>About ${vendor.prepMinMinutes}–${vendor.prepMaxMinutes} minutes</div>
          ${vendor.fulfilment.delivery ? `<div class="f-fact"><small>Delivers to</small>${esc(vendor.serviceAreas.join(', '))}</div>` : ''}
          <details class="f-fact"><summary><small style="display:inline">Opening hours</small></summary>${Object.keys(dayNames).map((day) => `<div class="f-row between f-small"><span>${dayNames[day]}</span><span>${vendor.hours[day].closed ? 'Closed' : `${vendor.hours[day].open} – ${vendor.hours[day].close}`}</span></div>`).join('')}</details>
        </div>
        ${data.menu.length > 1 ? `<nav class="f-menu-nav" aria-label="Menu sections">${data.menu.map((group, index) => `<a class="f-chip" href="#menu-${index}">${esc(group.section)}</a>`).join('')}</nav>` : ''}
        <div class="f-layout">
          <div>
            ${data.menu.length ? data.menu.map((group, index) => `<section class="f-menu-group" id="menu-${index}"><h2>${esc(group.section)}</h2><div class="f-menu-list">${group.items.map((item) => `
              <button class="f-menu-item${item.available ? '' : ' off'}" type="button" data-item="${esc(item.id)}">
                <span><span class="f-mi-name">${esc(item.name)}</span><span class="f-mi-desc">${esc(item.description)}</span><strong>${item.sizes.length > 1 ? 'From ' : ''}${money(item.fromPrice)}</strong>${item.available ? '' : ' <span class="f-pill closed">Not available</span>'}</span>
                <img src="${esc(img(item.image, 240))}" alt="" loading="lazy">
              </button>`).join('')}</div></section>`).join('') : '<div class="f-empty"><strong>The menu is on its way.</strong>This vendor has not published any items yet.</div>'}
            <section class="f-section"><div class="f-section-head"><h2>Customer reviews</h2></div>${data.reviews.length ? data.reviews.map((review) => `<div class="f-review"><span class="f-stars">${stars(review.rating)}</span> <strong>${esc(review.reviewer)}</strong> <span class="f-muted f-small">${esc(when(review.createdAt))}</span>${review.comment ? `<p>${esc(review.comment)}</p>` : ''}</div>`).join('') : '<p class="f-muted">Reviews from customers who have ordered here will appear after their orders are completed.</p>'}</section>
          </div>
          <aside class="f-basket" data-basket-panel aria-label="Your basket"></aside>
        </div>
      </div>
      <div class="f-basket-bar" id="basket-bar" hidden><button class="f-button accent block" type="button" data-open-basket></button></div>`;
    paintBasket();
    const wanted = params.get('item');
    if (wanted && items.has(wanted)) openItem(items.get(wanted));
    else if (params.get('basket') && myLines().length && window.matchMedia('(max-width: 900px)').matches) openBasketSheet();
  }

  document.addEventListener('click', (event) => {
    const itemButton = event.target.closest('[data-item]');
    if (itemButton && items.has(itemButton.dataset.item)) return openItem(items.get(itemButton.dataset.item));
    const step = event.target.closest('[data-line]');
    if (step) return changeLine(Number(step.dataset.line), Number(step.dataset.step));
    if (event.target.closest('[data-open-basket]')) return openBasketSheet();
    if (event.target.closest('[data-checkout]')) return openCheckout();
  });

  api(`/api/food/vendors/${encodeURIComponent(vendorId)}`).then((result) => {
    data = result;
    // Drop basket lines for items that have left the menu.
    const current = basket();
    if (current.vendorId === vendorId) {
      const known = new Set(result.menu.flatMap((group) => group.items).filter((item) => item.available).map((item) => item.id));
      const kept = current.lines.filter((line) => known.has(line.itemId));
      if (kept.length !== current.lines.length) { saveBasket({ ...current, lines: kept }); toast('Some items in your basket are no longer available and were removed.'); }
    }
    render();
  }).catch((error) => { root.innerHTML = `<div class="f-wrap f-page"><div class="f-empty"><strong>${esc(error.message)}</strong><a href="/food.html">Back to Unishop Food</a></div></div>`; });
})();
