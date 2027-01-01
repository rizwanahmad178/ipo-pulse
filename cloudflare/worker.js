const API = "https://fin.ejiapi.com";
const ALLOWED_ORIGIN = "https://rizwanahmad178.github.io";

function cors() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

async function apiGet(path, key) {
  const response = await fetch(API + path, {
    headers: { "x-api-key": key, "Accept": "application/json" }
  });
  const body = await response.json();
  if (!response.ok || body.status !== "success") {
    throw new Error(body.detail || body.message || ("Provider HTTP " + response.status));
  }
  return body.data;
}

function n(v) {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}
function cat(categories, terms) {
  const row = (categories || []).find(x => {
    const name = String(x.category || "").toLowerCase();
    return terms.some(t => name.includes(t));
  });
  return row ? n(row.times) : null;
}
function issueBase(x) {
  const low = n(x.priceBandLow), high = n(x.priceBandHigh);
  return {
    segment: x.segment || "",
    name: x.company || "Name unavailable",
    symbol: x.symbol || "",
    openDate: x.openDate || "",
    closeDate: x.closeDate || "",
    priceBand: low !== null && high !== null ? (low === high ? "₹" + low : "₹" + low + "–₹" + high) : "Not announced",
    subscription: { total: n(x.subscriptionTimes) },
    subscriptionHistory: [],
    source: "NSE via EJI API"
  };
}
function unwrapHistory(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.history)) return data.history;
  return data ? [data] : [];
}
function snapshot(s) {
  const categories = s.categories || [];
  return {
    day: s.asOf || "Latest",
    qib: cat(categories, ["qualified institutional", "(qib", "qibs"]),
    nii: cat(categories, ["non-institutional", "(nii", "niis"]),
    retail: cat(categories, ["retail individual", "retail", "(rii"]),
    total: n(s.totalTimes)
  };
}
function normalizeCompany(v) {
  return String(v || "").toLowerCase()
    .replace(/\\b(private|limited|ltd|pvt|incorporated|inc|corporation|corp|company|co)\\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}
function matchName(a, b) {
  const x = normalizeCompany(a), y = normalizeCompany(b);
  return Boolean(x && y && (x === y || x.includes(y) || y.includes(x)));
}

async function addSubscription(issue, key) {
  if (!issue.symbol) return issue;
  try {
    const data = await apiGet("/api/ipo/" + encodeURIComponent(issue.symbol) + "/subscription?history=true", key);
    const rows = unwrapHistory(data).map(snapshot);
    issue.subscriptionHistory = rows;
    const latest = rows[rows.length - 1];
    if (latest) {
      if (latest.total !== null) issue.subscription = { total: latest.total };
      issue.subscriptionBreakdown = { qib: latest.qib, nii: latest.nii, retail: latest.retail };
    }
  } catch (_) {
    issue.subscriptionNote = "Subscription history unavailable from provider";
  }
  return issue;
}

async function buildSnapshot(key) {
  const [openRows, upcomingRows, closedRows, listedRows, gmpRows] = await Promise.all([
    apiGet("/api/ipo?status=open&segment=mainboard&limit=100", key),
    apiGet("/api/ipo?status=upcoming&segment=mainboard&limit=100", key),
    apiGet("/api/ipo?status=closed&segment=mainboard&limit=100", key),
    apiGet("/api/ipo?status=listed&segment=mainboard&limit=100", key),
    apiGet("/api/ipo/gmp?days=90", key).catch(() => [])
  ]);
  const mainboardOnly = rows => (rows || []).filter(x => !x.segment || String(x.segment).toLowerCase() === "mainboard");
  const activeRaw = [...mainboardOnly(openRows), ...mainboardOnly(upcomingRows)];
  const active = activeRaw.map(issueBase);
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const recentClosed = [
    ...mainboardOnly(closedRows).filter(x => x.closeDate && x.closeDate >= cutoff),
    ...mainboardOnly(listedRows).filter(x => (x.listingDate && x.listingDate >= cutoff) || (x.closeDate && x.closeDate >= cutoff))
  ];
  const seenClosed = new Set();
  const closed = recentClosed
    .filter(x => {
      const key = String(x.symbol || x.company || "") + "|" + String(x.openDate || "");
      if (seenClosed.has(key)) return false;
      seenClosed.add(key);
      return true;
    })
    .map(x => ({
      ...issueBase(x),
      allotmentDate: x.allotmentDate || "",
      dematDate: x.refundDate || "",
      listingDate: x.listingDate || "",
      allotmentStatus: x.status === "listed" ? "Listed" : (x.allotmentDate ? "Allotment date announced" : "Bidding closed"),
      subscriptionBreakdown: {},
      subscriptionHistory: [],
      gmpHistory: [],
      sources: [{ label: "NSE data via EJI API", url: "https://fin.ejiapi.com/ipo/docs" }]
    }));

  // Keep the request count bounded while enriching a useful sample of recent issues.
  const enrichedActive = await Promise.all(active.slice(0, 10).map(x => addSubscription(x, key)));
  const closedToEnrich = await Promise.all(closed.slice(0, 20).map(x => addSubscription(x, key)));
  const enrichedClosed = [
    ...closedToEnrich,
    ...closed.slice(20).map(issue => ({
      ...issue,
      subscriptionNote: "Historical subscription enrichment is limited to the 20 most recent issues."
    }))
  ];
  const recentGmp = (gmpRows || []).filter(g => {
    const board = String(g.board || "").toLowerCase();
    return !board.includes("sme") && (board === "" || board === "ipo" || board.includes("mainboard"));
  });

  for (const issue of [...enrichedActive, ...enrichedClosed]) {
    const matches = recentGmp.filter(g =>
      (issue.symbol && g.symbol && issue.symbol.toLowerCase() === String(g.symbol).toLowerCase()) ||
      matchName(issue.name, g.name)
    );
    const observations = matches.map(g => {
      const value = n(g.gmp);
      const low = n(g.gmpLow), high = n(g.gmpHigh);
      const fallback = low !== null && high !== null && (low !== 0 || high !== 0)
        ? (low === high ? "₹" + low : "₹" + low + "–₹" + high)
        : null;
      if (value === null && !fallback) return null;
      return {
        value: value !== null ? "₹" + value : fallback,
        observedAt: g.asOf || "",
        percent: n(g.gmpPct),
        source: g.source || "Third-party GMP source",
        sourceUrl: "https://www.investorgain.com/"
      };
    }).filter(Boolean).sort((a, b) => String(a.observedAt).localeCompare(String(b.observedAt)));
    if (enrichedClosed.some(x => x.symbol === issue.symbol)) issue.gmpHistory = observations;
    else if (observations.length) {
      const latest = observations[observations.length - 1];
      issue.gmp = { value: latest.value, source: latest.source, updatedAt: latest.observedAt };
    }
  }

  return {
    updatedAt: new Date().toISOString(),
    diagnostics: {
      openMainboardCount: mainboardOnly(openRows).length,
      upcomingMainboardCount: mainboardOnly(upcomingRows).length,
      closedMainboardCount: mainboardOnly(closedRows).length,
      listedMainboardCount: mainboardOnly(listedRows).length,
      gmpRowsReceived: (gmpRows || []).length,
      gmpRowsWithValues: recentGmp.filter(g => n(g.gmp) !== null || (n(g.gmpLow) !== null && n(g.gmpHigh) !== null && (n(g.gmpLow) !== 0 || n(g.gmpHigh) !== 0))).length,
      gmpMatchedIssueCount: [...enrichedActive, ...enrichedClosed].filter(issue => recentGmp.some(g => ((issue.symbol && g.symbol && issue.symbol.toLowerCase() === String(g.symbol).toLowerCase()) || matchName(issue.name, g.name)) && (n(g.gmp) !== null || n(g.gmpLow) !== null || n(g.gmpHigh) !== null))).length,
      subscriptionEnrichedClosedCount: closedToEnrich.length,
      recentClosedCount: closed.length
    },
    source: "NSE data via EJI API; GMP from Investorgain (unofficial)",
    disclaimer: "GMP is an unofficial off-exchange estimate, not a regulated price or forecast. IPO information can be delayed; verify dates and figures with NSE and the issuer.",
    ipos: enrichedActive,
    closed: enrichedClosed
  };
}

export default {
  async fetch(request, env) {
    const headers = cors();
    if (request.method === "OPTIONS") return new Response(null, { headers });
    const url = new URL(request.url);
    if (url.pathname !== "/api/snapshot" || request.method !== "GET") {
      return new Response("Not found", { status: 404, headers });
    }
    if (!env.EJI_API_KEY) {
      return Response.json({ error: "EJI_API_KEY is not configured" }, { status: 503, headers });
    }
    try {
      const cache = caches.default;
      const cacheKey = new Request("https://ipo-pulse-cache.local/api/snapshot-v2");
      const cached = await cache.match(cacheKey);
      if (cached) return new Response(cached.body, { status: 200, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" } });
      const data = await buildSnapshot(env.EJI_API_KEY);
      const response = Response.json(data, {
        headers: { ...headers, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" }
      });
      await cache.put(cacheKey, response.clone());
      return response;
    } catch (error) {
      return Response.json({ error: "Live IPO data is temporarily unavailable", detail: error.message }, {
        status: 502, headers: { ...headers, "Cache-Control": "no-store" }
      });
    }
  }
};
