# Unishop

Unishop is a Uyo, Akwa Ibom marketplace for products, local services and delivery.

## Run locally

```powershell
cd e-marketplace
npm install
Copy-Item .env.example .env
```

Set `JWT_SECRET` to a random value and set `PAYSTACK_SECRET_KEY` in `.env` to a **rotated Paystack test secret**. The key pasted into chat should be revoked and must not be reused. Never put a secret key in browser code, source control, screenshots or support messages. `PUBLIC_APP_URL` must be the public HTTPS origin in deployment; Paystack redirects back to `/?payment=return`.

Start the server with `npm start`; open `http://localhost:3000`. Paystack sends webhook events to `https://your-domain/api/payments/webhook`. Configure this URL in the Paystack dashboard for the same test/live environment as the server key. The app verifies the webhook signature and also verifies callback references directly with Paystack before marking an order paid.

The server stores users, bookings and orders in `.data/marketplace.json` by default. This JSON store is for local development only: deploy with a transactional database, backups, HTTPS, rate limiting and operational monitoring before accepting live traffic.

## Deploy the admin console on Railway

The admin console is a separate Railway service in the `admin/` directory. It serves its own sign-in and dashboard, then proxies authenticated admin API requests to the marketplace service. It reads the live marketplace ledger; it does not create a second copy of marketplace data.

