const API = "https://fin.ejiapi.com";
const ALLOWED_ORIGIN = "https://rizwanahmad178.github.io";

function cors(origin) {
  const allowed = origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

async function apiGet(path, key) {
  const response = await fetch(API + path, {
    headers: { "x-api-key": key, "Accept": "application/json" },
    cf: { cacheTtl: 0, cacheEverything: false }
  });
  if (!response.ok) throw new Error("IPO data provider returned HTTP " + response.status);
  const body = await response.json();
  if (body.status && body.status !== "success") throw new Error(body.message || "IPO data provider error");
  return body.data;
}

function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function categoryValue(categories, terms) {
  const item = (categories || []).find(x => {
    const label = String(x.category || x.name || "").toLowerCase();
    return terms.some(term => label.includes(term));
  });
  return item ? num(item.times) : null;
}

function subscriptionSnapshot(snapshot) {
  const categories = snapshot.categories || [];
  return {
    day: snapshot.asOf || snapshot.updatedAt || "Latest",
    qib: categoryValue(categories, ["qualified institutional", "qib"]),
    nii: categoryValue(categories, ["non-institutional", "nii", "non institutional"]),
    retail: categoryValue(categories, ["retail individual", "retail"]),
    total: num(snapshot.totalTimes ?? snapshot.subscriptionTimes)
  };
}

function issueBase(x) {
  const low = num(x.priceBandLow);
  const high = num(x.priceBandHigh);
  return {
    name: x.company || x.name || "IPO name unavailable",
    symbol: x.symbol || "",
    openDate: x.openDate || "",
    closeDate: x.closeDate || "",
    priceBand: low !== null && high !== null ? (low === high ? "₹" + low : "₹" + low + "–₹" + high) : "Not announced",
    subscription: { total: num(x.subscriptionTimes) },
    subscriptionHistory: []
  };
}

function matchGmp(issue, rows) {
  const name = String(issue.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return (rows || []).filter(g => {
    if (issue.symbol && g.symbol && String(issue.symbol).toLowerCase() === String(g.symbol).toLowerCase()) return true;
    const gn = String(g.name || g.company || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return name && gn && (name.includes(gn) || gn.includes(name));
  }).sort((a,b) => String(a.asOf || "").localeCompare(String(b.asOf || "")));
}

async function withSubscription(issue, key) {
  if (!issue.symbol) return issue;
  try {
    const result = await apiGet("/api/ipo/" + encodeURIComponent(issue.symbol) + "/subscription?history=true", key);
    const raw = Array.isArray(result) ? result : (Array.isArray(result.history) ? result.history : [result]);
    const snapshots = raw.map(subscriptionSnapshot).filter(x => x.total !== null || x.qib !== null || x.nii !== null || x.retail !== null);
    if (snapshots.length) {
      issue.subscriptionHistory = snapshots;
      const last = snapshots[snapshots.length - 1];
      issue.subscription = { total: last.total };
      issue.subscriptionBreakdown = { qib: last.qib, nii: last.nii, retail: last.retail };
    }
  } catch (e) {
    issue.subscriptionError = "Subscription details temporarily unavailable";
  }
  return issue;
}

async function snapshot(key) {
  const [open, upcoming, closed, gmp] = await Promise.all([
    apiGet("/api/ipo?segment=mainboard&status=open&limit=100", key),
    apiGet("/api/ipo?segment=mainboard&status=upcoming&limit=100", key),
    apiGet("/api/ipo?segment=mainboard&status=closed&limit=100", key),
    apiGet("/api/ipo/gmp?days=60", key).catch(() => [])
  ]);
  const gmpRows = Array.isArray(gmp) ? gmp.filter(x => String(x.board || "").toLowerCase().includes("mainboard") || String(x.board || "").toLowerCase() === "ipo") : [];
  const active = [...(open || []), ...(upcoming || [])].map(issueBase);
  const closedIssues = (closed || []).filter(x => !x.listingDate || x.listingDate >= new Date().toISOString().slice(0,10)).map(x => {
    const b = issueBase(x);
    return {
      ...b,
      allotmentDate: x.allotmentDate || "",
      dematDate: x.dematCreditDate || "",
      listingDate: x.listingDate || "",
      allotmentStatus: x.allotmentStatus || "Bidding closed",
      subscriptionBreakdown: {},
      gmpHistory: [],
      sources: [{ label: "Data: EJI API", url: "https://fin.ejiapi.com/ipo" }]
    };
  });
  const all = [...active, ...closedIssues];
  const enriched = await Promise.all(all.map(x => withSubscription(x, key)));
  for (const issue of enriched) {
    const matches = matchGmp(issue, gmpRows);
    const observations = matches.filter(g => num(g.gmp) !== null).map(g => ({
      value: "₹" + num(g.gmp),
      observedAt: g.asOf || "",
      percent: num(g.gmpPct),
      source: g.source || "Third-party source",
      sourceUrl: "https://www.investorgain.com/"
    }));
    if (closedIssues.some(c => c.symbol === issue.symbol)) {
      issue.gmpHistory = observations;
    } else if (observations.length) {
      const last = observations[observations.length - 1];
      issue.gmp = { value: last.value, source: last.source, updatedAt: last.observedAt };
    }
  }
  return {
    updatedAt: new Date().toISOString(),
    source: "Data: EJI API",
    disclaimer: "IPO data is informational. GMP is unofficial, off-exchange and may be inaccurate or delayed. Verify material details with NSE/BSE and the issuer's official documents.",
    ipos: enriched.filter(x => active.some(a => a.symbol === x.symbol)),
    closed: enriched.filter(x => closedIssues.some(c => c.symbol === x.symbol))
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(origin);
    if (request.method === "OPTIONS") return new Response(null, { headers });
    const url = new URL(request.url);
    if (url.pathname !== "/api/snapshot" || request.method !== "GET") {
      return new Response("Not found", { status: 404, headers });
    }
    if (!env.EJI_API_KEY) return Response.json({ error: "EJI_API_KEY is not configured" }, { status: 503, headers });
    try {
      const data = await snapshot(env.EJI_API_KEY);
      return Response.json(data, {
        headers: { ...headers, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
      });
    } catch (error) {
      return Response.json({ error: "Live IPO data is temporarily unavailable", detail: error.message }, {
        status: 502,
        headers: { ...headers, "Cache-Control": "no-store" }
      });
    }
  }
};
