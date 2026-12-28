// Food order confirmation, status updates and order history. Also handles the return from Paystack.
(() => {
  const { api, esc, money, img, when, user, toast, header } = window.Food;
  const root = document.querySelector('#food-root');
  document.querySelector('#food-header').innerHTML = header('orders');
  const params = new URLSearchParams(location.search);
  let reference = params.get('ref') || params.get('reference') || params.get('trxref') || '';
  const returning = params.get('payment') === 'return';
  let timer;
  const page = (html) => { root.innerHTML = `<div class="f-wrap f-page">${html}</div>`; };
  const tone = (order) => order.food.status === 'cancelled' ? 'bad' : order.food.status === 'completed' ? 'ok' : order.paymentStatus === 'pending' ? 'warn' : '';

  function needSignIn() {
    page('<h1>My food orders</h1><div class="f-empty"><strong>Sign in to see your food orders.</strong><p>Use your Unishop customer account.</p><button class="f-button accent" type="button" data-sign-in>Sign in</button></div>');
  }

  // The steps this order still has ahead of it, so the customer can see what comes next.
  function timeline(order) {
    const food = order.food;
    if (food.status === 'cancelled') return `<ol class="f-timeline">${food.history.map((entry) => `<li class="done"><strong>${esc(entry.label === 'refunded' ? 'Refund sent' : entry.label === 'refund-started' ? 'Refund started' : entry.label === 'refund-failed' ? 'Refund delayed' : entry.label)}</strong><small>${esc(when(entry.at))}${entry.note ? ` · ${esc(entry.note)}` : ''}</small></li>`).join('')}</ol>`;
    const steps = food.fulfilment === 'pickup'
      ? [['placed', 'Order placed'], ['payment-confirmed', 'Payment confirmed'], ['accepted', 'Accepted by vendor'], ['preparing', 'Preparing'], ['ready', 'Ready for pickup'], ['delivered', 'Collected'], ['completed', 'Completed']]
      : [['placed', 'Order placed'], ['payment-confirmed', 'Payment confirmed'], ['accepted', 'Accepted by vendor'], ['preparing', 'Preparing'], ['ready', 'Ready'], ['out-for-delivery', 'Out for delivery'], ['delivered', 'Delivered'], ['completed', 'Completed']];
    const reached = steps.findIndex(([key]) => key === food.status);
    return `<ol class="f-timeline">${steps.map(([key, label], index) => {
      const entry = food.history.find((item) => item.status === key);
      const done = index <= reached;
      return `<li class="${done ? 'done' : ''}${index === reached ? ' current' : ''}"><strong>${label}</strong>${entry ? `<small>${esc(when(entry.at))}</small>` : done ? '' : '<small>Waiting</small>'}</li>`;
    }).join('')}</ol>`;
  }

  function detail(order, banner = '') {
    const food = order.food;
    const pickup = food.fulfilment === 'pickup';
    const vendor = order.vendor || {};
    const next = order.paymentStatus === 'pending'
      ? `<div class="f-note warn"><strong>Payment not confirmed yet.</strong> ${order.payUrl ? 'If you have not paid, finish your payment below. If you already paid, this page updates as soon as Paystack confirms it.' : 'This page updates as soon as Paystack confirms it.'}</div>${order.payUrl ? `<p><a class="f-button accent" href="${esc(order.payUrl)}">Finish payment of ${money(order.totalNaira)}</a> <button class="f-button light" type="button" data-recheck>I have paid, check again</button></p>` : ''}`
      : food.status === 'payment-confirmed' ? `<div class="f-note">Waiting for <strong>${esc(food.vendorName)}</strong> to accept your order. You can still cancel for a full refund.</div><p><button class="f-button danger" type="button" data-cancel>Cancel order</button></p>`
      : food.status === 'ready' && pickup ? `<div class="f-note ok"><strong>Your order is ready.</strong> Collect it from ${esc(vendor.address || '')}.${vendor.pickupInstructions ? ` ${esc(vendor.pickupInstructions)}` : ''} Show reference <strong>${esc(order.reference)}</strong>.</div>`
      : food.status === 'delivered' ? `<form class="f-panel" id="confirm-form"><h2>${pickup ? 'Got your order?' : 'Has your order arrived?'}</h2><p class="f-muted">Confirming lets the vendor get paid. A rating is optional.</p>${rateFields()}<button class="f-button accent" type="submit">Received, thank you</button></form>`
      : food.status === 'completed' && !order.reviewed ? `<form class="f-panel" id="confirm-form"><h2>Rate ${esc(food.vendorName)}</h2>${rateFields()}<button class="f-button" type="submit">Send review</button></form>`
      : food.status === 'cancelled' ? `<div class="f-note bad"><strong>This order was cancelled.</strong> ${order.refund ? (order.refund.status === 'refunded' ? `Your ${money(order.refund.amountNaira)} refund was sent on ${esc(when(order.refund.completedAt))}. Banks can take a few working days to show it.` : `Your ${money(order.refund.amountNaira)} refund is being processed by Unishop.`) : ''}</div>`
      : '';
    page(`
      ${banner}
      <p class="f-small"><a href="/food-order.html">← All my food orders</a></p>
      <h1>Order from ${esc(food.vendorName)}</h1>
      <p class="f-muted">Reference <strong>${esc(order.reference)}</strong> · placed ${esc(when(order.createdAt))} · <span class="f-pill ${tone(order)}">${esc(order.paymentStatus === 'pending' ? 'Awaiting payment' : order.statusLabel)}</span></p>
      ${next}
      <div class="f-panel"><h2>Order status</h2>${timeline(order)}<p class="f-small f-muted">This page refreshes by itself. Estimated preparation ${food.estimate.prepMinMinutes}–${food.estimate.prepMaxMinutes} minutes after the vendor accepts.</p></div>
      <div class="f-panel"><h2>${pickup ? 'Pickup' : 'Delivery'}</h2>${pickup
        ? `<p><strong>Collect from:</strong> ${esc(vendor.address || 'the vendor')}${vendor.pickupInstructions ? `<br>${esc(vendor.pickupInstructions)}` : ''}</p>`
        : `<p><strong>Deliver to:</strong> ${esc(order.address)}, ${esc(order.neighbourhood)}<br><strong>Phone:</strong> ${esc(order.phone)}</p><p class="f-small f-muted">Delivered by ${esc(food.vendorName)}. Live map tracking is not available; status updates appear here.</p>`}
        ${food.instructions ? `<p><strong>Your note:</strong> ${esc(food.instructions)}</p>` : ''}</div>
      <div class="f-panel"><h2>Items</h2><div class="f-lines">${order.items.map((line) => `<div class="f-line"><img src="${esc(img(line.image, 120))}" alt=""><div><strong>${line.quantity} × ${esc(line.name)}</strong><br><small class="f-muted">${esc([line.size, ...(line.addons || []).map((addon) => addon.label)].filter(Boolean).join(' · '))}${line.note ? ` · “${esc(line.note)}”` : ''}</small></div><strong>${money(line.lineTotal)}</strong></div>`).join('')}</div>
        <div class="f-totals"><div><span>Items subtotal</span><span>${money(food.subtotalNaira)}</span></div><div><span>${pickup ? 'Pickup' : 'Delivery fee'}</span><span>${food.deliveryFeeNaira ? money(food.deliveryFeeNaira) : 'Free'}</span></div>${food.serviceChargeNaira ? `<div><span>Service charge</span><span>${money(food.serviceChargeNaira)}</span></div>` : ''}${food.discountNaira ? `<div><span>Discount</span><span>−${money(food.discountNaira)}</span></div>` : ''}<div class="total"><span>Total</span><span>${money(order.totalNaira)}</span></div></div>
        ${vendor.id ? `<p><a class="f-button light small" href="/food-vendor.html?id=${encodeURIComponent(vendor.id)}">Order again from ${esc(food.vendorName)}</a></p>` : ''}</div>
      <p class="f-small f-muted">Something wrong with this order? Call Unishop on <a href="tel:+2349114842204">09114842204</a> or email <a href="mailto:unishopit20@gmail.com">unishopit20@gmail.com</a> with your reference.</p>`);
    const form = document.querySelector('#confirm-form');
    if (form) {
      form.addEventListener('change', () => { const chosen = Number(form.elements.rating.value || 0); form.querySelectorAll('.f-rate label').forEach((label, index) => label.classList.toggle('on', index < chosen)); });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const rating = form.elements.rating.value;
        if (order.food.status === 'completed' && !rating) return toast('Choose a star rating first.');
        form.querySelector('button[type=submit]').disabled = true;
        try {
          const result = await api(`/api/food/orders/${encodeURIComponent(order.reference)}/confirm`, { method: 'POST', body: JSON.stringify(rating ? { rating: Number(rating), comment: form.elements.comment.value } : {}) });
          toast(rating ? 'Thank you. Your review was saved.' : 'Thank you. Your order is confirmed.');
          detail(result.order);
        } catch (error) { toast(error.message); form.querySelector('button[type=submit]').disabled = false; }
      });
    }
    clearTimeout(timer);
    // Keep an open order fresh, but never redraw while the customer is filling in the rating form.
    if (!['completed', 'cancelled'].includes(food.status)) timer = setTimeout(() => { if (document.querySelector('#confirm-form')) return; load(true); }, 20000);
  }
  const rateFields = () => `<div class="f-rate" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map((value) => `<label title="${value} star${value === 1 ? '' : 's'}"><input type="radio" name="rating" value="${value}" aria-label="${value} star${value === 1 ? '' : 's'}">★</label>`).join('')}</div><label class="f-field">Comment <small>Optional</small><textarea name="comment" rows="2" maxlength="500"></textarea></label>`;

  function list(orders) {
    page(`<h1>My food orders</h1>${orders.length ? orders.map((order) => `
      <a class="f-order-row" href="/food-order.html?ref=${encodeURIComponent(order.reference)}">
        <span><strong>${esc(order.food.vendorName)}</strong><br><small class="f-muted">${esc(order.items.map((line) => `${line.quantity} × ${line.name}`).join(', '))}</small><br><small class="f-muted">${esc(when(order.createdAt))} · ${esc(order.reference)}</small></span>
        <span style="text-align:right"><strong>${money(order.totalNaira)}</strong><br><span class="f-pill ${tone(order)}">${esc(order.paymentStatus === 'pending' ? 'Awaiting payment' : order.statusLabel)}</span></span>
      </a>`).join('') : '<div class="f-empty"><strong>No food orders yet.</strong><a class="f-button accent" href="/food.html">Order food</a></div>'}`);
  }

  async function load(quiet = false) {
    if (!user()) return needSignIn();
    try {
      if (!reference) return list((await api('/api/food/orders')).orders);
      detail((await api(`/api/food/orders/${encodeURIComponent(reference)}`)).order);
    } catch (error) {
      if (error.status === 401) return needSignIn();
      if (quiet) return;
      page(`<div class="f-empty"><strong>${esc(error.message)}</strong><a href="/food-order.html">See all my food orders</a></div>`);
    }
  }

  document.addEventListener('click', async (event) => {
    if (event.target.closest('[data-recheck]')) { await api(`/api/payments/verify/${encodeURIComponent(reference)}`).catch(() => {}); return load(); }
    if (event.target.closest('[data-cancel]')) {
      if (!window.confirm('Cancel this order? You will be refunded in full.')) return;
      try { detail((await api(`/api/food/orders/${encodeURIComponent(reference)}/cancel`, { method: 'POST', body: '{}' })).order); toast('Order cancelled. Your refund is being processed.'); } catch (error) { toast(error.message); load(); }
    }
  });

  (async () => {
    if (returning && reference) {
      page('<h1>Checking your payment…</h1><p class="f-muted">We are confirming the payment securely with Paystack.</p>');
      // Paystack is asked directly; the redirect alone is never trusted.
      const result = await api(`/api/payments/verify/${encodeURIComponent(reference)}`).catch(() => null);
      history.replaceState({}, '', `/food-order.html?ref=${encodeURIComponent(reference)}`);
      if (result && result.order.paymentStatus === 'paid') toast('Payment confirmed. Your order was sent to the vendor.');
    }
    load();
  })();
})();
