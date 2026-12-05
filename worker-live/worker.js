// © 2026 Ranuk IT Solutions — audit.ranuk.dev (v3 Interactive Live Scanner + Multi-Tier Stripe Engine)
// Routes:
//   GET  /                 -> Interactive Live WCAG 2.1 AA / EAA Scanner (free preview of first 2 real barriers + $9 / $29/mo / $199 paywall)
//   GET  /sample           -> Full unlocked sample report (zero-friction trust proof)
//   GET  /checkout         -> Order confirmation page (never creates a Stripe session: mail scanners/crawlers GET links)
//   POST /checkout         -> Stripe Checkout Session creator (tier=report9 | agency29 | fix199), expires in 2h
//   GET  /success          -> Verified post-payment report (payment) or agency console (subscription)
//   GET/POST /agency       -> White-label agency console, 20 reports/month quota in subscription metadata
//   POST /api/webhook      -> Stripe HMAC webhook, filtered to audit products, Gmail delivery + seller notice
//   GET  /legal | /terms   -> Trilingual SLA, EU VAT/US IRS invoicing & 100% refund warranty
//   GET/POST /mcp          -> Model Context Protocol + x402 endpoint
//   GET  /enterprise       -> Enterprise Ranukita OS & Managed MCP portal

const STRIPE_API = "https://api.stripe.com/v1";
const WEBHOOK_TOLERANCE_SECONDS = 300;
const encoder = new TextEncoder();

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function normLang(rawLang, acceptLang = "") {
  const s = String(rawLang || acceptLang || "es").toLowerCase();
  if (s.startsWith("it") || s.includes("it-it")) return "it";
  if (s.startsWith("en") || s.includes("en-us") || s.includes("en-gb")) return "en";
  return "es";
}

function defaultCurrency(rawCur, rawLang) {
  if (rawCur) {
    return String(rawCur).toLowerCase() === "eur" ? "eur" : "usd";
  }
  const l = String(rawLang || "").toLowerCase();
  if (l === "it" || l === "es-es" || l === "es") return "eur";
  return "usd";
}

function encodeForm(obj, prefix = "", out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const field = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        if (item !== null && typeof item === "object") encodeForm(item, `${field}[${i}]`, out);
        else out.append(`${field}[${i}]`, String(item));
      });
    } else if (typeof value === "object") {
      encodeForm(value, field, out);
    } else {
      out.append(field, String(value));
    }
  }
  return out;
}