1. Deploy the marketplace API from this repository with the repository root as its Root Directory and `npm start` as its start command. Set `NODE_ENV=production`, `JWT_SECRET`, `PAYSTACK_SECRET_KEY`, and `ADMIN_PASSWORD` in Railway Variables. Set `ADMIN_PASSWORD` to your chosen secret there; never put it in a source file or commit it. Set `MARKETPLACE_DATA_PATH` and `UPLOADS_DIRECTORY` under a Railway Volume mount such as `/data`, and attach that volume to this API service.
2. Add a second Railway service from the same repository (Railway's monorepo import can detect both Node services). Set its Root Directory to `/admin` and its Railway Config File to `/admin/railway.json`. That config starts the console and health-checks `/health`. Set `MARKETPLACE_API_URL` to the public HTTPS URL of the marketplace API, for example `https://unishop-api.up.railway.app`.
3. Generate a public domain for the admin service. Set `ADMIN_APP_URL` on the marketplace API to that exact HTTPS origin, for example `https://unishop-admin.up.railway.app`; the marketplace footer's **Admin dashboard** link will then open the separate console.
4. Deploy both services. Open the admin domain, sign in with `ADMIN_PASSWORD`, and confirm the dashboard shows records from the marketplace service. The admin service itself requires no database, volume, or third-party dependencies.

Account moderation suspends a seller or service provider, hides their listings, blocks existing sessions and new checkout/booking, and records a reason in the audit log. It preserves completed orders, bookings, and payouts rather than deleting financial history. Suspensions can be reversed from the account directory.

## Payment flow

1. The server validates product IDs and quantities against its catalog, adds the buyer's ₦500 dispatch fee, and calculates the NGN total; browser-submitted prices are ignored. Service bookings also add the customer's ₦500 fee.
2. Product checkout requires a signed-in customer account so delivery confirmation is tied to the correct order owner.
3. Paystack initialization runs server-side with `PAYSTACK_SECRET_KEY`, and the customer is redirected to Paystack-hosted checkout.
4. The callback is verified against Paystack's transaction API. Only a successful NGN transaction with the expected amount and email marks the order as paid.
5. Signed webhook events provide a second delivery path. Customer payments remain held in the Unishop ledger until the customer confirms delivery or confirms a completed booking.
6. Each seller/provider subtotal earns a 5% Unishop commission below ₦10,000, 10% from ₦10,000 to ₦29,999, or 15% at ₦30,000 and above. Commission excludes dispatch fees. Product sellers contribute ₦500 each from their settlement; the rider's product-delivery earnings are the buyer's ₦500 plus seller contributions. Service providers contribute ₦500, which Unishop retains along with the customer's ₦500 service dispatch fee.
7. After customer confirmation, net earnings become withdrawable in the seller/provider/rider dashboard. Bank accounts are resolved with Paystack and withdrawals use the Paystack Transfers API from the Unishop integration balance. Transfer events update withdrawal status; customer order history is available from `GET /api/me/orders`.

Service providers can choose only these niches: Barbing, Cleaning, Cooking, Hair dressing, Decorating, Grass clearing, Mechanic, Electrician, Plumber, Photographer, Makeup, Fashion designing, Manicure and pedicure, and Therapist. After registration, sellers, providers and dispatch riders complete a profile with a photo, business name, position, operating area and introduction. Sellers and providers need a complete profile before publishing. Product details show the seller's public brand profile; provider listings include their saved business details. Providers can upload portfolio photos, receive customer bookings, accept paid work and see ratings/comments. Customers can pay service bookings through the same Paystack flow. Sellers can upload products and track paid sales. Riders can claim paid product deliveries and update delivery status; the customer must confirm delivery before those earnings are withdrawable.

The listings bundled into the starter storefront are preview examples. Paystack checkout pays the Unishop merchant integration; it is not an escrow service. Transfers draw from that integration's available Paystack balance, so a dashboard balance does not guarantee funds remain available if Paystack has already settled them to the merchant's bank. Enable Paystack Transfers, ensure the integration retains enough balance, and disable transfer OTP only if automated withdrawals are intended. If OTP is enabled, transfers may require manual action in Paystack.

The current marketplace ledger is stored in a JSON file on a single persistent disk. It is suitable for a prototype, not concurrent or production-grade financial accounting. Before accepting live money, migrate balances and withdrawals to a transactional database, add reconciliation/admin operations and dispute/refund handling, and obtain legal/compliance review for the delayed-release model.

## Tests

`npm run test:payments` runs local integration smoke tests with Paystack mocked. It verifies checkout fees, held earnings, customer confirmations, bank-recipient setup, withdrawals, reversals, callback verification, webhook signatures and the safe no-key response; it does not charge a card or transfer money. For a real Paystack test transaction, configure a rotated test secret in `.env`, enable Transfers for the test integration, restart the server and use Paystack's test checkout details from the Paystack documentation.

Each role profile has its own unique username. The same email address may be used for separate customer, seller, service-provider and dispatch profiles; choose a different username for each profile. Sign-in needs only that username and password, and opens the saved role automatically. Older accounts without a username use a generated `<email-name>-<role>` username.

## Publish on Render

The included `render.yaml` creates a web service with a persistent disk for marketplace records and seller uploads. Push this project to a GitHub repository, then in Render choose **New → Blueprint** and connect that repository. Render will ask for `PAYSTACK_SECRET_KEY`; enter a newly rotated test key (or live key only after the business is approved and launch checks are complete). Never commit `.env` or paste the secret into source files. The Blueprint generates `JWT_SECRET` and assigns `PUBLIC_APP_URL` through `RENDER_EXTERNAL_URL` for payment callbacks.

After the first deploy, configure the Paystack webhook URL as `https://<your-render-service>.onrender.com/api/payments/webhook`, using the same test/live mode as the configured key. Enable Transfers and configure the intended OTP policy in Paystack. Check `/api/health` shows payments `configured`, then test a small checkout, customer confirmation, and withdrawal using test mode before sharing the site.

I cannot trigger the public deployment from the current workspace because no Git remote or hosting account is connected. Render's persistent disk requires a paid instance and is single-instance storage; for reliable production scale, replace the local JSON store and disk uploads with a managed transactional database and object storage before accepting real customer traffic.
## Notifications and automatic payouts

When a booking is requested or an order/booking is paid, the vendor or service provider gets an in-app notification (dashboard, Earnings view), an email and a phone push; the admin gets an email and a phone alert. Each channel switches on with environment variables and is skipped when unset:

- `RESEND_API_KEY`, `EMAIL_FROM`: email through Resend. `ADMIN_EMAIL`: where admin emails go.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: browser/phone push for vendors and providers. Generate keys with `npx web-push generate-vapid-keys`. Users tap "Turn on phone notifications" in their dashboard (on iPhone the site must be added to the Home Screen first).
- `ADMIN_NTFY_TOPIC` (optional `NTFY_SERVER`, `NTFY_TOKEN`): admin phone alerts through the free ntfy app. Use a long random topic name.

Paystack has no escrow product. Customer payments land in your Paystack balance and the Unishop ledger marks them held. A Paystack transfer recipient code is created when an earner verifies a bank account (Paystack needs the account number and bank, so it cannot be created at sign-in). When the customer confirms delivery or completion, each earner's net share is sent automatically to that recipient. Earners without a saved bank account, or whose transfer fails (for example Paystack balance not yet settled, or transfer OTP enabled), keep the amount in Earnings and can withdraw or retry there.

## NIN verification

NIN collection is switched off for now. Set `NIN_VERIFICATION_ENABLED=true` to turn it back on: sellers and service providers then submit their NIN from Profile (not at signup), and publishing needs it.

When on, sellers and service providers submit their NIN from Profile (not at signup). With `DOJAH_APP_ID` and `DOJAH_SECRET_KEY` set, the NIN is looked up with Dojah and the holder name is matched to the account name (verified or not verified). Without them it stays pending and an admin can approve it with `PATCH /api/admin/users/:id/nin-status`. Use `DOJAH_BASE_URL=https://sandbox.dojah.io` to test.

## Referral rewards

Every account has a link (`/?ref=CODE`, built from `PUBLIC_URL` or the request host). A friend who signs up with it gets ₦100 off their first order. When that friend's first paid order has a subtotal of ₦1,000 or more, the referrer gets ₦100 off their next order. Discounts are applied server-side at checkout, capped at half the subtotal, and paid by Unishop: seller and rider settlements are unchanged.

## Order tracking

Paid product orders show a Track goods panel in the customer workspace: order confirmed, collected from seller, on dispatch, at your doorstep. The admin moves each order forward in the admin portal (Orders, Delivery tracking); steps only move forward and the customer is notified. When it reaches the doorstep the customer taps Received, okay and can rate the product. That confirmation releases the vendor's earnings for withdrawal. Dispatch rider sign-up and sign-in are paused unless `DISPATCH_SIGNIN_ENABLED=true`.

## Editing listings

Vendors and service providers can edit their products and services from My listings: price changes, restocking (add to stock or set the total) and descriptions. Price changes apply to new orders and bookings only.

## Unishop Food

Unishop Food is a multi-vendor food marketplace inside Unishop: `/food.html` (customers), `/food-dashboard.html` (vendors) and the **Food** section of the admin console. The backend is `src/food.ts`. Run its end-to-end check with `npm run test:food`.

### What it reuses

- **Accounts.** Customers order with their existing customer account. A food vendor is a Vendors and Brands account that applies for a food store; there is no separate food sign-up.
- **Payments.** A food order is a record in the shared order ledger with `type: "food"`. It is paid through the same Paystack initialise, verify and signed-webhook path as goods, so a payment is only accepted after Paystack confirms the amount, currency and email, and a repeated webhook or page refresh never creates or pays a second order.
- **Vendor ledger and payouts.** Food earnings appear in the vendor's existing Earnings view, bank account and withdrawals.
- **Notifications.** In-app, email and push, through the existing notification channels. SMS and WhatsApp are not connected.

### Launch decisions built in (section 16 of the brief)

| Question | What is built | Where to change it |
| --- | --- | --- |
| Meals only, or groceries too? | Both, shown as separate tabs | Admin, Food, Categories (each category is "prepared meals" or "groceries") |
| Who delivers? | The vendor delivers, or the customer picks up. Unishop riders are not used for food yet | Phase 2 |
| One vendor per order? | Yes. The basket holds one vendor at a time | Phase 2 if split orders are wanted |
| Payment gateway | Paystack, as for the rest of Unishop. No cash on delivery | |
| Commission | 10% of the food subtotal by default. The vendor keeps the delivery fee | Admin, Food, Settings |
| Service charge | ₦0 by default | Admin, Food, Settings |
| Serviceable areas | A list of Uyo areas. Each vendor ticks the areas they deliver to | Admin, Food, Settings |
| Vendor verification | Admin approval of every store; ID or certificate photos are optional | |

These are defaults chosen so the feature works end to end. Confirm each with management before launch.

### Order flow

1. The customer picks items, portion size, extras and quantity, then chooses delivery (area and address) or pickup.
2. The server prices the basket from the saved menu and shows items subtotal, delivery fee, service charge, discount and total. Prices sent by the browser are ignored. An order is refused if the vendor is closed, below the vendor's minimum, an item is unavailable, or the area is outside the vendor's delivery areas (the customer is told to choose pickup).
3. The customer pays on Paystack. On return, the payment is verified with Paystack; the webhook is a second path.
4. Statuses: Order placed, Payment confirmed, Accepted by vendor, Preparing, Ready for pickup, Out for delivery, Delivered, Completed, Cancelled. Delivery orders go Ready, Out for delivery, Delivered. Pickup orders go Ready for pickup, Collected. Preparation status and delivery status are stored separately. Every change records the time and who made it (customer, vendor, admin or system).
5. The customer taps **Received** to complete the order and can leave a star rating and comment. If they do not, the order completes by itself after the configured number of hours (24 by default; 0 switches this off), or an admin can complete it.

### Settlement

Vendor share = food subtotal − commission + delivery fee. It is held until the order is completed, then sent automatically to the vendor's saved bank account, or left in Earnings to withdraw if no account is saved. The vendor's Sales tab lists gross sales, commission, delivery fee and net for every order, with its settlement status. Referral discounts are paid by Unishop and do not reduce the vendor's share.

### Cancellation and refunds

- The customer can cancel a paid order until the vendor accepts it.
- The vendor can reject a new order, or cancel one they accepted before it is ready. A reason is required and the customer sees it.
- An admin can cancel any paid order that is not yet completed.
- Every cancellation of a paid order creates a full refund that is owed. The order leaves the vendor's ledger at once. In Admin, Food, Orders the admin either sends the refund through Paystack (marked refunded when Paystack's `refund.processed` webhook arrives) or records a refund made another way. Cancellations and refunds are written to Admin activity.
- A completed order cannot be cancelled in the app; handle disputes by phone or email and refund outside the system.

