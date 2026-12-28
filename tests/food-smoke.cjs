// End-to-end check of UNISHOP FOOD against the MVP acceptance checklist. Paystack is mocked.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_mock_only';
process.env.JWT_SECRET = 'local-integration-signing-secret';
process.env.ADMIN_PASSWORD = 'food-admin-test-password';
process.env.PUBLIC_APP_URL = 'https://unishop.test';
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'unishop-food-'));
process.env.MARKETPLACE_DATA_PATH = path.join(temporaryDirectory, 'marketplace.json');
process.env.UPLOADS_DIRECTORY = path.join(temporaryDirectory, 'uploads');

const nativeFetch = global.fetch;
const initialized = new Map(); // reference -> { amount, callback }
let paymentOutcome = 'success';
const transfers = [];
const refunds = [];
global.fetch = async (url, options = {}) => {
  const target = String(url);
  if (!target.startsWith('https://api.paystack.co/')) return nativeFetch(url, options);
  const reply = (data) => new Response(JSON.stringify({ status: true, data }), { status: 200 });
  if (target.endsWith('transaction/initialize')) {
    const body = JSON.parse(options.body);
    initialized.set(body.reference, { amount: body.amount, callback: body.callback_url });
    return reply({ reference: body.reference, authorization_url: `https://checkout.paystack.com/${body.reference}`, access_code: 'mock' });
  }
  if (target.includes('transaction/verify/')) {
    const reference = decodeURIComponent(target.split('transaction/verify/')[1]);
    return reply({ status: paymentOutcome, amount: initialized.get(reference)?.amount, currency: 'NGN', channel: 'card', customer: { email: 'eater@example.com' } });
  }
  if (target.endsWith('/transfer')) { const body = JSON.parse(options.body); transfers.push(body); return reply({ reference: body.reference, status: 'success', transfer_code: 'TRF_food' }); }
  if (target.endsWith('/refund')) { const body = JSON.parse(options.body); refunds.push(body); return reply({ id: 991, status: 'pending' }); }
  if (target.includes('/bank/resolve?')) return reply({ account_name: 'Mama Uyo Kitchen', bank_name: 'Test Bank' });
  if (target.endsWith('/transferrecipient')) return reply({ recipient_code: 'RCP_food', details: { bank_name: 'Test Bank' } });
  if (target.includes('/bank?')) return reply([{ name: 'Test Bank', code: '058', active: true }]);
  throw new Error(`Unexpected Paystack call: ${target}`);
};