async function stripeCall(env, path, { method = "POST", body, idempotencyKey } = {}) {
  const headers = {
    Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const response = await fetch(`${STRIPE_API}${path}`, {
    method,
    headers,
    body: body ? encodeForm(body).toString() : undefined,
  });
  const payload = await response.json();
  if (!response.ok) {
    const message = payload?.error?.message || `Stripe returned ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return payload;
}

const TIERS = {
  report9: {
    mode: "payment",
    usd: 900,
    eur: 900,
    planSlug: "wcag-pdf-9",
    name: {
      es: "Reporte Completo EAA / WCAG 2.1 AA + Código de Corrección",
      en: "Full WCAG 2.1 AA / ADA Audit PDF + Developer Fix Snippets",
      it: "Report Completo EAA / WCAG 2.1 AA + Codice di Correzione",
    },
    desc: {
      es: (d) => `Desbloqueo instantáneo del dossier técnico completo, snippets HTML/CSS y certificado imprimible para ${d}`,
      en: (d) => `Instant unlock of full technical audit dossier, copy-paste HTML/CSS fixes, and printable report for ${d}`,
      it: (d) => `Sblocco immediato del dossier tecnico completo, snippet HTML/CSS e report stampabile per ${d}`,
    },
  },
  agency29: {
    mode: "subscription",
    usd: 2900,
    eur: 2900,
    planSlug: "wcag-agency-29-mo",
    name: {
      es: "Plan Agencia Marca Blanca — Auditorías EAA / WCAG (20/mes)",
      en: "Agency White-Label Plan — WCAG & EAA Scanner (20 Audits/mo)",
      it: "Piano Agenzia White-Label — Audit EAA / WCAG (20/mese)",
    },
    desc: {
      es: (d) => `Hasta 20 reportes PDF/mes con marca blanca de tu agencia + desbloqueo inmediato de ${d}`,
      en: (d) => `Up to 20 white-label client PDF audits/month with your agency name + instant unlock of ${d}`,
      it: (d) => `Fino a 20 report PDF/mese white-label per i tuoi clienti + sblocco immediato di ${d}`,
    },
  },
  fix199: {
    mode: "payment",
    usd: 19900,
    eur: 19000,
    planSlug: "wcag-turnkey-199",
    name: {
      es: "Remediación Llave en Mano WCAG 2.1 AA + Optimización Móvil (48h)",
      en: "Turnkey WCAG 2.1 AA & Mobile Remediation in 48h (PR / Patch)",
      it: "Remediazione Chiavi in Mano EAA / WCAG 2.1 AA in 48h",
    },
    desc: {
      es: (d) => `Implementación completa por ingenieros de Ranuk IT Solutions en ${d} (WordPress, Shopify o código a medida) + Reporte Certificado`,
      en: (d) => `Full implementation by Ranuk IT Solutions engineers on ${d} (GitHub PR, WordPress, or Shopify) + Certified Re-Audit`,
      it: (d) => `Implementazione completa da parte degli ingegneri Ranuk IT Solutions su ${d} + Ri-certificazione ufficiale`,
    },
  },
};

// Checkout abierto 2 h: si no se paga, Stripe emite checkout.session.expired y
// rk_stripe_recovery.py (Mac) manda 1 solo recordatorio respetando suppression/bajas.
const CHECKOUT_TTL_SECONDS = 2 * 60 * 60;
const AGENCY_MONTHLY_QUOTA = 20;
const CHECKOUT_SOURCES = new Set(["portal", "home", "email", "interstitial", "report", "mcp", "agency"]);

function isValidDomain(d) {
  const s = String(d || "");
  if (s.length < 4 || s.length > 253) return false;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) return false;
  const tld = s.split(".").pop();
  return /^[a-z]{2,24}$/.test(tld) && !s.split(".").some((p) => !p || p.startsWith("-") || p.endsWith("-"));
}

function isValidEmail(e) {
  return /^[^\s@<>"',;]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(e || "")) && String(e).length <= 254;
}

async function createCheckoutSession(env, { domain, email, lang = "es", currency = "usd", tier = "report9", agency = "", src = "", successUrl, cancelUrl, nowSeconds }) {
  const l = normLang(lang);
  const isEur = currency.toLowerCase() === "eur";
  if (!TIERS[tier]) throw new Error(`unknown tier: ${tier}`);
  if (!isValidDomain(domain)) throw new Error(`invalid domain: ${domain}`);
  const cfg = TIERS[tier];
  const amount = isEur ? cfg.eur : cfg.usd;

  const priceData = {
    currency: isEur ? "eur" : "usd",
    unit_amount: amount,
    product_data: {
      name: cfg.name[l] || cfg.name.es,
      description: (cfg.desc[l] || cfg.desc.es)(domain),
    },
  };
  if (cfg.mode === "subscription") {
    priceData.recurring = { interval: "month" };
  }

  const metadata = {
    domain: domain.slice(0, 120),
    product: cfg.planSlug,
    tier,
    lang: l,
    empleado: "auditor_ada",
    src: CHECKOUT_SOURCES.has(src) ? src : "unknown",
  };
  if (agency) metadata.agency = agency.slice(0, 80);

  const now = Number.isFinite(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);
  const body = {
    mode: cfg.mode,
    client_reference_id: domain.slice(0, 100),
    success_url: successUrl,
    cancel_url: cancelUrl,
    allow_promotion_codes: "true",
    line_items: [{ quantity: 1, price_data: priceData }],
    metadata,
    expires_at: now + CHECKOUT_TTL_SECONDS,
  };

  if (cfg.mode === "payment") {
    body.payment_intent_data = {
      description: `Ranuk IT Solutions — ${cfg.planSlug} (${domain})`,
      metadata,
    };
    // La página promete "factura fiscal automática vía Stripe".
    body.invoice_creation = { enabled: "true", invoice_data: { metadata } };
  } else {
    body.subscription_data = { metadata };
  }

  if (isValidEmail(email)) {
    body.customer_email = email;
  }

  return stripeCall(env, "/checkout/sessions", { body });
}

function retrieveCheckoutSession(env, sessionId) {
  return stripeCall(env, `/checkout/sessions/${encodeURIComponent(sessionId)}`, { method: "GET" });
}

function isSessionPaid(session) {
  if (!session) return false;
  return session.status === "complete" && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
}

const AUDIT_PLAN_SLUGS = new Set(Object.values(TIERS).map((c) => c.planSlug));

// El endpoint recibe TODOS los eventos de la cuenta (FlightAlert, reveal, nameday...).
// Solo cumplimos sesiones de audit.ranuk.dev ya pagadas.
function fulfillmentJob(event) {
  if (!event || !event.data || !event.data.object) return null;
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return null;
  const s = event.data.object;
  const md = s.metadata || {};
  if (!AUDIT_PLAN_SLUGS.has(md.product) && !TIERS[md.tier]) return null;
  if (!isSessionPaid(s)) return null;
  const domain = sanitizeDomain(s.client_reference_id || md.domain || "");
  if (!isValidDomain(domain)) return null;
  return {
    sessionId: s.id,
    tier: TIERS[md.tier] ? md.tier : "report9",
    domain,
    lang: normLang(md.lang || "es"),
    agency: md.agency || "",
    email: (s.customer_details && s.customer_details.email) || s.customer_email || "",
    amount: s.amount_total,
    currency: s.currency,
    livemode: Boolean(s.livemode),
  };
}

async function runFulfillment(env, job, origin) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const doneKey = new Request(`${origin}/__fulfilled/${encodeURIComponent(job.sessionId)}`);
  if (cache && (await cache.match(doneKey))) return { skipped: "duplicate" };
  const base = env.SITE_URL || origin;
  const accessUrl = job.tier === "agency29" ? `${base}/agency?session_id=${job.sessionId}` : `${base}/success?session_id=${job.sessionId}`;
  const errors = [];
  try {
    if (isValidEmail(job.email)) {
      if (job.tier === "report9") {
        const auditData = await runWebAudit(job.domain, job.lang);
        const reportHtml = renderReportHtml(auditData, { forEmail: true, agencyName: job.agency })
          + `<p style="font-family:sans-serif;font-size:13px;color:#475569;text-align:center;">Acceso permanente al reporte: <a href="${accessUrl}">${accessUrl}</a></p>`;
        await sendAuditEmail(env, { toEmail: job.email, domain: job.domain, reportHtml });
      } else {
        const t = I18N[job.lang];
        const intro = job.tier === "agency29" ? t.agencyTitle : (TIERS.fix199.name[job.lang] || TIERS.fix199.name.es);
        const next = job.tier === "agency29"
          ? `<p><a href="${accessUrl}" style="font-weight:700;">${accessUrl}</a></p><p>${t.agencyLinkNote}</p>`
          : `<p>Emilio Ranucoli te escribe en menos de 24 h para coordinar el acceso a ${escapeHtml(job.domain)}. Reporte de partida: <a href="${base}/?domain=${encodeURIComponent(job.domain)}">${base}/?domain=${escapeHtml(job.domain)}</a></p>`;
        await sendAuditEmail(env, {
          toEmail: job.email,
          domain: job.domain,
          subjectOverride: `Ranuk IT Solutions — ${intro} (${job.domain})`,
          reportHtml: `<div style="font-family:sans-serif;font-size:15px;line-height:1.6;color:#0f172a;max-width:560px;"><h2>${escapeHtml(intro)}</h2>${next}<p>— Emilio Ranucoli · Ranuk IT Solutions · emilio@ranuk.dev</p></div>`,
        });
      }
    } else {
      errors.push("comprador sin email válido");
    }
  } catch (err) {
    errors.push(String(err && err.message ? err.message : err));
  }
  try {
    await sendAuditEmail(env, {
      toEmail: env.SELLER_EMAIL || "emilio@ranuk.dev",
      domain: job.domain,
      subjectOverride: `${errors.length ? "⚠️ [VENTA SIN ENTREGAR]" : "💰 [VENTA]"} ${job.tier} ${job.domain} ${(job.amount / 100).toFixed(2)} ${String(job.currency || "").toUpperCase()}`,
      reportHtml: `<ul><li><b>Plan:</b> ${escapeHtml(job.tier)}</li><li><b>Dominio:</b> ${escapeHtml(job.domain)}</li><li><b>Cliente:</b> ${escapeHtml(job.email || "")}</li><li><b>Session:</b> ${escapeHtml(job.sessionId)}</li><li><b>Acceso:</b> ${escapeHtml(accessUrl)}</li>${errors.length ? `<li><b>Error de entrega:</b> ${escapeHtml(errors.join(" · "))}</li>` : ""}</ul>`,
    });
  } catch (err) {
    console.error("seller notify failed", err);
  }
  if (cache && !errors.length) {
    await cache.put(doneKey, new Response("1", { headers: { "Cache-Control": "public, max-age=604800" } }));
  }
  return { delivered: !errors.length, errors };
}

function hexToBytes(hex) {
  if (hex.length % 2 !== 0) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    bytes[i] = byte;
  }
  return bytes;
}

function timingSafeEqual(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function verifyWebhookSignature(header, payload, secret) {
  if (!header || !secret) return false;
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=").map((s) => s.trim());
    if (k === "t") timestamp = Number.parseInt(v, 10);
    else if (k === "v1") signatures.push(v);
  }
  if (!timestamp || Number.isNaN(timestamp) || signatures.length === 0) return false;
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const signedPayload = `${timestamp}.${payload}`;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(signedPayload));
  const expectedBytes = new Uint8Array(signatureBuffer);
  for (const sig of signatures) {
    const candidateBytes = hexToBytes(sig);
    if (candidateBytes && timingSafeEqual(candidateBytes, expectedBytes)) return true;
  }
  return false;
}

function sanitizeDomain(raw) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/[/?#].*$/, "")
    .replace(/[^a-zA-Z0-9.-]/g, "")
    .toLowerCase();
}

async function runWebAudit(domain, lang = "es") {
  const l = normLang(lang);
  const cleanDomain = sanitizeDomain(domain);
  const targetUrl = `https://${cleanDomain}`;
  let html = "";
  let fetchError = null;

  try {
    const res = await fetch(targetUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 RanukAudit/3.0",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(10000),
    });
    html = await res.text();
  } catch (err) {
    try {
      const resWww = await fetch(`https://www.${cleanDomain}`, {
        headers: { "User-Agent": "Mozilla/5.0 Chrome/126.0 RanukAudit/3.0" },
        redirect: "follow",
        signal: AbortSignal.timeout(8000),
      });
      html = await resWww.text();
    } catch (err2) {
      fetchError = err.message || "Timeout / SSL error";
    }
  }

  const findings = [];
  const passes = [];
  let score = 100;

  if (fetchError || !html) {
    findings.push({
      criterion: "WCAG 2.1 / TLS — Disponibilidad HTTPS",
      severity: "Critical",
      issue: l === "en" ? `Could not fetch ${targetUrl} (${fetchError || "empty response"})` : l === "it" ? `Impossibile raggiungere ${targetUrl} (${fetchError || "risposta vuota"})` : `No se pudo leer ${targetUrl} (${fetchError || "respuesta vacía"})`,
      impact: l === "en" ? "Automated crawlers, assistive tools, or users face SSL/WAF blocks." : l === "it" ? "I lettori o crawler non riescono a stabilire una connessione HTTPS valida." : "Lectores asistivos o clientes enfrentan bloqueo TLS/WAF o redirección rota.",
      remediation: l === "en" ? "Verify HTTPS certificate chain, apex domain redirect, and bot firewall rules." : l === "it" ? "Verificare il certificato SSL/TLS e il redirect del dominio principale." : "Verificar certificado SSL/TLS en el dominio raíz y redirección HTTPS limpia.",
      effort: "30 min",
    });
    return { domain: cleanDomain, url: targetUrl, score: 45, htmlKb: 0, scriptCount: 0, findings, passes, total_checks: 1, timestamp: new Date().toISOString() };
  }

  const htmlKb = Math.round((html.length / 1024) * 10) / 10;
  const scriptCount = (html.match(/<script\b/gi) || []).length;

  // 1. <html lang> (WCAG 3.1.1)
  const langMatch = html.match(/<html[^>]*\blang=["']([^"']+)["']/i);
  if (!langMatch || !langMatch[1].trim()) {
    findings.push({
      criterion: "WCAG 3.1.1 · EN 301 549 (Nivel A)",
      severity: "High",
      issue: l === "en" ? 'Missing mandatory "lang" attribute on root <html> element.' : l === "it" ? 'Attributo obbligatorio "lang" assente nel tag radice <html>.' : 'El elemento raíz <html> no declara el atributo obligatorio "lang".',
      impact: l === "en" ? "Screen readers mispronounce the entire page using the wrong phonetic engine." : l === "it" ? "Gli screen reader pronunciano il testo con fonetica errata." : "Los lectores de pantalla pronuncian todo el sitio con fonética incorrecta.",
      code_before: "<html>",
      code_after: `<html lang="${l}">`,
      remediation: l === "en" ? "Declare the primary ISO language code on <html>." : l === "it" ? "Aggiungere il codice lingua ISO nel tag <html>." : "Declarar el código ISO de idioma en la etiqueta <html>.",
      effort: "5 min",
    });
    score -= 11;
  } else {
    passes.push({ check: `WCAG 3.1.1 — <html lang="${escapeHtml(langMatch[1].trim().slice(0, 10))}">`, criterion: "WCAG 3.1.1" });
  }

  // 2. Images missing alt (WCAG 1.1.1)
  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  let missingAlt = 0;
  let sampleImg = "";
  for (const img of imgTags) {
    if (/aria-hidden=["']true["']|role=["'](presentation|none)["']/i.test(img)) continue;
    if (!/\balt\s*=/i.test(img)) {
      missingAlt++;
      if (!sampleImg) sampleImg = img;
    }
  }
  if (missingAlt > 0) {
    findings.push({
      criterion: "WCAG 1.1.1 · ADA / EAA (Nivel A)",
      severity: missingAlt >= 5 ? "Critical" : "High",
      issue: l === "en" ? `${missingAlt} image(s) missing alternative text (alt attribute) out of ${imgTags.length} scanned.` : l === "it" ? `${missingAlt} immagini prive di attributo "alt" su ${imgTags.length} analizzate.` : `${missingAlt} imagen(es) sin atributo "alt" sobre ${imgTags.length} analizadas en portada.`,
      impact: l === "en" ? "Number #1 trigger in ADA Title III & EAA automated demand letters; blind users hear raw file paths." : l === "it" ? "Prima causa di non conformità EAA/AgID; gli utenti non vedenti sentono il nome grezzo del file." : "Principal causal de reclamos EAA y demandas ADA; los lectores anuncian rutas crudas de archivo.",
      code_before: sampleImg.slice(0, 110),
      code_after: sampleImg.replace(/<img\b/i, '<img alt="Descripción clara del producto o acción"').slice(0, 140),
      remediation: l === "en" ? 'Add descriptive alt text to informative images and alt="" to decorative ones.' : l === "it" ? 'Inserire testo descrittivo alt="..." o alt="" per immagini decorative.' : 'Añadir alt="..." descriptivo en imágenes informativas o alt="" si son decorativas.',
      effort: `${Math.min(missingAlt * 4, 45)} min`,
    });
    score -= Math.min(missingAlt * 3 + 4, 18);
  } else if (imgTags.length > 0) {
    passes.push({ check: `WCAG 1.1.1 — ${imgTags.length}/${imgTags.length} img tags include alt`, criterion: "WCAG 1.1.1" });
  }

  // 3. Form inputs without labels (WCAG 3.3.2 / 1.3.1)
  const inputs = html.match(/<(?:input|select|textarea)\b[^>]*>/gi) || [];
  let unlabelledInputs = 0;
  let sampleInput = "";
  for (const inp of inputs) {
    if (/type=["'](hidden|submit|button|reset|image)["']/i.test(inp)) continue;
    const hasAria = /aria-label\s*=|aria-labelledby\s*=/i.test(inp);
    const hasId = inp.match(/\bid=["']([^"']+)["']/i);
    const escapedId = hasId ? hasId[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
    const hasMatchingLabel = escapedId && new RegExp(`<label[^>]*\\bfor=["']${escapedId}["']`, "i").test(html);
    if (!hasAria && !hasMatchingLabel) {
      unlabelledInputs++;
      if (!sampleInput) sampleInput = inp;
    }
  }
  if (unlabelledInputs > 0) {
    findings.push({
      criterion: "WCAG 3.3.2 · Formularios Accesibles (Nivel A)",
      severity: "High",
      issue: l === "en" ? `${unlabelledInputs} form control(s) lack programmatic <label for> or aria-label.` : l === "it" ? `${unlabelledInputs} campi modulo privi di <label for="..."> o aria-label.` : `${unlabelledInputs} campo(s) de formulario sin etiqueta <label for="..."> ni aria-label.`,
      impact: l === "en" ? "Blocks checkout, lead capture, and contact forms for keyboard and screen-reader users." : l === "it" ? "Blocca l'invio di moduli di contatto o checkout per chi usa tecnologie assistive." : "Impide completar formularios de contacto, reserva o checkout con lector de pantalla.",
      code_before: (sampleInput || '<input type="email" name="email" placeholder="Email">').slice(0, 110),
      code_after: '<label for="field_email">Email</label>\n' + (sampleInput || '<input type="email" id="field_email" name="email">').slice(0, 110),
      remediation: l === "en" ? "Bind every input id to an explicit <label for> or add aria-label." : l === "it" ? "Associare ogni campo a una <label for> esplicita o aria-label." : "Vincular cada input mediante id + <label for> explícito o aria-label.",
      effort: "20 min",
    });
    score -= Math.min(unlabelledInputs * 5, 15);
  } else if (inputs.length > 0) {
    passes.push({ check: "WCAG 3.3.2 — Controles de formulario etiquetados", criterion: "WCAG 3.3.2" });
  }

  // 4. Empty interactive links/buttons (WCAG 4.1.2 / 2.4.4)
  const emptyLinkTags = html.match(/<a\b(?![^>]*aria-label=)[^>]*>\s*(?:<(?:i|svg|span|img)\b(?![^>]*alt=["'][^"']+["'])[^>]*>\s*(?:<\/(?:i|svg|span)>)?\s*)*<\/a>/gi) || [];
  const emptyButtonTags = html.match(/<button\b(?![^>]*aria-label=)[^>]*>\s*(?:<(?:i|svg|span)\b[^>]*>\s*(?:<\/(?:i|svg|span)>)?\s*)*<\/button>/gi) || [];
  const emptyLinks = emptyLinkTags.length;
  const emptyButtons = emptyButtonTags.length;
  // 30/11: el "antes" es el fragmento REAL del sitio (antes era un carrito genérico igual para todos).
  const sampleEmpty = (emptyButtonTags[0] || emptyLinkTags[0] || "").replace(/\s+/g, " ").slice(0, 110);
  if (emptyLinks + emptyButtons > 0) {
    findings.push({
      criterion: "WCAG 4.1.2 · Controles Interactivos (Nivel A)",
      severity: "High",
      issue: l === "en" ? `${emptyLinks + emptyButtons} icon-only button(s) or link(s) expose no accessible name.` : l === "it" ? `${emptyLinks + emptyButtons} pulsanti o link icona privi di nome accessibile.` : `${emptyLinks + emptyButtons} botón(es) o enlace(s) de icono sin nombre accesible (aria-label).`,
      impact: l === "en" ? "Menus, cart buttons, and social links are announced simply as 'unlabelled button'." : l === "it" ? "Menu mobile, carrello o link social vengono letti come 'pulsante senza etichetta'." : "Menús móviles, carrito o WhatsApp se anuncian como 'botón vacío' sin función.",
      code_before: sampleEmpty,
      code_after: sampleEmpty.replace(/^<(a|button)\b/i, (m) => `${m} aria-label="${l === "en" ? "Describe the action" : l === "it" ? "Descrivi l'azione" : "Describí la acción"}"`),
      remediation: l === "en" ? "Add descriptive aria-label attributes to all icon-only links and buttons." : l === "it" ? "Aggiungere aria-label descrittivo a tutti i pulsanti e link solo-icona." : "Agregar aria-label descriptivo a todos los botones y enlaces que solo contienen iconos.",
      effort: "20 min",
    });
    score -= Math.min((emptyLinks + emptyButtons) * 3, 12);
  } else {
    passes.push({ check: "WCAG 4.1.2 — Botones y enlaces con nombre accesible", criterion: "WCAG 4.1.2" });
  }

  // 5. Viewport & Zoom lock (WCAG 1.4.4)
  const viewportMatch = html.match(/<meta[^>]*\bname=["']viewport["'][^>]*>/i);
  if (!viewportMatch) {
    findings.push({
      criterion: "WCAG 1.4.4 · Adaptación Móvil (Nivel AA)",
      severity: "High",
      issue: l === "en" ? "Missing responsive <meta name='viewport'> declaration." : l === "it" ? "Tag <meta name='viewport'> responsive assente." : "Falta la etiqueta <meta name='viewport'> para adaptación móvil.",
      impact: l === "en" ? "Breaks mobile rendering and triggers Google Mobile-First indexing penalties." : l === "it" ? "Compromette la visualizzazione su smartphone e il posizionamento SEO mobile." : "Rompe la visualización en smartphones y penaliza el posicionamiento SEO móvil.",
      code_before: "<head>...</head>",
      code_after: '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
      remediation: l === "en" ? "Add a standard responsive viewport meta tag." : l === "it" ? "Inserire il meta tag viewport standard." : "Incluir meta viewport responsive sin bloquear el escalado.",
      effort: "10 min",
    });
    score -= 12;
  } else if (/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/i.test(viewportMatch[0])) {
    findings.push({
      criterion: "WCAG 1.4.4 · Bloqueo de Zoom 200% (Nivel AA)",
      severity: "High",
      issue: l === "en" ? "Viewport disables pinch-to-zoom (user-scalable=no or maximum-scale=1)." : l === "it" ? "Il viewport blocca lo zoom tattile (user-scalable=no / maximum-scale=1)." : "El viewport prohíbe ampliar texto en móviles (user-scalable=no / maximum-scale=1).",
      impact: l === "en" ? "Direct violation of WCAG 1.4.4 AA: visually impaired users cannot zoom text to 200%." : l === "it" ? "Violazione diretta WCAG 1.4.4 AA: impedisce l'ingrandimento del testo al 200%." : "Violación directa de WCAG 1.4.4 AA: impide a personas con baja visión hacer zoom al 200%.",
      code_before: viewportMatch[0].slice(0, 110),
      code_after: '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
      remediation: l === "en" ? "Remove user-scalable=no and maximum-scale=1 from viewport meta." : l === "it" ? "Rimuovere user-scalable=no e maximum-scale=1." : "Eliminar user-scalable=no y maximum-scale=1 de la etiqueta viewport.",
      effort: "5 min",
    });
    score -= 10;
  } else {
    passes.push({ check: "WCAG 1.4.4 — Zoom táctil 200% habilitado en móvil", criterion: "WCAG 1.4.4" });
  }

  // 6. Main Landmark & Skip Navigation Link (WCAG 2.4.1 / 1.3.1)
  const hasMain = /<main\b|role=["']main["']/i.test(html);
  const hasSkipLink = /href=["']#(main|content|contenido|main-content|primary)["']/i.test(html);
  if (!hasMain || !hasSkipLink) {
    findings.push({
      criterion: "WCAG 2.4.1 · Saltar Bloques y Región <main> (Nivel A)",
      severity: "Medium",
      issue: !hasMain
        ? (l === "en" ? "Missing semantic <main> landmark and keyboard skip-link." : l === "it" ? "Regione semantica <main> e link 'Salta al contenuto' assenti." : "Falta la región semántica <main> y el enlace 'Saltar al contenido principal'.")
        : (l === "en" ? "Missing keyboard 'Skip to main content' link at top of <body>." : l === "it" ? "Manca il link rapido da tastiera 'Salta al contenuto principale'." : "Falta enlace de teclado 'Saltar al contenido' al inicio del documento."),
      impact: l === "en" ? "Keyboard-only users must tab through dozens of nav links on every single page." : l === "it" ? "Chi naviga da tastiera deve scorrere l'intero menu su ogni pagina." : "Usuarios de teclado deben recorrer todo el menú superior en cada página antes de llegar al contenido.",
      code_before: "<body>\n  <header>...</header>",
      code_after: '<body>\n  <a class="skip-link" href="#main-content">Saltar al contenido</a>\n  <header>...</header>\n  <main id="main-content">...</main>',
      remediation: l === "en" ? "Wrap primary content in <main id='main-content'> and add a focusable skip link." : l === "it" ? "Racchiudere il contenuto in <main id='main-content'> e inserire uno skip-link." : "Envolver el contenido central en <main id='main-content'> y añadir skip-link visible al recibir foco.",
      effort: "15 min",
    });
    score -= !hasMain ? 9 : 6;
  } else {
    passes.push({ check: "WCAG 2.4.1 — Región <main> y enlace skip-link presentes", criterion: "WCAG 2.4.1" });
  }

  // 7. Heading structure H1 (WCAG 1.3.1 / 2.4.6)
  const h1Count = (html.match(/<h1\b/gi) || []).length;
  if (h1Count === 0 || h1Count > 2) {
    findings.push({
      criterion: "WCAG 1.3.1 & SEO · Jerarquía de Encabezados <h1> (Nivel A)",
      severity: "Medium",
      issue: h1Count === 0
        ? (l === "en" ? "No primary <h1> heading found on the page." : l === "it" ? "Nessuna intestazione principale <h1> trovata nella pagina." : "La página no posee ningún encabezado principal <h1>.")
        : (l === "en" ? `Multiple competing <h1> tags (${h1Count}) dilute semantic hierarchy.` : l === "it" ? `Trovati ${h1Count} tag <h1> multipli che confondono la gerarchia.` : `Se detectaron ${h1Count} etiquetas <h1> simultáneas que rompen la jerarquía semántica.`),
      impact: l === "en" ? "Hurts both assistive outline navigation and search engine topical authority." : l === "it" ? "Penalizza la navigazione strutturale e l'indicizzazione SEO." : "Dificulta la navegación por encabezados y debilita el posicionamiento orgánico en buscadores.",
      code_before: h1Count === 0 ? "<!-- sin <h1> en la portada -->" : (html.match(/<h1\b[^>]*>[\s\S]{0,60}?<\/h1>/gi) || []).slice(0, 3).map((x) => x.replace(/\s+/g, " ")).join(" … ").slice(0, 160),
      code_after: "<h1>Propuesta Principal Clara de la Página</h1>",
      remediation: l === "en" ? "Keep a single descriptive <h1> followed by logical <h2>/<h3> sections." : l === "it" ? "Mantenere un unico <h1> descrittivo seguito da <h2>/<h3> ordinati." : "Mantener un único <h1> descriptivo seguido de subsecciones <h2> y <h3> en orden.",
      effort: "15 min",
    });
    score -= 7;
  } else {
    passes.push({ check: "WCAG 1.3.1 — Encabezado principal <h1> estructurado", criterion: "WCAG 1.3.1" });
  }

  // 8. Title check (WCAG 2.4.2)
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!titleMatch || titleMatch[1].trim().length < 4) {
    findings.push({
      criterion: "WCAG 2.4.2 · Título de Documento (Nivel A)",
      severity: "High",
      issue: l === "en" ? "Missing or empty <title> element." : l === "it" ? "Elemento <title> assente o vuoto." : "Etiqueta <title> ausente o demasiado corta.",
      impact: l === "en" ? "First element read on page load is missing." : l === "it" ? "Manca il primo elemento letto al caricamento della scheda." : "Falta el primer elemento anunciado al cargar la pestaña.",
      code_before: "<head></head>",
      code_after: `<title>${cleanDomain} — Sitio Oficial</title>`,
      remediation: "Definir un <title> único y descriptivo.",
      effort: "5 min",
    });
    score -= 8;
  } else {
    passes.push({ check: `WCAG 2.4.2 — <title> presente ("${escapeHtml(titleMatch[1].trim().slice(0, 42))}")`, criterion: "WCAG 2.4.2" });
  }

  // 9. Ambiguous generic links (WCAG 2.4.4)
  const genericAnchors = (html.match(/<a\b[^>]*>\s*(click here|read more|learn more|más info|ver más|leer más|haz clic aquí|clicca qui|scopri di più|leggi tutto)\s*<\/a>/gi) || []).length;
  if (genericAnchors > 0) {
    findings.push({
      criterion: "WCAG 2.4.4 · Propósito de los Enlaces (Nivel A)",
      severity: "Medium",
      issue: l === "en" ? `${genericAnchors} generic link(s) ("read more" / "click here") lack destination context.` : l === "it" ? `${genericAnchors} link generici ("scopri di più" / "clicca qui") senza contesto.` : `${genericAnchors} enlace(s) genérico(s) ("ver más" / "leer más" / "haz clic aquí") sin contexto propio.`,
      impact: l === "en" ? "When listing links via rotor, users hear repeated 'read more' without knowing where each goes." : l === "it" ? "Nell'elenco link dello screen reader compaiono voci identiche prive di destinazione." : "Al navegar por lista de enlaces, el usuario escucha múltiples 'ver más' sin saber a dónde dirige cada uno.",
      code_before: '<a href="/servicios">Ver más</a>',
      code_after: '<a href="/servicios">Ver planes y precios de auditoría</a>',
      remediation: l === "en" ? "Use self-descriptive link text or add aria-label with full context." : l === "it" ? "Usare testi di ancoraggio descrittivi o aggiungere aria-label." : "Reemplazar textos genéricos por acciones descriptivas o complementar con aria-label.",
      effort: "15 min",
    });
    score -= 6;
  }

  // 10. Mobile JS & Payload Bloat (Core Web Vitals / Mobile UX)
  if (scriptCount >= 22 || htmlKb >= 220) {
    findings.push({
      criterion: "Core Web Vitals & Mobile UX · Sobrecarga de Scripts",
      severity: scriptCount >= 35 ? "High" : "Medium",
      issue: l === "en" ? `Initial HTML loads ${scriptCount} <script> tags (${htmlKb} KB HTML payload).` : l === "it" ? `La pagina iniziale carica ${scriptCount} tag <script> (${htmlKb} KB di HTML).` : `La carga inicial ejecuta ${scriptCount} scripts (${htmlKb} KB de documento HTML).`,
      impact: l === "en" ? "Delays Interaction to Next Paint (INP) on mid-range smartphones and increases mobile bounce rate." : l === "it" ? "Rallenta la risposta tattile (INP/LCP) da mobile riducendo il tasso di conversione." : "Penaliza el tiempo de interacción móvil (INP/LCP) y eleva el abandono antes del contacto o compra.",
      code_before: '<script src="https://...tracker.js"></script>',
      code_after: '<script defer src="https://...tracker.js"></script>',
      remediation: l === "en" ? "Defer non-critical third-party scripts and lazy-load below-the-fold widgets." : l === "it" ? "Applicare defer/async agli script non critici e posticipare i widget." : "Aplicar atributos defer/async en scripts secundarios y diferir trackers de terceros.",
      effort: "35 min",
    });
    score -= 6;
  } else {
    passes.push({ check: `Mobile Payload — ${htmlKb} KB HTML · ${scriptCount} scripts`, criterion: "CWV" });
  }

  score = Math.max(38, Math.min(score, 98));

  return {
    domain: cleanDomain,
    url: targetUrl,
    score,
    htmlKb,
    scriptCount,
    findings,
    passes,
    total_checks: findings.length + passes.length,
    timestamp: new Date().toISOString(),
  };
}

function base64UrlEncode(str) {
  const utf8Bytes = encoder.encode(str);
  let binary = "";
  for (let i = 0; i < utf8Bytes.length; i++) binary += String.fromCharCode(utf8Bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getGoogleAccessToken(env) {
  const tokenParams = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: env.GOOGLE_REFRESH_TOKEN,
    grant_type: "refresh_token",
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenParams.toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Google token refresh failed: ${data.error_description || data.error || res.status}`);
  }
  return data.access_token;
}

async function sendAuditEmail(env, { toEmail, domain, reportHtml, subjectOverride = "" }) {
  if (!toEmail || !toEmail.includes("@")) return false;
  const accessToken = await getGoogleAccessToken(env);
  const subject = subjectOverride || `[Reporte Desbloqueado] Auditoría EAA / WCAG 2.1 AA — ${domain}`;
  const fromName = "Emilio Ranucoli · Ranuk IT Solutions";
  const fromEmail = env.SELLER_EMAIL || "emilio@ranuk.dev";
  const rawMessage = [
    `From: "${fromName}" <${fromEmail}>`,
    `To: <${toEmail}>`,
    `Subject: =?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`,
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    reportHtml,
  ].join("\r\n");

  const sendRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64UrlEncode(rawMessage) }),
  });
  const sendData = await sendRes.json();
  if (!sendRes.ok) throw new Error(`Gmail API error: ${sendData.error?.message || sendRes.status}`);
  return { ok: true, id: sendData.id };
}

function renderReportHtml(data, { forEmail = false, agencyName = "", isSample = false } = {}) {
  const brandTitle = agencyName ? `${escapeHtml(agencyName)} · Auditoría de Accesibilidad` : "Ranuk IT Solutions · Auditoría Oficial WCAG 2.1 AA & EAA";
  const scoreColor = data.score >= 82 ? "#10b981" : data.score >= 62 ? "#f59e0b" : "#ef4444";
  const scoreText = data.score >= 82 ? "Cumplimiento Alto" : data.score >= 62 ? "Riesgo Moderado — Requiere Ajustes" : "Riesgo Normativo Alto (EAA / ADA)";

  const findingsHtml = (data.findings || []).map((f, idx) => `
    <div style="background:#ffffff;border:1px solid #e2e8f0;border-left:5px solid ${f.severity === "Critical" ? "#ef4444" : f.severity === "High" ? "#f97316" : "#3b82f6"};border-radius:10px;padding:20px;margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px;">
        <span style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#475569;">#${idx + 1} · ${escapeHtml(f.criterion)}</span>
        <span style="background:${f.severity === "Critical" ? "#fee2e2" : f.severity === "High" ? "#ffedd5" : "#dbeafe"};color:${f.severity === "Critical" ? "#991b1b" : f.severity === "High" ? "#9a3412" : "#1e40af"};padding:3px 10px;border-radius:20px;font-size:12px;font-weight:700;">Severidad: ${escapeHtml(f.severity)}</span>
      </div>
      <h3 style="margin:0 0 8px 0;font-size:16px;color:#0f172a;">${escapeHtml(f.issue)}</h3>
      <p style="margin:0 0 12px 0;font-size:14px;color:#475569;line-height:1.55;"><strong>Impacto comercial y legal:</strong> ${escapeHtml(f.impact)}</p>
      ${f.code_before && f.code_after ? `
      <div style="background:#0f172a;color:#e2e8f0;border-radius:8px;padding:14px;margin:12px 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;overflow-x:auto;">
        <div style="color:#fca5a5;margin-bottom:8px;"><strong>✗ Detectado:</strong> <code>${escapeHtml(f.code_before)}</code></div>
        <div style="color:#86efac;"><strong>✓ Parche recomendado:</strong> <code>${escapeHtml(f.code_after)}</code></div>
      </div>` : ""}
      <div style="display:flex;justify-content:space-between;font-size:13px;color:#64748b;margin-top:10px;flex-wrap:wrap;gap:8px;">
        <span><strong>Acción técnica:</strong> ${escapeHtml(f.remediation)}</span>
        ${f.effort ? `<span><strong>Esfuerzo est.:</strong> ~${escapeHtml(f.effort)}</span>` : ""}
      </div>
    </div>
  `).join("");

  const passesHtml = (data.passes || []).map((p) => `
    <li style="margin-bottom:8px;font-size:14px;color:#334155;">
      <span style="color:#10b981;font-weight:bold;margin-right:6px;">✓</span> ${escapeHtml(p.check)}
    </li>
  `).join("");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Dossier Técnico WCAG 2.1 AA / EAA — ${escapeHtml(data.domain)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${isSample && !forEmail ? seoHead({ l: "es", title: "Ejemplo de dossier WCAG 2.1 AA / EAA completo", description: "Así es el informe técnico de accesibilidad de 9 €: cada barrera con el criterio WCAG, el código antes y después y el orden de corrección.", path: "/sample" }) : '<meta name="robots" content="noindex">'}
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f1f5f9; color: #1e293b; margin: 0; padding: 24px; line-height: 1.6; }
    .container { max-width: 860px; margin: 0 auto; background: #ffffff; border-radius: 14px; border: 1px solid #cbd5e1; padding: 38px; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.06); }
    @media print {
      body { background: #ffffff; padding: 0; }
      .container { border: none; box-shadow: none; padding: 0; max-width: 100%; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="container">
    ${!forEmail ? `
    <div class="no-print" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:24px;padding-bottom:16px;border-bottom:1px solid #e2e8f0;flex-wrap:wrap;gap:12px;">
      <div style="font-weight:800;color:#1d4ed8;font-size:14px;">${brandTitle}${isSample ? ' <span style="background:#dbeafe;color:#1e40af;padding:2px 8px;border-radius:99px;font-size:11px;margin-left:6px;">EJEMPLO COMPLETO</span>' : ""}</div>
      <div style="display:flex;gap:10px;align-items:center;">
        ${isSample ? '<a href="/" style="background:#0f172a;color:#fff;text-decoration:none;padding:8px 14px;border-radius:7px;font-weight:600;font-size:13px;">← Auditar mi propio dominio gratis</a>' : ""}
        <button onclick="window.print()" style="background:#2563eb;color:#ffffff;border:none;padding:9px 18px;border-radius:7px;font-weight:700;cursor:pointer;font-size:13px;">🖨️ Descargar / Guardar PDF</button>
      </div>
    </div>` : ""}

    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:26px;flex-wrap:wrap;gap:16px;">
      <div>
        <div style="font-size:12px;font-weight:800;color:#2563eb;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Directiva UE 2019/882 (EAA) · EN 301 549 · ADA WCAG 2.1 AA</div>
        <h1 style="margin:0;font-size:28px;color:#0f172a;">${escapeHtml(data.domain)}</h1>
        <div style="font-size:13.5px;color:#64748b;margin-top:4px;">Fecha de emisión: ${new Date(data.timestamp).toLocaleDateString("es-ES", { dateStyle: "long" })} · HTML: ${data.htmlKb || "—"} KB · Scripts: ${data.scriptCount ?? "—"}</div>
      </div>
      <div style="text-align:right;background:#f8fafc;padding:12px 18px;border-radius:10px;border:1px solid #e2e8f0;">
        <div style="font-size:38px;font-weight:800;color:${scoreColor};line-height:1;">${data.score}<span style="font-size:17px;color:#94a3b8;font-weight:500;">/100</span></div>
        <div style="font-size:12.5px;font-weight:700;color:${scoreColor};margin-top:4px;">${scoreText}</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:28px;background:#f8fafc;padding:16px;border-radius:10px;border:1px solid #e2e8f0;">
      <div><span style="font-size:12px;color:#64748b;display:block;"> Controles Evaluados</span><strong style="font-size:20px;color:#0f172a;">${data.total_checks}</strong></div>
      <div><span style="font-size:12px;color:#64748b;display:block;">Barreras Detectadas</span><strong style="font-size:20px;color:#ef4444;">${(data.findings || []).length}</strong></div>
      <div><span style="font-size:12px;color:#64748b;display:block;">Criterios Cumplidos</span><strong style="font-size:20px;color:#10b981;">${(data.passes || []).length}</strong></div>
    </div>

    <h2 style="font-size:18px;color:#0f172a;margin:28px 0 16px 0;border-bottom:2px solid #e2e8f0;padding-bottom:8px;">Plan de Remediación en Código (Priorizado por Impacto)</h2>
    ${findingsHtml || '<p style="color:#10b981;font-weight:600;">No se detectaron violaciones críticas en el HTML inicial.</p>'}

    ${passesHtml ? `
    <h2 style="font-size:18px;color:#0f172a;margin:30px 0 14px 0;border-bottom:2px solid #e2e8f0;padding-bottom:8px;">Controles Aprobados</h2>
    <ul style="list-style:none;padding-left:0;margin:0 0 28px 0;">${passesHtml}</ul>` : ""}

    ${!agencyName ? `
    <div class="no-print" style="background:#0f172a;color:#f8fafc;border-radius:12px;padding:22px;margin-top:28px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;">
      <div style="max-width:520px;">
        <div style="font-size:12px;color:#38bdf8;font-weight:700;text-transform:uppercase;">¿Prefieres que nuestro equipo implemente los cambios por ti?</div>
        <div style="font-size:15px;font-weight:600;margin-top:4px;">Entregamos el Pull Request o aplicamos las correcciones directo en WordPress / Shopify en 48h con garantía 100%.</div>
      </div>
      <a href="https://audit.ranuk.dev/checkout?domain=${encodeURIComponent(data.domain)}&tier=fix199&src=report" style="background:#10b981;color:#052e16;font-weight:800;text-decoration:none;padding:12px 20px;border-radius:8px;font-size:14px;">Solicitar Implementación 48h →</a>
    </div>` : ""}

    <div style="border-top:1px solid #e2e8f0;margin-top:32px;padding-top:18px;display:flex;justify-content:space-between;align-items:center;font-size:12.5px;color:#64748b;flex-wrap:wrap;gap:8px;">
      <div><strong>${agencyName ? escapeHtml(agencyName) : "Ranuk IT Solutions"}</strong> ${!agencyName ? '· <a href="https://ranuk.dev/ranuk-it/" style="color:#2563eb;text-decoration:none;">ranuk.dev</a> · <a href="mailto:emilio@ranuk.dev" style="color:#2563eb;text-decoration:none;">emilio@ranuk.dev</a>' : ""}</div>
      <div>Estándar EN 301 549 / WCAG 2.1 Nivel AA</div>
    </div>
  </div>
</body>
</html>`;
}

const I18N = {
  es: {
    badge: "RANUK IT SOLUTIONS · CUMPLIMIENTO EAA 2025 / WCAG 2.1 AA",
    heroTitle: "Escáner Técnico en Vivo de Accesibilidad Web & Conversión Móvil",
    heroSub: "Analiza cualquier sitio web en 4 segundos. Detecta barreras reales bajo la Directiva Europea de Accesibilidad (EAA / Ley 11/2023) y ADA Title III antes de recibir sanciones o perder ventas móviles.",
    inputPlaceholder: "ej. tu-empresa.com o cliente.es",
    scanBtn: "Analizar Sitio Gratis →",
    sampleLink: "Ver Dossier PDF de Ejemplo Completo",
    freePreviewTitle: "Vista Previa Gratuita Verificada en Vivo",
    unlockedBadge: "MUESTRA GRATUITA (CÓDIGO REAL EXTRAÍDO)",
    lockedBadge: "BLOQUEADO EN VISTA PREVIA",
    unlockHeadline: (n, dom) => `Desbloquea las ${n} barreras restantes, los parches exactos HTML/CSS y el Reporte PDF Oficial de ${dom}`,
    unlockSub: "Entrega automática e inmediata en pantalla y en tu email tras confirmar con Apple Pay, Google Pay o Tarjeta.",
    t1Tag: "COMPRA INMEDIATA · 1 DOMINIO",
    t1Title: "Dossier Completo PDF + Código",
    t1Bullets: ["Todas las barreras detectadas sin censura", "Snippets Antes/Después listos para copiar", "Reporte oficial imprimible en PDF al instante", "Factura fiscal automática vía Stripe"],
    t1Cta: (p) => `Desbloquear Ahora por ${p} →`,
    t2Tag: "IDEAL AGENCIAS SEO & WEB",
    t2Title: "Plan Agencia Marca Blanca",
    t2Bullets: ["Hasta 20 auditorías PDF al mes sin marca Ranuk", "Pon el nombre de tu agencia en cada reporte", "Úsalo para cerrar mantenimientos de 400–1.500 €", "Cancela en 1 clic cuando quieras"],
    t2Cta: (p) => `Activar Plan Agencia (${p}/mes) →`,
    t3Tag: "LLAVE EN MANO EN 48H",
    t3Title: "Nosotros Corregimos tu Web",
    t3Bullets: ["Ingeniero senior asignado hoy mismo", "Parche directo en WordPress, Shopify o GitHub PR", "Optimización de scripts móviles incluida", "Garantía de score ≥ 92 o reembolso 100%"],
    t3Cta: (p) => `Encargar Implementación (${p}) →`,
    trustLine: "🔒 Pago cifrado con Stripe · Factura UE/EE.UU. inmediata · Garantía de devolución 100% (7 días) · Ingeniería por Emilio Ranucoli (ranuk.dev)",
    oneTime: "pago único",
    perMonth: "/ mes",
    turnkey: "llave en mano",
    scoreLabel: "Score WCAG / EAA",
    barriersLabel: "Barreras reales",
    legalLink: "SLA, factura y garantía 100%",
    unlockHeadlineAll: (dom) => `Recibe el dossier completo de ${dom}: parches HTML/CSS exactos, checklist de verificación y reporte imprimible`,
    noBarriers: "✓ Excelente: no detectamos barreras críticas en la portada. No te vamos a vender nada que no necesites.",
    scanFirst: "Primero analiza tu web (gratis) ↑",
    confirmTitle: "Confirmar pedido",
    confirmFor: "Para el dominio",
    confirmBtn: (p) => `Pagar ${p} de forma segura con Stripe →`,
    confirmNote: "Apple Pay, Google Pay o tarjeta. Entrega inmediata en pantalla y por email. Devolución 100% en 7 días.",
    confirmBack: "← Volver al diagnóstico gratuito",
    badDomain: "Ese dominio no parece válido. Escríbelo como ejemplo.com",
    agencyTitle: "Consola de agencia · marca blanca",
    agencyUsed: (u, q) => `Usados este mes: ${u} de ${q}`,
    agencyDomain: "Dominio del cliente",
    agencyName: "Nombre de tu agencia (aparece en el reporte)",
    agencyBtn: "Generar reporte marca blanca →",
    agencyInactive: "Esta suscripción no está activa. Si crees que es un error, escribe a emilio@ranuk.dev.",
    agencyQuota: "Llegaste al tope de reportes de este mes. Se renueva con tu próxima factura.",
    agencyLinkNote: "Guarda este enlace: es tu acceso privado a la consola de agencia.",
  },
  en: {
    badge: "RANUK IT SOLUTIONS · ADA TITLE III & EU EAA WCAG 2.1 AA",
    heroTitle: "Live Technical Web Accessibility & Mobile Conversion Scanner",
    heroSub: "Scan any domain in 4 seconds. Uncover verifiable HTML barriers under US ADA Title III, Section 508, and the European Accessibility Act (EN 301 549) with copy-paste code fixes.",
    inputPlaceholder: "e.g. yourcompany.com or client-store.com",
    scanBtn: "Run Free Live Scan →",
    sampleLink: "View Full Unlocked Sample Report",
    freePreviewTitle: "Verified Live Technical Audit",
    unlockedBadge: "FREE UNLOCKED ISSUE (LIVE HTML)",
    lockedBadge: "LOCKED IN FREE PREVIEW",
    unlockHeadline: (n, dom) => `Unlock all ${n} remaining barriers, exact HTML/CSS patches & the Official Printable PDF for ${dom}`,
    unlockSub: "Instant on-screen unlock + automated email delivery via Apple Pay, Google Pay, or Card.",
    t1Tag: "INSTANT UNLOCK · SINGLE SITE",
    t1Title: "Full Audit PDF + Code Fixes",
    t1Bullets: ["Every detected WCAG barrier unlocked", "Copy-paste Before/After HTML snippets", "Printable executive PDF dossier in 5 seconds", "Automatic tax-deductible Stripe invoice"],
    t1Cta: (p) => `Unlock Full Report (${p}) →`,
    t2Tag: "FOR SEO & WEB AGENCIES",
    t2Title: "Agency White-Label Pass",
    t2Bullets: ["Up to 20 client PDF reports/month", "Custom agency name on every PDF header", "Turn $1.45 audits into $500+ client retainers", "Cancel anytime in 1 click"],
    t2Cta: (p) => `Start Agency Plan (${p}/mo) →`,
    t3Tag: "DONE-FOR-YOU IN 48H",
    t3Title: "Turnkey Code Remediation",
    t3Bullets: ["Dedicated senior engineer assigned today", "GitHub PR or direct Shopify/WordPress patch", "Mobile script & CWV cleanup included", "100% Score ≥ 92 or full refund warranty"],
    t3Cta: (p) => `Order Turnkey Fix (${p}) →`,
    trustLine: "🔒 256-bit Stripe Checkout · Instant US/EU Tax Invoice · 7-Day 100% Money-Back Guarantee · Built by Emilio Ranucoli (ranuk.dev)",
    oneTime: "one-time",
    perMonth: "/ month",
    turnkey: "done for you",
    scoreLabel: "WCAG / EAA score",
    barriersLabel: "Real barriers",
    legalLink: "SLA, invoice & 100% guarantee",
    unlockHeadlineAll: (dom) => `Get the full dossier for ${dom}: exact HTML/CSS patches, verification checklist and printable report`,
    noBarriers: "✓ Great: we found no critical barriers on the home page. We won't sell you something you don't need.",
    scanFirst: "Scan your site first (free) ↑",
    confirmTitle: "Confirm your order",
    confirmFor: "For domain",
    confirmBtn: (p) => `Pay ${p} securely with Stripe →`,
    confirmNote: "Apple Pay, Google Pay or card. Instant delivery on screen and by email. 7-day 100% refund.",
    confirmBack: "← Back to the free diagnosis",
    badDomain: "That domain doesn't look valid. Type it like example.com",
    agencyTitle: "Agency console · white label",
    agencyUsed: (u, q) => `Used this month: ${u} of ${q}`,
    agencyDomain: "Client domain",
    agencyName: "Your agency name (shown on the report)",
    agencyBtn: "Generate white-label report →",
    agencyInactive: "This subscription is not active. If you think this is a mistake, write to emilio@ranuk.dev.",
    agencyQuota: "You reached this month's report limit. It resets with your next invoice.",
    agencyLinkNote: "Bookmark this link: it is your private access to the agency console.",
  },
  it: {
    badge: "RANUK IT SOLUTIONS · CONFORMITÀ EAA 2025 / AGID WCAG 2.1 AA",
    heroTitle: "Scanner Tecnico Live di Accessibilità Web & Conversione Mobile",
    heroSub: "Analizza qualsiasi sito in 4 secondi. Rileva le barriere reali secondo l'European Accessibility Act (Direttiva UE 2019/882 · EN 301 549) con soluzioni di codice pronte all'uso.",
    inputPlaceholder: "es. tua-azienda.it o sito-cliente.it",
    scanBtn: "Analizza Sito Gratis →",
    sampleLink: "Vedi Report PDF Completo di Esempio",
    freePreviewTitle: "Diagnosi Tecnica Live Verificata",
    unlockedBadge: "ANTEPRIMA GRATUITA (CODICE REALE)",
    lockedBadge: "BLOCCATO NELL'ANTEPRIMA",
    unlockHeadline: (n, dom) => `Sblocca le restanti ${n} barriere, le patch HTML/CSS esatte e il Dossier PDF Ufficiale di ${dom}`,
    unlockSub: "Sblocco istantaneo a schermo + invio automatico via email con Apple Pay, Google Pay o Carta.",
    t1Tag: "SBLOCCO IMMEDIATO · 1 SITO",
    t1Title: "Report Completo PDF + Codice",
    t1Bullets: ["Tutte le barriere WCAG sbloccate", "Snippet Prima/Dopo pronti da incollare", "Dossier PDF ufficiale stampabile subito", "Fattura fiscale immediata via Stripe"],
    t1Cta: (p) => `Sblocca Ora per ${p} →`,
    t2Tag: "PER WEB & SEO AGENCY",
    t2Title: "Piano Agenzia White-Label",
    t2Bullets: ["Fino a 20 report PDF/mese senza logo Ranuk", "Intestazione personalizzata con il tuo brand", "Rivendi audit e adeguamenti EAA ai tuoi clienti", "Disdici in 1 clic quando vuoi"],
    t2Cta: (p) => `Attiva Piano Agenzia (${p}/mese) →`,
    t3Tag: "CHIAVI IN MANO IN 48 ORE",
    t3Title: "Adeguamento Codice Completo",
    t3Bullets: ["Ingegnere senior assegnato subito", "Patch diretta su WordPress, Shopify o GitHub PR", "Ottimizzazione velocità mobile inclusa", "Garanzia punteggio ≥ 92 o rimborso 100%"],
    t3Cta: (p) => `Richiedi Intervento (${p}) →`,
    trustLine: "🔒 Pagamento sicuro Stripe · Fattura valida ai fini IVA · Garanzia Soddisfatti o Rimborsati 100% · Emilio Ranucoli (ranuk.dev)",
    oneTime: "pagamento unico",
    perMonth: "/ mese",
    turnkey: "chiavi in mano",
    scoreLabel: "Punteggio WCAG / EAA",
    barriersLabel: "Barriere reali",
    legalLink: "SLA, fattura e garanzia 100%",
    unlockHeadlineAll: (dom) => `Ricevi il dossier completo di ${dom}: patch HTML/CSS esatte, checklist di verifica e report stampabile`,
    noBarriers: "✓ Ottimo: nessuna barriera critica in home page. Non ti vendiamo nulla di cui non hai bisogno.",
    scanFirst: "Prima analizza il tuo sito (gratis) ↑",
    confirmTitle: "Conferma l'ordine",
    confirmFor: "Per il dominio",
    confirmBtn: (p) => `Paga ${p} in sicurezza con Stripe →`,
    confirmNote: "Apple Pay, Google Pay o carta. Consegna immediata a schermo e via email. Rimborso 100% entro 7 giorni.",
    confirmBack: "← Torna alla diagnosi gratuita",
    badDomain: "Il dominio non sembra valido. Scrivilo come esempio.it",
    agencyTitle: "Console agenzia · white label",
    agencyUsed: (u, q) => `Usati questo mese: ${u} su ${q}`,
    agencyDomain: "Dominio del cliente",
    agencyName: "Nome della tua agenzia (appare nel report)",
    agencyBtn: "Genera report white label →",
    agencyInactive: "Questo abbonamento non è attivo. Se pensi sia un errore, scrivi a emilio@ranuk.dev.",
    agencyQuota: "Hai raggiunto il limite di report del mese. Si rinnova con la prossima fattura.",
    agencyLinkNote: "Salva questo link: è il tuo accesso privato alla console agenzia.",
  },
};


// SEO del portal: una URL canónica por idioma, hreflang entre las tres, y noindex en los
// resultados de escaneo (?domain=), que son infinitos, finos y con dominios de terceros.
const SITE = "https://audit.ranuk.dev";
function portalUrl(l) { return l === "es" ? `${SITE}/` : `${SITE}/?lang=${l}`; }
function seoHead({ l, title, description, indexable = true, path = "/" }) {
  const canonical = path === "/" ? portalUrl(l) : `${SITE}${path}`;
  const alts = path === "/"
    ? ["es", "en", "it"].map((x) => `<link rel="alternate" hreflang="${x}" href="${portalUrl(x)}">`).join("\n  ")
      + `\n  <link rel="alternate" hreflang="x-default" href="${portalUrl("en")}">`
    : "";
  const ld = path === "/" ? `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: title,
    url: canonical,
    description,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Web",
    inLanguage: l,
    offers: [
      { "@type": "Offer", name: "WCAG 2.1 AA / EAA report", price: "9.00", priceCurrency: "EUR" },
      { "@type": "Offer", name: "Free live scan", price: "0", priceCurrency: "EUR" },
    ],
    provider: { "@type": "Organization", name: "Ranuk IT Solutions", url: "https://ranuk.dev" },
  }).replace(/</g, "\\u003c")}</script>` : "";
  return `<meta name="description" content="${escapeHtml(description)}">
  ${indexable ? `<link rel="canonical" href="${canonical}">` : '<meta name="robots" content="noindex, follow">'}
  ${indexable ? alts : ""}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Ranuk IT Solutions">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="https://ranuk.dev/assets/og-preview.png">
  <meta name="twitter:card" content="summary_large_image">
  ${indexable ? ld : ""}`;
}

function sitemapXml() {
  const urls = [portalUrl("es"), portalUrl("en"), portalUrl("it"), `${SITE}/sample`,
    `${SITE}/legal?lang=es`, `${SITE}/legal?lang=en`, `${SITE}/legal?lang=it`];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
    + urls.map((u) => `  <url><loc>${u.replace(/&/g, "&amp;")}</loc></url>`).join("\n") + "\n</urlset>\n";
}

function renderInteractivePortal({ auditData = null, lang = "es", currency = "eur", email = "" } = {}) {
  const l = normLang(lang);
  const t = I18N[l];
  const isEur = currency === "eur";
  const p9 = isEur ? "9 €" : "$9 USD";
  const p29 = isEur ? "29 €" : "$29 USD";
  const p199 = isEur ? "190 €" : "$199 USD";
  const domVal = auditData ? auditData.domain : "";
  // Los CTA son POST: un GET (escáneres de correo, previews, crawlers) nunca crea sesiones de Stripe.
  const qBase = (tier, label, style) => {
    if (!domVal || !isValidDomain(domVal)) {
      return `<a class="cta-btn" style="${style}" href="#domain-input">${escapeHtml(t.scanFirst)}</a>`;
    }
    return `<form method="POST" action="/checkout" style="margin:0;">
        <input type="hidden" name="domain" value="${escapeHtml(domVal)}">
        <input type="hidden" name="tier" value="${tier}">
        <input type="hidden" name="lang" value="${l}">
        <input type="hidden" name="currency" value="${escapeHtml(currency)}">
        <input type="hidden" name="src" value="portal">
        ${isValidEmail(email) ? `<input type="hidden" name="email" value="${escapeHtml(email)}">` : ""}
        <button type="submit" class="cta-btn" style="${style}">${label}</button>
      </form>`;
  };

  let diagnosticSection = "";
  if (auditData) {
    const sc = auditData.score;
    const scColor = sc >= 82 ? "#10b981" : sc >= 62 ? "#f59e0b" : "#ef4444";
    const findings = auditData.findings || [];
    const freeFindings = findings.slice(0, 2);
    const lockedFindings = findings.slice(2);
    const remainingCount = lockedFindings.length;
    const headline = remainingCount > 0
      ? t.unlockHeadline(remainingCount, escapeHtml(auditData.domain))
      : t.unlockHeadlineAll(escapeHtml(auditData.domain));

    const freeCards = freeFindings.map((f, i) => `
      <div style="background:#0f172a;border:1px solid #334155;border-left:4px solid ${f.severity === "Critical" ? "#ef4444" : "#f97316"};border-radius:12px;padding:20px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <span style="font-size:11.5px;font-weight:700;color:#38bdf8;letter-spacing:0.4px;">#${i + 1} · ${escapeHtml(f.criterion)}</span>
          <span style="background:rgba(16,185,129,0.15);color:#34d399;border:1px solid rgba(52,211,153,0.3);padding:2px 9px;border-radius:99px;font-size:11px;font-weight:700;">${t.unlockedBadge}</span>
        </div>
        <h3 style="margin:0 0 8px 0;font-size:16.5px;color:#f8fafc;">${escapeHtml(f.issue)}</h3>
        <p style="margin:0 0 12px 0;font-size:14px;color:#94a3b8;line-height:1.5;">${escapeHtml(f.impact)}</p>
        ${f.code_before ? `
        <div style="background:#020617;border:1px solid #1e293b;border-radius:8px;padding:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow-x:auto;">
          <div style="color:#f87171;margin-bottom:6px;">✗ ${escapeHtml(f.code_before)}</div>
          <div style="color:#4ade80;">✓ ${escapeHtml(f.code_after || "")}</div>
        </div>` : ""}
      </div>
    `).join("");

    const lockedCards = lockedFindings.map((f, i) => `
      <div style="background:#0f172a;border:1px solid #1e293b;border-left:4px solid #64748b;border-radius:12px;padding:18px;margin-bottom:12px;position:relative;overflow:hidden;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <span style="font-size:11.5px;font-weight:700;color:#94a3b8;">#${i + 3} · ${escapeHtml(f.criterion)} · Severidad ${escapeHtml(f.severity)}</span>
          <span style="background:#1e293b;color:#cbd5e1;padding:2px 9px;border-radius:99px;font-size:11px;font-weight:700;">🔒 ${t.lockedBadge}</span>
        </div>
        <div style="filter:blur(5px);user-select:none;pointer-events:none;color:#64748b;font-size:14px;">
          ${escapeHtml(f.issue)} — &lt;element aria-label="..." role="..."&gt; Remediación exacta y línea afectada disponible en el reporte completo.
        </div>
      </div>
    `).join("");

    diagnosticSection = `
      <section style="margin-top:28px;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:28px;box-shadow:0 20px 40px rgba(0,0,0,0.35);">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding-bottom:20px;border-bottom:1px solid #334155;">
          <div>
            <div style="font-size:12px;font-weight:800;color:#38bdf8;text-transform:uppercase;letter-spacing:0.8px;">${t.freePreviewTitle}</div>
            <h2 style="margin:4px 0;font-size:26px;color:#ffffff;">${escapeHtml(auditData.domain)}</h2>
            <div style="font-size:13px;color:#94a3b8;">HTML: ${auditData.htmlKb} KB · Scripts: ${auditData.scriptCount} · Controles evaluados: ${auditData.total_checks}</div>
          </div>
          <div style="display:flex;align-items:center;gap:18px;background:#0f172a;padding:14px 22px;border-radius:12px;border:1px solid #334155;">
            <div>
              <div style="font-size:36px;font-weight:900;color:${scColor};line-height:1;">${sc}<span style="font-size:16px;color:#64748b;">/100</span></div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">${t.scoreLabel}</div>
            </div>
            <div style="border-left:1px solid #334155;padding-left:18px;">
              <div style="font-size:26px;font-weight:800;color:#f87171;line-height:1;">${findings.length}</div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">${t.barriersLabel}</div>
            </div>
          </div>
        </div>

        <div style="margin-top:22px;">
          ${freeCards || `<div style="padding:16px;background:#064e3b;color:#a7f3d0;border-radius:10px;font-weight:600;">${t.noBarriers}</div>`}
          ${lockedCards}
        </div>

        ${findings.length > 0 ? `
        <div style="margin-top:26px;background:linear-gradient(145deg,#0f172a,#172554);border:1px solid #3b82f6;border-radius:14px;padding:26px;">
          <h3 style="margin:0 0 8px 0;font-size:21px;color:#ffffff;">${headline}</h3>
          <p style="margin:0 0 22px 0;color:#bfdbfe;font-size:14.5px;">${t.unlockSub}</p>
          ${renderPricingGrid(t, p9, p29, p199, qBase)}
        </div>` : ""}
      </section>
    `;
  }

  return `<!DOCTYPE html>
<html lang="${l}">
<head>
  <meta charset="utf-8">
  <title>${auditData ? `${escapeHtml(auditData.domain)} (${auditData.score}/100) — ` : ""}${t.heroTitle}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${seoHead({ l, title: t.heroTitle, description: t.heroSub, indexable: !auditData })}
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif; background: #090f1d; color: #f8fafc; margin: 0; padding: 0; line-height: 1.55; }
    .container { max-width: 1040px; margin: 0 auto; padding: 28px 20px 64px; }
    .topbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 32px; flex-wrap: wrap; gap: 12px; }
    .brand { font-weight: 800; font-size: 16px; color: #ffffff; text-decoration: none; display: flex; align-items: center; gap: 8px; }
    .lang-nav a { color: #94a3b8; text-decoration: none; font-size: 12.5px; font-weight: 700; padding: 5px 10px; border-radius: 6px; border: 1px solid transparent; }
    .lang-nav a.active { color: #ffffff; background: #1e293b; border-color: #334155; }
    .hero { text-align: center; max-width: 780px; margin: 0 auto; }
    .pill { display: inline-block; background: rgba(56,189,248,0.12); color: #38bdf8; border: 1px solid rgba(56,189,248,0.3); font-size: 11.5px; font-weight: 800; padding: 5px 14px; border-radius: 99px; letter-spacing: 0.6px; margin-bottom: 16px; }
    h1 { font-size: clamp(26px, 4vw, 40px); line-height: 1.15; margin: 0 0 14px; letter-spacing: -0.5px; }
    .search-box { display: flex; gap: 10px; max-width: 660px; margin: 24px auto 14px; flex-wrap: wrap; }
    .search-box input { flex: 1; min-width: 240px; padding: 15px 18px; border-radius: 10px; border: 1px solid #334155; background: #0f172a; color: #ffffff; font-size: 16px; outline: none; }
    .search-box input:focus { border-color: #38bdf8; }
    .search-box button { background: #2563eb; color: #ffffff; border: none; padding: 15px 24px; border-radius: 10px; font-weight: 800; font-size: 15.5px; cursor: pointer; white-space: nowrap; }
    .search-box button:hover { background: #1d4ed8; }
    .pricing-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 18px; }
    .p-card { background: #0f172a; border: 1px solid #334155; border-radius: 14px; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; text-align: left; }
    .p-card.featured { border: 2px solid #38bdf8; box-shadow: 0 10px 30px rgba(56,189,248,0.15); }
    .cta-btn { display: block; width: 100%; text-align: center; padding: 14px 16px; min-height: 48px; border: 0; border-radius: 9px; font: inherit; font-weight: 800; font-size: 14.5px; text-decoration: none; margin-top: 18px; cursor: pointer; }
    @media (max-width: 480px) { .container { padding: 20px 16px 48px; } .search-box input { min-width: 0; width: 100%; } .search-box button { width: 100%; } .pricing-grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <a class="brand" href="https://ranuk.dev/ranuk-it/">🛡️ Ranuk IT Solutions <span style="color:#64748b;font-weight:500;font-size:13px;">· Compliance & AI Engineering</span></a>
      <nav class="lang-nav" aria-label="Idioma">
        <a href="/?${domVal ? `domain=${encodeURIComponent(domVal)}&` : ""}lang=es&currency=eur" class="${l === "es" ? "active" : ""}">ES (€)</a>
        <a href="/?${domVal ? `domain=${encodeURIComponent(domVal)}&` : ""}lang=en&currency=usd" class="${l === "en" ? "active" : ""}">EN ($)</a>
        <a href="/?${domVal ? `domain=${encodeURIComponent(domVal)}&` : ""}lang=it&currency=eur" class="${l === "it" ? "active" : ""}">IT (€)</a>
      </nav>
    </header>

    <main id="main-content">
      <div class="hero">
        <div class="pill">${t.badge}</div>
        <h1>${t.heroTitle}</h1>
        <p style="color:#94a3b8;font-size:16px;margin:0 auto;">${t.heroSub}</p>

        <form class="search-box" action="/" method="GET">
          <input type="hidden" name="lang" value="${l}">
          <input type="hidden" name="currency" value="${currency}">
          <label for="domain-input" style="position:absolute;left:-9999px;">Dominio web</label>
          <input id="domain-input" type="text" name="domain" value="${escapeHtml(domVal)}" placeholder="${t.inputPlaceholder}" required>
          <button type="submit">${t.scanBtn}</button>
        </form>
        <div style="font-size:13px;color:#94a3b8;">
          📄 <a href="/sample" style="color:#38bdf8;font-weight:600;text-decoration:none;">${t.sampleLink}</a> &nbsp;·&nbsp;
          ⚖️ <a href="/legal?lang=${l}" style="color:#94a3b8;text-decoration:underline;">${t.legalLink}</a>
        </div>
      </div>

      ${diagnosticSection}

      ${!auditData ? `
      <section style="margin-top:44px;">
        ${renderPricingGrid(t, p9, p29, p199, qBase)}
      </section>` : ""}

      <footer style="margin-top:44px;text-align:center;font-size:13px;color:#94a3b8;border-top:1px solid #1e293b;padding-top:22px;">
        <div>${t.trustLine}</div>
        <div style="margin-top:8px;">
          <a href="https://ranuk.dev/ranuk-it/" style="color:#38bdf8;text-decoration:none;">Portal Corporativo</a> &middot;
          <a href="/legal?lang=${l}" style="color:#38bdf8;text-decoration:none;">Términos y Garantía</a> &middot;
          <a href="/enterprise" style="color:#38bdf8;text-decoration:none;">API / MCP Enterprise</a> &middot;
          <a href="mailto:emilio@ranuk.dev" style="color:#38bdf8;text-decoration:none;">emilio@ranuk.dev</a>
        </div>
      </footer>
    </main>
  </div>
</body>
</html>`;
}

function renderPricingGrid(t, p9, p29, p199, qBase) {
  return `
  <div class="pricing-grid">
    <div class="p-card featured">
      <div>
        <div style="font-size:11px;font-weight:800;color:#38bdf8;letter-spacing:0.6px;">${t.t1Tag}</div>
        <h4 style="margin:6px 0;font-size:19px;color:#ffffff;">${t.t1Title}</h4>
        <div style="font-size:32px;font-weight:900;color:#ffffff;margin:8px 0;">${p9} <span style="font-size:13px;color:#94a3b8;font-weight:500;">${t.oneTime}</span></div>
        <ul style="padding-left:18px;margin:12px 0 0;color:#cbd5e1;font-size:13.5px;line-height:1.65;">
          ${t.t1Bullets.map((b) => `<li>${b}</li>`).join("")}
        </ul>
      </div>
      ${qBase("report9", t.t1Cta(p9), "background:#38bdf8;color:#082f49;")}
    </div>

    <div class="p-card" style="border-color:#10b981;">
      <div>
        <div style="font-size:11px;font-weight:800;color:#34d399;letter-spacing:0.6px;">${t.t2Tag}</div>
        <h4 style="margin:6px 0;font-size:19px;color:#ffffff;">${t.t2Title}</h4>
        <div style="font-size:32px;font-weight:900;color:#ffffff;margin:8px 0;">${p29} <span style="font-size:13px;color:#94a3b8;font-weight:500;">${t.perMonth}</span></div>
        <ul style="padding-left:18px;margin:12px 0 0;color:#cbd5e1;font-size:13.5px;line-height:1.65;">
          ${t.t2Bullets.map((b) => `<li>${b}</li>`).join("")}
        </ul>
      </div>
      ${qBase("agency29", t.t2Cta(p29), "background:#10b981;color:#052e16;")}
    </div>

    <div class="p-card">
      <div>
        <div style="font-size:11px;font-weight:800;color:#a78bfa;letter-spacing:0.6px;">${t.t3Tag}</div>
        <h4 style="margin:6px 0;font-size:19px;color:#ffffff;">${t.t3Title}</h4>
        <div style="font-size:32px;font-weight:900;color:#ffffff;margin:8px 0;">${p199} <span style="font-size:13px;color:#94a3b8;font-weight:500;">${t.turnkey}</span></div>
        <ul style="padding-left:18px;margin:12px 0 0;color:#cbd5e1;font-size:13.5px;line-height:1.65;">
          ${t.t3Bullets.map((b) => `<li>${b}</li>`).join("")}
        </ul>
      </div>
      ${qBase("fix199", t.t3Cta(p199), "background:#334155;color:#ffffff;")}
    </div>
  </div>`;
}

function shellPage({ lang = "es", title = "", body = "" }) {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <title>${escapeHtml(title)} · Ranuk IT Solutions</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif; background: #090f1d; color: #f8fafc; margin: 0; line-height: 1.55; }
    .wrap { max-width: 560px; margin: 0 auto; padding: 32px 16px 56px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 24px; }
    .muted { color: #94a3b8; font-size: 14px; }
    .btn { display: block; width: 100%; min-height: 50px; border: 0; border-radius: 10px; background: #38bdf8; color: #082f49; font: inherit; font-weight: 800; font-size: 16px; cursor: pointer; padding: 14px; margin-top: 18px; text-align: center; text-decoration: none; }
    input[type=text] { width: 100%; padding: 14px; border-radius: 10px; border: 1px solid #334155; background: #0f172a; color: #fff; font-size: 16px; margin-top: 6px; }
    label { display: block; margin-top: 14px; font-size: 14px; color: #cbd5e1; font-weight: 600; }
    a { color: #38bdf8; }
    .err { background: #450a0a; border: 1px solid #b91c1c; color: #fecaca; padding: 12px; border-radius: 10px; margin-bottom: 14px; }
  </style>
</head>
<body><main class="wrap">${body}</main></body>
</html>`;
}

function priceLabel(tier, currency, t) {
  const cfg = TIERS[tier];
  const isEur = currency === "eur";
  const cents = isEur ? cfg.eur : cfg.usd;
  const amount = Number.isInteger(cents / 100) ? String(cents / 100) : (cents / 100).toFixed(2);
  const base = isEur ? `${amount} €` : `$${amount} USD`;
  return cfg.mode === "subscription" ? `${base} ${t.perMonth}` : base;
}

// GET /checkout: los enlaces viejos de los emails llegan acá. Muestra el pedido y
// un botón POST; nunca crea una sesión de Stripe por sí solo.
function renderCheckoutConfirm({ domain, tier, lang, currency, email, src, error = "" }) {
  const l = normLang(lang);
  const t = I18N[l];
  const cfg = TIERS[tier] || TIERS.report9;
  const realTier = TIERS[tier] ? tier : "report9";
  const valid = isValidDomain(domain);
  const p = priceLabel(realTier, currency, t);
  const body = `
    <a href="/?${valid ? `domain=${encodeURIComponent(domain)}&` : ""}lang=${l}&currency=${currency}" class="muted" style="text-decoration:none;">${t.confirmBack}</a>
    <h1 style="font-size:24px;margin:14px 0;">${t.confirmTitle}</h1>
    <div class="card">
      ${error ? `<div class="err">${escapeHtml(error)}</div>` : ""}
      <div style="font-weight:800;font-size:17px;">${escapeHtml(cfg.name[l] || cfg.name.es)}</div>
      <div style="font-size:30px;font-weight:900;margin:8px 0;">${escapeHtml(p)}</div>
      <form method="POST" action="/checkout">
        <input type="hidden" name="tier" value="${realTier}">
        <input type="hidden" name="lang" value="${l}">
        <input type="hidden" name="currency" value="${escapeHtml(currency)}">
        <input type="hidden" name="src" value="${escapeHtml(CHECKOUT_SOURCES.has(src) ? src : "interstitial")}">
        ${isValidEmail(email) ? `<input type="hidden" name="email" value="${escapeHtml(email)}">` : ""}
        <label for="dom">${t.confirmFor}</label>
        <input id="dom" type="text" name="domain" value="${escapeHtml(valid ? domain : "")}" placeholder="${escapeHtml(t.inputPlaceholder)}" required inputmode="url" autocomplete="url">
        <button class="btn" type="submit">${escapeHtml(t.confirmBtn(p))}</button>
      </form>
      <p class="muted" style="margin:14px 0 0;">${t.confirmNote}</p>
    </div>
    <p class="muted" style="text-align:center;margin-top:18px;"><a href="/sample">${t.sampleLink}</a> · <a href="/legal?lang=${l}">${t.legalLink}</a></p>`;
  return shellPage({ lang: l, title: t.confirmTitle, body });
}

function renderAgencyConsole({ sessionId, lang, used, quota, error = "", active = true }) {
  const l = normLang(lang);
  const t = I18N[l];
  const body = `
    <h1 style="font-size:24px;margin:0 0 14px;">${t.agencyTitle}</h1>
    <div class="card">
      ${error ? `<div class="err">${escapeHtml(error)}</div>` : ""}
      ${active ? `
      <div class="muted">${escapeHtml(t.agencyUsed(used, quota))}</div>
      <form method="POST" action="/agency">
        <input type="hidden" name="session_id" value="${escapeHtml(sessionId)}">
        <input type="hidden" name="lang" value="${l}">
        <label for="adom">${t.agencyDomain}</label>
        <input id="adom" type="text" name="domain" placeholder="${escapeHtml(t.inputPlaceholder)}" required inputmode="url">
        <label for="aname">${t.agencyName}</label>
        <input id="aname" type="text" name="agency" maxlength="80">
        <button class="btn" type="submit"${used >= quota ? " disabled" : ""}>${t.agencyBtn}</button>
      </form>
      <p class="muted" style="margin:14px 0 0;">${t.agencyLinkNote}</p>` : `<p>${t.agencyInactive}</p>`}
    </div>`;
  return shellPage({ lang: l, title: t.agencyTitle, body });
}

// Suscripción de agencia: el session_id de Checkout es la llave. Se verifica contra
// Stripe en cada uso (suscripción active/trialing) y el cupo mensual vive en la
// metadata de la suscripción (rk_used_YYYYMM), así no hace falta KV.
async function loadAgencySubscription(env, sessionId) {
  if (!/^cs_(live|test)_[A-Za-z0-9]+$/.test(sessionId)) return { ok: false };
  const session = await retrieveCheckoutSession(env, sessionId);
  if (!session || session.mode !== "subscription" || !session.subscription) return { ok: false };
  if (!isSessionPaid(session)) return { ok: true, active: false, session, used: 0, lang: session.metadata?.lang || "es" };
  let sub;
  try {
    sub = await stripeCall(env, `/subscriptions/${encodeURIComponent(session.subscription)}`, { method: "GET" });
  } catch (err) {
    // La clave restringida puede no tener subscription_read: se da acceso por un ciclo
    // (35 días desde el pago) sin cupo forzado, en vez de dejar sin servicio a quien pagó.
    if (err && err.status === 403) {
      const withinCycle = Date.now() / 1000 - Number(session.created || 0) < 35 * 86400;
      return { ok: true, active: withinCycle, degraded: true, session, used: 0, lang: session.metadata?.lang || "es" };
    }
    throw err;
  }
  const active = sub && (sub.status === "active" || sub.status === "trialing");
  const month = new Date().toISOString().slice(0, 7).replace("-", "");
  const usedKey = `rk_used_${month}`;
  const used = Number.parseInt((sub.metadata || {})[usedKey] || "0", 10) || 0;
  return { ok: true, active, session, sub, usedKey, used, lang: session.metadata?.lang || "es" };
}

function renderLegalHtml(rawLang = "es") {
  const l = normLang(rawLang);
  const copy = {
    es: {
      title: "Garantía Contractual, SLA y Facturación Oficial — Ranuk IT Solutions",
      h1: "Términos de Servicio, SLA y Garantía de Reembolso 100%",
      p1: "<strong>Ranuk IT Solutions</strong> (fundada y dirigida técnicamente por Emilio Ranucoli · <a href='https://ranuk.dev/ranuk-it/' style='color:#38bdf8;'>ranuk.dev</a>) provee diagnósticos deterministas y remediación de código bajo la Directiva Europea de Accesibilidad (UE 2019/882 · EN 301 549 · Ley 11/2023) y US ADA Title III / WCAG 2.1 AA.",
      sla: "<ul><li><strong>Dossier Completo + Código (9 € / $9 USD):</strong> Desbloqueo inmediato en pantalla + envío automático a su correo electrónico en menos de 60 segundos.</li><li><strong>Plan Agencia Marca Blanca (29 €/mes / $29 USD/mes):</strong> Hasta 20 reportes PDF/mes personalizables con el nombre de su agencia. Cancelación libre en 1 clic sin permanencia.</li><li><strong>Remediación Llave en Mano (190 € / $199 USD):</strong> Entrega de Pull Request o aplicación directa en WordPress/Shopify en 48 horas hábiles.</li></ul>",
      refund: "<strong>Garantía Total de 7 Días:</strong> Si el informe no identifica hallazgos verificables o si nuestra remediación no eleva el puntaje a ≥ 92/100, emitimos el reembolso íntegro del 100% vía Stripe sin preguntas escribiendo a <a href='mailto:emilio@ranuk.dev' style='color:#38bdf8;'>emilio@ranuk.dev</a>.",
    },
    en: {
      title: "Service Level Agreement (SLA), Tax Invoicing & 100% Refund Guarantee — Ranuk IT Solutions",
      h1: "Terms of Service, SLA & 100% Money-Back Guarantee",
      p1: "<strong>Ranuk IT Solutions</strong> (led by Principal Engineer Emilio Ranucoli · <a href='https://ranuk.dev/ranuk-it/' style='color:#38bdf8;'>ranuk.dev</a>) delivers deterministic web accessibility audits and turnkey code remediation aligned with US ADA Title III, Section 508, and EU Directive 2019/882 (EAA / WCAG 2.1 AA).",
      sla: "<ul><li><strong>Full Audit PDF + Code ($9 USD / 9 €):</strong> Instant on-screen unlock + automated email delivery within 60 seconds, accompanied by an official Stripe tax invoice.</li><li><strong>Agency White-Label Pass ($29 USD/mo):</strong> Up to 20 white-label client PDF audits per month. Cancel anytime in 1 click.</li><li><strong>Turnkey Code Remediation ($199 USD / 190 €):</strong> GitHub Pull Request or direct WordPress/Shopify patch delivered within 48 business hours.</li></ul>",
      refund: "<strong>7-Day 100% Money-Back Guarantee:</strong> If our report fails to provide verifiable code-level findings or our turnkey patch does not bring your page score to ≥ 92/100, email <a href='mailto:emilio@ranuk.dev' style='color:#38bdf8;'>emilio@ranuk.dev</a> for an immediate 100% refund.",
    },
    it: {
      title: "Garanzia Contrattuale, SLA e Fatturazione Ufficiale — Ranuk IT Solutions",
      h1: "Termini di Servizio, SLA e Garanzia Soddisfatti o Rimborsati 100%",
      p1: "<strong>Ranuk IT Solutions</strong> (fondata da Emilio Ranucoli · <a href='https://ranuk.dev/ranuk-it/' style='color:#38bdf8;'>ranuk.dev</a>) fornisce audit tecnici deterministici e adeguamento del codice secondo l'European Accessibility Act (Direttiva UE 2019/882 · EN 301 549) e WCAG 2.1 Livello AA.",
      sla: "<ul><li><strong>Report Completo PDF + Codice (9 € / $9 USD):</strong> Sblocco immediato a schermo + invio via email entro 60 secondi con ricevuta/fattura Stripe.</li><li><strong>Piano Agenzia White-Label (29 €/mese):</strong> Fino a 20 report PDF/mese personalizzati con il nome della tua agenzia, disdicibile in qualsiasi momento.</li><li><strong>Adeguamento Chiavi in Mano (190 € / $199 USD):</strong> Intervento completo su WordPress, Shopify o codice sorgente entro 48 ore lavorative.</li></ul>",
      refund: "<strong>Garanzia Integrale 7 Giorni:</strong> Se il report non rileva barriere reali verificabili o il nostro intervento non porta il punteggio a ≥ 92/100, rimborsiamo il 100% dell'importo scrivendo a <a href='mailto:emilio@ranuk.dev' style='color:#38bdf8;'>emilio@ranuk.dev</a>.",
    },
  }[l];

  return `<!DOCTYPE html>
<html lang="${l}">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${copy.title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background:#090f1d; color:#e2e8f0; margin:0; padding:40px 20px; line-height:1.65; }
    .box { max-width:760px; margin:0 auto; background:#1e293b; border:1px solid #334155; border-radius:14px; padding:36px; }
    h1 { color:#fff; margin-top:0; font-size:25px; }
    .langs a { color:#38bdf8; margin-right:12px; font-weight:700; text-decoration:none; font-size:13px; }
  </style>
</head>
<body>
  <div class="box">
    <div class="langs" style="margin-bottom:16px;">
      <a href="/legal?lang=es">🇪🇸 Español</a> <a href="/legal?lang=en">🇺🇸 English</a> <a href="/legal?lang=it">🇮🇹 Italiano</a> · <a href="/">← Volver al Escáner</a>
    </div>
    <h1>${copy.h1}</h1>
    <p>${copy.p1}</p>
    <h2 style="font-size:18px;color:#38bdf8;">Planes, Entregables y SLA</h2>
    ${copy.sla}
    <div style="background:#0f172a;border-left:4px solid #10b981;padding:16px;border-radius:8px;margin-top:20px;">${copy.refund}</div>
  </div>
</body>
</html>`;
}

const SAMPLE_DATA = {
  domain: "ejemplo-ecommerce-europa.es",
  url: "https://ejemplo-ecommerce-europa.es",
  score: 54,
  htmlKb: 268.4,
  scriptCount: 31,
  total_checks: 10,
  timestamp: new Date().toISOString(),
  findings: [
    {
      criterion: "WCAG 1.1.1 · Directiva UE 2019/882 (Nivel A)",
      severity: "Critical",
      issue: '9 imágenes de catálogo y banners carecen de atributo "alt" descriptivo.',
      impact: "Bloquea la comprensión del catálogo para lectores de pantalla y constituye la infracción #1 en auditorías EAA/ADA.",
      code_before: '<img src="/uploads/banner-otono-2026.webp" class="hero-img">',
      code_after: '<img src="/uploads/banner-otono-2026.webp" alt="Colección Otoño 2026 — Envío 24h en Península" class="hero-img">',
      remediation: 'Agregar alt="..." descriptivo en fotos de producto y alt="" en iconos decorativos.',
      effort: "25 min",
    },
    {
      criterion: "WCAG 3.3.2 · Checkout & Captación (Nivel A)",
      severity: "High",
      issue: "3 campos del formulario de contacto y newsletter no tienen etiqueta <label for> ni aria-label.",
      impact: "Impide a usuarios con asistencia de voz o lector de pantalla suscribirse o finalizar una consulta comercial.",
      code_before: '<input type="email" name="customer_email" placeholder="Introduce tu email">',
      code_after: '<label for="customer_email">Correo electrónico</label>\n<input type="email" id="customer_email" name="customer_email" autocomplete="email">',
      remediation: "Asociar cada input mediante id único y <label for> explícito.",
      effort: "15 min",
    },
    {
      criterion: "WCAG 1.4.4 · Escalado Móvil 200% (Nivel AA)",
      severity: "High",
      issue: "La cabecera meta viewport bloquea el zoom táctil con maximum-scale=1.",
      impact: "Incumplimiento directo de Nivel AA que impide ampliar precios y condiciones legales en smartphones.",
      code_before: '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
      code_after: '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
      remediation: "Eliminar maximum-scale=1 y user-scalable=no en el template base.",
      effort: "5 min",
    },
    {
      criterion: "WCAG 4.1.2 · Controles Interactivos Móviles (Nivel A)",
      severity: "High",
      issue: "4 botones de icono (menú hamburguesa, lupa, carrito y WhatsApp) carecen de aria-label.",
      impact: "Se anuncian simplemente como 'botón' sin indicar su acción al usuario.",
      code_before: '<button class="header-cart-toggle"><svg>...</svg></button>',
      code_after: '<button class="header-cart-toggle" aria-label="Abrir bolsa de compra"><svg aria-hidden="true">...</svg></button>',
      remediation: "Incorporar aria-label claro en botones de solo icono.",
      effort: "15 min",
    },
  ],
  passes: [
    { check: 'WCAG 3.1.1 — Atributo de idioma declarado (<html lang="es">)', criterion: "WCAG 3.1.1" },
    { check: "WCAG 2.4.2 — Etiqueta <title> descriptiva presente", criterion: "WCAG 2.4.2" },
    { check: "WCAG 1.3.1 — Encabezado principal <h1> único y semántico", criterion: "WCAG 1.3.1" },
  ],
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const acceptLang = request.headers.get("Accept-Language") || "";

    try {
      if (path === "/health") {
        return new Response(JSON.stringify({ ok: true, service: "ranuk-audit", version: "3.0.0", timestamp: new Date().toISOString() }), {
          headers: { "Content-Type": "application/json" },
        });
      }

      if (path === "/robots.txt") {
        return new Response("User-agent: *\nDisallow: /mcp\nDisallow: /api/\nDisallow: /checkout\nDisallow: /success\nDisallow: /agency\n\nSitemap: https://audit.ranuk.dev/sitemap.xml\n", {
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" },
        });
      }

      // IndexNow (Bing/Yandex/Seznam): la clave es pública por diseño.
      if (path === "/f7bf22e908380caffdbf131b50865839.txt") {
        return new Response("f7bf22e908380caffdbf131b50865839", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }

      if (path === "/sitemap.xml") {
        return new Response(sitemapXml(), {
          headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=86400" },
        });
      }

      if (path === "/sample") {
        const agency = (url.searchParams.get("agency") || "").trim();
        return new Response(renderReportHtml(SAMPLE_DATA, { forEmail: false, agencyName: agency, isSample: true }), {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=1800" },
        });
      }

      if (path === "/legal" || path === "/terms") {
        const l = normLang(url.searchParams.get("lang"), acceptLang);
        return new Response(renderLegalHtml(l), {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" },
        });
      }

      if (path === "/api/audit" && request.method === "GET") {
        // 04/12/2026: los mismos hallazgos que ve el visitante en "/", en JSON, para que el mail de
        // ADA nombre lo que encontramos en SU sitio en vez de "una cosa que vi".
        const cleanDom = sanitizeDomain((url.searchParams.get("domain") || "").trim());
        if (!cleanDom || !cleanDom.includes(".")) {
          return new Response(JSON.stringify({ error: "domain" }), { status: 400, headers: { "Content-Type": "application/json" } });
        }
        const l = normLang(url.searchParams.get("lang") || "", acceptLang);
        const cacheKey = new Request(`${url.origin}/__audit_cache/${encodeURIComponent(cleanDom)}/${l}`);
        let data = null;
        const hit = await caches.default.match(cacheKey);
        if (hit) {
          data = await hit.json();
        } else {
          data = await runWebAudit(cleanDom, l);
          ctx.waitUntil(caches.default.put(cacheKey, new Response(JSON.stringify(data), {
            headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
          })));
        }
        return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      }

      if (path === "/") {
        const rawDom = (url.searchParams.get("domain") || "").trim();
        // 04/12/2026: registro de aperturas del diagnóstico. Sin esto no se sabía si alguno de los
        // ~800 prospectos de ADA abrió el link. Se guarda en KV (90 días) con lo justo para separar
        // personas de escáneres de seguridad del correo (ASN, UA): el filtrado fino se hace en la Mac.
        if (rawDom && env.CLICKS) {
          const ua = request.headers.get("user-agent") || "";
          const cf = request.cf || {};
          const meta = {
            d: sanitizeDomain(rawDom), cc: cf.country || "", asn: cf.asn || 0,
            org: String(cf.asOrganization || "").slice(0, 60), ua: ua.slice(0, 120),
            ref: (request.headers.get("referer") || "").slice(0, 80), lang: url.searchParams.get("lang") || "",
          };
          ctx.waitUntil(env.CLICKS.put(`c:${Date.now()}:${meta.d}`, "", { expirationTtl: 7776000, metadata: meta }).catch(() => {}));
        }
        const rawLang = url.searchParams.get("lang") || "";
        const l = normLang(rawLang, acceptLang);
        const cur = defaultCurrency(url.searchParams.get("currency"), rawLang || l);
        const email = (url.searchParams.get("email") || "").trim();

        let auditData = null;
        if (rawDom) {
          const cleanDom = sanitizeDomain(rawDom);
          if (cleanDom && cleanDom.includes(".")) {
            const cacheKey = new Request(`${url.origin}/__audit_cache/${encodeURIComponent(cleanDom)}/${l}`);
            const cache = caches.default;
            let cachedRes = await cache.match(cacheKey);
            if (cachedRes) {
              auditData = await cachedRes.json();
            } else {
              auditData = await runWebAudit(cleanDom, l);
              ctx.waitUntil(
                cache.put(
                  cacheKey,
                  new Response(JSON.stringify(auditData), {
                    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
                  })
                )
              );
            }
          }
        }

        return new Response(renderInteractivePortal({ auditData, lang: l, currency: cur, email }), {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      if (path === "/checkout" && request.method === "GET") {
        const rawLang = url.searchParams.get("lang") || "";
        const l = normLang(rawLang, acceptLang);
        return new Response(renderCheckoutConfirm({
          domain: sanitizeDomain(url.searchParams.get("domain") || ""),
          tier: (url.searchParams.get("tier") || "report9").trim(),
          lang: l,
          currency: defaultCurrency(url.searchParams.get("currency"), rawLang || l),
          email: (url.searchParams.get("email") || "").trim(),
          src: (url.searchParams.get("src") || "email").trim(),
        }), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
      }

      if (path === "/checkout" && request.method === "POST") {
        const form = await request.formData().catch(() => null);
        const get = (k) => String((form && form.get(k)) || "").trim();
        const rawLang = get("lang");
        const l = normLang(rawLang, acceptLang);
        const currency = defaultCurrency(get("currency"), rawLang || l);
        const domain = sanitizeDomain(get("domain"));
        const tier = TIERS[get("tier")] ? get("tier") : "report9";
        const email = get("email");
        const src = get("src");
        if (!isValidDomain(domain)) {
          return new Response(renderCheckoutConfirm({ domain: "", tier, lang: l, currency, email, src, error: I18N[l].badDomain }), {
            status: 400,
            headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
          });
        }
        const baseOrigin = env.SITE_URL || url.origin;
        const session = await createCheckoutSession(env, {
          domain,
          email,
          lang: l,
          currency,
          tier,
          agency: get("agency"),
          src,
          successUrl: `${baseOrigin}/success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${baseOrigin}/?domain=${encodeURIComponent(domain)}&lang=${l}&currency=${currency}${isValidEmail(email) ? `&email=${encodeURIComponent(email)}` : ""}`,
        });
        return Response.redirect(session.url, 303);
      }

      if (path === "/api/webhook" && request.method === "POST") {
        const signature = request.headers.get("Stripe-Signature");
        const payloadText = await request.text();
        const isValid = await verifyWebhookSignature(signature, payloadText, env.STRIPE_WEBHOOK_SECRET);
        if (!isValid) return new Response("Invalid signature", { status: 400 });

        const event = JSON.parse(payloadText);
        const job = fulfillmentJob(event);
        if (job) ctx.waitUntil(runFulfillment(env, job, url.origin));
        return new Response(JSON.stringify({ received: true, fulfil: Boolean(job) }), { headers: { "Content-Type": "application/json" } });
      }

      if (path === "/success") {
        const sessionId = (url.searchParams.get("session_id") || "").trim();
        if (!/^cs_(live|test)_[A-Za-z0-9]+$/.test(sessionId)) {
          return Response.redirect(`${url.origin}/`, 302);
        }
        let session = null;
        try {
          session = await retrieveCheckoutSession(env, sessionId);
        } catch (e) {
          return new Response("Sesión de pago no encontrada o inválida.", { status: 403 });
        }
        if (!isSessionPaid(session)) {
          return Response.redirect(`${url.origin}/?domain=${encodeURIComponent(session.client_reference_id || "")}`, 302);
        }
        const domain = sanitizeDomain(session.client_reference_id || session.metadata?.domain || "");
        const lang = session.metadata?.lang || "es";
        if (session.mode === "subscription") {
          const agencyState = await loadAgencySubscription(env, sessionId).catch(() => ({ ok: false }));
          return new Response(renderAgencyConsole({ sessionId, lang, used: agencyState.used || 0, quota: AGENCY_MONTHLY_QUOTA, active: Boolean(agencyState.active) }), {
            headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
          });
        }
        const auditData = await runWebAudit(domain, lang);
        return new Response(renderReportHtml(auditData, { forEmail: false, agencyName: session.metadata?.agency || "" }), {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
        });
      }

      if (path === "/agency") {
        const form = request.method === "POST" ? await request.formData().catch(() => null) : null;
        const get = (k) => String((form && form.get(k)) || url.searchParams.get(k) || "").trim();
        const sessionId = get("session_id");
        const state = await loadAgencySubscription(env, sessionId).catch(() => ({ ok: false }));
        if (!state.ok) return new Response("Not found", { status: 404 });
        const lang = normLang(get("lang") || state.lang, acceptLang);
        const html = (o) => new Response(renderAgencyConsole({ sessionId, lang, used: state.used, quota: AGENCY_MONTHLY_QUOTA, active: state.active, ...o }), {
          status: o && o.status ? o.status : 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
        });
        if (request.method !== "POST" || !state.active) return html({});
        if (state.used >= AGENCY_MONTHLY_QUOTA) return html({ error: I18N[lang].agencyQuota, status: 429 });
        const domain = sanitizeDomain(get("domain"));
        if (!isValidDomain(domain)) return html({ error: I18N[lang].badDomain, status: 400 });
        const agencyName = get("agency").slice(0, 80);
        // Primero se descuenta el cupo (si la clave tiene permiso de suscripciones).
        if (!state.degraded) {
          await stripeCall(env, `/subscriptions/${encodeURIComponent(state.sub.id)}`, { body: { metadata: { [state.usedKey]: String(state.used + 1) } } });
        }
        const auditData = await runWebAudit(domain, lang);
        return new Response(renderReportHtml(auditData, { forEmail: false, agencyName }), {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
        });
      }

      if (path === "/badge.js") {
        const domain = sanitizeDomain(url.searchParams.get("domain") || "verified-domain");
        const badgeJs = `(function(){var a=document.createElement('a');a.href='https://audit.ranuk.dev/?domain=${domain}';a.target='_blank';a.rel='noopener';a.style.cssText='position:fixed;bottom:14px;right:14px;z-index:9999;background:#0f172a;color:#f8fafc;padding:6px 12px;border-radius:999px;font:600 12px/1.2 system-ui,sans-serif;text-decoration:none;border:1px solid #334155;box-shadow:0 4px 12px rgba(0,0,0,.25);';a.textContent='🛡️ WCAG 2.1 / EAA Audited by Ranuk';document.body.appendChild(a);})();`;
        return new Response(badgeJs, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
      }

      if (path === "/.well-known/mcp.json" || path === "/mcp") {
        const wallet = env.BASE_USDC_WALLET || "0x49Bd76E1Fab952D9D897f98D4DaD879Ad487d456";
        const corsHeaders = {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Payment-Proof",
        };
        if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
        const tools = [
          {
            name: "wcag_quick_scan",
            description: "Run live WCAG 2.1 AA / EAA EN 301 549 scan on a domain and return real barriers + $9 instant unlock link.",
            inputSchema: { type: "object", properties: { domain: { type: "string" }, locale: { type: "string", default: "en" } }, required: ["domain"] },
          },
        ];
        if (request.method === "GET") {
          return new Response(JSON.stringify({ protocol: "mcp", protocolVersion: "2024-11-05", serverInfo: { name: "ranuk-mcp-web-audit", version: "3.0.0", homepage: "https://audit.ranuk.dev" }, x402_settlement: { network: "base-mainnet", chain_id: 8453, recipient_wallet: wallet }, tools }, null, 2), { headers: corsHeaders });
        }
        if (request.method === "POST") {
          const body = await request.json().catch(() => ({}));
          const reqId = body.id ?? 1;
          if (body.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id: reqId, result: { protocolVersion: "2024-11-05", serverInfo: { name: "ranuk-mcp-web-audit", version: "3.0.0" }, capabilities: { tools: { listChanged: false } } } }), { headers: corsHeaders });
          if (body.method === "tools/list") return new Response(JSON.stringify({ jsonrpc: "2.0", id: reqId, result: { tools } }), { headers: corsHeaders });
          if (body.method === "tools/call") {
            const d = sanitizeDomain(body.params?.arguments?.domain || "example.com");
            const auditData = await runWebAudit(d, body.params?.arguments?.locale || "en");
            return new Response(JSON.stringify({
              jsonrpc: "2.0",
              id: reqId,
              result: {
                isError: false,
                content: [{ type: "text", text: JSON.stringify({ domain: auditData.domain, score: auditData.score, barriers_count: auditData.findings.length, preview: auditData.findings.slice(0, 2), interactive_report_url: `${url.origin}/?domain=${encodeURIComponent(d)}`, unlock_9_usd_checkout: `${url.origin}/checkout?domain=${encodeURIComponent(d)}&tier=report9&currency=usd&src=mcp` }) }],
              },
            }), { headers: corsHeaders });
          }
        }
      }

      if (path === "/enterprise") {
        return Response.redirect("https://ranuk.dev/ranuk-it/", 302);
      }

      return new Response("Not found", { status: 404 });
    } catch (err) {
      return new Response(`Server error: ${err.message || "unknown"}`, { status: 500 });
    }
  },
};