// Tests del Worker audit.ranuk.dev. Correr: node --test worker-ranuk-audit/
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "./worker.js";

const WHSEC = "whsec_test_secret";
const ENV = {
  STRIPE_SECRET_KEY: "rk_test_x",
  STRIPE_WEBHOOK_SECRET: WHSEC,
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "sec",
  GOOGLE_REFRESH_TOKEN: "ref",
  SELLER_EMAIL: "emilio@ranuk.dev",
  SITE_URL: "https://audit.ranuk.dev",
};

const SITE_HTML = `<!doctype html><html><head><title>Shop</title></head><body>
<img src="a.jpg"><img src="b.jpg"><img src="c.jpg"><input type="text" name="q"><a href="#"></a><button></button></body></html>`;

let calls;
let stripeState;

function installMocks() {
  calls = [];
  stripeState = { session: null, sub: null };
  const store = new Map();
  globalThis.caches = {
    default: {
      match: async (req) => store.get(req.url)?.clone(),
      put: async (req, res) => { store.set(req.url, res); },
    },
  };
  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === "string" ? input : input.url;
    const body = init.body ? String(init.body) : "";
    calls.push({ url: u, method: init.method || "GET", body });
    if (u.startsWith("https://api.stripe.com/v1/checkout/sessions") && (init.method || "GET") === "POST") {
      return Response.json({ id: "cs_test_new", url: "https://checkout.stripe.com/c/pay/cs_test_new" });
    }
    if (u.startsWith("https://api.stripe.com/v1/checkout/sessions/")) return Response.json(stripeState.session);
    if (u.startsWith("https://api.stripe.com/v1/subscriptions/")) {
      if (stripeState.subDenied) return Response.json({ error: { message: "Permission denied" } }, { status: 403 });
      if ((init.method || "GET") === "POST") return Response.json({ ...stripeState.sub, updated: true });
      return Response.json(stripeState.sub);
    }
    if (u.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "tok" });
    if (u.startsWith("https://gmail.googleapis.com/")) return Response.json({ id: "msg1" });
    return new Response(SITE_HTML, { headers: { "Content-Type": "text/html" } });
  };
}

function ctx() {
  const pending = [];
  return { waitUntil: (p) => pending.push(p), pending };
}

async function call(path, init = {}) {
  const c = ctx();
  const res = await worker.fetch(new Request(`https://audit.ranuk.dev${path}`, init), ENV, c);
  await Promise.all(c.pending);
  return res;
}

function stripeCalls(method = "POST") {
  return calls.filter((c) => c.url.startsWith("https://api.stripe.com/v1/checkout/sessions") && c.method === method);
}

function gmailSends() {
  return calls.filter((c) => c.url.includes("gmail.googleapis.com") && c.url.endsWith("/send"));
}

function signed(event) {
  const payload = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", WHSEC).update(`${t}.${payload}`).digest("hex");
  return { method: "POST", body: payload, headers: { "Stripe-Signature": `t=${t},v1=${sig}` } };
}

function form(fields) {
  return { method: "POST", body: new URLSearchParams(fields), headers: { "Content-Type": "application/x-www-form-urlencoded" } };
}

test.beforeEach(installMocks);

test("GET /checkout (link de email/escáner) NO crea sesión de Stripe y muestra botón POST", async () => {
  const res = await call("/checkout?domain=tienda.es&tier=report9&lang=es&currency=eur&email=a%40tienda.es");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<form method="POST" action="\/checkout">/);
  assert.match(html, /value="tienda\.es"/);
  assert.match(html, /noindex/);
  assert.equal(stripeCalls().length, 0);
});

