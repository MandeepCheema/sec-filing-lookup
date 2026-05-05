/**
 * BUILDER OUTPUT SPEC — every auto-generated API must conform to this template.
 *
 * Required invariants (the LLM fills in sections marked [IMPLEMENT]):
 *   1. Standardized JSON error envelope — same shape on every error, every API
 *   2. Input validation before any processing
 *   3. Rate limiting via KV (10 req/min free tier, 60 req/min paid)
 *   4. No persistent state — stateless only
 *   5. All responses include X-RateLimit-* headers
 */

// ─── [IMPLEMENT] API metadata ────────────────────────────────────────────────
const API_NAME = "sec-filing-lookup";
const API_VERSION = "1.0.0";
// Rate limit buckets: requests allowed per 60-second window per IP
const RATE_LIMITS = { free: 10, basic: 60, pro: 300, ultra: 1000 };

// ─── Error envelope ───────────────────────────────────────────────────────────
function errorResponse(status, code, message, details = null) {
  const body = { error: { code, message } };
  if (details) body.error.details = details;
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function successResponse(data, meta = {}) {
  return new Response(
    JSON.stringify({ data, meta: { api: API_NAME, version: API_VERSION, ...meta } }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

// ─── Rate limiter (Cloudflare KV) ────────────────────────────────────────────
async function checkRateLimit(env, ip, tier) {
  const limit = RATE_LIMITS[tier] ?? RATE_LIMITS.free;
  const key = `rl:${ip}:${Math.floor(Date.now() / 60000)}`;

  const current = parseInt((await env.RATE_LIMIT_KV.get(key)) ?? "0");
  if (current >= limit) {
    return { allowed: false, current, limit };
  }

  await env.RATE_LIMIT_KV.put(key, String(current + 1), { expirationTtl: 120 });
  return { allowed: true, current: current + 1, limit };
}

function rateLimitHeaders(current, limit) {
  return {
    "X-RateLimit-Limit": String(limit),
    "X-RateLimit-Remaining": String(Math.max(0, limit - current)),
    "X-RateLimit-Reset": String(Math.ceil(Date.now() / 60000) * 60),
  };
}

// ─── [IMPLEMENT] Input schema ─────────────────────────────────────────────────
// Define every accepted parameter: name, type, required, constraints.
// The LLM must fill this in based on the API's purpose.
const INPUT_SCHEMA = {
  companyName: { type: "string", required: true, description: "Company name to search (e.g. 'Apple')" },
  formType:    { type: "string", required: false, description: "SEC form type filter (e.g. '10-K', '10-Q', '8-K')" },
  limit:       { type: "number", required: false, default: 10, description: "Max filings to return (1–40)" },
};

function validateInput(params) {
  const errors = [];
  const validated = {};

  for (const [name, rules] of Object.entries(INPUT_SCHEMA)) {
    const raw = params.get(name) ?? params[name];

    if (rules.required && (raw === null || raw === undefined || raw === "")) {
      errors.push({ field: name, message: `'${name}' is required` });
      continue;
    }

    if (raw === null || raw === undefined) {
      if ("default" in rules) validated[name] = rules.default;
      continue;
    }

    if (rules.type === "integer") {
      const n = parseInt(raw, 10);
      if (isNaN(n)) { errors.push({ field: name, message: `'${name}' must be an integer` }); continue; }
      if (rules.min !== undefined && n < rules.min) { errors.push({ field: name, message: `'${name}' min is ${rules.min}` }); continue; }
      if (rules.max !== undefined && n > rules.max) { errors.push({ field: name, message: `'${name}' max is ${rules.max}` }); continue; }
      validated[name] = n;
    } else if (rules.type === "string") {
      const s = String(raw);
      if (rules.maxLength && s.length > rules.maxLength) { errors.push({ field: name, message: `'${name}' exceeds max length ${rules.maxLength}` }); continue; }
      if (rules.enum && !rules.enum.includes(s)) { errors.push({ field: name, message: `'${name}' must be one of: ${rules.enum.join(", ")}` }); continue; }
      validated[name] = s;
    } else {
      validated[name] = raw;
    }
  }

  return { valid: errors.length === 0, errors, validated };
}

// ─── [IMPLEMENT] Core logic ───────────────────────────────────────────────────
// This is the only section that changes per API. Everything above is fixed.
// The LLM receives: validated (clean, type-safe params), env (KV bindings).
// It must return: { data: <any>, meta: <optional object> }
// It must NOT: call external APIs that require auth, write to persistent storage,
//              or return raw strings — always return structured objects.
async function coreLogic(validated, env) {
  const { companyName, formType, limit = 10 } = validated;
  const maxResults = Math.min(Math.max(parseInt(limit) || 10, 1), 40);
  const UA = { "User-Agent": "sec-filing-lookup/1.0 contact@example.com" };

  // Step 1: resolve company name → CIK via EDGAR ticker index
  const tickerRes = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: UA })
    .catch(() => { throw { status: 502, message: "Failed to reach EDGAR company index" }; });
  if (!tickerRes.ok) throw { status: 502, message: `EDGAR index error: ${tickerRes.status}` };

  const tickers = await tickerRes.json();
  const query = companyName.toLowerCase().trim();

  const matches = Object.values(tickers)
    .filter(c => c.title.toLowerCase().includes(query))
    .slice(0, 5);

  if (!matches.length) throw { status: 404, message: `No companies found matching "${companyName}"` };

  // Step 2: fetch submissions for the top match
  const company = matches[0];
  const paddedCIK = String(company.cik_str).padStart(10, "0");

  const subRes = await fetch(`https://data.sec.gov/submissions/CIK${paddedCIK}.json`, { headers: UA })
    .catch(() => { throw { status: 502, message: "Failed to fetch EDGAR submissions" }; });
  if (!subRes.ok) throw { status: 502, message: `EDGAR submissions error: ${subRes.status}` };

  const submissions = await subRes.json();
  const { recent } = submissions.filings;

  // Step 3: extract and filter filings from parallel arrays
  const filings = [];
  for (let i = 0; i < recent.form.length && filings.length < maxResults; i++) {
    if (formType && recent.form[i] !== formType.toUpperCase()) continue;
    const accNo = recent.accessionNumber[i];
    filings.push({
      accessionNumber: accNo,
      filingDate:      recent.filingDate[i],
      form:            recent.form[i],
      primaryDocument: recent.primaryDocument[i],
      description:     recent.primaryDocDescription[i] || null,
      url: `https://www.sec.gov/Archives/edgar/data/${company.cik_str}/${accNo.replace(/-/g, "")}/`,
    });
  }

  return {
    data: {
      company: {
        name:                 submissions.name,
        cik:                  company.cik_str,
        ticker:               company.ticker,
        sic:                  submissions.sic,
        sicDescription:       submissions.sicDescription,
        stateOfIncorporation: submissions.stateOfIncorporation,
      },
      filings,
      alternativeMatches: matches.slice(1).map(m => ({ name: m.title, cik: m.cik_str, ticker: m.ticker })),
    },
    meta: {
      query:                { companyName, formType: formType || null, limit: maxResults },
      totalFilingsReturned: filings.length,
      source:               "data.sec.gov/submissions",
    },
  };
}

// ─── Request handler (do not modify below this line) ─────────────────────────
export default {
  async fetch(request, env) {
    const { method, url } = request;
    const { pathname, searchParams } = new URL(url);

    // Health check — RapidAPI pings this before listing approval
    if (pathname === "/health") {
      return new Response(JSON.stringify({ status: "ok", api: API_NAME, version: API_VERSION }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method !== "GET") {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Only GET requests are supported");
    }

    // Tier detection from RapidAPI subscription header
    const tier = (request.headers.get("X-RapidAPI-Subscription") ?? "free").toLowerCase();
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";

    // Rate limit check
    const rl = await checkRateLimit(env, ip, tier);
    const rlHeaders = rateLimitHeaders(rl.current, rl.limit);

    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Upgrade your plan for higher limits.", retryAfter: 60 } }),
        { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "60", ...rlHeaders } }
      );
    }

    // Input validation
    const { valid, errors, validated } = validateInput(searchParams);
    if (!valid) {
      return new Response(
        JSON.stringify({ error: { code: "INVALID_PARAMS", message: "Request validation failed", details: errors } }),
        { status: 400, headers: { "Content-Type": "application/json", ...rlHeaders } }
      );
    }

    // Core logic execution
    try {
      const { data, meta } = await coreLogic(validated, env);
      const res = successResponse(data, meta);
      for (const [k, v] of Object.entries(rlHeaders)) res.headers.set(k, v);
      return res;
    } catch (err) {
      // Never leak stack traces or internal messages to callers
      console.error(`[${API_NAME}] Internal error:`, err);
      return new Response(
        JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred. Please try again." } }),
        { status: 500, headers: { "Content-Type": "application/json", ...rlHeaders } }
      );
    }
  },
};
