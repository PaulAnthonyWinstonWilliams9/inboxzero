// InboxZero's payment service (a Cloudflare Worker). It never sees an email, a Gmail sign-in or a card.
// The page sends "account": a scrambled version (SHA-256) of the Gmail address the payment is for.
//   GET  /pay                the payment page (pay.html from the site), served from here so that the clean-up page can show it in a
//                            window over itself while PayPal's buttons stay walled off from the Gmail connection on that page
//   GET  /                   is it set up, pretend or real money, and the public PayPal client ID that pay.html shows its buttons with
//   POST /paid    {account}  has this account paid
//   POST /start   {account, by}  make a PayPal order, answer with PayPal's payment page. by: "card" shows the card form first.
//                 by: "buttons" is for PayPal's own buttons on pay.html: answers with the order number only.
//                 email (optional) fills in PayPal's form, so the receipt goes to the Gmail address. Passed on to PayPal, never kept here
//   POST /finish  {order}    take the payment, check it, remember the account
const ACCOUNT = /^[0-9a-f]{64}$/, ORDER = /^[A-Z0-9]{10,30}$/;

export class PaidList {
  constructor(state) { this.store = state.storage; }
  async fetch(request) {
    const { account, entry } = await request.json();
    const had = await this.store.get(account);
    // pretend payments never count once real ones are switched on, so the mode is part of the key
    if (entry && !had) await this.store.put(account, entry);
    return Response.json({ paid: !!(had || entry) });
  }
}

const list = async (env, account, entry) => {
  const key = `${env.PAYPAL_MODE}:${account}`;
  const r = await env.PAID.get(env.PAID.idFromName(key)).fetch("https://list/", { method: "POST", body: JSON.stringify({ account: key, entry }) });
  if (!r.ok) throw new Error("the paid list did not answer: " + r.status);
  return (await r.json()).paid;
};

async function paypal(env, path, { method = "POST", body, headers } = {}) {
  const base = env.PAYPAL_MODE === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
  const t = await fetch(base + "/v1/oauth2/token", { method: "POST", body: "grant_type=client_credentials",
    headers: { Authorization: "Basic " + btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_SECRET), "Content-Type": "application/x-www-form-urlencoded" } });
  if (!t.ok) throw new Error("PayPal refused the ID and Secret: " + t.status);
  const r = await fetch(base + path, { method, body: body && JSON.stringify(body),
    headers: { Authorization: "Bearer " + (await t.json()).access_token, "Content-Type": "application/json", Prefer: "return=representation", ...headers } });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}

