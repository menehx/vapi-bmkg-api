import { serve } from "@hono/node-server";
import app from "./app.js";

serve({ fetch: app.fetch, port: 4242 }, (info) => {
  console.log(`BMKG Gempa API listening on http://localhost:${info.port}`);
});