require('ts-node/register');
const app = require('../src/app').default;
const server = app.listen(0, async () => {
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const send = async (method, route, body, token) => {
    const result = await nativeFetch(`${baseUrl}${route}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: result.status, data: await result.json().catch(() => ({})) };
  };
  const ok = async (method, route, body, token, expected = 200) => {
    const result = await send(method, route, body, token);
    assert.equal(result.status, expected, `${method} ${route} -> ${result.status} ${JSON.stringify(result.data)}`);
    return result.data;
  };
  const register = async (username, role, businessName) => (await ok('POST', '/api/auth/register', { name: `Test ${username}`, username, email: role === 'customer' ? 'eater@example.com' : `${username}@example.com`, password: 'A-secure-test-password', role, acceptTerms: true, businessName }, undefined, 201)).token;
  const allDay = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [day, { closed: false, open: '00:00', close: '23:59' }]));

  try {
    // --- Administrator: categories and settings ---
    const admin = (await ok('POST', '/api/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
    let overview = await ok('GET', '/api/admin/food/overview', undefined, admin);
    assert.equal(overview.categories.length, 11);
    assert.ok(overview.categories.some((category) => category.kind === 'grocery'));
    assert.equal((await send('GET', '/api/admin/food/overview')).status, 401);
    const withNew = await ok('POST', '/api/admin/food/categories', { name: 'Seafood', kind: 'meal', description: 'Fresh fish and periwinkle.' }, admin, 201);
    const seafood = withNew.categories.find((category) => category.name === 'Seafood');
    assert.equal((await send('POST', '/api/admin/food/categories', { name: 'seafood' }, admin)).status, 409);
    await ok('PATCH', `/api/admin/food/categories/${seafood.id}`, { name: 'Seafood and fish' }, admin);
    const reordered = await ok('POST', '/api/admin/food/categories/reorder', { ids: [seafood.id, ...overview.categories.map((category) => category.id)] }, admin);
    assert.equal(reordered.categories[0].name, 'Seafood and fish');
    const healthy = overview.categories.find((category) => category.name === 'Healthy meals');
    await ok('PATCH', `/api/admin/food/categories/${healthy.id}`, { active: false }, admin);
    await ok('PATCH', '/api/admin/food/settings', { commissionPercent: 12, serviceChargeNaira: 100, autoReleaseHours: 0 }, admin);
    assert.equal((await send('PATCH', '/api/admin/food/settings', { commissionPercent: 80 }, admin)).status, 400);
    let home = await ok('GET', '/api/food/home');
    assert.equal(home.categories.length, 11); // 12 categories, one deactivated
    assert.ok(!home.categories.some((category) => category.name === 'Healthy meals'));
    const localDishes = home.categories.find((category) => category.name === 'Local dishes and Nigerian meals');

    // --- Vendor registration: stays pending until an administrator approves ---
    const vendorA = await register('mamauyo', 'seller', 'Mama Uyo Kitchen');
    const vendorB = await register('grillspot', 'seller', 'Grill Spot');
    const customer = await register('hungryeater', 'customer');
    const application = { acceptTerms: true, businessName: 'Mama Uyo Kitchen', ownerName: 'Mama Uyo', phone: '08030000001', email: 'mama@example.com', address: '12 Aka Road, Uyo', description: 'Home-cooked Akwa Ibom dishes made fresh every day.', categoryId: localDishes.id, logo: '/uploads/logo.jpg', cover: '/uploads/cover.jpg', hours: allDay, fulfilment: { delivery: true, pickup: true }, serviceAreas: ['Ewet Housing', 'Aka Road', 'Not A Real Area'], deliveryFeeNaira: 700, prepMinMinutes: 20, prepMaxMinutes: 30, minOrderNaira: 1500, pickupInstructions: 'Ask for Mama at the gate.' };
    assert.equal((await send('POST', '/api/food/vendor/apply', application, customer)).status, 403);
    assert.equal((await send('POST', '/api/food/vendor/apply', { ...application, acceptTerms: false }, vendorA)).status, 400);
    assert.equal((await send('POST', '/api/food/vendor/apply', { ...application, deliveryFeeNaira: 999999 }, vendorA)).status, 400);
    const applied = await ok('POST', '/api/food/vendor/apply', application, vendorA, 201);
    assert.equal(applied.store.status, 'pending');
    assert.deepEqual(applied.store.serviceAreas, ['Ewet Housing', 'Aka Road']);
    const storeA = applied.store.id;
    assert.equal((await ok('GET', '/api/food/home')).vendors.length, 0);
    assert.equal((await send('GET', `/api/food/vendors/${storeA}`)).status, 404);
    const menuItem = { name: 'Jollof Rice with Chicken', description: 'Smoky party jollof with grilled chicken.', categoryId: localDishes.id, section: 'Rice dishes', images: ['/uploads/jollof.jpg'], sizes: [{ label: 'Regular', price: 2000 }, { label: 'Large', price: 3500 }], addons: [{ label: 'Extra chicken', price: 1000 }, { label: 'Plantain', price: 300 }], allergens: 'None', prepMinutes: 25 };
    assert.equal((await send('POST', '/api/food/vendor/items', menuItem, vendorA)).status, 403); // not approved yet
    assert.equal((await send('PATCH', `/api/admin/food/vendors/${storeA}`, { action: 'request-info' }, admin)).status, 400);
    await ok('PATCH', `/api/admin/food/vendors/${storeA}`, { action: 'request-info', note: 'Please upload a clearer logo.' }, admin);
    assert.equal((await ok('GET', '/api/food/vendor/me', undefined, vendorA)).store.statusNote, 'Please upload a clearer logo.');
    assert.equal((await ok('POST', '/api/food/vendor/apply', { ...application, logo: '/uploads/logo2.jpg' }, vendorA, 201)).store.status, 'pending');
    assert.equal((await send('PATCH', `/api/admin/food/vendors/${storeA}`, { action: 'approve' }, vendorA)).status, 403);
    await ok('PATCH', `/api/admin/food/vendors/${storeA}`, { action: 'approve' }, admin);

    const second = await ok('POST', '/api/food/vendor/apply', { ...application, businessName: 'Grill Spot', email: 'grill@example.com', fulfilment: { delivery: false, pickup: true }, minOrderNaira: 0 }, vendorB, 201);
    const storeB = second.store.id;
    await ok('PATCH', `/api/admin/food/vendors/${storeB}`, { action: 'approve' }, admin);

    // --- Menu: publish, edit, mark unavailable ---
    assert.equal((await send('POST', '/api/food/vendor/items', { ...menuItem, sizes: [{ label: 'Regular', price: 10 }] }, vendorA)).status, 400);
    const jollof = (await ok('POST', '/api/food/vendor/items', menuItem, vendorA, 201)).item;
    assert.equal(jollof.fromPrice, 2000);
    const zobo = (await ok('POST', '/api/food/vendor/items', { name: 'Zobo', description: 'Chilled hibiscus drink.', categoryId: localDishes.id, section: 'Drinks', images: ['/uploads/zobo.jpg'], price: 500 }, vendorA, 201)).item;
    const suya = (await ok('POST', '/api/food/vendor/items', { name: 'Beef suya', description: 'Spicy grilled beef.', categoryId: localDishes.id, images: ['/uploads/suya.jpg'], price: 1500 }, vendorB, 201)).item;
    assert.equal((await send('PATCH', `/api/food/vendor/items/${jollof.id}`, { name: 'Hijacked' }, vendorB)).status, 404);
    assert.equal((await ok('PATCH', `/api/food/vendor/items/${zobo.id}`, { price: 600 }, vendorA)).item.price, 600);
    await ok('PATCH', `/api/food/vendor/items/${zobo.id}`, { available: false }, vendorA);
    home = await ok('GET', '/api/food/home');
    assert.equal(home.vendors.length, 2);
    assert.ok(!home.items.some((item) => item.id === zobo.id));
    assert.ok(!JSON.stringify(home).includes('mama@example.com') && !JSON.stringify(home).includes('08030000001'));
    const storefront = await ok('GET', `/api/food/vendors/${storeA}`);
    assert.equal(storefront.vendor.open, true);
    assert.deepEqual(storefront.menu.map((group) => group.section), ['Rice dishes', 'Drinks']);
    const unavailableBasket = { vendorId: storeA, fulfilment: 'pickup', items: [{ itemId: zobo.id, quantity: 1 }] };
    assert.equal((await send('POST', '/api/food/quote', unavailableBasket)).status, 409);
    await ok('PATCH', `/api/food/vendor/items/${zobo.id}`, { available: true }, vendorA);

    // --- Basket, itemised total and checkout ---
    const basket = { vendorId: storeA, fulfilment: 'delivery', area: 'Ewet Housing', address: '5 Ewet Close', phone: '08031112222', instructions: 'Call at the gate', items: [{ itemId: jollof.id, size: 'Large', addons: ['Extra chicken'], quantity: 2, note: 'No pepper' }, { itemId: zobo.id, quantity: 1 }] };
    const quote = await ok('POST', '/api/food/quote', { ...basket, items: basket.items.map((item) => ({ ...item, unitPrice: 1 })) }, customer);
    assert.deepEqual(quote.totals, { subtotalNaira: 9600, deliveryFeeNaira: 700, serviceChargeNaira: 100, discountNaira: 0, totalNaira: 10400 });
    assert.equal((await send('POST', '/api/food/quote', { ...basket, items: [{ itemId: jollof.id, quantity: 1 }] })).status, 400); // size required
    assert.equal((await send('POST', '/api/food/quote', { ...basket, items: [{ itemId: suya.id, quantity: 1 }] })).status, 409); // another vendor's item
    assert.equal((await send('POST', '/api/food/quote', { ...basket, area: 'Itam' })).status, 409); // outside the delivery zone
    assert.equal((await send('POST', '/api/food/quote', { vendorId: storeB, fulfilment: 'delivery', area: 'Aka Road', items: [{ itemId: suya.id, quantity: 1 }] })).status, 409); // pickup-only vendor
    const tooSmall = await ok('POST', '/api/food/quote', { ...basket, items: [{ itemId: zobo.id, quantity: 1 }] });
    assert.match(tooSmall.problems[0], /minimum order/);
    assert.equal((await send('POST', '/api/food/checkout', { ...basket, items: [{ itemId: zobo.id, quantity: 1 }] }, customer)).status, 409);
    assert.equal((await send('POST', '/api/food/checkout', basket)).status, 401);
    assert.equal((await send('POST', '/api/food/checkout', basket, vendorB)).status, 401);
    assert.equal((await send('POST', '/api/food/checkout', { ...basket, address: '' }, customer)).status, 400);

    const checkout = await ok('POST', '/api/food/checkout', { ...basket, idempotencyKey: 'basket-1' }, customer, 201);
    const reference = checkout.reference;
    assert.equal(initialized.get(reference).amount, 1040000);
    assert.equal(initialized.get(reference).callback, 'https://unishop.test/food-order.html?payment=return');
    const again = await ok('POST', '/api/food/checkout', { ...basket, idempotencyKey: 'basket-1' }, customer, 200);
    assert.equal(again.reference, reference); // a double submit never makes a second order
    assert.equal(checkout.order.food.status, 'placed');
    assert.equal(checkout.order.settlementLines, undefined);

    // The vendor does not see an order until payment is verified.
    assert.equal((await ok('GET', '/api/food/vendor/me', undefined, vendorA)).orders.length, 0);
    paymentOutcome = 'failed';
    assert.equal((await ok('GET', `/api/payments/verify/${reference}`)).order.paymentStatus, 'pending');
    assert.equal((await send('POST', `/api/food/orders/${reference}/cancel`, {}, customer)).status, 409);
    paymentOutcome = 'success';
    assert.equal((await ok('GET', `/api/payments/verify/${reference}`)).order.paymentStatus, 'paid');
    // A signed webhook replay for the same payment changes nothing.
    const event = JSON.stringify({ event: 'charge.success', data: { reference, status: 'success', amount: 1040000, currency: 'NGN', customer: { email: 'eater@example.com' } } });
    const signature = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(event).digest('hex');
    const webhook = await nativeFetch(`${baseUrl}/api/payments/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paystack-signature': signature }, body: event });
    assert.equal(webhook.status, 200);
    let mine = (await ok('GET', '/api/food/orders', undefined, customer)).orders;
    assert.equal(mine.length, 1);
    assert.deepEqual(mine[0].food.history.map((entry) => entry.status), ['placed', 'payment-confirmed']);
    assert.equal(mine[0].address, '5 Ewet Close');

    // --- Vendor order handling, and isolation between vendors ---
    let consoleA = await ok('GET', '/api/food/vendor/me', undefined, vendorA);
    assert.equal(consoleA.orders.length, 1);
    assert.equal(consoleA.orders[0].phone, '08031112222');
    assert.deepEqual(consoleA.ledger[0], { reference, paidAt: consoleA.ledger[0].paidAt, grossNaira: 9600, commissionNaira: 1152, commissionPercent: 12, adjustmentNaira: 700, netNaira: 9148, payoutStatus: 'held' });
    const consoleB = await ok('GET', '/api/food/vendor/me', undefined, vendorB);
    assert.equal(consoleB.orders.length, 0);
    assert.equal(consoleB.ledger.length, 0);
    assert.equal((await send('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'accept' }, vendorB)).status, 404);
    assert.equal((await send('GET', `/api/food/orders/${reference}`, undefined, vendorB)).status, 404);
    assert.equal((await send('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'ready' }, vendorA)).status, 409);
    await ok('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'accept' }, vendorA);
    assert.equal((await send('POST', `/api/food/orders/${reference}/cancel`, {}, customer)).status, 409); // too late once accepted
    await ok('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'preparing' }, vendorA);
    await ok('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'ready' }, vendorA);
    assert.equal((await send('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'collected' }, vendorA)).status, 409); // delivery order
    assert.equal((await send('POST', `/api/food/orders/${reference}/confirm`, {}, customer)).status, 409);
    await ok('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'out-for-delivery' }, vendorA);
    const delivered = await ok('PATCH', `/api/food/vendor/orders/${reference}`, { action: 'delivered' }, vendorA);
    assert.equal(delivered.order.food.prepStatus, 'ready');
    assert.equal(delivered.order.food.deliveryStatus, 'delivered');
    const confirmed = await ok('POST', `/api/food/orders/${reference}/confirm`, { rating: 5, comment: 'Hot and tasty.' }, customer);
    assert.deepEqual(confirmed.order.food.history.map((entry) => entry.status), ['placed', 'payment-confirmed', 'accepted', 'preparing', 'ready', 'out-for-delivery', 'delivered', 'completed']);
    assert.ok(confirmed.order.food.history.every((entry) => entry.at && entry.byRole));
    assert.equal((await send('POST', `/api/food/orders/${reference}/confirm`, { rating: 4 }, customer)).status, 409);
    consoleA = await ok('GET', '/api/food/vendor/me', undefined, vendorA);
    assert.equal(consoleA.ledger[0].payoutStatus, 'available to withdraw');
    assert.equal(consoleA.sales.today.netNaira, 9148);
    assert.equal((await ok('GET', '/api/dashboard', undefined, vendorA)).availableBalanceNaira, 9148);
    assert.equal((await ok('GET', '/api/dashboard', undefined, vendorA)).orders.length, 0); // food stays out of the goods order list
    assert.equal((await ok('GET', `/api/food/vendors/${storeA}`)).vendor.rating.average, 5);

    // --- Pickup follows its own workflow; rejection leads to an auditable refund ---
    const pickupBasket = { vendorId: storeB, fulfilment: 'pickup', phone: '08031112222', items: [{ itemId: suya.id, quantity: 2 }] };
    const pickup = await ok('POST', '/api/food/checkout', pickupBasket, customer, 201);
    assert.equal(initialized.get(pickup.reference).amount, 310000);
    await ok('GET', `/api/payments/verify/${pickup.reference}`);
    await ok('PATCH', `/api/food/vendor/orders/${pickup.reference}`, { action: 'accept' }, vendorB);
    await ok('PATCH', `/api/food/vendor/orders/${pickup.reference}`, { action: 'ready' }, vendorB);
    assert.equal((await send('PATCH', `/api/food/vendor/orders/${pickup.reference}`, { action: 'out-for-delivery' }, vendorB)).status, 409);
    const collected = await ok('PATCH', `/api/food/vendor/orders/${pickup.reference}`, { action: 'collected' }, vendorB);
    assert.equal(collected.order.food.deliveryStatus, 'collected');
    await ok('POST', `/api/admin/food/orders/${pickup.reference}/complete`, {}, admin);

    const rejected = await ok('POST', '/api/food/checkout', pickupBasket, customer, 201);
    await ok('GET', `/api/payments/verify/${rejected.reference}`);
    assert.equal((await send('PATCH', `/api/food/vendor/orders/${rejected.reference}`, { action: 'reject' }, vendorB)).status, 400);
    const afterReject = await ok('PATCH', `/api/food/vendor/orders/${rejected.reference}`, { action: 'reject', reason: 'Sold out for today.' }, vendorB);
    assert.equal(afterReject.order.paymentStatus, 'refund-pending');
    assert.equal(afterReject.order.ledger.netNaira, 0);
    assert.equal((await ok('GET', `/api/payments/verify/${rejected.reference}`)).order.paymentStatus, 'refund-pending'); // not revived
    assert.equal((await send('POST', `/api/admin/food/orders/${rejected.reference}/refund`, {}, vendorB)).status, 403);
    assert.equal((await ok('POST', `/api/admin/food/orders/${rejected.reference}/refund`, {}, admin)).order.refund.status, 'processing');
    assert.deepEqual(refunds[0], { transaction: rejected.reference, amount: 310000 });
    const refundEvent = JSON.stringify({ event: 'refund.processed', data: { transaction_reference: rejected.reference } });
    await nativeFetch(`${baseUrl}/api/payments/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paystack-signature': crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(refundEvent).digest('hex') }, body: refundEvent });
    const refundedView = (await ok('GET', `/api/food/orders/${rejected.reference}`, undefined, customer)).order;
    assert.equal(refundedView.paymentStatus, 'refunded');
    assert.equal(refundedView.refund.status, 'refunded');

    const cancelled = await ok('POST', '/api/food/checkout', pickupBasket, customer, 201);
    await ok('GET', `/api/payments/verify/${cancelled.reference}`);
    assert.equal((await ok('POST', `/api/food/orders/${cancelled.reference}/cancel`, {}, customer)).order.food.status, 'cancelled');
    await ok('POST', `/api/admin/food/orders/${cancelled.reference}/refund`, { method: 'manual', note: 'Bank transfer to customer' }, admin);
    assert.equal((await ok('GET', '/api/dashboard', undefined, vendorB)).moneyTracker.paidNaira, 2640); // only the completed order counts

    // --- Administrator: search, payment status, moderation, suspension, audit trail ---
    const search = await ok('GET', `/api/admin/food/orders?search=${reference}`, undefined, admin);
    assert.equal(search.total, 1);
    assert.equal(search.orders[0].payment.status, 'paid');
    assert.equal(search.orders[0].payment.method, 'card');
    assert.equal(search.orders[0].customerEmail, 'eater@example.com');
    assert.equal((await ok('GET', `/api/admin/food/orders?vendor=${storeB}`, undefined, admin)).total, 3);
    assert.equal((await ok('GET', '/api/admin/food/orders?payment=refunded', undefined, admin)).total, 2);
    assert.equal((await ok('GET', '/api/admin/food/orders?status=completed', undefined, admin)).total, 2);
    assert.equal((await ok('GET', '/api/admin/food/orders?from=2099-01-01', undefined, admin)).total, 0);
    assert.equal((await send('GET', '/api/admin/food/orders', undefined, vendorA)).status, 403);
    overview = await ok('GET', '/api/admin/food/overview', undefined, admin);
    assert.equal(overview.metrics.paidOrders, 2);
    assert.equal(overview.metrics.salesNaira, 12600);
    assert.equal(overview.metrics.commissionNaira, 1152 + 360);
    await ok('PATCH', `/api/admin/food/items/${suya.id}`, { hidden: true, reason: 'Photo does not show the food.' }, admin);
    assert.equal((await ok('GET', `/api/food/vendors/${storeB}`)).menu.length, 0);
    await ok('PATCH', `/api/admin/food/vendors/${storeB}`, { action: 'suspend', note: 'Repeated late orders.' }, admin);
    assert.equal((await send('GET', `/api/food/vendors/${storeB}`)).status, 404);
    assert.equal((await send('POST', '/api/food/vendor/items', menuItem, vendorB)).status, 403);
    await ok('PATCH', `/api/admin/food/vendors/${storeB}`, { action: 'reactivate' }, admin);
    const audit = await ok('GET', '/api/admin/records?kind=audit&limit=100', undefined, admin);
    const actions = audit.records.map((entry) => entry.action);
    ['food.vendor.approve', 'food.vendor.suspend', 'food.settings.updated', 'food.order.cancelled', 'food.order.refunded', 'food.item.hidden', 'food.category.created'].forEach((action) => assert.ok(actions.includes(action), `missing audit entry ${action}`));

    // Goods-only tools leave food orders alone.
    assert.equal((await send('PATCH', `/api/admin/orders/${reference}/tracking`, { status: 'collected' }, admin)).status, 404);

    // Saved data survives a restart of the store.
    const saved = JSON.parse(fs.readFileSync(process.env.MARKETPLACE_DATA_PATH, 'utf8'));
    assert.equal(saved.foodVendors.length, 2);
    assert.equal(saved.foodSettings.commissionPercent, 12);

    console.log(JSON.stringify({ foodSmoke: 'passed', orders: saved.orders.filter((order) => order.type === 'food').length, refunds: refunds.length, categories: saved.foodCategories.length }));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
