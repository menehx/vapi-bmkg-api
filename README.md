# BMKG Gempa API

Indonesian earthquake data from [BMKG](https://data.bmkg.go.id) (free public
source, no key), sold per call over **x402 v2** in USDC on Base — built for
listing on **vAPI Call**.

- Price: **$0.001 per call** (amount `1000`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, network `eip155:8453`, scheme `exact`)
- Payout (`payTo`): the vAPI agent wallet `0x11E9afd4e9Cc6131804bB13B2A5B67cAa5202F7f`
- Settlement: Coinbase x402 facilitator at `https://x402.org/facilitator` (verify + settle)

## Endpoints

Paid (x402):

| Method | Path | Upstream |
| --- | --- | --- |
| GET | `/gempa/terbaru` | `DataMKG/TEWS/autogempa.json` (latest quake) |
| GET | `/gempa/terkini` | `DataMKG/TEWS/gempaterkini.json` (recent M5.0+ list) |
| GET | `/gempa/dirasakan` | `DataMKG/TEWS/gempadirasakan.json` (felt list) |

Each paid response returns the BMKG fields under `gempa`, plus `source`,
`upstream` and `fetchedAt`. Upstream is fetched live per request.

Free:

- `GET /` — name + endpoint list
- `GET /openapi.json` — OpenAPI 3.0.3 with `402` response and `x-payment-info` on every paid operation
- `GET /.well-known/x402` — x402 discovery document (`{version: 1, resources: [...]}`)

## Run locally

```bash
npm install
npm start          # http://localhost:4242
curl -i http://localhost:4242/gempa/terbaru   # 402 + PAYMENT-REQUIRED header
vapi check http://localhost:4242/gempa/terbaru --method GET
```

## Deploy (Vercel, later)

`app.js` holds the Hono app. `api/index.js` re-exports it via `hono/vercel`'s
`handle()`, and `vercel.json` rewrites every path to that function, so the
public URLs match the local ones. After deploying, run `vapi check` against
the production URL, then publish on vAPI Call (Add API wizard or
`vapi publish`).

## Layout

- `app.js` — the Hono app (x402 offer/verify/settle flow + BMKG proxying)
- `server.js` — local entry (`@hono/node-server`, port 4242)
- `api/index.js` — Vercel serverless entry
- `vercel.json` — rewrite all paths to the function
