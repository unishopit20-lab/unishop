// UNISHOP FOOD section of the admin console: vendor approvals, orders and refunds, categories,
// menu moderation and business settings. Uses the helpers defined in admin.js.
let foodTab = 'vendors';
let foodData;
let foodOrders = { orders: [], total: 0 };
const foodFilters = { search: '', status: '', vendor: '', payment: '', from: '', to: '', offset: 0 };
let foodSearchTimer;
const foodStatuses = ['placed', 'payment-confirmed', 'accepted', 'preparing', 'ready', 'out-for-delivery', 'delivered', 'completed', 'cancelled'];
const foodPayments = ['pending', 'paid', 'refund-pending', 'refunded', 'initialization-failed'];
const foodDays = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
const foodOption = (value, label, selected) => `<option value="${escapeHtml(value)}"${selected === value ? ' selected' : ''}>${escapeHtml(label)}</option>`;
const foodAction = (attributes, label, tone = '') => `<button class="table-action ${tone}" ${attributes}>${escapeHtml(label)}</button>`;

function foodVendorRow(vendor) {
  const id = escapeHtml(vendor.id);
  const actions = {
    pending: foodAction(`data-food-vendor="${id}" data-food-do="approve"`, 'Approve', 'restore') + foodAction(`data-food-vendor="${id}" data-food-do="request-info"`, 'Ask for corrections') + foodAction(`data-food-vendor="${id}" data-food-do="reject"`, 'Reject'),
    'needs-info': foodAction(`data-food-vendor="${id}" data-food-do="approve"`, 'Approve', 'restore') + foodAction(`data-food-vendor="${id}" data-food-do="reject"`, 'Reject'),
    rejected: foodAction(`data-food-vendor="${id}" data-food-do="approve"`, 'Approve after all', 'restore'),
    approved: foodAction(`data-food-vendor="${id}" data-food-do="suspend"`, 'Suspend') + foodAction(`data-food-vendor="${id}" data-food-do="${vendor.featured ? 'unfeature' : 'feature'}"`, vendor.featured ? 'Remove featured' : 'Feature', 'restore'),
    suspended: foodAction(`data-food-vendor="${id}" data-food-do="reactivate"`, 'Reactivate', 'restore')
  }[vendor.status] || '';
  const hours = foodDays.map(([key, label]) => `${label} ${vendor.hours[key].closed ? 'closed' : `${vendor.hours[key].open}-${vendor.hours[key].close}`}`).join(', ');
  const documents = (vendor.documents || []).map((url, index) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Document ${index + 1}</a>`).join(' · ') || '<span class="muted">No documents</span>';
  return `<tr>
    <td>${thumb(vendor.logo, vendor.businessName)}</td>
    <td>${cell(vendor.businessName, vendor.categoryName)}<small>${escapeHtml(vendor.description)}</small><small>Applied ${escapeHtml(formatDate(vendor.createdAt))}</small></td>
    <td>${cell(vendor.ownerName, `@${vendor.ownerUsername}`)}<br>${contactLines(vendor)}<small>${escapeHtml(vendor.address)}</small></td>
    <td>${status(vendor.status)}${vendor.featured ? ` ${status('featured')}` : ''}${vendor.ownerSuspended ? ` ${status('account-suspended')}` : ''}${vendor.statusNote ? `<small>Note: ${escapeHtml(vendor.statusNote)}</small>` : ''}<small>${vendor.status === 'approved' ? escapeHtml(vendor.label) : ''}</small></td>
    <td><small>${[vendor.fulfilment.delivery ? `Delivery ${formatMoney(vendor.deliveryFeeNaira)}` : '', vendor.fulfilment.pickup ? 'Pickup' : ''].filter(Boolean).join(' + ')}</small><small>Areas: ${escapeHtml((vendor.serviceAreas || []).join(', ') || 'none')}</small><small>Prep ${vendor.prepMinMinutes}-${vendor.prepMaxMinutes} min · Min order ${formatMoney(vendor.minOrderNaira)}</small><small>${escapeHtml(hours)}</small></td>
    <td><small>${documents}</small><small>Bank account: ${vendor.hasPayoutAccount ? 'saved' : 'not added'}</small></td>
    <td>${cell(formatMoney(vendor.salesNaira), `${vendor.orderCount} orders · ${vendor.itemCount} items`)}<small>${vendor.rating.average ? `★ ${vendor.rating.average} (${vendor.rating.count})` : 'No ratings'}</small></td>
    <td class="food-actions">${actions}</td></tr>`;
}

function foodOrderRow(order) {
  const food = order.food;
  const reference = escapeHtml(order.reference);
  const live = order.payment.paidAt && !['completed', 'cancelled'].includes(food.status);
  const refundOpen = order.refund && order.refund.status !== 'refunded';
  const actions = [
    live ? foodAction(`data-food-order="${reference}" data-food-do="cancel"`, 'Cancel and refund') : '',
    food.status === 'delivered' ? foodAction(`data-food-order="${reference}" data-food-do="complete"`, 'Confirm for customer', 'restore') : '',
    refundOpen && order.refund.status !== 'processing' ? foodAction(`data-food-order="${reference}" data-food-do="refund"`, 'Refund through Paystack', 'restore') : '',
    refundOpen ? foodAction(`data-food-order="${reference}" data-food-do="refund-manual"`, 'Record manual refund') : ''
  ].join('');
  const history = food.history.map((entry) => `<small>${escapeHtml(entry.label)} · ${escapeHtml(formatDate(entry.at))} · by ${escapeHtml(entry.byRole)}${entry.note ? ` · ${escapeHtml(entry.note)}` : ''}</small>`).join('');
  return `<tr>
    <td>${cell(order.reference, formatDate(order.createdAt))}</td>
    <td>${cell(order.customerName, order.customerEmail)}<small>${escapeHtml(order.phone || '')}</small><small>${food.fulfilment === 'pickup' ? 'Pickup' : `Deliver to ${escapeHtml(order.address)}, ${escapeHtml(order.neighbourhood)}`}</small></td>
    <td>${cell(order.vendorName)}${order.items.map((item) => `<small>${item.quantity} × ${escapeHtml(item.name)}${item.size ? ` (${escapeHtml(item.size)})` : ''}</small>`).join('')}</td>
    <td>${cell(formatMoney(order.totalNaira), `Items ${formatMoney(food.subtotalNaira)}`)}<small>Delivery ${formatMoney(food.deliveryFeeNaira)} · Service ${formatMoney(food.serviceChargeNaira)} · Discount ${formatMoney(food.discountNaira)}</small><small>Commission ${formatMoney(food.commissionNaira)} (${food.commissionPercent}%) · Vendor ${formatMoney(order.ledger.netNaira)} · ${escapeHtml(order.ledger.payoutStatus)}</small></td>
    <td>${status(order.payment.status)}<small>${escapeHtml(order.payment.method)}${order.payment.paidAt ? ` · ${escapeHtml(formatDate(order.payment.paidAt))}` : ''}</small>${order.refund ? `<small>Refund ${formatMoney(order.refund.amountNaira)}: ${escapeHtml(order.refund.status)}${order.refund.method ? ` (${escapeHtml(order.refund.method)})` : ''}</small>` : ''}</td>
    <td>${status(order.statusLabel)}<small>Food: ${escapeHtml(food.prepStatus)} · ${food.fulfilment === 'pickup' ? 'Pickup' : 'Delivery'}: ${escapeHtml(food.deliveryStatus)}</small><details><summary>History</summary>${history}</details></td>
    <td class="food-actions">${actions}</td></tr>`;
}

function foodTable(headings, rows, empty) {
  return `<div class="table-scroll"><table class="data-table"><thead><tr>${headings.map((heading) => `<th>${escapeHtml(heading)}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${headings.length}"><div class="empty-state">${escapeHtml(empty)}</div></td></tr>`}</tbody></table></div>`;
}

function foodPanel() {
  if (foodTab === 'vendors') return foodTable(['', 'Business', 'Owner and contact', 'Status', 'Service', 'Verification', 'Activity', 'Actions'], foodData.vendors.map(foodVendorRow).join(''), 'No food vendors have applied yet.');
  if (foodTab === 'orders') {
    const pages = Math.max(1, Math.ceil(foodOrders.total / 50));
    return `<div class="panel-content"><div class="food-filters">
        <input id="food-order-search" class="search-box" type="search" placeholder="Search reference, customer, vendor or item" value="${escapeHtml(foodFilters.search)}" aria-label="Search food orders">
        <select id="food-filter-status" class="search-box food-select" aria-label="Order status"><option value="">Any status</option>${foodStatuses.map((value) => foodOption(value, value.replace(/-/g, ' '), foodFilters.status)).join('')}</select>
        <select id="food-filter-payment" class="search-box food-select" aria-label="Payment status"><option value="">Any payment</option>${foodPayments.map((value) => foodOption(value, value.replace(/-/g, ' '), foodFilters.payment)).join('')}</select>
        <select id="food-filter-vendor" class="search-box food-select" aria-label="Vendor"><option value="">All vendors</option>${foodData.vendors.map((vendor) => foodOption(vendor.id, vendor.businessName, foodFilters.vendor)).join('')}</select>
        <label class="food-date">From <input id="food-filter-from" class="search-box" type="date" value="${escapeHtml(foodFilters.from)}"></label>
        <label class="food-date">To <input id="food-filter-to" class="search-box" type="date" value="${escapeHtml(foodFilters.to)}"></label>
      </div></div>
      ${foodTable(['Order', 'Customer', 'Vendor and items', 'Amounts', 'Payment', 'Status', 'Actions'], foodOrders.orders.map(foodOrderRow).join(''), 'No food orders match these filters.')}
      <footer class="pager"><span>Page ${Math.floor(foodFilters.offset / 50) + 1} of ${pages} · ${foodOrders.total.toLocaleString()} orders</span><button data-food-page="-1" ${foodFilters.offset <= 0 ? 'disabled' : ''}>Previous</button><button data-food-page="1" ${foodFilters.offset + 50 >= foodOrders.total ? 'disabled' : ''}>Next</button></footer>`;
  }
  if (foodTab === 'categories') {
    const rows = foodData.categories.map((category, index) => `<tr>
      <td>${cell(category.name, category.description)}</td><td>${status(category.kind === 'grocery' ? 'groceries' : 'prepared-meals')}</td><td>${status(category.active ? 'active' : 'inactive')}</td>
      <td class="food-actions">${foodAction(`data-food-category="${escapeHtml(category.id)}" data-food-do="up" ${index === 0 ? 'disabled' : ''}`, '↑ Up', 'restore')}${foodAction(`data-food-category="${escapeHtml(category.id)}" data-food-do="down" ${index === foodData.categories.length - 1 ? 'disabled' : ''}`, '↓ Down', 'restore')}${foodAction(`data-food-category="${escapeHtml(category.id)}" data-food-do="rename"`, 'Edit', 'restore')}${foodAction(`data-food-category="${escapeHtml(category.id)}" data-food-do="kind"`, category.kind === 'grocery' ? 'Make prepared meals' : 'Make groceries', 'restore')}${foodAction(`data-food-category="${escapeHtml(category.id)}" data-food-do="${category.active ? 'deactivate' : 'activate'}"`, category.active ? 'Deactivate' : 'Activate', category.active ? '' : 'restore')}</td></tr>`).join('');
    return `<div class="panel-content"><form id="food-category-form" class="food-filters"><input class="search-box" name="name" required minlength="2" maxlength="60" placeholder="New category name" aria-label="New category name"><input class="search-box" name="description" maxlength="200" placeholder="Short description" aria-label="Description"><select class="search-box food-select" name="kind" aria-label="Kind"><option value="meal">Prepared meals</option><option value="grocery">Groceries and foodstuff</option></select><button class="button button-secondary" type="submit">Add category</button></form><p class="muted">Categories show to customers in this order. Prepared meals and groceries are shown as separate sections. A deactivated category is hidden from customers and from new listings.</p></div>
      ${foodTable(['Category', 'Kind', 'Status', 'Actions'], rows, 'No categories yet.')}`;
  }
  if (foodTab === 'items') {
    const rows = foodData.items.map((item) => `<tr><td>${thumb(item.image, item.name)}</td><td>${cell(item.name, item.categoryName)}</td><td>${cell(item.vendorName, formatDate(item.createdAt))}</td><td>${cell(formatMoney(item.price))}</td><td>${status(item.hidden ? 'hidden' : item.available ? 'available' : 'unavailable')}${item.hiddenReason ? `<small>${escapeHtml(item.hiddenReason)}</small>` : ''}</td><td class="food-actions">${item.hidden ? foodAction(`data-food-item="${escapeHtml(item.id)}" data-food-do="show"`, 'Show again', 'restore') : foodAction(`data-food-item="${escapeHtml(item.id)}" data-food-do="hide"`, 'Hide from customers')}</td></tr>`).join('');
    return foodTable(['', 'Item', 'Vendor', 'Price', 'Status', 'Actions'], rows, 'No menu items have been published yet.');
  }
  const settings = foodData.settings;
  return `<div class="panel-content"><form id="food-settings-form" class="food-settings">
    <label>Commission on food subtotal (%)<input class="search-box" name="commissionPercent" type="number" min="0" max="50" step="0.5" required value="${settings.commissionPercent}"></label>
    <label>Service charge per order (₦, 0 for none)<input class="search-box" name="serviceChargeNaira" type="number" min="0" step="50" required value="${settings.serviceChargeNaira}"></label>
    <label>Highest delivery fee a vendor may set (₦)<input class="search-box" name="maxDeliveryFeeNaira" type="number" min="0" step="50" required value="${settings.maxDeliveryFeeNaira}"></label>
    <label>Confirm delivered orders automatically after (hours, 0 to switch off)<input class="search-box" name="autoReleaseHours" type="number" min="0" max="720" step="1" required value="${settings.autoReleaseHours}"></label>
    <label class="food-wide">Serviceable delivery areas (one per line)<textarea name="serviceAreas" rows="10" required>${escapeHtml(settings.serviceAreas.join('\n'))}</textarea></label>
    <p class="muted food-wide">Changes apply to new orders only. Orders already placed keep the commission and charges they were created with. Every change is recorded in Admin activity.</p>
    <button class="button button-primary" type="submit">Save food settings <span aria-hidden="true">↗</span></button>
  </form></div>`;
}

async function loadFoodOrders() {
  const query = new URLSearchParams({ limit: '50', offset: String(foodFilters.offset) });
  ['search', 'status', 'vendor', 'payment', 'from', 'to'].forEach((key) => { if (foodFilters[key]) query.set(key, foodFilters[key]); });
  foodOrders = await api(`/api/admin/food/orders?${query}`);
}

function renderFood() {
  const metrics = foodData.metrics;
  const tabsList = [['vendors', `Vendors${metrics.pendingVendors ? ` (${metrics.pendingVendors} waiting)` : ''}`], ['orders', `Orders${metrics.refundsPending ? ` (${metrics.refundsPending} refunds due)` : ''}`], ['categories', 'Categories'], ['items', 'Menu items'], ['settings', 'Settings']];
  document.querySelector('#last-updated').textContent = `Updated ${new Date().toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })}`;
  document.querySelector('#main-content').innerHTML = `
    <header class="section-heading"><div><h2>Unishop Food</h2><p>Approve food vendors, watch orders and payments, issue refunds, and set categories, commission and delivery areas.</p></div></header>
    <div class="metrics-grid">${metric('Active food vendors', metrics.activeVendors, `${metrics.pendingVendors} waiting for approval · ${metrics.suspendedVendors} suspended`)}${metric('Food sales', formatMoney(metrics.salesNaira), `${metrics.paidOrders} paid orders · ${metrics.awaitingVendor} waiting for a vendor`)}${metric('Platform revenue', formatMoney(metrics.commissionNaira + metrics.serviceChargeNaira), `Commission ${formatMoney(metrics.commissionNaira)} · service charges ${formatMoney(metrics.serviceChargeNaira)}`)}${metric('Refunds to make', metrics.refundsPending, 'Cancelled paid orders not yet refunded')}</div>
    ${foodData.popularCategories.length ? `<section class="panel"><header class="panel-heading"><h3>Popular categories</h3></header><div class="panel-content">${statusBars(Object.fromEntries(foodData.popularCategories.map((entry) => [entry.name, entry.quantity])))}</div></section>` : ''}
    <div class="food-tabs" role="tablist">${tabsList.map(([key, label]) => `<button class="food-tab${foodTab === key ? ' active' : ''}" role="tab" aria-selected="${foodTab === key}" data-food-tab="${key}">${escapeHtml(label)}</button>`).join('')}</div>
    <section class="panel">${foodPanel()}</section>`;
}

async function loadFood() {
  foodData = await api('/api/admin/food/overview');
  if (foodTab === 'orders') await loadFoodOrders();
  renderFood();
}

async function foodRun(work, done) {
  try { await work(); await loadFood(); if (done) notify(done); } catch (error) { notify(error.message); }
}

document.addEventListener('click', (event) => {
  if (currentView !== 'food') return;
  const tab = event.target.closest('[data-food-tab]');
  if (tab) { foodTab = tab.dataset.foodTab; return foodRun(async () => {}); }
  const pager = event.target.closest('[data-food-page]');
  if (pager && !pager.disabled) { foodFilters.offset = Math.max(0, foodFilters.offset + Number(pager.dataset.foodPage) * 50); return foodRun(async () => {}); }
  const button = event.target.closest('[data-food-do]');
  if (!button || button.disabled) return;
  const action = button.dataset.foodDo;
  const patch = (url, body, method = 'PATCH') => api(url, { method, body: JSON.stringify(body) });
  if (button.dataset.foodVendor) {
    const url = `/api/admin/food/vendors/${encodeURIComponent(button.dataset.foodVendor)}`;
    let note = '';
    if (['reject', 'request-info', 'suspend'].includes(action)) {
      note = window.prompt({ reject: 'Why is this application rejected? The vendor will see this.', 'request-info': 'What should the vendor correct or add? The vendor will see this.', suspend: 'Why is this vendor being suspended? The vendor will see this.' }[action]);
      if (note === null) return;
    }
    return foodRun(() => patch(url, { action, note }), 'Vendor updated. The action was logged.');
  }
  if (button.dataset.foodOrder) {
    const base = `/api/admin/food/orders/${encodeURIComponent(button.dataset.foodOrder)}`;
    if (action === 'cancel') {
      const reason = window.prompt('Why is this order being cancelled? The customer will be owed a full refund.');
      if (reason === null) return;
      return foodRun(() => patch(`${base}/cancel`, { reason }, 'POST'), 'Order cancelled. Refund the customer next.');
    }
    if (action === 'refund') {
      if (!window.confirm('Send the full refund to the customer through Paystack?')) return;
      return foodRun(() => patch(`${base}/refund`, {}, 'POST'), 'Refund sent to Paystack. It is marked refunded when Paystack confirms.');
    }
    if (action === 'refund-manual') {
      const note = window.prompt('How was the customer refunded? For example: bank transfer on 3 March.');
      if (note === null) return;
      return foodRun(() => patch(`${base}/refund`, { method: 'manual', note }, 'POST'), 'Refund recorded.');
    }
    if (action === 'complete') {
      if (!window.confirm('Confirm this order on behalf of the customer and release the vendor\'s money?')) return;
      return foodRun(() => patch(`${base}/complete`, {}, 'POST'), 'Order completed and vendor money released.');
    }
  }
  if (button.dataset.foodItem) {
    const url = `/api/admin/food/items/${encodeURIComponent(button.dataset.foodItem)}`;
    if (action === 'show') return foodRun(() => patch(url, { hidden: false }), 'Item is visible again.');
    const reason = window.prompt('Why is this item being hidden? The vendor will see this.');
    if (reason === null) return;
    return foodRun(() => patch(url, { hidden: true, reason }), 'Item hidden from customers.');
  }
  if (button.dataset.foodCategory) {
    const id = button.dataset.foodCategory;
    const category = foodData.categories.find((entry) => entry.id === id);
    const url = `/api/admin/food/categories/${encodeURIComponent(id)}`;
    if (action === 'up' || action === 'down') {
      const ids = foodData.categories.map((entry) => entry.id);
      const index = ids.indexOf(id);
      const swap = action === 'up' ? index - 1 : index + 1;
      [ids[index], ids[swap]] = [ids[swap], ids[index]];
      return foodRun(() => patch('/api/admin/food/categories/reorder', { ids }, 'POST'));
    }
    if (action === 'rename') {
      const name = window.prompt('Category name', category.name);
      if (name === null) return;
      const description = window.prompt('Short description shown to customers', category.description || '');
      if (description === null) return;
      return foodRun(() => patch(url, { name, description }), 'Category saved.');
    }
    if (action === 'kind') return foodRun(() => patch(url, { kind: category.kind === 'grocery' ? 'meal' : 'grocery' }), 'Category moved.');
    return foodRun(() => patch(url, { active: action === 'activate' }), action === 'activate' ? 'Category activated.' : 'Category deactivated.');
  }
});

document.addEventListener('submit', (event) => {
  if (currentView !== 'food') return;
  const form = event.target;
  if (form.id === 'food-category-form') {
    event.preventDefault();
    return foodRun(() => api('/api/admin/food/categories', { method: 'POST', body: JSON.stringify({ name: form.elements.name.value, description: form.elements.description.value, kind: form.elements.kind.value }) }), 'Category added.');
  }
  if (form.id === 'food-settings-form') {
    event.preventDefault();
    const body = { commissionPercent: Number(form.elements.commissionPercent.value), serviceChargeNaira: Number(form.elements.serviceChargeNaira.value), maxDeliveryFeeNaira: Number(form.elements.maxDeliveryFeeNaira.value), autoReleaseHours: Number(form.elements.autoReleaseHours.value), serviceAreas: form.elements.serviceAreas.value.split('\n').map((area) => area.trim()).filter(Boolean) };
    return foodRun(() => api('/api/admin/food/settings', { method: 'PATCH', body: JSON.stringify(body) }), 'Food settings saved.');
  }
});

function foodFilterChanged(event) {
  if (currentView !== 'food') return;
  const map = { 'food-order-search': 'search', 'food-filter-status': 'status', 'food-filter-payment': 'payment', 'food-filter-vendor': 'vendor', 'food-filter-from': 'from', 'food-filter-to': 'to' };
  const key = map[event.target.id];
  if (!key || (key === 'search') !== (event.type === 'input')) return;
  foodFilters[key] = event.target.value.trim();
  foodFilters.offset = 0;
  clearTimeout(foodSearchTimer);
  foodSearchTimer = setTimeout(async () => {
    try {
      await loadFoodOrders();
      renderFood();
      if (key === 'search') { const box = document.querySelector('#food-order-search'); box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    } catch (error) { notify(error.message); }
  }, key === 'search' ? 350 : 0);
}
document.addEventListener('input', foodFilterChanged);
document.addEventListener('change', foodFilterChanged);
