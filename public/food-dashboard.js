// Food store console for vendors: apply for a store, then manage orders, menu, store settings and sales.
(() => {
  const { api, esc, money, img, stars, when, user, toast, header, openDialog, closeDialog } = window.Food;
  const root = document.querySelector('#food-root');
  document.querySelector('#food-header').innerHTML = header('sell');
  const days = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  const tabs = [['orders', 'Orders'], ['menu', 'Menu'], ['store', 'Store settings'], ['sales', 'Sales'], ['reviews', 'Reviews']];
  let data;
  let tab = tabs.some(([key]) => key === location.hash.slice(1)) ? location.hash.slice(1) : 'orders';
  let knownNew = null;
  let pollTimer;
  const page = (html) => { root.innerHTML = `<div class="f-wrap f-page">${html}</div>`; };

  // ---- Photo uploads: photos are shrunk on the phone first so they upload quickly on mobile data ----
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose JPG, PNG or WebP photos.');
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      if (scale === 1 && file.size < 600 * 1024) return file;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
      return blob && blob.size < file.size ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }
  async function upload(files) {
    const form = new FormData();
    for (const file of files) form.append('images', await shrink(file));
    return (await api('/api/uploads/portfolio', { method: 'POST', body: form })).images;
  }

  // ---- Store profile form, used for the application and for store settings ----
  function storeForm(store, mode) {
    const value = (key, fallback = '') => esc(store && store[key] !== undefined && store[key] !== null ? store[key] : fallback);
    const account = data.account;
    const hours = (store && store.hours) || Object.fromEntries(days.map(([key]) => [key, { closed: key === 'sun', open: '08:00', close: '20:00' }]));
    const fulfilment = (store && store.fulfilment) || { delivery: true, pickup: true };
    const areas = new Set((store && store.serviceAreas) || []);
    const documents = (store && store.documents) || [];
    return `<form id="store-form" class="f-panel" novalidate>
      <h2>${mode === 'apply' ? 'Your food business' : 'Store profile'}</h2>
      <div class="f-form-grid">
        <label class="f-field">Business or trading name<input name="businessName" required maxlength="120" value="${value('businessName', account.businessName)}"></label>
        <label class="f-field">Owner or contact name<input name="ownerName" required maxlength="100" value="${value('ownerName', account.name)}"></label>
        <label class="f-field">Phone number<input name="phone" type="tel" required maxlength="20" value="${value('phone', account.phone)}"></label>
        <label class="f-field">Email address<input name="email" type="email" required maxlength="254" value="${value('email', account.email)}"></label>
        <label class="f-field">Business address<input name="address" required maxlength="200" placeholder="Where food is prepared or collected" value="${value('address')}"></label>
        <label class="f-field">Business category<select name="categoryId" required><option value="">Choose a category</option>${data.categories.map((category) => `<option value="${esc(category.id)}"${store && store.categoryId === category.id ? ' selected' : ''}>${esc(category.name)}</option>`).join('')}</select></label>
      </div>
      <label class="f-field">Short description<textarea name="description" rows="3" maxlength="600" required placeholder="What you cook and what makes it special">${value('description')}</textarea></label>
      <div class="f-form-grid">
        <div class="f-field">Logo<div class="f-upload"><img data-preview="logo" src="${value('logo') ? esc(img(store.logo, 200)) : ''}" alt=""${store && store.logo ? '' : ' hidden'}><input type="file" accept="image/jpeg,image/png,image/webp" data-upload="logo" aria-label="Upload logo"><input type="hidden" name="logo" value="${value('logo')}"></div></div>
        <div class="f-field">Cover image<div class="f-upload"><img class="wide" data-preview="cover" src="${value('cover') ? esc(img(store.cover, 400)) : ''}" alt=""${store && store.cover ? '' : ' hidden'}><input type="file" accept="image/jpeg,image/png,image/webp" data-upload="cover" aria-label="Upload cover image"><input type="hidden" name="cover" value="${value('cover')}"></div></div>
      </div>
      <fieldset class="f-fieldset"><legend>Operating days and hours</legend><div class="f-hours">${days.map(([key, label]) => `<div class="f-hours-row"><span>${label}</span><label class="f-check"><input type="checkbox" name="closed-${key}"${hours[key].closed ? ' checked' : ''}> Closed</label><input type="time" name="open-${key}" value="${esc(hours[key].open)}" aria-label="${label} opening time"><input type="time" name="close-${key}" value="${esc(hours[key].close)}" aria-label="${label} closing time"></div>`).join('')}</div><p class="f-small f-muted">A closing time earlier than the opening time means you stay open past midnight.</p></fieldset>
      <fieldset class="f-fieldset"><legend>How customers get their food</legend>
        <div class="f-checks"><label class="f-check"><input type="checkbox" name="delivery"${fulfilment.delivery ? ' checked' : ''}> I deliver</label><label class="f-check"><input type="checkbox" name="pickup"${fulfilment.pickup ? ' checked' : ''}> Customers can pick up</label></div>
        <p class="f-small f-muted">Unishop riders are not available for food yet, so delivery is done by you or your own rider.</p>
      </fieldset>
      <fieldset class="f-fieldset" id="delivery-settings"><legend>Areas you deliver to</legend><div class="f-checks">${data.areas.map((area) => `<label class="f-check"><input type="checkbox" name="area" value="${esc(area)}"${areas.has(area) ? ' checked' : ''}> ${esc(area)}</label>`).join('')}</div>
        <label class="f-field">Delivery fee (₦)<input name="deliveryFeeNaira" type="number" inputmode="numeric" min="0" max="${data.maxDeliveryFeeNaira}" step="50" value="${value('deliveryFeeNaira', 500)}"><small>You keep the delivery fee. Highest allowed: ${money(data.maxDeliveryFeeNaira)}.</small></label></fieldset>
      <div class="f-form-grid">
        <label class="f-field">Shortest preparation time (minutes)<input name="prepMinMinutes" type="number" inputmode="numeric" min="1" max="600" required value="${value('prepMinMinutes', 20)}"></label>
        <label class="f-field">Longest preparation time (minutes)<input name="prepMaxMinutes" type="number" inputmode="numeric" min="1" max="720" required value="${value('prepMaxMinutes', 40)}"></label>
        <label class="f-field">Minimum order (₦)<input name="minOrderNaira" type="number" inputmode="numeric" min="0" step="100" value="${value('minOrderNaira', 0)}"><small>Use 0 for no minimum.</small></label>
      </div>
      <label class="f-field">Pickup instructions <small>Optional. Shown to customers who collect.</small><textarea name="pickupInstructions" rows="2" maxlength="300">${value('pickupInstructions')}</textarea></label>
      <div class="f-field">Verification documents <small>Optional. A photo of your ID, CAC certificate or food handler's certificate helps Unishop approve you faster. Only Unishop staff see these.</small>
        <div class="f-thumbs" id="document-list">${documents.map((src) => documentThumb(src)).join('')}</div><input type="file" accept="image/jpeg,image/png,image/webp" multiple data-upload="documents" aria-label="Upload verification documents"></div>
      ${mode === 'apply' ? `<p class="f-note">Payouts go to the bank account saved in your <a href="/dashboard.html#earnings">vendor workspace</a>${account.hasPayoutAccount ? ' (already set up)' : '. Add it there so you can be paid'}. Unishop keeps ${data.commissionPercent}% commission on the food subtotal of each completed order.</p>
        <label class="f-check" style="border-radius:10px;margin:10px 0"><input type="checkbox" name="acceptTerms" required> I agree to the <a href="/help.html#terms" target="_blank" rel="noopener">Unishop vendor terms</a> and marketplace rules, and I will follow food-safety rules that apply to my business.</label>` : ''}
      <p class="f-note bad" id="store-error" role="alert" hidden></p>
      <button class="f-button accent" type="submit">${mode === 'apply' ? (store ? 'Send updated application' : 'Apply to sell on Unishop Food') : 'Save store settings'}</button>
    </form>`;
  }
  const documentThumb = (src) => `<span class="f-thumb" data-document="${esc(src)}"><img src="${esc(img(src, 160))}" alt="Document" width="72" height="72" style="border-radius:8px;object-fit:cover"><button type="button" data-remove-document aria-label="Remove document">×</button></span>`;
  function readStoreForm(form) {
    return {
      businessName: form.elements.businessName.value, ownerName: form.elements.ownerName.value, phone: form.elements.phone.value, email: form.elements.email.value,
      address: form.elements.address.value, categoryId: form.elements.categoryId.value, description: form.elements.description.value, logo: form.elements.logo.value, cover: form.elements.cover.value,
      hours: Object.fromEntries(days.map(([key]) => [key, { closed: form.elements[`closed-${key}`].checked, open: form.elements[`open-${key}`].value, close: form.elements[`close-${key}`].value }])),
      fulfilment: { delivery: form.elements.delivery.checked, pickup: form.elements.pickup.checked },
      serviceAreas: [...form.querySelectorAll('[name=area]:checked')].map((box) => box.value),
      deliveryFeeNaira: form.elements.deliveryFeeNaira.value === '' ? 0 : Number(form.elements.deliveryFeeNaira.value),
      prepMinMinutes: Number(form.elements.prepMinMinutes.value), prepMaxMinutes: Number(form.elements.prepMaxMinutes.value), minOrderNaira: form.elements.minOrderNaira.value === '' ? 0 : Number(form.elements.minOrderNaira.value),
      pickupInstructions: form.elements.pickupInstructions.value, documents: [...form.querySelectorAll('[data-document]')].map((node) => node.dataset.document),
      ...(form.elements.acceptTerms ? { acceptTerms: form.elements.acceptTerms.checked } : {})
    };
  }
  function bindStoreForm(mode) {
    const form = document.querySelector('#store-form');
    if (!form) return;
    const errorBox = form.querySelector('#store-error');
    const syncDelivery = () => { form.querySelector('#delivery-settings').hidden = !form.elements.delivery.checked; };
    syncDelivery();
    form.elements.delivery.addEventListener('change', syncDelivery);
    form.addEventListener('change', async (event) => {
      const input = event.target.closest('[data-upload]');
      if (!input || !input.files.length) return;
      const kind = input.dataset.upload;
      input.disabled = true;
      try {
        const images = await upload(kind === 'documents' ? [...input.files].slice(0, 5) : [input.files[0]]);
        if (kind === 'documents') form.querySelector('#document-list').insertAdjacentHTML('beforeend', images.map(documentThumb).join(''));
        else { form.elements[kind].value = images[0]; const preview = form.querySelector(`[data-preview=${kind}]`); preview.src = img(images[0], 400); preview.hidden = false; }
      } catch (error) { toast(error.message); }
      input.value = '';
      input.disabled = false;
    });
    form.addEventListener('click', (event) => { const remove = event.target.closest('[data-remove-document]'); if (remove) remove.parentElement.remove(); });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      errorBox.hidden = true;
      try {
        if (mode === 'apply') { await api('/api/food/vendor/apply', { method: 'POST', body: JSON.stringify(readStoreForm(form)) }); toast('Application sent. Unishop will review it.'); }
        else { await api('/api/food/vendor/store', { method: 'PATCH', body: JSON.stringify(readStoreForm(form)) }); toast('Store settings saved.'); }
        await load();
        window.scrollTo(0, 0);
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
        errorBox.scrollIntoView({ block: 'center' });
        button.disabled = false;
      }
    });
  }

  // ---- Orders ----
  const activeStatuses = ['payment-confirmed', 'accepted', 'preparing', 'ready', 'out-for-delivery', 'delivered'];
  function orderActions(order) {
    const status = order.food.status;
    const pickup = order.food.fulfilment === 'pickup';
    const button = (action, label, style = '') => `<button class="f-button small ${style}" type="button" data-order="${esc(order.reference)}" data-action="${action}">${label}</button>`;
    if (status === 'payment-confirmed') return button('accept', 'Accept order', 'accent') + button('reject', 'Reject', 'danger');
    if (status === 'accepted') return button('preparing', 'Start preparing', 'accent') + button('ready', 'Mark ready', 'light') + button('cancel', 'Cancel', 'danger');
    if (status === 'preparing') return button('ready', pickup ? 'Ready for pickup' : 'Mark ready', 'accent') + button('cancel', 'Cancel', 'danger');
    if (status === 'ready') return pickup ? button('collected', 'Customer has collected', 'accent') : button('out-for-delivery', 'Send out for delivery', 'accent');
    if (status === 'out-for-delivery') return button('delivered', 'Mark delivered', 'accent');
    if (status === 'delivered') return '<span class="f-muted f-small">Waiting for the customer to confirm. Your money is released when they do.</span>';
    return '';
  }
  function orderCard(order) {
    const food = order.food;
    const pickup = food.fulfilment === 'pickup';
    return `<article class="f-order-card${food.status === 'payment-confirmed' ? ' new' : ''}">
      <div class="f-row between"><strong>${esc(order.reference)}</strong><span class="f-pill ${food.status === 'cancelled' ? 'bad' : food.status === 'completed' ? 'ok' : food.status === 'payment-confirmed' ? 'warn' : ''}">${esc(food.status === 'payment-confirmed' ? 'New order' : order.statusLabel)}</span></div>
      <p class="f-small f-muted">${esc(when(order.paidAt))} · ${pickup ? 'Pickup' : 'Delivery'} · Food ${food.prepStatus}${pickup ? '' : ` · Delivery ${food.deliveryStatus.replace(/-/g, ' ')}`}</p>
      <ul>${order.items.map((line) => `<li><strong>${line.quantity} × ${esc(line.name)}</strong>${line.size ? ` (${esc(line.size)})` : ''}${(line.addons || []).length ? ` + ${esc(line.addons.map((addon) => addon.label).join(', '))}` : ''}${line.note ? `<br><em>“${esc(line.note)}”</em>` : ''}</li>`).join('')}</ul>
      ${food.instructions ? `<p class="f-note"><strong>Customer note:</strong> ${esc(food.instructions)}</p>` : ''}
      <p><strong>${esc(order.customerName)}</strong> · <a href="tel:${esc(order.phone)}">${esc(order.phone)}</a>${pickup ? '<br>Customer will collect' : `<br>Deliver to: ${esc(order.address)}, ${esc(order.neighbourhood)}`}</p>
      <p class="f-small">Food ${money(food.subtotalNaira)}${food.deliveryFeeNaira ? ` + delivery ${money(food.deliveryFeeNaira)}` : ''} − commission ${money(order.ledger.commissionNaira)} = <strong>you earn ${money(order.ledger.netNaira)}</strong></p>
      ${order.cancelReason ? `<p class="f-note bad">Cancelled: ${esc(order.cancelReason)}</p>` : ''}
      <div class="f-row">${orderActions(order)}</div>
    </article>`;
  }
  function ordersTab() {
    const active = data.orders.filter((order) => activeStatuses.includes(order.food.status));
    const past = data.orders.filter((order) => !activeStatuses.includes(order.food.status));
    return `${data.store.open ? '' : `<p class="f-note warn">Your store is showing as closed (${esc(data.store.label)}), so customers cannot place new orders right now.</p>`}
      <h2 style="font-size:18px;margin:6px 0 10px">Active orders (${active.length})</h2>
      ${active.length ? active.map(orderCard).join('') : '<div class="f-empty"><strong>No active orders.</strong>New paid orders appear here. Keep this page open; it checks for new orders by itself.</div>'}
      <details style="margin-top:18px"${past.length && !active.length ? ' open' : ''}><summary><strong>Order history (${past.length})</strong></summary><div style="margin-top:10px">${past.length ? past.slice(0, 100).map(orderCard).join('') : '<p class="f-muted">Completed and cancelled orders will be listed here.</p>'}</div></details>`;
  }
  async function orderAction(reference, action) {
    let reason;
    if (action === 'reject' || action === 'cancel') {
      reason = window.prompt(action === 'reject' ? 'Why are you rejecting this order? The customer will see this and be refunded in full.' : 'Why are you cancelling this order? The customer will see this and be refunded in full.');
      if (reason === null) return;
    }
    try {
      await api(`/api/food/vendor/orders/${encodeURIComponent(reference)}`, { method: 'PATCH', body: JSON.stringify({ action, reason }) });
      await load();
    } catch (error) { toast(error.message); load(); }
  }

  // ---- Menu ----
  function menuTab() {
    const sections = [...new Set(data.items.map((item) => item.section))];
    return `<div class="f-row between"><p class="f-muted">${data.items.length} item${data.items.length === 1 ? '' : 's'} on your menu</p><button class="f-button accent" type="button" data-new-item>+ Add menu item</button></div>
      ${data.items.length ? sections.map((section) => `<div class="f-panel"><h2>${esc(section)}</h2>${data.items.filter((item) => item.section === section).map((item) => `
        <div class="f-item-row"><img src="${esc(img(item.image, 160))}" alt="">
          <div><strong>${esc(item.name)}</strong><br><span class="f-small f-muted">${item.sizes.length ? item.sizes.map((size) => `${esc(size.label)} ${money(size.price)}`).join(' · ') : money(item.price)}${item.addons.length ? ` · ${item.addons.length} extra${item.addons.length === 1 ? '' : 's'}` : ''}</span>
            ${item.hidden ? `<br><span class="f-pill bad">Hidden by Unishop</span> <span class="f-small">${esc(item.hiddenReason || '')}</span>` : ''}</div>
          <div class="f-row"><label class="f-check"><input type="checkbox" data-available="${esc(item.id)}"${item.available ? ' checked' : ''}> Available</label><button class="f-button light small" type="button" data-edit-item="${esc(item.id)}">Edit</button></div>
        </div>`).join('')}</div>`).join('') : '<div class="f-empty"><strong>Your menu is empty.</strong>Add your first meal so customers can order.</div>'}`;
  }
  const optionRow = (kind, option = {}) => `<div class="f-option-row" data-option="${kind}"><input placeholder="${kind === 'size' ? 'Size, e.g. Large' : 'Extra, e.g. Extra chicken'}" maxlength="${kind === 'size' ? 30 : 40}" value="${esc(option.label || '')}" aria-label="${kind === 'size' ? 'Size name' : 'Extra name'}"><input type="number" inputmode="numeric" min="0" step="50" placeholder="₦ price" value="${option.price ?? ''}" aria-label="Price in Naira"><button type="button" data-remove-option aria-label="Remove">×</button></div>`;
  function openItemForm(item) {
    const sections = [...new Set(data.items.map((entry) => entry.section))];
    const dialog = openDialog(`<h2>${item ? 'Edit menu item' : 'Add menu item'}</h2>
      <form id="item-form" novalidate>
        <label class="f-field">Food name<input name="name" required maxlength="100" value="${esc(item ? item.name : '')}" placeholder="e.g. Jollof rice with chicken"></label>
        <label class="f-field">Description<textarea name="description" rows="2" maxlength="800" required>${esc(item ? item.description : '')}</textarea></label>
        <div class="f-form-grid">
          <label class="f-field">Food category<select name="categoryId" required><option value="">Choose</option>${data.categories.map((category) => `<option value="${esc(category.id)}"${item && item.categoryId === category.id ? ' selected' : ''}>${esc(category.name)}</option>`).join('')}</select></label>
          <label class="f-field">Menu section<input name="section" maxlength="40" list="section-list" value="${esc(item ? item.section : '')}" placeholder="e.g. Rice dishes"><datalist id="section-list">${sections.map((section) => `<option value="${esc(section)}">`).join('')}</datalist></label>
        </div>
        <div class="f-field">Photos (1 to 6)<div class="f-thumbs" id="item-photos">${(item ? item.images : []).map(photoThumb).join('')}</div><input type="file" accept="image/jpeg,image/png,image/webp" multiple id="item-photo-input" aria-label="Upload photos"></div>
        <label class="f-field" id="base-price">Price (₦)<input name="price" type="number" inputmode="numeric" min="50" step="50" value="${item && !item.sizes.length ? item.price : ''}"></label>
        <fieldset class="f-fieldset"><legend>Portion sizes <span class="f-muted f-small">optional, each with its own price</span></legend><div id="size-rows">${(item ? item.sizes : []).map((size) => optionRow('size', size)).join('')}</div><button class="f-button light small" type="button" data-add-option="size">+ Add a size</button></fieldset>
        <fieldset class="f-fieldset"><legend>Extras <span class="f-muted f-small">optional add-ons</span></legend><div id="addon-rows">${(item ? item.addons : []).map((addon) => optionRow('addon', addon)).join('')}</div><button class="f-button light small" type="button" data-add-option="addon">+ Add an extra</button></fieldset>
        <label class="f-field">Ingredients <small>Optional</small><textarea name="ingredients" rows="2" maxlength="500">${esc(item ? item.ingredients : '')}</textarea></label>
        <label class="f-field">Allergens <small>Optional, e.g. contains groundnut, fish, milk</small><input name="allergens" maxlength="300" value="${esc(item ? item.allergens : '')}"></label>
        <label class="f-field">Preparation time in minutes <small>Optional. Your store estimate is used if empty.</small><input name="prepMinutes" type="number" inputmode="numeric" min="1" max="720" value="${item && item.prepMinutes ? item.prepMinutes : ''}"></label>
        <label class="f-check"><input type="checkbox" name="available"${!item || item.available ? ' checked' : ''}> Available to order now</label>
        <p class="f-note bad" id="item-error" role="alert" hidden></p>
        <div class="f-row between" style="margin-top:14px">${item ? '<button class="f-button danger" type="button" data-delete-item>Remove from menu</button>' : '<span></span>'}<button class="f-button accent" type="submit">${item ? 'Save changes' : 'Publish item'}</button></div>
      </form>`, item ? 'Edit menu item' : 'Add menu item');
    const form = dialog.querySelector('#item-form');
    const errorBox = dialog.querySelector('#item-error');
    const syncPrice = () => { dialog.querySelector('#base-price').hidden = dialog.querySelectorAll('[data-option=size]').length > 0; };
    syncPrice();
    form.addEventListener('click', async (event) => {
      const add = event.target.closest('[data-add-option]');
      if (add) { dialog.querySelector(add.dataset.addOption === 'size' ? '#size-rows' : '#addon-rows').insertAdjacentHTML('beforeend', optionRow(add.dataset.addOption)); syncPrice(); }
      const removeOption = event.target.closest('[data-remove-option]');
      if (removeOption) { removeOption.parentElement.remove(); syncPrice(); }
      const removePhoto = event.target.closest('[data-remove-photo]');
      if (removePhoto) removePhoto.parentElement.remove();
      if (event.target.closest('[data-delete-item]')) {
        if (!window.confirm(`Remove "${item.name}" from your menu? Past orders are not affected.`)) return;
        try { await api(`/api/food/vendor/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' }); closeDialog(); toast('Item removed.'); load(); } catch (error) { toast(error.message); }
      }
    });
    dialog.querySelector('#item-photo-input').addEventListener('change', async (event) => {
      const input = event.target;
      if (!input.files.length) return;
      input.disabled = true;
      try { dialog.querySelector('#item-photos').insertAdjacentHTML('beforeend', (await upload([...input.files].slice(0, 6))).map(photoThumb).join('')); } catch (error) { toast(error.message); }
      input.value = '';
      input.disabled = false;
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const options = (kind) => [...dialog.querySelectorAll(`[data-option=${kind}]`)].map((row) => ({ label: row.children[0].value.trim(), price: row.children[1].value === '' ? '' : Number(row.children[1].value) })).filter((option) => option.label || option.price !== '');
      const sizes = options('size');
      const body = {
        name: form.elements.name.value, description: form.elements.description.value, categoryId: form.elements.categoryId.value, section: form.elements.section.value,
        images: [...dialog.querySelectorAll('[data-photo]')].map((node) => node.dataset.photo), sizes, addons: options('addon'),
        ...(sizes.length ? {} : { price: Number(form.elements.price.value) }),
        ingredients: form.elements.ingredients.value, allergens: form.elements.allergens.value, prepMinutes: form.elements.prepMinutes.value === '' ? null : Number(form.elements.prepMinutes.value), available: form.elements.available.checked
      };
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      errorBox.hidden = true;
      try {
        await api(item ? `/api/food/vendor/items/${encodeURIComponent(item.id)}` : '/api/food/vendor/items', { method: item ? 'PATCH' : 'POST', body: JSON.stringify(body) });
        closeDialog();
        toast(item ? 'Item saved.' : 'Item published.');
        load();
      } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; button.disabled = false; }
    });
  }
  const photoThumb = (src) => `<span class="f-thumb" data-photo="${esc(src)}"><img src="${esc(img(src, 160))}" alt="" width="72" height="72" style="border-radius:8px;object-fit:cover"><button type="button" data-remove-photo aria-label="Remove photo">×</button></span>`;

  // ---- Sales and reviews ----
  function salesTab() {
    const block = (label, period) => `<div class="f-stat"><small>${label}</small><strong>${money(period.grossNaira)}</strong><br><span class="f-small f-muted">${period.orders} order${period.orders === 1 ? '' : 's'}, ${period.completed} completed<br>Commission ${money(period.commissionNaira)} · You earn ${money(period.netNaira)}</span></div>`;
    return `<div class="f-stats">${block('Today', data.sales.today)}${block('Last 7 days', data.sales.week)}${block('Last 30 days', data.sales.month)}</div>
      <p class="f-note" style="margin-top:14px">Unishop keeps ${data.commissionPercent}% of the food subtotal. You keep the delivery fee. Money is held until the customer confirms the order, then paid to your saved bank account. <a href="/dashboard.html#earnings">Open Earnings</a> to add a bank account or withdraw.${data.account.hasPayoutAccount ? '' : ' <strong>You have not added a bank account yet.</strong>'}</p>
      <div class="f-panel"><h2>Ledger</h2>${data.ledger.length ? `<div class="f-table-wrap"><table class="f-table"><thead><tr><th>Order</th><th>Paid</th><th class="num">Gross sales</th><th class="num">Commission</th><th class="num">Delivery fee</th><th class="num">Net to you</th><th>Settlement</th></tr></thead><tbody>${data.ledger.map((line) => `<tr><td>${esc(line.reference)}</td><td>${esc(when(line.paidAt))}</td><td class="num">${money(line.grossNaira)}</td><td class="num">−${money(line.commissionNaira)}</td><td class="num">+${money(line.adjustmentNaira)}</td><td class="num"><strong>${money(line.netNaira)}</strong></td><td>${esc(line.payoutStatus)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="f-muted">Your paid orders will be listed here with commission and what you earn.</p>'}</div>`;
  }
  const reviewsTab = () => `<div class="f-panel"><h2>${data.store.rating.average ? `${data.store.rating.average} out of 5 from ${data.store.rating.count} review${data.store.rating.count === 1 ? '' : 's'}` : 'No reviews yet'}</h2>${data.reviews.length ? data.reviews.map((review) => `<div class="f-review"><span class="f-stars">${stars(review.rating)}</span> <strong>${esc(review.reviewer)}</strong> <span class="f-small f-muted">${esc(when(review.createdAt))}</span>${review.comment ? `<p>${esc(review.comment)}</p>` : ''}</div>`).join('') : '<p class="f-muted">Customers can rate you after they confirm a completed order.</p>'}</div>`;

  function storeTab() {
    return `<div class="f-panel"><h2>Open or closed</h2><div class="f-row between"><span><span class="f-pill ${data.store.open ? 'open' : 'closed'}">${esc(data.store.label)}</span></span>
      <label class="f-check"><input type="checkbox" id="temporary-close"${data.store.temporarilyClosed ? ' checked' : ''}> Temporarily closed (stop new orders)</label></div></div>${storeForm(data.store, 'edit')}`;
  }

  function render() {
    const store = data.store;
    if (!store) {
      page(`<h1>Sell food on Unishop</h1><p class="f-muted">Open a branded store for your restaurant, home kitchen, bakery, catering or foodstuff business. Publish your menu, receive paid orders and track your sales. Unishop reviews every application before a store goes live.</p>${storeForm(null, 'apply')}`);
      return bindStoreForm('apply');
    }
    if (store.status !== 'approved') {
      const notes = {
        pending: `<div class="f-note warn"><strong>Your application is waiting for Unishop approval.</strong> You will get a notification and an email when it is reviewed. You can still correct your details below.</div>`,
        'needs-info': `<div class="f-note warn"><strong>Unishop needs a correction before approving your store:</strong> ${esc(store.statusNote || '')}<br>Update your details below and send the application again.</div>`,
        rejected: `<div class="f-note bad"><strong>Your application was not approved:</strong> ${esc(store.statusNote || '')}<br>You can correct your details and apply again.</div>`,
        suspended: `<div class="f-note bad"><strong>Your food store is suspended:</strong> ${esc(store.statusNote || '')}<br>Contact Unishop on <a href="tel:+2349114842204">09114842204</a>.</div>`
      };
      page(`<h1>${esc(store.businessName)}</h1>${notes[store.status] || ''}${store.status === 'suspended' ? '' : storeForm(store, 'apply')}`);
      return bindStoreForm('apply');
    }
    const fresh = data.orders.filter((order) => order.food.status === 'payment-confirmed').length;
    const body = tab === 'menu' ? menuTab() : tab === 'store' ? storeTab() : tab === 'sales' ? salesTab() : tab === 'reviews' ? reviewsTab() : ordersTab();
    page(`<div class="f-row between"><div><h1>${esc(store.businessName)}</h1><p class="f-muted"><span class="f-pill ${store.open ? 'open' : 'closed'}">${esc(store.label)}</span> · <a href="/food-vendor.html?id=${encodeURIComponent(store.id)}">View your storefront</a></p></div></div>
      <div class="f-console-tabs" role="tablist">${tabs.map(([key, label]) => `<button class="f-console-tab" type="button" role="tab" aria-selected="${tab === key}" data-tab="${key}">${label}${key === 'orders' && fresh ? ` <span class="f-count">${fresh}</span>` : ''}</button>`).join('')}</div>
      <div role="tabpanel">${body}</div>`);
    if (tab === 'store') bindStoreForm('edit');
    if (knownNew !== null && fresh > knownNew) toast(`You have ${fresh} new order${fresh === 1 ? '' : 's'} to accept.`);
    knownNew = fresh;
  }

  async function load(quiet = false) {
    if (!user()) return page('<h1>Sell food on Unishop</h1><div class="f-empty"><strong>Sign in with your Vendors and Brands account.</strong><p>New here? Create a Vendors and Brands account on the marketplace, then come back to open your food store.</p><button class="f-button accent" type="button" data-sign-in>Sign in</button> <a class="f-button light" href="/#join">Create a vendor account</a></div>');
    try {
      data = await api('/api/food/vendor/me');
      render();
    } catch (error) {
      if (quiet) return;
      if (error.status === 401) return page('<h1>Sell food on Unishop</h1><div class="f-empty"><strong>Your session has ended.</strong><button class="f-button accent" type="button" data-sign-in>Sign in again</button></div>');
      page(`<h1>Sell food on Unishop</h1><div class="f-empty"><strong>${esc(error.message)}</strong>${error.status === 403 ? '<p>Food stores are run from a Vendors and Brands account. Sign out on the marketplace, then create or sign in to a vendor account.</p><a class="f-button light" href="/#join">Create a vendor account</a>' : ''}</div>`);
    }
  }

  root.addEventListener('click', (event) => {
    const tabButton = event.target.closest('[data-tab]');
    if (tabButton) { tab = tabButton.dataset.tab; history.replaceState(null, '', `#${tab}`); return render(); }
    const action = event.target.closest('[data-order]');
    if (action) return orderAction(action.dataset.order, action.dataset.action);
    if (event.target.closest('[data-new-item]')) return openItemForm(null);
    const edit = event.target.closest('[data-edit-item]');
    if (edit) return openItemForm(data.items.find((item) => item.id === edit.dataset.editItem));
  });
  root.addEventListener('change', async (event) => {
    const available = event.target.closest('[data-available]');
    if (available) {
      try { await api(`/api/food/vendor/items/${encodeURIComponent(available.dataset.available)}`, { method: 'PATCH', body: JSON.stringify({ available: available.checked }) }); toast(available.checked ? 'Item is available again.' : 'Item marked unavailable.'); } catch (error) { toast(error.message); }
      return load(true);
    }
    if (event.target.id === 'temporary-close') {
      try { await api('/api/food/vendor/store', { method: 'PATCH', body: JSON.stringify({ temporarilyClosed: event.target.checked }) }); toast(event.target.checked ? 'Store closed to new orders.' : 'Store is taking orders again.'); } catch (error) { toast(error.message); }
      load();
    }
  });
  // Check for new orders while the Orders tab is showing and nothing is being edited.
  function poll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => {
      if (data && data.store && data.store.status === 'approved' && tab === 'orders' && !document.querySelector('#f-dialog') && document.visibilityState === 'visible') await load(true);
      poll();
    }, 20000);
  }
  load().then(poll);
})();