test("POST /checkout crea sesión con caducidad 2h, origen y factura", async () => {
  const before = Math.floor(Date.now() / 1000);
  const res = await call("/checkout", form({ domain: "https://www.Tienda.es/x", tier: "report9", lang: "es", currency: "eur", src: "portal", email: "a@tienda.es" }));
  assert.equal(res.status, 303);
  assert.match(res.headers.get("Location"), /^https:\/\/checkout\.stripe\.com\//);
  const [c] = stripeCalls();
  const p = new URLSearchParams(c.body);
  assert.equal(p.get("client_reference_id"), "tienda.es");
  assert.equal(p.get("metadata[src]"), "portal");
  assert.equal(p.get("invoice_creation[enabled]"), "true");
  assert.equal(p.get("customer_email"), "a@tienda.es");
  const exp = Number(p.get("expires_at"));
  assert.ok(exp >= before + 7200 && exp <= before + 7205, `expires_at=${exp}`);
});

test("POST /checkout de agencia es suscripción y sin invoice_creation", async () => {
  await call("/checkout", form({ domain: "agencia.it", tier: "agency29", lang: "it", currency: "eur", src: "portal" }));
  const p = new URLSearchParams(stripeCalls()[0].body);
  assert.equal(p.get("mode"), "subscription");
  assert.equal(p.get("invoice_creation[enabled]"), null);
  assert.equal(p.get("line_items[0][price_data][recurring][interval]"), "month");
});

test("POST /checkout con dominio inválido no crea sesión", async () => {
  for (const d of ["", "sitio", "tu-dominio", "a..b", "-x.com"]) {
    const res = await call("/checkout", form({ domain: d, tier: "report9" }));
    assert.equal(res.status, 400, d);
  }
  assert.equal(stripeCalls().length, 0);
});

test("Portada sin dominio: ningún CTA de pago, solo lleva al buscador", async () => {
  const html = await (await call("/?lang=es")).text();
  assert.doesNotMatch(html, /href="\/checkout/);
  assert.doesNotMatch(html, /tu-dominio\.com&/);
  assert.match(html, /href="#domain-input"/);
});

test("Portal con dominio: CTAs son formularios POST, nunca enlaces GET", async () => {
  const html = await (await call("/?domain=tienda.es&lang=en&currency=usd")).text();
  assert.equal((html.match(/<form method="POST" action="\/checkout"/g) || []).length, 3);
  assert.doesNotMatch(html, /href="\/checkout/);
  assert.doesNotMatch(html, /pago único/, "sin español colado en la versión en inglés");
  assert.equal(stripeCalls().length, 0);
});

test("robots.txt bloquea checkout/success/agency", async () => {
  const txt = await (await call("/robots.txt")).text();
  for (const p of ["/checkout", "/success", "/agency"]) assert.ok(txt.includes(`Disallow: ${p}`), p);
});

test("Webhook: sesión pagada de FlightAlert NO dispara entrega de audit", async () => {
  const res = await call("/api/webhook", signed({
    type: "checkout.session.completed",
    data: { object: { id: "cs_live_fa", status: "complete", payment_status: "paid", client_reference_id: "abc123", metadata: { plan: "vip14d" }, customer_details: { email: "viajero@x.com" } } },
  }));
  assert.deepEqual(await res.json(), { received: true, fulfil: false });
  assert.equal(gmailSends().length, 0);
});

test("Webhook: sesión de audit sin pagar (pago asíncrono pendiente) no entrega", async () => {
  const res = await call("/api/webhook", signed({
    type: "checkout.session.completed",
    data: { object: { id: "cs_live_u", status: "complete", payment_status: "unpaid", client_reference_id: "tienda.es", metadata: { tier: "report9", product: "wcag-pdf-9" }, customer_details: { email: "a@tienda.es" } } },
  }));
  assert.equal((await res.json()).fulfil, false);
  assert.equal(gmailSends().length, 0);
});

test("Webhook: report9 pagado → email al comprador + aviso a Emilio, y no se duplica en reintentos", async () => {
  const ev = {
    type: "checkout.session.completed",
    data: { object: { id: "cs_live_ok", status: "complete", payment_status: "paid", amount_total: 900, currency: "eur", client_reference_id: "tienda.es", metadata: { tier: "report9", product: "wcag-pdf-9", lang: "es" }, customer_details: { email: "a@tienda.es" } } },
  };
  const res = await call("/api/webhook", signed(ev));
  assert.equal((await res.json()).fulfil, true);
  const sends = gmailSends();
  assert.equal(sends.length, 2);
  const raws = sends.map((s) => Buffer.from(JSON.parse(s.body).raw, "base64url").toString("utf8"));
  assert.ok(raws.some((r) => r.includes("To: <a@tienda.es>") && r.includes("/success?session_id=cs_live_ok")));
  assert.ok(raws.some((r) => r.includes("To: <emilio@ranuk.dev>")));
  await call("/api/webhook", signed(ev));
  assert.equal(gmailSends().length, 2, "reintento de Stripe no reenvía");
});

test("Webhook: firma inválida → 400", async () => {
  const res = await call("/api/webhook", { method: "POST", body: "{}", headers: { "Stripe-Signature": "t=1,v1=00" } });
  assert.equal(res.status, 400);
});

test("/success: complete pero unpaid no desbloquea", async () => {
  stripeState.session = { id: "cs_live_x", status: "complete", payment_status: "unpaid", mode: "payment", client_reference_id: "tienda.es", metadata: {} };
  const res = await call("/success?session_id=cs_live_x");
  assert.equal(res.status, 302);
});

test("/success de suscripción muestra la consola de agencia", async () => {
  stripeState.session = { id: "cs_live_ag", status: "complete", payment_status: "paid", mode: "subscription", subscription: "sub_1", client_reference_id: "agencia.it", metadata: { lang: "it" } };
  stripeState.sub = { id: "sub_1", status: "active", metadata: {} };
  const html = await (await call("/success?session_id=cs_live_ag")).text();
  assert.match(html, /Console agenzia/);
  assert.match(html, /action="\/agency"/);
});

test("/agency descuenta cupo en Stripe y entrega reporte marca blanca", async () => {
  stripeState.session = { id: "cs_live_ag", status: "complete", payment_status: "paid", mode: "subscription", subscription: "sub_1", metadata: { lang: "es" } };
  stripeState.sub = { id: "sub_1", status: "active", metadata: {} };
  const res = await call("/agency", form({ session_id: "cs_live_ag", domain: "cliente.es", agency: "Agencia Sol" }));
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Agencia Sol/);
  const upd = calls.find((c) => c.url.includes("/subscriptions/sub_1") && c.method === "POST");
  const month = new Date().toISOString().slice(0, 7).replace("-", "");
  assert.equal(new URLSearchParams(upd.body).get(`metadata[rk_used_${month}]`), "1");
});

test("/agency con cupo agotado o suscripción cancelada no entrega", async () => {
  const month = new Date().toISOString().slice(0, 7).replace("-", "");
  stripeState.session = { id: "cs_live_ag", status: "complete", payment_status: "paid", mode: "subscription", subscription: "sub_1", metadata: {} };
  stripeState.sub = { id: "sub_1", status: "active", metadata: { [`rk_used_${month}`]: "20" } };
  assert.equal((await call("/agency", form({ session_id: "cs_live_ag", domain: "cliente.es" }))).status, 429);
  stripeState.sub = { id: "sub_1", status: "canceled", metadata: {} };
  const html = await (await call("/agency", form({ session_id: "cs_live_ag", domain: "cliente.es" }))).text();
  assert.doesNotMatch(html, /Auditoría/);
  assert.equal(calls.filter((c) => c.url.includes("/subscriptions/sub_1") && c.method === "POST").length, 0);
});

test("/agency con session_id basura → 404", async () => {
  assert.equal((await call("/agency?session_id=../../x")).status, 404);
});

test("/agency sin permiso subscription_read: acceso 35 días desde el pago, sin escribir cupo", async () => {
  const now = Math.floor(Date.now() / 1000);
  stripeState.subDenied = true;
  stripeState.session = { id: "cs_live_ag", created: now - 3 * 86400, status: "complete", payment_status: "paid", mode: "subscription", subscription: "sub_1", metadata: {} };
  const res = await call("/agency", form({ session_id: "cs_live_ag", domain: "cliente.es", agency: "Agencia Sol" }));
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Agencia Sol/);
  assert.equal(calls.filter((c) => c.url.includes("/subscriptions/") && c.method === "POST").length, 0);
  stripeState.session.created = now - 40 * 86400;
  const html = await (await call("/agency", form({ session_id: "cs_live_ag", domain: "cliente.es" }))).text();
  assert.match(html, /no está activa/);
});

test("SEO: portada con canonical, hreflang es/en/it, description y JSON-LD con la oferta real", async () => {
  const html = await (await call("/?lang=en")).text();
  assert.match(html, /<link rel="canonical" href="https:\/\/audit\.ranuk\.dev\/\?lang=en">/);
  for (const l of ["es", "en", "it", "x-default"]) assert.match(html, new RegExp(`hreflang="${l}"`));
  assert.match(html, /<meta name="description" content="Scan any domain/);
  const ld = JSON.parse(html.match(/application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.equal(ld["@type"], "WebApplication");
  assert.equal(ld.offers[0].price, "9.00");
});

test("SEO: resultado de escaneo de un dominio ajeno no se indexa", async () => {
  const html = await (await call("/?domain=example.com")).text();
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.doesNotMatch(html, /rel="canonical"/);
});

test("SEO: sitemap.xml lista las 3 portadas y la muestra, y robots lo declara", async () => {
  const xml = await (await call("/sitemap.xml")).text();
  assert.match(xml, /<loc>https:\/\/audit\.ranuk\.dev\/<\/loc>/);
  assert.match(xml, /\/\?lang=it<\/loc>/);
  assert.match(xml, /\/sample<\/loc>/);
  assert.match(await (await call("/robots.txt")).text(), /Sitemap: https:\/\/audit\.ranuk\.dev\/sitemap\.xml/);
});
