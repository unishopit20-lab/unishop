// UNISHOP FOOD: a multi-vendor food marketplace inside Unishop.
// It reuses the Unishop account system, the Paystack payment verification in app.ts and the seller ledger:
// a food order is a record in state.orders with type 'food', so payouts, withdrawals and the money tracker
// work the same way they do for goods. Everything food-specific (stores, menu, categories, settings,
// order statuses, cancellation and refunds) lives here.
import { Express, Request, Response } from 'express';
import { randomBytes } from 'crypto';

type AnyUser = { id: string; name: string; email: string; role: string; phone?: string; businessName?: string; suspendedAt?: string; payoutAccount?: unknown; referralWelcomeUsed?: boolean; referralCredits?: number };
type Notice = { title: string; body: string; url?: string };

export type FoodDeps = {
  state: any;
  saveState: () => void;
  fail: (status: number, message: string) => never;
  asyncRoute: (handler: (request: Request, response: Response) => Promise<unknown>) => any;
  requireUser: (request: Request) => any;
  authenticatedUser: (request: Request) => any;
  requireAdmin: (request: Request) => any;
  auditAction: (action: string, actorId: string | undefined, details?: Record<string, unknown>) => void;
  notifyUser: (userId: string | undefined, input: Notice) => void;
  notifyAdmin: (input: Notice) => void;
  isMediaRef: (value: unknown, kind: 'image' | 'video') => value is string;
  paystackRequest: (endpoint: string, body?: Record<string, unknown>) => Promise<any>;
  paystackConfigured: () => boolean;
  publicBase: () => string;
  rewardPreview: (user: any, subtotalNaira: number) => { discountNaira: number; welcome: boolean; credits: number };
  releaseSettlement: (order: any) => boolean;
  payOutReleasedOrder: (order: any) => Promise<void>;
  safeOrder: (order: any) => any;
};

export const FOOD_TAGLINE = 'Your favourite meals, just a click away.';
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const DAY_LABELS: Record<string, string> = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
const STORE_STATUSES = ['pending', 'needs-info', 'approved', 'rejected', 'suspended'] as const;

