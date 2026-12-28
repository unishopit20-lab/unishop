// Shared helpers for the UNISHOP FOOD pages: session, API calls, formatting and the food basket.
window.Food = (() => {
  let token = localStorage.getItem('unishop-token') || '';
  const cartKey = 'unishop-food-basket';
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (amount) => `₦${Number(amount || 0).toLocaleString('en-NG')}`;
  const img = (value, width = 480) => !value ? '' : value.startsWith('/') || /^https?:\/\//.test(value) ? value : `https://images.unsplash.com/${value}?auto=format&fit=crop&w=${width}&q=80`;
  const stars = (value) => '★'.repeat(Math.round(value)) + '☆'.repeat(5 - Math.round(value));
  const when = (value) => value ? new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '';
  const user = () => { try { return token ? JSON.parse(localStorage.getItem('unishop-user') || 'null') : null; } catch { return null; } };

  async function refreshSession() {
    try {
      const response = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!response.ok) return false;
      const result = await response.json();
      token = result.token;
      localStorage.setItem('unishop-token', token);
      localStorage.setItem('unishop-user', JSON.stringify(result.user));
      return true;
    } catch { return false; }
  }
  async function api(url, options = {}, retried = false) {
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, { ...options, headers, cache: 'no-store' }).catch(() => { throw new Error(navigator.onLine === false ? 'Your device is offline. Reconnect and try again.' : 'Could not reach Unishop. Check your connection and try again.'); });
    if (response.status === 401 && !retried && token) {
      if (await refreshSession()) return api(url, options, true);
      token = '';
      localStorage.removeItem('unishop-token');
      localStorage.removeItem('unishop-user');
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || 'The request could not be completed.');
      error.status = response.status;
      throw error;
    }
    return result;
  }
  // Sends the visitor to the main sign-in and brings them back to this page afterwards.
  function signIn() {
    sessionStorage.setItem('unishop-return', `${location.pathname}${location.search}${location.hash}`);
    location.assign('/?signin=1');
  }

  let toastTimer;
  function toast(message) {
    let element = document.querySelector('#f-toast');
    if (!element) {
      element = document.createElement('div');
      element.id = 'f-toast';
      element.className = 'f-toast';
      element.setAttribute('role', 'status');
      element.setAttribute('aria-live', 'polite');
      document.body.appendChild(element);
    }
    element.textContent = message;
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 4200);
  }

  // The basket holds items from one vendor at a time, because each order is fulfilled by one vendor.
  function basket() {
    try {
      const saved = JSON.parse(localStorage.getItem(cartKey) || 'null');
      return saved && Array.isArray(saved.lines) ? saved : { vendorId: '', vendorName: '', lines: [] };
    } catch { return { vendorId: '', vendorName: '', lines: [] }; }
  }
  function saveBasket(next) {
    if (!next.lines.length) localStorage.removeItem(cartKey); else localStorage.setItem(cartKey, JSON.stringify(next));
    document.querySelectorAll('[data-basket-count]').forEach((node) => { node.textContent = String(basketCount()); });
    document.dispatchEvent(new CustomEvent('food-basket'));
  }
  const basketCount = () => basket().lines.reduce((sum, line) => sum + line.quantity, 0);
  const clearBasket = () => saveBasket({ vendorId: '', vendorName: '', lines: [] });

  function header(active) {
    const signedIn = user();
    const link = (href, label, key) => `<a href="${href}"${active === key ? ' class="active" aria-current="page"' : ''}>${label}</a>`;
    return `<header class="f-header">
      <a class="f-brand" href="/food.html" aria-label="Unishop Food home"><img src="/assets/unishop-logo.jpeg" alt=""><span>FOOD</span></a>
      <nav class="f-nav" aria-label="Unishop Food">
        ${link('/food.html', 'Order food', 'home')}
        ${link('/food-order.html', 'My orders', 'orders')}
        ${link('/food-dashboard.html', 'Sell food', 'sell')}
        <a href="/">Marketplace</a>
        ${signedIn ? `<span class="f-nav-user">${esc(String(signedIn.name || '').split(' ')[0])}</span>` : '<button type="button" class="f-link-button" data-sign-in>Sign in</button>'}
      </nav>
    </header>`;
  }
  document.addEventListener('click', (event) => { if (event.target.closest('[data-sign-in]')) signIn(); });

  // One dialog at a time. Focus returns to whatever opened it, and Escape or the backdrop closes it.
  let lastFocus;
  function closeDialog() {
    const open = document.querySelector('#f-dialog');
    if (!open) return;
    open.remove();
    document.body.style.overflow = '';
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }
  function openDialog(html, label) {
    closeDialog();
    lastFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'f-backdrop';
    backdrop.id = 'f-dialog';
    backdrop.innerHTML = `<section class="f-dialog" role="dialog" aria-modal="true" aria-label="${esc(label)}"><button class="f-dialog-close" type="button" data-close aria-label="Close">×</button>${html}</section>`;
    document.body.appendChild(backdrop);
    document.body.style.overflow = 'hidden';
    backdrop.addEventListener('mousedown', (event) => { if (event.target === backdrop) closeDialog(); });
    backdrop.addEventListener('click', (event) => { if (event.target.closest('[data-close]')) closeDialog(); });
    backdrop.querySelector('.f-dialog-close').focus();
    return backdrop;
  }
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeDialog(); });

  return { api, esc, money, img, stars, when, user, signIn, toast, basket, saveBasket, basketCount, clearBasket, header, openDialog, closeDialog };
})();