const FIRST = { card: "GUEST_CHECKOUT", paypal: "LOGIN" }; // which page PayPal opens with
async function start(env, account, by, email) {
  if (await list(env, account)) return { paid: true };
  const unit = { custom_id: account, description: "InboxZero full clean-up, one Gmail address", amount: { currency_code: env.CURRENCY, value: env.PRICE } };
  if (by === "buttons") {
    const r = await paypal(env, "/v2/checkout/orders", { headers: { "PayPal-Request-Id": crypto.randomUUID() }, body: { intent: "CAPTURE", purchase_units: [unit], ...(email ? { payer: { email_address: email } } : {}),
      application_context: { brand_name: "InboxZero", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW" } } });
    if (!r.ok || !r.data.id) throw new Error("PayPal did not make an order: " + r.status + " " + (r.data.name || ""));
    return { paid: false, order: r.data.id };
  }
  const r = await paypal(env, "/v2/checkout/orders", { headers: { "PayPal-Request-Id": crypto.randomUUID() }, body: {
    intent: "CAPTURE",
    purchase_units: [unit],
    payment_source: { paypal: { experience_context: { brand_name: "InboxZero", user_action: "PAY_NOW", landing_page: Object.hasOwn(FIRST, by) ? FIRST[by] : "NO_PREFERENCE", shipping_preference: "NO_SHIPPING",
      return_url: env.SITE + "?pay=done", cancel_url: env.SITE + "?pay=cancelled" } } } } });
  const link = (r.data.links || []).find(l => l.rel === "payer-action" || l.rel === "approve");
  if (!r.ok || !link) throw new Error("PayPal did not make an order: " + r.status + " " + (r.data.name || ""));
  return { paid: false, go: link.href };
}

async function finish(env, order) {
  let r = await paypal(env, `/v2/checkout/orders/${order}/capture`, { headers: { "PayPal-Request-Id": "finish-" + order } });
  // Already taken, for example when the page was reloaded: read the order instead of trusting the page
  if (!r.ok && (r.data.details || []).some(d => d.issue === "ORDER_ALREADY_CAPTURED")) r = await paypal(env, `/v2/checkout/orders/${order}`, { method: "GET" });
  if (!r.ok) {
    if (r.status === 404 || r.status === 422) return { paid: false, why: "not-approved" };
    throw new Error("PayPal did not finish the order: " + r.status + " " + (r.data.name || ""));
  }
  const unit = (r.data.purchase_units || [])[0] || {}, taken = ((unit.payments || {}).captures || [])[0] || {};
  const account = taken.custom_id || unit.custom_id || "", sum = taken.amount || {};
  if (taken.status === "PENDING") return { paid: false, why: "pending" };
  if (taken.status !== "COMPLETED") return { paid: false, why: "not-completed" };
  if (sum.currency_code !== env.CURRENCY || Number(sum.value) < Number(env.PRICE) || !ACCOUNT.test(account)) throw new Error("a payment did not match what was asked: " + order);
  await list(env, account, { order, capture: taken.id, at: new Date().toISOString() });
  return { paid: true, account };
}

// pay.html from the site, with a <base> so its pictures, styles and scripts still come from the site
async function payPage(env) {
  const site = new URL(env.SITE).origin;
  const r = await fetch(env.SITE + "pay.html", { cf: { cacheTtl: 300 } });
  if (!r.ok) return new Response("The payment page couldn’t be loaded. Please try again in a moment.", { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const html = (await r.text()).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/g, "").replace("<head>", `<head><base href="${env.SITE}">`);
  const csp = [`default-src 'self'`, `script-src 'self' ${site} https://*.paypal.com https://*.paypalobjects.com`, `style-src 'unsafe-inline' ${site}`,
    `img-src data: ${site} https://*.paypal.com https://*.paypalobjects.com`, `font-src ${site}`, `connect-src 'self' https:`, `frame-src https://*.paypal.com`,
    `child-src https://*.paypal.com`, `base-uri ${site}`, `form-action 'self' https://*.paypal.com`, `frame-ancestors ${site}`].join("; ");
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp, "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" } });
}

export default {
  async fetch(request, env) {
    // OLD_SITE: the site's earlier address, still accepted while visitors move over to the new one
    const url = new URL(request.url), site = new URL(env.SITE).origin, from = request.headers.get("Origin") || "";
    const ours = [site, env.OLD_SITE && new URL(env.OLD_SITE).origin].filter(Boolean);
    const headers = { "Access-Control-Allow-Origin": ours.includes(from) ? from : site, "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST", Vary: "Origin", "Cache-Control": "no-store" };
    const say = (data, status = 200) => Response.json(data, { status, headers });
    const ready = !!(env.PAYPAL_CLIENT_ID && env.PAYPAL_SECRET);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method === "GET" && url.pathname === "/pay") return payPage(env);
    if (request.method === "GET" && url.pathname === "/") return say({ service: "InboxZero payments", ready, money: env.PAYPAL_MODE === "live" ? "real" : "pretend", price: env.PRICE, currency: env.CURRENCY, clientId: env.PAYPAL_CLIENT_ID || "" });
    if (request.method !== "POST") return say({ error: "not-found" }, 404);
    // the site itself, or the payment page served from here
    if (!ours.includes(from) && from !== url.origin) return say({ error: "wrong-site" }, 403);
    const body = await request.json().catch(() => null) || {};
    try {
      if (url.pathname === "/paid" || url.pathname === "/start") {
        if (!ACCOUNT.test(body.account)) return say({ error: "bad-request" }, 400);
        if (url.pathname === "/paid") return say({ paid: await list(env, body.account) });
        if (!ready) return say({ error: "not-ready" }, 503);
        const email = typeof body.email === "string" && body.email.length <= 254 && /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s.]{2,}$/.test(body.email) ? body.email : "";
        return say(await start(env, body.account, body.by, email));
      }
      if (url.pathname === "/finish") {
        if (!ORDER.test(body.order)) return say({ error: "bad-request" }, 400);
        if (!ready) return say({ error: "not-ready" }, 503);
        return say(await finish(env, body.order));
      }
      return say({ error: "not-found" }, 404);
    } catch (e) {
      console.error(e.message);
      return say({ error: "try-again" }, 502);
    }
  }
};
