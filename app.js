import { Hono } from "hono";
import { cors } from "hono/cors";

// BMKG Gempa API — paid per call over x402 v2, following the vAPI
// "List your API" minimal handler example:
// 402 JSON body + base64 PAYMENT-REQUIRED header, verify + settle via the
// Coinbase x402 facilitator, PAYMENT-RESPONSE header on success.
//
// Payout goes to the vAPI agent wallet (deliberate owner choice).

// x402.org's public facilitator has no exact scheme on Base mainnet
// (only Base Sepolia). PayAI's facilitator worked until 2026-12-15, when
// its free credits (1,000 lifetime per receiving wallet, shared-host pool
// on Vercel) ran out and settlement started returning 502. Mogami's v2
// facilitator is free with no API key and registers x402 v2 exact on
// eip155:8453, but it went unreachable on 2026-12-23 (paid calls 500'd).
// So verify+settle tries each facilitator in order; the EIP-3009 nonce
// can only settle once on-chain, so falling through is safe.
const facilitators = [
  "https://v2.facilitator.mogami.tech",
  "https://facilitator.radiustech.xyz",
  "https://facilitator.dexter.cash",
  "https://facilitator.payai.network",
];
const payTo = "0x11E9afd4e9Cc6131804bB13B2A5B67cAa5202F7f"; // vAPI agent wallet "main"
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PRICE_ATOMIC = "1000"; // $0.001

const ENDPOINTS = {
  "/gempa/terbaru": {
    upstream: "https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json",
    description:
      "Latest earthquake in Indonesia (BMKG TEWS autogempa): magnitude, depth, coordinates, region, felt reports and shakemap.",
  },
  "/gempa/terkini": {
    upstream: "https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json",
    description:
      "Recent significant earthquakes in Indonesia (BMKG TEWS gempaterkini, M5.0+ list) with magnitude, depth, coordinates and tsunami potential.",
  },
  "/gempa/dirasakan": {
    upstream: "https://data.bmkg.go.id/DataMKG/TEWS/gempadirasakan.json",
    description:
      "Earthquakes felt by people in Indonesia (BMKG TEWS gempadirasakan) with magnitude, depth, coordinates and felt-area reports.",
  },
};

function accepts() {
  return {
    scheme: "exact",
    network: "eip155:8453",
    amount: PRICE_ATOMIC,
    asset: USDC_BASE,
    payTo,
    maxTimeoutSeconds: 120,
    extra: { name: "USD Coin", version: "2" },
  };
}

function offerFor(c, path) {
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: new URL(path, c.req.url).toString(),
      description: ENDPOINTS[path].description,
      mimeType: "application/json",
      serviceName: "BMKG Gempa API",
    },
    accepts: [accepts()],
  };
}

async function fetchBmkg(path) {
  const upstream = ENDPOINTS[path].upstream;
  const res = await fetch(upstream, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`BMKG upstream HTTP ${res.status}`);
  const json = await res.json();
  return {
    source: "BMKG (Badan Meteorologi, Klimatologi, dan Geofisika)",
    upstream,
    fetchedAt: new Date().toISOString(),
    gempa: json?.Infogempa?.gempa ?? null,
  };
}

function paid(path) {
  return async (c) => {
    const offer = offerFor(c, path);
    const encoded = c.req.header("PAYMENT-SIGNATURE");

    if (!encoded) {
      return c.json(offer, 402, {
        "PAYMENT-REQUIRED": btoa(JSON.stringify(offer)),
      });
    }

    let payment;
    try {
      payment = JSON.parse(atob(encoded));
    } catch {
      return c.json({ error: "Invalid payment" }, 400);
    }

    const body = {
      x402Version: 2,
      paymentPayload: payment,
      paymentRequirements: offer.accepts[0],
    };
    const headers = { "content-type": "application/json" };

    let settlement = null;
    let lastError = "no facilitator tried";
    for (const facilitator of facilitators) {
      try {
        const verify = await fetch(`${facilitator}/verify`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
        const verified = await verify.json();
        console.log("VERIFY", facilitator, verify.status, JSON.stringify(verified));
        if (!verify.ok || !verified.isValid) {
          lastError = `verify failed at ${facilitator}`;
          continue;
        }

        const settle = await fetch(`${facilitator}/settle`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
        const result = await settle.json();
        console.log("SETTLE", facilitator, settle.status, JSON.stringify(result));
        if (!settle.ok || !result.success) {
          lastError = `settle failed at ${facilitator}`;
          continue;
        }
        settlement = result;
        break;
      } catch (e) {
        console.log("FACILITATOR ERROR", facilitator, e.message);
        lastError = `${facilitator} unreachable: ${e.message}`;
      }
    }
    if (!settlement) {
      return c.json({ error: `Payment settlement failed (${lastError})` }, 502);
    }

    let data;
    try {
      data = await fetchBmkg(path);
    } catch (e) {
      return c.json({ error: `Upstream fetch failed: ${e.message}` }, 502);
    }

    return c.json(data, 200, {
      "PAYMENT-RESPONSE": btoa(JSON.stringify(settlement)),
    });
  };
}

const app = new Hono();

app.use("*", cors({ origin: "*", exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE"] }));

app.get("/", (c) =>
  c.json({
    name: "BMKG Gempa API",
    description:
      "Indonesian earthquake data from BMKG (official public source), paid per call over x402 in USDC on Base.",
    price: "$0.001 per call",
    payTo,
    network: "eip155:8453",
    endpoints: Object.entries(ENDPOINTS).map(([path, e]) => ({
      method: "GET",
      path,
      description: e.description,
      upstream: e.upstream,
    })),
  })
);

app.get("/openapi.json", (c) => {
  const paths = {};
  for (const [path, e] of Object.entries(ENDPOINTS)) {
    paths[path] = {
      get: {
        summary: e.description,
        "x-payment-info": accepts(),
        responses: {
          "200": { description: "Paid response" },
          "402": { description: "Payment required" },
        },
      },
    };
  }
  return c.json({
    openapi: "3.0.3",
    info: { title: "BMKG Gempa API", version: "1.0.0" },
    paths,
  });
});

app.get("/.well-known/x402", (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json({
    version: 1,
    resources: Object.keys(ENDPOINTS).map((p) => `${origin}${p}`),
  });
});

for (const path of Object.keys(ENDPOINTS)) {
  app.get(path, paid(path));
}

export default app;