// The statuses a customer sees, in order. Preparation and delivery are also tracked separately on the order.
export const FOOD_STATUS_LABELS: Record<string, string> = {
  placed: 'Order placed',
  'payment-confirmed': 'Payment confirmed',
  accepted: 'Accepted by vendor',
  preparing: 'Preparing',
  ready: 'Ready for pickup',
  'out-for-delivery': 'Out for delivery',
  delivered: 'Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

const DEFAULT_AREAS = ['Ewet Housing', 'Shelter Afrique', 'Osongama', 'Use Offot', 'Itam', 'Ikot Ekpene Road', 'Aka Road', 'Oron Road', 'Nwaniba Road', 'Abak Road', 'Mbiabong', 'Ikpa Road', 'Udo Udoma Avenue', 'Wellington Bassey Way', 'Uniuyo Town Campus', 'Uniuyo Main Campus'];
const DEFAULT_CATEGORIES: { name: string; kind: 'meal' | 'grocery'; description: string }[] = [
  { name: 'Local dishes and Nigerian meals', kind: 'meal', description: 'Afang, edikang ikong, jollof, swallow and more.' },
  { name: 'Fast food', kind: 'meal', description: 'Burgers, shawarma, pizza, noodles and sandwiches.' },
  { name: 'Snacks and small chops', kind: 'meal', description: 'Puff-puff, samosa, spring rolls and finger food.' },
  { name: 'Drinks and beverages', kind: 'meal', description: 'Zobo, smoothies, juice, soft drinks and water.' },
  { name: 'Breakfast', kind: 'meal', description: 'Akara, pap, bread and tea, pancakes.' },
  { name: 'Grills and barbecue', kind: 'meal', description: 'Suya, grilled fish, chicken and asun.' },
  { name: 'Desserts and confectionery', kind: 'meal', description: 'Cakes, ice cream, chin-chin and sweets.' },
  { name: 'Bakery', kind: 'meal', description: 'Bread, pastries, meat pies and doughnuts.' },
  { name: 'Catering and bulk orders', kind: 'meal', description: 'Party trays, coolers and event orders.' },
  { name: 'Healthy meals', kind: 'meal', description: 'Salads, fruit bowls and light meals.' },
  { name: 'Groceries and foodstuff', kind: 'grocery', description: 'Rice, garri, oil, vegetables and raw foodstuff.' }
];

export function registerFood(app: Express, deps: FoodDeps) {
  const { state, saveState, requireUser, authenticatedUser, requireAdmin, auditAction, notifyUser, notifyAdmin, isMediaRef } = deps;
  const fail: (status: number, message: string) => never = deps.fail;
  const newId = (prefix: string) => `${prefix}-${randomBytes(10).toString('hex')}`;
  const now = () => new Date().toISOString();
  const naira = (amount: number) => `₦${Number(amount).toLocaleString('en-NG')}`;
  const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
  const longText = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/<[^>]*>/g, '').replace(/\r\n/g, '\n').trim().slice(0, max) : '';
  const wholeNaira = (value: unknown, min: number, max: number, message: string) => {
    const amount = Number(value);
    if (value === '' || value === null || value === undefined || !Number.isInteger(amount) || amount < min || amount > max) fail(400, message);
    return amount;
  };

  // ---- Stored data ----
  state.foodVendors = state.foodVendors || [];
  state.foodItems = state.foodItems || [];
  state.foodCategories = state.foodCategories || [];
  state.foodSettings = state.foodSettings || {};
  const defaults = { commissionPercent: 10, serviceChargeNaira: 0, maxDeliveryFeeNaira: 5000, autoReleaseHours: 24, serviceAreas: DEFAULT_AREAS };
  function settings() {
    const saved = state.foodSettings;
    return {
      commissionPercent: Number.isFinite(saved.commissionPercent) ? saved.commissionPercent : defaults.commissionPercent,
      serviceChargeNaira: Number.isInteger(saved.serviceChargeNaira) ? saved.serviceChargeNaira : defaults.serviceChargeNaira,
      maxDeliveryFeeNaira: Number.isInteger(saved.maxDeliveryFeeNaira) ? saved.maxDeliveryFeeNaira : defaults.maxDeliveryFeeNaira,
      autoReleaseHours: Number.isInteger(saved.autoReleaseHours) ? saved.autoReleaseHours : defaults.autoReleaseHours,
      serviceAreas: Array.isArray(saved.serviceAreas) && saved.serviceAreas.length ? saved.serviceAreas as string[] : defaults.serviceAreas
    };
  }
  if (!state.foodSettings.categoriesSeeded) {
    if (!state.foodCategories.length) {
      DEFAULT_CATEGORIES.forEach((category, index) => state.foodCategories.push({ id: newId('fcat'), name: category.name, kind: category.kind, description: category.description, image: '', displayOrder: index, active: true, createdAt: now() }));
    }
    state.foodSettings.categoriesSeeded = true;
  }
  const sortedCategories = () => [...state.foodCategories].sort((left: any, right: any) => left.displayOrder - right.displayOrder);
  const categoryById = (id: unknown) => state.foodCategories.find((category: any) => category.id === id);
  const storeOf = (userId: string) => state.foodVendors.find((store: any) => store.userId === userId);
  const storeById = (id: unknown) => state.foodVendors.find((store: any) => store.id === id);
  const ownerOf = (store: any): AnyUser | undefined => state.users.find((user: any) => user.id === store.userId);
  const isLive = (store: any) => Boolean(store && store.status === 'approved' && !ownerOf(store)?.suspendedAt && ownerOf(store));
  const foodOrders = () => state.orders.filter((order: any) => order.type === 'food');
  const isPaidFood = (order: any) => order.type === 'food' && Boolean(order.paidAt);

  // ---- Opening hours (Uyo is on West Africa Time, UTC+1, with no daylight saving) ----
  function lagosNow() {
    const shifted = new Date(Date.now() + 60 * 60 * 1000);
    return { day: shifted.getUTCDay(), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
  }
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  function openState(store: any) {
    if (store.temporarilyClosed) return { open: false, label: 'Temporarily closed' };
    const { day, minutes } = lagosNow();
    const today = store.hours?.[DAYS[day]];
    const yesterday = store.hours?.[DAYS[(day + 6) % 7]];
    // A window such as 18:00 to 02:00 runs past midnight into the next day.
    if (yesterday && !yesterday.closed && toMinutes(yesterday.close) <= toMinutes(yesterday.open) && minutes < toMinutes(yesterday.close)) return { open: true, label: `Open until ${yesterday.close}` };
    if (today && !today.closed) {
      const start = toMinutes(today.open);
      const end = toMinutes(today.close);
      const overnight = end <= start;
      if (minutes >= start && (overnight || minutes < end)) return { open: true, label: `Open until ${today.close}` };
      if (minutes < start) return { open: false, label: `Closed · opens ${today.open} today` };
    }
    for (let ahead = 1; ahead <= 7; ahead += 1) {
      const key = DAYS[(day + ahead) % 7];
      const hours = store.hours?.[key];
      if (hours && !hours.closed) return { open: false, label: `Closed · opens ${ahead === 1 ? 'tomorrow' : DAY_LABELS[key]} ${hours.open}` };
    }
    return { open: false, label: 'Closed' };
  }

  // ---- Reviews (only customers with a completed order can leave one) ----
  const storeReviews = (storeId: string) => state.reviews.filter((review: any) => review.listingId === storeId);
  function ratingOf(storeId: string) {
    const reviews = storeReviews(storeId);
    return { average: reviews.length ? Number((reviews.reduce((sum: number, review: any) => sum + review.rating, 0) / reviews.length).toFixed(1)) : null, count: reviews.length };
  }

  // ---- Public shapes: never include owner contact details, documents or admin notes ----
  function publicStore(store: any) {
    const category = categoryById(store.categoryId);
    return {
      id: store.id, businessName: store.businessName, description: store.description, logo: store.logo, cover: store.cover,
      address: store.address, serviceAreas: store.serviceAreas, hours: store.hours, ...openState(store),
      fulfilment: store.fulfilment, deliveryFeeNaira: store.deliveryFeeNaira, prepMinMinutes: store.prepMinMinutes, prepMaxMinutes: store.prepMaxMinutes,
      minOrderNaira: store.minOrderNaira, pickupInstructions: store.pickupInstructions, categoryId: store.categoryId, categoryName: category?.name || '', kind: category?.kind || 'meal',
      featured: Boolean(store.featured), rating: ratingOf(store.id)
    };
  }
  function publicItem(item: any) {
    const prices = Array.isArray(item.sizes) && item.sizes.length ? item.sizes.map((size: any) => size.price) : [item.price];
    return {
      id: item.id, vendorId: item.vendorId, categoryId: item.categoryId, section: item.section, name: item.name, description: item.description,
      images: item.images, image: item.images[0], price: item.price, fromPrice: Math.min(...prices), sizes: item.sizes || [], addons: item.addons || [],
      ingredients: item.ingredients || '', allergens: item.allergens || '', prepMinutes: item.prepMinutes || null, available: item.available !== false, createdAt: item.createdAt
    };
  }
  const visibleItems = (store: any) => state.foodItems.filter((item: any) => item.vendorId === store.id && !item.hidden);

  // ---- Store application and profile ----
  function parseHours(input: any, existing?: any) {
    if (input === undefined && existing) return existing;
    if (!input || typeof input !== 'object') fail(400, 'Set your opening hours for each day of the week.');
    const hours: Record<string, { closed: boolean; open: string; close: string }> = {};
    for (const day of DAYS) {
      const entry = input[day] || {};
      const closed = entry.closed === true;
      const open = typeof entry.open === 'string' ? entry.open : '';
      const close = typeof entry.close === 'string' ? entry.close : '';
      if (!closed && (!/^([01]\d|2[0-3]):[0-5]\d$/.test(open) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(close) || open === close)) fail(400, `Opening hours: set an opening and a closing time for ${DAY_LABELS[day]}, or mark it closed.`);
      hours[day] = { closed, open: closed ? '09:00' : open, close: closed ? '18:00' : close };
    }
    if (DAYS.every((day) => hours[day].closed)) fail(400, 'Opening hours: open on at least one day of the week.');
    return hours;
  }
  // Validates the whole store profile. When `existing` is given, missing fields keep their saved values.
  function parseStore(body: any, existing?: any) {
    const pick = (key: string) => body?.[key] !== undefined ? body[key] : existing?.[key];
    const config = settings();
    const businessName = text(pick('businessName'), 120);
    if (businessName.length < 2) fail(400, 'Business name: enter the name customers will see.');
    const ownerName = text(pick('ownerName'), 100);
    if (ownerName.length < 2) fail(400, 'Owner or contact name: enter a full name.');
    const phone = text(pick('phone'), 20);
    if (!/^[0-9+()\s-]{7,20}$/.test(phone)) fail(400, 'Phone number: enter a phone number customers and Unishop can reach.');
    const email = text(pick('email'), 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Email address: enter a valid email address.');
    const address = text(pick('address'), 200);
    if (address.length < 5) fail(400, 'Business address: enter where the food is prepared or collected.');
    const description = longText(pick('description'), 600);
    if (description.length < 10) fail(400, 'Description: tell customers about your food in at least 10 characters.');
    const category = categoryById(pick('categoryId'));
    if (!category || (!category.active && category.id !== existing?.categoryId)) fail(400, 'Business category: choose one of the food categories.');
    const logo = pick('logo');
    const cover = pick('cover');
    if (!isMediaRef(logo, 'image')) fail(400, 'Logo: upload your logo first.');
    if (!isMediaRef(cover, 'image')) fail(400, 'Cover image: upload a cover photo first.');
    const rawFulfilment = pick('fulfilment') || {};
    const fulfilment = { delivery: rawFulfilment.delivery === true, pickup: rawFulfilment.pickup === true };
    if (!fulfilment.delivery && !fulfilment.pickup) fail(400, 'Fulfilment: offer delivery, pickup or both.');
    const rawAreas = pick('serviceAreas');
    const serviceAreas: string[] = Array.isArray(rawAreas) ? [...new Set<string>(rawAreas.filter((area: unknown) => typeof area === 'string' && config.serviceAreas.includes(area as string)))] : [];
    if (fulfilment.delivery && !serviceAreas.length) fail(400, 'Service area: choose at least one area you deliver to.');
    const deliveryFeeNaira = fulfilment.delivery ? wholeNaira(pick('deliveryFeeNaira') ?? 0, 0, config.maxDeliveryFeeNaira, `Delivery fee: enter a whole amount from ₦0 to ${naira(config.maxDeliveryFeeNaira)}.`) : 0;
    const prepMinMinutes = wholeNaira(pick('prepMinMinutes'), 1, 600, 'Preparation time: enter the shortest time in minutes, from 1 to 600.');
    const prepMaxMinutes = wholeNaira(pick('prepMaxMinutes'), prepMinMinutes, 720, 'Preparation time: the longest time must not be shorter than the shortest time.');
    const minOrderNaira = wholeNaira(pick('minOrderNaira') ?? 0, 0, 1000000, 'Minimum order: enter a whole amount in Naira, or 0 for none.');
    const rawDocuments = pick('documents');
    const documents: string[] = Array.isArray(rawDocuments) ? rawDocuments.filter((file: unknown) => isMediaRef(file, 'image')).slice(0, 5) : [];
    return {
      businessName, ownerName, phone, email, address, description, categoryId: category.id, logo, cover, fulfilment, serviceAreas, deliveryFeeNaira,
      prepMinMinutes, prepMaxMinutes, minOrderNaira, pickupInstructions: longText(pick('pickupInstructions'), 300), documents, hours: parseHours(body?.hours, existing?.hours)
    };
  }
  function vendorStoreView(store: any) {
    const { adminNotes, ...own } = store;
    return { ...own, ...openState(store), rating: ratingOf(store.id), categoryName: categoryById(store.categoryId)?.name || '' };
  }
  function requireVendorUser(request: Request) {
    const user = requireUser(request);
    if (user.role !== 'seller') fail(403, 'Sign in with a Vendors and Brands account to manage a food store.');
    return user;
  }
  // Menu, orders and sales are only open to the owner of an approved store.
  function requireStore(request: Request) {
    const user = requireVendorUser(request);
    const store = storeOf(user.id);
    if (!store) fail(404, 'You have not applied for a food store yet.');
    if (store.status !== 'approved') fail(403, store.status === 'suspended' ? 'Your food store is suspended. Contact Unishop support.' : 'Your food store is waiting for Unishop approval.');
    return { user, store };
  }

  // ---- Menu items ----
  function parseItem(body: any, existing?: any) {
    const pick = (key: string) => body?.[key] !== undefined ? body[key] : existing?.[key];
    const name = text(pick('name'), 100);
    if (name.length < 2) fail(400, 'Food name: enter the name of the meal or item.');
    const description = longText(pick('description'), 800);
    if (description.length < 5) fail(400, 'Description: describe the item in at least 5 characters.');
    const category = categoryById(pick('categoryId'));
    if (!category || (!category.active && category.id !== existing?.categoryId)) fail(400, 'Category: choose one of the food categories.');
    const images = pick('images');
    if (!Array.isArray(images) || images.length < 1 || images.length > 6 || images.some((image: unknown) => !isMediaRef(image, 'image'))) fail(400, 'Photos: upload 1 to 6 photos of the item.');
    const rawSizes = pick('sizes');
    const sizes = (Array.isArray(rawSizes) ? rawSizes : []).map((size: any) => ({ label: text(size?.label, 30), price: wholeNaira(size?.price, 50, 5000000, 'Portion sizes: each size needs a whole price from ₦50.') }));
    if (sizes.length > 8) fail(400, 'Portion sizes: add up to 8 sizes.');
    if (sizes.some((size: any) => !size.label)) fail(400, 'Portion sizes: give each size a name, such as Regular or Large.');
    if (new Set(sizes.map((size: any) => size.label.toLowerCase())).size !== sizes.length) fail(400, 'Portion sizes: each size can only be listed once.');
    const rawAddons = pick('addons');
    const addons = (Array.isArray(rawAddons) ? rawAddons : []).map((addon: any) => ({ label: text(addon?.label, 40), price: wholeNaira(addon?.price, 0, 1000000, 'Extras: each extra needs a whole price in Naira (0 for free).') }));
    if (addons.length > 15) fail(400, 'Extras: add up to 15 extras.');
    if (addons.some((addon: any) => !addon.label)) fail(400, 'Extras: give each extra a name, such as Extra chicken.');
    if (new Set(addons.map((addon: any) => addon.label.toLowerCase())).size !== addons.length) fail(400, 'Extras: each extra can only be listed once.');
    const price = sizes.length ? Math.min(...sizes.map((size: any) => size.price)) : wholeNaira(pick('price'), 50, 5000000, 'Price: enter a whole price in Naira from ₦50.');
    const rawPrep = pick('prepMinutes');
    const prepMinutes = rawPrep === undefined || rawPrep === null || rawPrep === '' ? undefined : wholeNaira(rawPrep, 1, 720, 'Preparation time: enter minutes from 1 to 720.');
    return {
      name, description, categoryId: category.id, section: text(pick('section'), 40) || 'Menu', images: [...new Set<string>(images)], price, sizes, addons,
      ingredients: longText(pick('ingredients'), 500), allergens: longText(pick('allergens'), 300), prepMinutes, available: pick('available') !== false
    };
  }

  // ---- Pricing: every total is worked out here from saved prices; amounts sent by the browser are ignored ----
  function priceOrder(body: any, user?: any) {
    const store = storeById(body?.vendorId);
    if (!isLive(store)) fail(404, 'This food vendor is not available.');
    const lines = body?.items;
    if (!Array.isArray(lines) || lines.length < 1 || lines.length > 30) fail(400, 'Your food basket is empty or invalid.');
    const items = lines.map((line: any) => {
      const item = state.foodItems.find((entry: any) => entry.id === line?.itemId && entry.vendorId === store.id && !entry.hidden);
      if (!item) fail(409, 'An item in your basket is no longer on this menu. Remove it and try again.');
      if (item.available === false) fail(409, `${item.name} is not available right now. Remove it to continue.`);
      const quantity = Number(line.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) fail(400, `Choose a quantity from 1 to 20 for ${item.name}.`);
      const sizes: any[] = item.sizes || [];
      const size = sizes.find((entry) => entry.label === line.size);
      if (sizes.length && !size) fail(400, `Choose a portion size for ${item.name}.`);
      const wanted: unknown[] = Array.isArray(line.addons) ? [...new Set<unknown>(line.addons)] : [];
      const addons = wanted.map((label) => {
        const addon = (item.addons || []).find((entry: any) => entry.label === label);
        if (!addon) fail(409, `An extra chosen for ${item.name} is no longer offered. Remove the item and add it again.`);
        return { label: addon.label, price: addon.price };
      });
      const unitPrice = (size ? size.price : item.price) + addons.reduce((sum: number, addon: any) => sum + addon.price, 0);
      return { productId: item.id, name: item.name, image: item.images[0], seller: store.businessName, sellerUserId: store.userId, size: size?.label, addons, note: text(line.note, 200), unitPrice, quantity, lineTotal: unitPrice * quantity, service: false };
    });
    const fulfilment = body?.fulfilment === 'pickup' ? 'pickup' : 'delivery';
    if (fulfilment === 'delivery' && !store.fulfilment.delivery) fail(409, `${store.businessName} does not deliver. Choose pickup instead.`);
    if (fulfilment === 'pickup' && !store.fulfilment.pickup) fail(409, `${store.businessName} does not offer pickup. Choose delivery instead.`);
    const area = text(body?.area, 80);
    if (fulfilment === 'delivery' && area && !store.serviceAreas.includes(area)) {
      fail(409, store.fulfilment.pickup ? `${store.businessName} does not deliver to ${area}. Choose pickup, or pick a vendor that delivers to your area.` : `${store.businessName} does not deliver to ${area}.`);
    }
    const config = settings();
    const subtotalNaira = items.reduce((sum: number, item: any) => sum + item.lineTotal, 0);
    const deliveryFeeNaira = fulfilment === 'delivery' ? store.deliveryFeeNaira : 0;
    const serviceChargeNaira = config.serviceChargeNaira;
    const reward = user ? deps.rewardPreview(user, subtotalNaira) : { discountNaira: 0, welcome: false, credits: 0 };
    const totalNaira = subtotalNaira + deliveryFeeNaira + serviceChargeNaira - reward.discountNaira;
    const commissionNaira = Math.round(subtotalNaira * config.commissionPercent / 100);
    const open = openState(store);
    return {
      store, items, fulfilment, area, reward, commissionNaira, commissionPercent: config.commissionPercent,
      totals: { subtotalNaira, deliveryFeeNaira, serviceChargeNaira, discountNaira: reward.discountNaira, totalNaira },
      problems: [
        ...(open.open ? [] : [`${store.businessName} is closed right now (${open.label}).`]),
        ...(subtotalNaira < store.minOrderNaira ? [`The minimum order here is ${naira(store.minOrderNaira)}.`] : [])
      ],
      estimate: { prepMinMinutes: store.prepMinMinutes, prepMaxMinutes: store.prepMaxMinutes }
    };
  }

  // ---- Order status history: every change records when it happened and who or what caused it ----
  function recordStatus(order: any, status: string, by: { role: string; id?: string }, note = '') {
    order.food.status = status;
    order.food.history.push({ status, at: now(), byRole: by.role, byId: by.id, ...(note ? { note } : {}) });
  }
  function orderView(order: any, viewer: 'customer' | 'vendor' | 'admin') {
    const base = deps.safeOrder(order);
    const store = storeById(order.food.vendorId);
    const view: any = {
      ...base, statusLabel: order.food.status === 'ready' && order.food.fulfilment === 'delivery' ? 'Ready, waiting for dispatch' : FOOD_STATUS_LABELS[order.food.status] || order.food.status,
      food: { ...order.food, history: order.food.history.map(({ byId, ...entry }: any) => ({ ...entry, label: FOOD_STATUS_LABELS[entry.status] || entry.status })) },
      refund: order.refund ? { status: order.refund.status, amountNaira: order.refund.amountNaira, requestedAt: order.refund.requestedAt, completedAt: order.refund.completedAt } : undefined
    };
    delete view.food.commissionNaira; delete view.food.commissionPercent; delete view.food.vendorNetNaira;
    if (viewer === 'customer') {
      view.address = order.address; view.phone = order.phone; view.customerName = order.customerName;
      if (order.paymentStatus === 'pending' && order.authorizationUrl) view.payUrl = order.authorizationUrl;
      view.vendor = store ? { id: store.id, businessName: store.businessName, logo: store.logo, address: store.address, pickupInstructions: store.pickupInstructions } : undefined;
      view.canCancel = order.food.status === 'payment-confirmed';
      view.canConfirm = order.food.status === 'delivered';
      view.reviewed = state.reviews.some((review: any) => review.orderReference === order.reference);
    }
    if (viewer === 'vendor' || viewer === 'admin') {
      view.customerName = order.customerName; view.phone = order.phone; view.address = order.address;
      view.ledger = ledgerLine(order);
    }
    if (viewer === 'admin') {
      view.customerEmail = order.email; view.customerId = order.userId; view.vendorName = order.food.vendorName;
      view.payment = { reference: order.reference, status: order.paymentStatus, amountNaira: order.totalNaira, method: order.paymentChannel || 'Paystack', paidAt: order.paidAt, verifiedBy: order.paidAt ? 'Paystack verification' : undefined };
      view.refund = order.refund;
      view.food = { ...order.food, history: order.food.history.map((entry: any) => ({ ...entry, label: FOOD_STATUS_LABELS[entry.status] || entry.status })) };
    }
    return view;
  }
  // One ledger line per order: gross sales, commission, adjustments (the delivery fee the vendor keeps) and net.
  function ledgerLine(order: any) {
    const line = (order.settlementLines || [])[0] || {};
    const payout = state.payouts.find((entry: any) => entry.reference === `uni-auto-${order.id}-${line.userId}`.slice(0, 100));
    const cancelled = Boolean(order.cancelledAt);
    return {
      reference: order.reference, paidAt: order.paidAt, grossNaira: order.food.subtotalNaira, commissionNaira: order.food.commissionNaira, commissionPercent: order.food.commissionPercent,
      adjustmentNaira: order.food.deliveryFeeNaira, netNaira: cancelled ? 0 : Number(line.netNaira || 0),
      payoutStatus: cancelled ? 'cancelled' : !order.settlementReleasedAt ? 'held' : payout?.status === 'success' ? 'paid out' : payout ? `transfer ${payout.status}` : 'available to withdraw'
    };
  }

  // ---- Cancellation and refunds ----
  function cancelOrder(order: any, by: { role: string; id?: string }, reason: string) {
    if (order.cancelledAt) fail(409, 'This order is already cancelled.');
    if (order.settlementReleasedAt) fail(409, 'This order is already completed and paid out. Raise a dispute with Unishop support instead.');
    // An unpaid order has nothing to cancel or refund; it simply never reaches the vendor.
    if (!order.paidAt) fail(409, 'This order has not been paid for, so there is nothing to cancel.');
    const wasPaid = true;
    order.cancelledAt = now();
    order.cancelReason = reason;
    order.orderStatus = 'cancelled';
    order.settlementStatus = 'cancelled';
    recordStatus(order, 'cancelled', by, reason);
    if (wasPaid) {
      // A paid order that is cancelled is owed back in full. It leaves the vendor's ledger straight away.
      order.paymentStatus = 'refund-pending';
      order.refund = { status: 'pending', amountNaira: order.totalNaira, requestedAt: order.cancelledAt, reason };
      const buyer = state.users.find((user: any) => user.id === order.userId);
      if (buyer && order.rewardDiscountNaira > 0) {
        if (order.rewardWelcome) buyer.referralWelcomeUsed = false;
        buyer.referralCredits = (buyer.referralCredits || 0) + (order.rewardCredits || 0);
      }
    }
    saveState();
    auditAction('food.order.cancelled', by.id, { reference: order.reference, byRole: by.role, reason, refundNaira: wasPaid ? order.totalNaira : 0 });
    if (wasPaid) {
      notifyUser(order.userId, { title: 'Food order cancelled', body: `Order ${order.reference} from ${order.food.vendorName} was cancelled${reason ? `: ${reason}` : ''}. Your ${naira(order.totalNaira)} refund is being processed.`, url: `/food-order.html?ref=${order.reference}` });
      if (by.role !== 'vendor') notifyUser(order.items[0]?.sellerUserId, { title: 'Food order cancelled', body: `Order ${order.reference} was cancelled${reason ? `: ${reason}` : ''}. Do not prepare it.`, url: '/food-dashboard.html#orders' });
      notifyAdmin({ title: 'Food refund needed', body: `Order ${order.reference} (${naira(order.totalNaira)}) was cancelled by the ${by.role}. Open Food in the admin console to refund the customer.` });
    }
  }
  function markRefunded(order: any, actorId: string | undefined, how: string) {
    order.refund = { ...(order.refund || { amountNaira: order.totalNaira, requestedAt: now() }), status: 'refunded', completedAt: now(), method: how };
    order.paymentStatus = 'refunded';
    order.food.history.push({ status: 'refunded', at: now(), byRole: actorId ? 'admin' : 'system', byId: actorId, note: how });
    saveState();
    auditAction('food.order.refunded', actorId, { reference: order.reference, amountNaira: order.refund.amountNaira, method: how });
    notifyUser(order.userId, { title: 'Refund sent', body: `Your ${naira(order.refund.amountNaira)} refund for food order ${order.reference} has been sent. Banks can take a few working days to show it.`, url: `/food-order.html?ref=${order.reference}` });
  }

  function completeOrder(order: any, by: { role: string; id?: string }) {
    if (!deps.releaseSettlement(order)) return false;
    order.orderStatus = 'completed';
    order.receivedAt = now();
    recordStatus(order, 'completed', by, by.role === 'system' ? 'Confirmed automatically after the waiting period.' : '');
    saveState();
    void deps.payOutReleasedOrder(order).catch((error) => console.error('Food payout failed:', (error as Error).message));
    return true;
  }
  // If a customer does not confirm a delivered order, it is confirmed for them after the configured number of hours.
  function sweep() {
    const hours = settings().autoReleaseHours;
    if (!hours) return;
    foodOrders().forEach((order: any) => {
      if (order.food.status !== 'delivered' || order.settlementReleasedAt || order.cancelledAt) return;
      const deliveredAt = Date.parse(order.food.history.filter((entry: any) => entry.status === 'delivered').slice(-1)[0]?.at || '');
      if (deliveredAt && Date.now() - deliveredAt >= hours * 60 * 60 * 1000) completeOrder(order, { role: 'system' });
    });
  }
  if (process.env.NODE_ENV !== 'test') setInterval(() => { try { sweep(); } catch (error) { console.error('Food order sweep failed:', (error as Error).message); } }, 10 * 60 * 1000).unref();

  // =====================================================================================
  // Customer-facing routes
  // =====================================================================================
  app.get('/api/food/home', (_request: Request, response: Response) => {
    const stores = state.foodVendors.filter(isLive);
    const storeIds = new Map<string, any>(stores.map((store: any) => [store.id, store]));
    const sold = new Map<string, number>();
    foodOrders().filter((order: any) => isPaidFood(order) && !order.cancelledAt).forEach((order: any) => order.items.forEach((item: any) => sold.set(item.productId, (sold.get(item.productId) || 0) + item.quantity)));
    const items = state.foodItems.filter((item: any) => storeIds.has(item.vendorId) && !item.hidden && item.available !== false).map((item: any) => {
      const store = storeIds.get(item.vendorId);
      const view = publicItem(item);
      return { id: view.id, vendorId: view.vendorId, vendorName: store.businessName, vendorOpen: openState(store).open, categoryId: view.categoryId, name: view.name, image: view.image, fromPrice: view.fromPrice, hasOptions: view.sizes.length > 1, prepMinutes: view.prepMinutes || store.prepMaxMinutes, sold: sold.get(item.id) || 0, createdAt: view.createdAt };
    });
    response.json({
      tagline: FOOD_TAGLINE,
      categories: sortedCategories().filter((category: any) => category.active).map(({ id, name, kind, description, image }: any) => ({ id, name, kind, description, image })),
      vendors: stores.map(publicStore).sort((left: any, right: any) => Number(right.featured) - Number(left.featured) || Number(right.open) - Number(left.open) || (right.rating.average || 0) - (left.rating.average || 0)),
      items,
      areas: settings().serviceAreas
    });
  });

  app.get('/api/food/vendors/:id', (request: Request, response: Response) => {
    const store = storeById(request.params.id);
    if (!isLive(store)) return response.status(404).json({ error: 'This food vendor was not found.' });
    const items = visibleItems(store).map(publicItem);
    const sections = [...new Set<string>(items.map((item: any) => item.section))];
    response.json({
      vendor: publicStore(store),
      menu: sections.map((section) => ({ section, items: items.filter((item: any) => item.section === section) })),
      reviews: storeReviews(store.id).sort((left: any, right: any) => Date.parse(right.createdAt) - Date.parse(left.createdAt)).slice(0, 20).map((review: any) => ({ reviewer: String(review.reviewer || 'Customer').split(' ')[0], rating: review.rating, comment: review.comment || '', createdAt: review.createdAt })),
      serviceChargeNaira: settings().serviceChargeNaira
    });
  });

  // An itemised total for the basket, shown before payment.
  app.post('/api/food/quote', (request: Request, response: Response) => {
    const user = authenticatedUser(request);
    const priced = priceOrder(request.body, user?.role === 'customer' ? user : undefined);
    response.json({ items: priced.items.map(({ sellerUserId, ...item }: any) => item), fulfilment: priced.fulfilment, totals: priced.totals, problems: priced.problems, estimate: priced.estimate });
  });

  app.post('/api/food/checkout', deps.asyncRoute(async (request: Request, response: Response) => {
    if (!deps.paystackConfigured()) fail(503, 'Online payments are temporarily unavailable. Please try again later.');
    const user = authenticatedUser(request);
    if (!user || user.role !== 'customer') fail(401, 'Sign in with a customer account to order food.');
    const body = request.body || {};
    const idempotencyKey = text(body.idempotencyKey, 80) || `food-${Date.now()}-${randomBytes(8).toString('hex')}`;
    const duplicate = state.orders.find((order: any) => order.userId === user.id && order.idempotencyKey === idempotencyKey && !['failed', 'initialization-failed'].includes(order.paymentStatus));
    if (duplicate) return response.status(200).json({ reference: duplicate.reference, authorizationUrl: duplicate.authorizationUrl, order: orderView(duplicate, 'customer') });
    const priced = priceOrder(body, user);
    if (priced.problems.length) fail(409, priced.problems.join(' '));
    const customerName = text(body.name, 100) || user.name;
    const phone = text(body.phone, 20);
    if (!/^[0-9+()\s-]{7,20}$/.test(phone)) fail(400, 'Enter a phone number the vendor can reach you on.');
    let address = '';
    if (priced.fulfilment === 'delivery') {
      if (!priced.area) fail(400, 'Choose your delivery area.');
      address = text(body.address, 200);
      if (address.length < 5) fail(400, 'Enter your delivery address: house number and street.');
    }
    const { store, totals } = priced;
    const vendorNetNaira = totals.subtotalNaira - priced.commissionNaira + totals.deliveryFeeNaira;
    const createdAt = now();
    const reference = `UNF-${Date.now()}-${randomBytes(6).toString('hex')}`;
    const order: any = {
      id: randomBytes(12).toString('hex'), reference, type: 'food', userId: user.id, email: user.email, customerName, phone, address, neighbourhood: priced.area,
      items: priced.items, totalNaira: totals.totalNaira,
      rewardDiscountNaira: priced.reward.discountNaira, rewardWelcome: priced.reward.welcome, rewardCredits: priced.reward.credits,
      dispatchFeeNaira: totals.deliveryFeeNaira, customerDispatchFeeNaira: 0, sellerDispatchContributionNaira: 0, riderSettlementNaira: 0,
      settlementLines: [{ userId: store.userId, role: 'seller', subtotalNaira: totals.subtotalNaira, commissionNaira: priced.commissionNaira, dispatchContributionNaira: 0, deliveryFeeNaira: totals.deliveryFeeNaira, netNaira: vendorNetNaira }],
      settlementStatus: 'held', paymentPlan: 'full', partFeeNaira: 0, firstNaira: totals.totalNaira, balanceNaira: 0, balanceKobo: 0, balanceReferences: [],
      amountKobo: totals.totalNaira * 100, currency: 'NGN', paymentStatus: 'pending', orderStatus: 'awaiting-payment', authorizationUrl: undefined, idempotencyKey, createdAt,
      food: {
        vendorId: store.id, vendorName: store.businessName, fulfilment: priced.fulfilment, instructions: longText(body.instructions, 500),
        ...totals, commissionNaira: priced.commissionNaira, commissionPercent: priced.commissionPercent, vendorNetNaira,
        status: 'placed', prepStatus: 'waiting', deliveryStatus: priced.fulfilment === 'delivery' ? 'waiting' : 'not-applicable',
        estimate: priced.estimate, history: [{ status: 'placed', at: createdAt, byRole: 'customer', byId: user.id }]
      }
    };
    if (user.phone !== phone) user.phone = phone;
    state.orders.push(order);
    saveState();
    try {
      const payment = await deps.paystackRequest('transaction/initialize', {
        email: order.email, amount: order.amountKobo, currency: 'NGN', reference,
        callback_url: `${deps.publicBase()}/food-order.html?payment=return`,
        metadata: { order_id: order.id, food_vendor: store.businessName, customer_name: customerName, phone, custom_fields: [{ display_name: 'Unishop Food order', variable_name: 'unishop_food_order', value: reference }] }
      });
      order.authorizationUrl = payment.authorization_url;
      saveState();
      response.status(201).json({ reference, authorizationUrl: payment.authorization_url, order: orderView(order, 'customer') });
    } catch (error) {
      order.paymentStatus = 'initialization-failed';
      saveState();
      throw error;
    }
  }));

  app.get('/api/food/orders', (request: Request, response: Response) => {
    const user = requireUser(request);
    sweep();
    response.json({ orders: foodOrders().filter((order: any) => order.userId === user.id && order.paymentStatus !== 'initialization-failed').sort((left: any, right: any) => Date.parse(right.createdAt) - Date.parse(left.createdAt)).map((order: any) => orderView(order, 'customer')) });
  });
  function ownOrder(request: Request) {
    const user = requireUser(request);
    const order = foodOrders().find((entry: any) => entry.reference === request.params.reference && entry.userId === user.id);
    if (!order) fail(404, 'Food order not found.');
    return { user, order };
  }
  app.get('/api/food/orders/:reference', (request: Request, response: Response) => {
    const { order } = ownOrder(request);
    response.json({ order: orderView(order, 'customer') });
  });
  app.post('/api/food/orders/:reference/cancel', (request: Request, response: Response) => {
    const { user, order } = ownOrder(request);
    if (order.food.status === 'placed') fail(409, 'This order has not been paid for yet, so there is nothing to cancel.');
    if (order.food.status !== 'payment-confirmed') fail(409, 'The vendor has already accepted this order, so it can no longer be cancelled here. Contact Unishop support if something is wrong.');
    cancelOrder(order, { role: 'customer', id: user.id }, text(request.body?.reason, 300) || 'Cancelled by the customer before the vendor accepted.');
    response.json({ order: orderView(order, 'customer') });
  });
  // The customer confirms they have the food. This releases the vendor's money and can carry a review.
  app.post('/api/food/orders/:reference/confirm', (request: Request, response: Response) => {
    const { user, order } = ownOrder(request);
    const alreadyDone = order.food.status === 'completed';
    if (order.food.status !== 'delivered' && !alreadyDone) fail(409, 'You can confirm this order once the vendor marks it delivered or collected.');
    const hasRating = request.body?.rating !== undefined && request.body?.rating !== null && request.body?.rating !== '';
    const rating = Number(request.body?.rating);
    if (hasRating && (!Number.isInteger(rating) || rating < 1 || rating > 5)) fail(400, 'Choose a rating from 1 to 5.');
    if (!alreadyDone) completeOrder(order, { role: 'customer', id: user.id });
    if (hasRating) {
      if (state.reviews.some((review: any) => review.orderReference === order.reference)) fail(409, 'You have already reviewed this order.');
      state.reviews.push({ id: randomBytes(10).toString('hex'), listingId: order.food.vendorId, orderReference: order.reference, userId: user.id, reviewer: user.name, rating, comment: longText(request.body?.comment, 500), createdAt: now() });
      saveState();
    }
    response.json({ order: orderView(order, 'customer') });
  });

  // =====================================================================================
  // Vendor routes: a vendor only ever reaches their own store, menu, orders and ledger
  // =====================================================================================
  app.get('/api/food/vendor/me', (request: Request, response: Response) => {
    const user = requireVendorUser(request);
    sweep();
    const store = storeOf(user.id);
    const config = settings();
    const base = { categories: sortedCategories().filter((category: any) => category.active || category.id === store?.categoryId), areas: config.serviceAreas, maxDeliveryFeeNaira: config.maxDeliveryFeeNaira, commissionPercent: config.commissionPercent, account: { name: user.name, email: user.email, phone: user.phone || '', businessName: user.businessName || '', hasPayoutAccount: Boolean(user.payoutAccount) } };
    if (!store) return response.json({ ...base, store: null });
    if (store.status !== 'approved') return response.json({ ...base, store: vendorStoreView(store) });
    const orders = foodOrders().filter((order: any) => order.food.vendorId === store.id && isPaidFood(order)).sort((left: any, right: any) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
    const earning = orders.filter((order: any) => !order.cancelledAt);
    const since = (days: number) => {
      const start = Date.now() - days * 24 * 60 * 60 * 1000;
      const rows = earning.filter((order: any) => Date.parse(order.paidAt) >= start);
      return { orders: rows.length, completed: rows.filter((order: any) => order.food.status === 'completed').length, grossNaira: rows.reduce((sum: number, order: any) => sum + order.food.subtotalNaira, 0), commissionNaira: rows.reduce((sum: number, order: any) => sum + order.food.commissionNaira, 0), netNaira: rows.reduce((sum: number, order: any) => sum + order.food.vendorNetNaira, 0) };
    };
    response.json({
      ...base, store: vendorStoreView(store), items: state.foodItems.filter((item: any) => item.vendorId === store.id).map((item: any) => ({ ...publicItem(item), hidden: Boolean(item.hidden), hiddenReason: item.hiddenReason })),
      orders: orders.map((order: any) => orderView(order, 'vendor')),
      sales: { today: since(1), week: since(7), month: since(30) },
      ledger: orders.map(ledgerLine),
      reviews: storeReviews(store.id).sort((left: any, right: any) => Date.parse(right.createdAt) - Date.parse(left.createdAt)).slice(0, 30).map((review: any) => ({ reviewer: String(review.reviewer || 'Customer').split(' ')[0], rating: review.rating, comment: review.comment || '', createdAt: review.createdAt }))
    });
  });

  // Apply for a food store, or answer a request for corrections. The store stays hidden until an admin approves it.
  app.post('/api/food/vendor/apply', (request: Request, response: Response) => {
    const user = requireVendorUser(request);
    if (request.body?.acceptTerms !== true) fail(400, 'Agree to the Unishop vendor terms to apply.');
    const existing = storeOf(user.id);
    if (existing && !['needs-info', 'rejected', 'pending'].includes(existing.status)) fail(409, 'You already have a food store. Edit it from Store settings.');
    const fields = parseStore(request.body, existing);
    const at = now();
    let store = existing;
    if (store) {
      Object.assign(store, fields, { status: 'pending', updatedAt: at });
      store.reviewHistory.push({ action: 'resubmitted', at });
    } else {
      store = { id: newId('fv'), userId: user.id, ...fields, status: 'pending', temporarilyClosed: false, featured: false, termsAcceptedAt: at, createdAt: at, updatedAt: at, reviewHistory: [{ action: 'submitted', at }] };
      state.foodVendors.push(store);
    }
    saveState();
    auditAction('food.vendor.applied', user.id, { vendorId: store.id, businessName: store.businessName });
    notifyAdmin({ title: 'Food vendor waiting for approval', body: `${store.businessName} (${store.ownerName}, ${store.phone}) applied to sell on Unishop Food. Open Food in the admin console to review it.` });
    response.status(201).json({ store: vendorStoreView(store) });
  });

  app.patch('/api/food/vendor/store', (request: Request, response: Response) => {
    const { store } = requireStore(request);
    Object.assign(store, parseStore(request.body, store));
    if (request.body?.temporarilyClosed !== undefined) store.temporarilyClosed = request.body.temporarilyClosed === true;
    store.updatedAt = now();
    saveState();
    response.json({ store: vendorStoreView(store) });
  });

  app.post('/api/food/vendor/items', (request: Request, response: Response) => {
    const { user, store } = requireStore(request);
    if (state.foodItems.filter((item: any) => item.vendorId === store.id).length >= 300) fail(409, 'A menu can hold up to 300 items. Remove one first.');
    const item = { id: newId('fi'), vendorId: store.id, userId: user.id, ...parseItem(request.body), createdAt: now() };
    state.foodItems.push(item);
    saveState();
    response.status(201).json({ item: publicItem(item) });
  });
  function ownItem(request: Request) {
    const { store } = requireStore(request);
    const item = state.foodItems.find((entry: any) => entry.id === request.params.id && entry.vendorId === store.id);
    if (!item) fail(404, 'Menu item not found.');
    return item;
  }
  app.patch('/api/food/vendor/items/:id', (request: Request, response: Response) => {
    const item = ownItem(request);
    Object.assign(item, parseItem(request.body, item), { updatedAt: now() });
    saveState();
    response.json({ item: publicItem(item) });
  });
  // Past orders keep their own copy of the item, so removing it from the menu never changes order history.
  app.delete('/api/food/vendor/items/:id', (request: Request, response: Response) => {
    const item = ownItem(request);
    state.foodItems = state.foodItems.filter((entry: any) => entry !== item);
    saveState();
    response.json({ removed: true });
  });

  const vendorSteps: Record<string, { from: string[]; to: string; prep?: string; delivery?: string; only?: 'delivery' | 'pickup' }> = {
    accept: { from: ['payment-confirmed'], to: 'accepted', prep: 'accepted' },
    preparing: { from: ['accepted'], to: 'preparing', prep: 'preparing' },
    ready: { from: ['accepted', 'preparing'], to: 'ready', prep: 'ready' },
    'out-for-delivery': { from: ['ready'], to: 'out-for-delivery', delivery: 'out-for-delivery', only: 'delivery' },
    delivered: { from: ['out-for-delivery'], to: 'delivered', delivery: 'delivered', only: 'delivery' },
    collected: { from: ['ready'], to: 'delivered', delivery: 'collected', only: 'pickup' }
  };
  app.patch('/api/food/vendor/orders/:reference', (request: Request, response: Response) => {
    const { user, store } = requireStore(request);
    const order = foodOrders().find((entry: any) => entry.reference === request.params.reference && entry.food.vendorId === store.id && isPaidFood(entry));
    if (!order) fail(404, 'Food order not found.');
    if (order.cancelledAt) fail(409, 'This order was cancelled.');
    const action = String(request.body?.action || '');
    const actor = { role: 'vendor', id: user.id };
    const orderUrl = `/food-order.html?ref=${order.reference}`;
    if (action === 'reject' || action === 'cancel') {
      const allowed = action === 'reject' ? ['payment-confirmed'] : ['accepted', 'preparing'];
      if (!allowed.includes(order.food.status)) fail(409, action === 'reject' ? 'Only a new order can be rejected.' : 'An order can only be cancelled before it is ready.');
      const reason = text(request.body?.reason, 300);
      if (reason.length < 5) fail(400, 'Tell the customer why, in at least 5 characters.');
      cancelOrder(order, actor, reason);
      return response.json({ order: orderView(order, 'vendor') });
    }
    const step = vendorSteps[action];
    if (!step) fail(400, 'Choose a valid order action.');
    if (step.only && step.only !== order.food.fulfilment) fail(409, order.food.fulfilment === 'pickup' ? 'This is a pickup order: mark it collected when the customer has it.' : 'This is a delivery order: send it out for delivery, then mark it delivered.');
    if (!step.from.includes(order.food.status)) fail(409, `This order is "${FOOD_STATUS_LABELS[order.food.status]}" and cannot move to that step.`);
    if (step.prep) order.food.prepStatus = step.prep;
    if (step.delivery) order.food.deliveryStatus = step.delivery;
    recordStatus(order, step.to, actor);
    saveState();
    const pickup = order.food.fulfilment === 'pickup';
    const messages: Record<string, Notice> = {
      accept: { title: 'Order accepted', body: `${store.businessName} accepted your order ${order.reference}. Estimated preparation: ${store.prepMinMinutes} to ${store.prepMaxMinutes} minutes.` },
      preparing: { title: 'Your food is being prepared', body: `${store.businessName} is preparing order ${order.reference}.` },
      ready: pickup ? { title: 'Your order is ready for pickup', body: `Collect order ${order.reference} from ${store.businessName}, ${store.address}.${store.pickupInstructions ? ` ${store.pickupInstructions}` : ''}` } : { title: 'Your order is ready', body: `Order ${order.reference} is packed and will be sent out shortly.` },
      'out-for-delivery': { title: 'Your order is on its way', body: `${store.businessName} has sent out order ${order.reference}.` },
      delivered: { title: 'Order delivered', body: `Order ${order.reference} was delivered. Open it and tap Received to confirm.` },
      collected: { title: 'Order collected', body: `Order ${order.reference} was collected. Open it and tap Received to confirm.` }
    };
    notifyUser(order.userId, { ...messages[action], url: orderUrl });
    response.json({ order: orderView(order, 'vendor') });
  });

  // =====================================================================================
  // Administrator routes
  // =====================================================================================
  function adminStore(store: any) {
    const owner = ownerOf(store);
    const orders = foodOrders().filter((order: any) => order.food.vendorId === store.id && isPaidFood(order) && !order.cancelledAt);
    return { ...store, ...openState(store), categoryName: categoryById(store.categoryId)?.name || '', ownerUsername: (owner as any)?.username || '', ownerSuspended: Boolean(owner?.suspendedAt), hasPayoutAccount: Boolean(owner?.payoutAccount), itemCount: state.foodItems.filter((item: any) => item.vendorId === store.id).length, orderCount: orders.length, salesNaira: orders.reduce((sum: number, order: any) => sum + order.food.subtotalNaira, 0), rating: ratingOf(store.id) };
  }
  app.get('/api/admin/food/overview', (request: Request, response: Response) => {
    requireAdmin(request);
    sweep();
    const orders = foodOrders();
    const earning = orders.filter((order: any) => isPaidFood(order) && !order.cancelledAt);
    const byCategory = new Map<string, number>();
    earning.forEach((order: any) => order.items.forEach((line: any) => {
      const item = state.foodItems.find((entry: any) => entry.id === line.productId);
      const name = categoryById(item?.categoryId)?.name || 'Removed items';
      byCategory.set(name, (byCategory.get(name) || 0) + line.quantity);
    }));
    const countStores = (status: string) => state.foodVendors.filter((store: any) => store.status === status).length;
    response.json({
      metrics: {
        activeVendors: state.foodVendors.filter(isLive).length, pendingVendors: countStores('pending'), needsInfoVendors: countStores('needs-info'), suspendedVendors: countStores('suspended'),
        paidOrders: earning.length, salesNaira: earning.reduce((sum: number, order: any) => sum + order.food.subtotalNaira, 0),
        commissionNaira: earning.reduce((sum: number, order: any) => sum + order.food.commissionNaira, 0),
        serviceChargeNaira: earning.reduce((sum: number, order: any) => sum + order.food.serviceChargeNaira, 0),
        refundsPending: orders.filter((order: any) => order.refund && order.refund.status !== 'refunded').length,
        awaitingVendor: orders.filter((order: any) => order.food.status === 'payment-confirmed').length
      },
      popularCategories: [...byCategory].sort((left, right) => right[1] - left[1]).slice(0, 8).map(([name, quantity]) => ({ name, quantity })),
      vendors: state.foodVendors.map(adminStore).sort((left: any, right: any) => Number(right.status === 'pending') - Number(left.status === 'pending') || Date.parse(right.createdAt) - Date.parse(left.createdAt)),
      categories: sortedCategories(),
      items: state.foodItems.map((item: any) => ({ id: item.id, name: item.name, image: item.images[0], price: item.price, vendorId: item.vendorId, vendorName: storeById(item.vendorId)?.businessName || '', categoryName: categoryById(item.categoryId)?.name || '', available: item.available !== false, hidden: Boolean(item.hidden), hiddenReason: item.hiddenReason || '', createdAt: item.createdAt })),
      settings: settings()
    });
  });

  app.patch('/api/admin/food/vendors/:id', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const store = storeById(request.params.id);
    if (!store) fail(404, 'Food vendor not found.');
    const action = String(request.body?.action || '');
    const note = longText(request.body?.note, 500);
    const at = now();
    const moves: Record<string, { from: string[]; to: string; needsNote: boolean; notice: Notice }> = {
      approve: { from: ['pending', 'needs-info', 'rejected'], to: 'approved', needsNote: false, notice: { title: 'Your food store is approved', body: `${store.businessName} is now live on Unishop Food. Add your menu so customers can start ordering.` } },
      reject: { from: ['pending', 'needs-info'], to: 'rejected', needsNote: true, notice: { title: 'Food store application not approved', body: `Unishop could not approve ${store.businessName}: ${note}` } },
      'request-info': { from: ['pending'], to: 'needs-info', needsNote: true, notice: { title: 'Unishop needs more information', body: `Before ${store.businessName} can be approved: ${note} Open your food store to update the application.` } },
      suspend: { from: ['approved'], to: 'suspended', needsNote: true, notice: { title: 'Your food store is suspended', body: `${store.businessName} has been taken off Unishop Food: ${note}` } },
      reactivate: { from: ['suspended'], to: 'approved', needsNote: false, notice: { title: 'Your food store is live again', body: `${store.businessName} is back on Unishop Food.` } }
    };
    if (action === 'feature' || action === 'unfeature') {
      store.featured = action === 'feature';
      saveState();
      auditAction(`food.vendor.${action}d`, admin.id, { vendorId: store.id });
      return response.json({ vendor: adminStore(store) });
    }
    const move = moves[action];
    if (!move) fail(400, 'Choose a valid vendor action.');
    if (!move.from.includes(store.status)) fail(409, `A vendor that is "${store.status}" cannot be moved with "${action}".`);
    if (move.needsNote && note.length < 5) fail(400, 'Write a reason of at least 5 characters. The vendor will see it.');
    store.status = move.to;
    store.statusNote = move.needsNote ? note : '';
    store.reviewedAt = at;
    store.reviewHistory.push({ action, at, note });
    saveState();
    auditAction(`food.vendor.${action}`, admin.id, { vendorId: store.id, businessName: store.businessName, note });
    notifyUser(store.userId, { ...move.notice, url: '/food-dashboard.html' });
    response.json({ vendor: adminStore(store) });
  });

  function parseCategory(body: any, existing?: any) {
    const name = body?.name !== undefined ? text(body.name, 60) : existing?.name;
    if (!name || name.length < 2) fail(400, 'Enter a category name.');
    if (state.foodCategories.some((category: any) => category !== existing && category.name.toLowerCase() === name.toLowerCase())) fail(409, 'A category with this name already exists.');
    const kind = body?.kind !== undefined ? body.kind : existing?.kind || 'meal';
    if (!['meal', 'grocery'].includes(kind)) fail(400, 'Choose prepared meals or groceries.');
    const image = body?.image !== undefined ? body.image : existing?.image || '';
    if (image && !isMediaRef(image, 'image')) fail(400, 'Upload the category image first.');
    return { name, kind, description: body?.description !== undefined ? longText(body.description, 200) : existing?.description || '', image, active: body?.active !== undefined ? body.active === true : existing ? existing.active : true };
  }
  app.post('/api/admin/food/categories', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const category = { id: newId('fcat'), ...parseCategory(request.body), displayOrder: state.foodCategories.length ? Math.max(...state.foodCategories.map((entry: any) => entry.displayOrder)) + 1 : 0, createdAt: now() };
    state.foodCategories.push(category);
    saveState();
    auditAction('food.category.created', admin.id, { categoryId: category.id, name: category.name });
    response.status(201).json({ categories: sortedCategories() });
  });
  // Deactivating a category hides it from customers and new listings; items already in it stay on their menus.
  app.patch('/api/admin/food/categories/:id', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const category = categoryById(request.params.id);
    if (!category) fail(404, 'Category not found.');
    Object.assign(category, parseCategory(request.body, category));
    saveState();
    auditAction('food.category.updated', admin.id, { categoryId: category.id, name: category.name, active: category.active });
    response.json({ categories: sortedCategories() });
  });
  app.post('/api/admin/food/categories/reorder', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const ids: unknown[] = Array.isArray(request.body?.ids) ? request.body.ids : [];
    if (ids.length !== state.foodCategories.length || new Set(ids).size !== ids.length || ids.some((id) => !categoryById(id))) fail(400, 'Send every category once, in the new order.');
    ids.forEach((id, index) => { categoryById(id).displayOrder = index; });
    saveState();
    auditAction('food.category.reordered', admin.id, {});
    response.json({ categories: sortedCategories() });
  });

  app.patch('/api/admin/food/settings', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const body = request.body || {};
    const next = { ...settings() };
    if (body.commissionPercent !== undefined) {
      const percent = Number(body.commissionPercent);
      if (!Number.isFinite(percent) || percent < 0 || percent > 50) fail(400, 'Commission: enter a percentage from 0 to 50.');
      next.commissionPercent = Math.round(percent * 100) / 100;
    }
    if (body.serviceChargeNaira !== undefined) next.serviceChargeNaira = wholeNaira(body.serviceChargeNaira, 0, 100000, 'Service charge: enter a whole amount in Naira, or 0 for none.');
    if (body.maxDeliveryFeeNaira !== undefined) next.maxDeliveryFeeNaira = wholeNaira(body.maxDeliveryFeeNaira, 0, 100000, 'Highest delivery fee: enter a whole amount in Naira.');
    if (body.autoReleaseHours !== undefined) next.autoReleaseHours = wholeNaira(body.autoReleaseHours, 0, 720, 'Automatic confirmation: enter hours from 0 (off) to 720.');
    if (body.serviceAreas !== undefined) {
      const areas: string[] = Array.isArray(body.serviceAreas) ? [...new Set<string>(body.serviceAreas.map((area: unknown) => text(area, 80)).filter(Boolean))] : [];
      if (!areas.length || areas.length > 200) fail(400, 'Delivery areas: list 1 to 200 areas.');
      next.serviceAreas = areas;
    }
    const before = settings();
    Object.assign(state.foodSettings, next);
    saveState();
    auditAction('food.settings.updated', admin.id, { before, after: next });
    response.json({ settings: settings() });
  });

  // Content moderation: hide a listing from customers without deleting it, or show it again.
  app.patch('/api/admin/food/items/:id', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const item = state.foodItems.find((entry: any) => entry.id === request.params.id);
    if (!item) fail(404, 'Menu item not found.');
    const hidden = request.body?.hidden === true;
    const reason = text(request.body?.reason, 300);
    if (hidden && reason.length < 5) fail(400, 'Write a reason of at least 5 characters. The vendor will see it.');
    item.hidden = hidden;
    item.hiddenReason = hidden ? reason : undefined;
    saveState();
    auditAction(hidden ? 'food.item.hidden' : 'food.item.restored', admin.id, { itemId: item.id, name: item.name, reason });
    if (hidden) notifyUser(item.userId, { title: 'A menu item was hidden', body: `Unishop hid "${item.name}" from customers: ${reason}`, url: '/food-dashboard.html#menu' });
    response.json({ item: { id: item.id, hidden: item.hidden } });
  });

  app.get('/api/admin/food/orders', (request: Request, response: Response) => {
    requireAdmin(request);
    sweep();
    const query = request.query;
    const search = typeof query.search === 'string' ? query.search.trim().toLowerCase().slice(0, 100) : '';
    const from = typeof query.from === 'string' && query.from ? Date.parse(`${query.from}T00:00:00+01:00`) : NaN;
    const to = typeof query.to === 'string' && query.to ? Date.parse(`${query.to}T23:59:59+01:00`) : NaN;
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(query.limit || '50'), 10) || 50));
    const offset = Math.max(0, Number.parseInt(String(query.offset || '0'), 10) || 0);
    const rows = foodOrders().filter((order: any) => {
      const created = Date.parse(order.createdAt);
      if (query.status && order.food.status !== query.status) return false;
      if (query.vendor && order.food.vendorId !== query.vendor) return false;
      if (query.payment && order.paymentStatus !== query.payment) return false;
      if (Number.isFinite(from) && created < from) return false;
      if (Number.isFinite(to) && created > to) return false;
      return !search || [order.reference, order.customerName, order.email, order.phone, order.food.vendorName, ...order.items.map((item: any) => item.name)].join(' ').toLowerCase().includes(search);
    }).sort((left: any, right: any) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
    response.json({ total: rows.length, offset, limit, orders: rows.slice(offset, offset + limit).map((order: any) => orderView(order, 'admin')) });
  });
  const adminOrder = (request: Request) => {
    const order = foodOrders().find((entry: any) => entry.reference === request.params.reference);
    if (!order) fail(404, 'Food order not found.');
    return order;
  };
  app.post('/api/admin/food/orders/:reference/cancel', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const order = adminOrder(request);
    const reason = text(request.body?.reason, 300);
    if (reason.length < 5) fail(400, 'Write a reason of at least 5 characters for the audit trail.');
    cancelOrder(order, { role: 'admin', id: admin.id }, reason);
    response.json({ order: orderView(order, 'admin') });
  });
  // Sends the refund through Paystack when asked to; "manual" records a refund the admin made another way.
  app.post('/api/admin/food/orders/:reference/refund', deps.asyncRoute(async (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const order = adminOrder(request);
    if (!order.refund || !order.cancelledAt) fail(409, 'Only a cancelled, paid order can be refunded. Cancel the order first.');
    if (order.refund.status === 'refunded') fail(409, 'This order has already been refunded.');
    if (request.body?.method === 'manual') {
      const note = text(request.body?.note, 300);
      if (note.length < 5) fail(400, 'Say how the refund was made, in at least 5 characters.');
      markRefunded(order, admin.id, `Manual refund: ${note}`);
      return response.json({ order: orderView(order, 'admin') });
    }
    if (order.refund.status === 'processing') fail(409, 'A Paystack refund is already in progress for this order.');
    if (!deps.paystackConfigured()) fail(503, 'Paystack is not configured on this deployment. Refund the customer another way and record it as a manual refund.');
    const refund = await deps.paystackRequest('refund', { transaction: order.reference, amount: order.refund.amountNaira * 100 });
    order.refund = { ...order.refund, status: 'processing', startedAt: now(), gatewayId: refund?.id };
    order.food.history.push({ status: 'refund-started', at: now(), byRole: 'admin', byId: admin.id });
    saveState();
    auditAction('food.order.refund-started', admin.id, { reference: order.reference, amountNaira: order.refund.amountNaira });
    if (refund?.status === 'processed') markRefunded(order, admin.id, 'Paystack refund');
    response.json({ order: orderView(order, 'admin') });
  }));
  // For a delivered order the customer has not confirmed: release the vendor's money by hand.
  app.post('/api/admin/food/orders/:reference/complete', (request: Request, response: Response) => {
    const admin = requireAdmin(request);
    const order = adminOrder(request);
    if (order.food.status !== 'delivered') fail(409, 'Only a delivered or collected order can be completed.');
    completeOrder(order, { role: 'admin', id: admin.id });
    auditAction('food.order.completed', admin.id, { reference: order.reference });
    response.json({ order: orderView(order, 'admin') });
  });

  // ---- Hooks called from the shared payment code in app.ts ----
  return {
    // Runs once, when Paystack verification first marks the order paid.
    onPaid(order: any) {
      order.orderStatus = 'confirmed';
      recordStatus(order, 'payment-confirmed', { role: 'system' }, 'Verified with Paystack.');
      saveState();
      const names = order.items.map((item: any) => `${item.quantity} x ${item.name}`).join(', ');
      notifyUser(order.items[0]?.sellerUserId, { title: 'New food order', body: `${names} (${order.food.fulfilment === 'pickup' ? 'pickup' : `delivery to ${order.neighbourhood}`}). Open your food store to accept or reject it.`, url: '/food-dashboard.html#orders' });
      notifyUser(order.userId, { title: 'Payment confirmed', body: `We received ${naira(order.totalNaira)} for order ${order.reference}. ${order.food.vendorName} will confirm it shortly.`, url: `/food-order.html?ref=${order.reference}` });
      notifyAdmin({ title: 'New food order paid', body: `Food order ${order.reference} from ${order.food.vendorName} was paid (${naira(order.totalNaira)}).` });
    },
    // Paystack tells us when a refund it was asked to make has gone through or failed.
    onWebhook(event: any) {
      if (!['refund.processed', 'refund.failed'].includes(event?.event)) return;
      const reference = event.data?.transaction_reference || event.data?.transaction?.reference;
      const order = foodOrders().find((entry: any) => entry.reference === reference);
      if (!order || !order.refund || order.refund.status === 'refunded') return;
      if (event.event === 'refund.processed') return markRefunded(order, undefined, 'Paystack refund');
      order.refund.status = 'pending';
      order.refund.failedAt = now();
      order.food.history.push({ status: 'refund-failed', at: now(), byRole: 'system' });
      saveState();
      notifyAdmin({ title: 'Food refund failed', body: `Paystack could not refund order ${order.reference}. Try again or refund it manually from the admin console.` });
    }
  };
}