### Admin instructions

Open the admin console and choose **Food**.

- **Vendors**: approve, ask for corrections, reject, suspend, reactivate, or mark as Featured. New stores stay hidden until approved.
- **Orders**: search by reference, customer, vendor or item; filter by status, payment, vendor and date; cancel, refund, or complete an order for the customer.
- **Categories**: add, edit, reorder, deactivate, and move between prepared meals and groceries.
- **Menu items**: hide a listing from customers (the vendor is told why) or show it again.
- **Settings**: commission percentage, service charge, highest delivery fee, automatic completion hours, and the list of delivery areas. Changes apply to new orders only.

### Vendor instructions

1. Create or sign in to a Vendors and Brands account, then open **Food store** in the workspace menu (or `/food-dashboard.html`).
2. Fill in the application: business details, logo and cover, opening hours, delivery areas and fee, preparation time. Wait for approval; if Unishop asks for a correction, edit and send it again.
3. **Menu**: add items with photos, price or portion sizes, extras, ingredients and allergens. Untick **Available** when something runs out.
4. **Orders**: accept or reject each new order, then move it through preparing, ready, out for delivery and delivered (or collected). Keep the page open; it checks for new orders every 20 seconds and you also get a notification.
5. **Store settings**: edit hours, delivery settings and use **Temporarily closed** to stop new orders.
6. **Sales**: today, 7-day and 30-day totals and the ledger. Add your bank account under Earnings in the main workspace.

### Not in this release (phases 2 and 3 of the brief)

Unishop rider assignment and live tracking, coupons and vendor promotions, meal combos, scheduled orders, vendor replies to reviews, favourite vendors, a one-tap reorder, SMS or WhatsApp notifications, split multi-vendor checkout, subscriptions and loyalty.
