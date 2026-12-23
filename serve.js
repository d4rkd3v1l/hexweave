import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fromTwinklyLayout } from "./src/geometry.js";
import {
  checkTwinkly,
  getTwinklyLayout,
  normalizeTwinklyHost,
  pushMovie,
} from "./src/twinkly.js";

const root = resolve(import.meta.dirname);
const requestedPort = process.env.PORT;
const port =
  requestedPort !== undefined && requestedPort !== "" && Number.isFinite(Number(requestedPort))
    ? Number(requestedPort)
    : 5173;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
};
const publicAssets = {
  "/favicon.ico": "docs/images/favicon.ico",
  "/logo-192.png": "docs/images/logo-192.png",
};
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const allowedApiHosts = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
  "host.containers.internal",
  "host.docker.internal",
]);
for (const hostname of (process.env.HEXWEAVE_ALLOWED_HOSTS ?? "").split(",")) {
  if (hostname.trim()) allowedApiHosts.add(hostname.trim().toLowerCase());
}

function isAllowedApiHost(hostHeader) {
  const raw = String(hostHeader ?? "").trim().toLowerCase();
  if (!raw) return false;
  try {
    return allowedApiHosts.has(new URL(`http://${raw}`).hostname);
  } catch {
    return false;
  }
}

// Live-preview hub: the MCP server POSTs activity/preview events and every open
// /live tab receives them over SSE. Only the latest events are kept for replay.
const liveClients = new Set();
let latestPreview = null;
let latestActivity = null;
let busyExpiryTimer = 0;
const requestedBusyTimeout = Number(process.env.HEXWEAVE_BUSY_TIMEOUT_MS);
const BUSY_TIMEOUT_MS =
  Number.isFinite(requestedBusyTimeout) && requestedBusyTimeout > 0
    ? requestedBusyTimeout
    : 120_000;
const liveHubId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let liveSequence = 0;

function sseLine(event) {
  return `data: ${JSON.stringify(event)}\n\n`;
}

function broadcastLive(event) {
  const line = sseLine(event);
  for (const client of liveClients) {
    try {
      client.write(line);
    } catch {
      liveClients.delete(client);
    }
  }
}

function scheduleBusyExpiry(event) {
  clearTimeout(busyExpiryTimer);
  busyExpiryTimer = 0;
  if (!event.busy) return;
  busyExpiryTimer = setTimeout(() => {
    if (latestActivity !== event || !latestActivity.busy) return;
    latestActivity = {
      ...event,
      busy: false,
      seq: ++liveSequence,
      receivedAt: Date.now(),
      message: "AI activity timed out before it finished.",
      error: true,
    };
    broadcastLive(latestActivity);
  }, BUSY_TIMEOUT_MS);
  busyExpiryTimer.unref?.();
}

function handleEvents(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  res.write(": connected\n\n");
  liveClients.add(res);
  if (latestPreview) res.write(sseLine(latestPreview));
  if (latestActivity) res.write(sseLine(latestActivity));
  const heartbeat = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      clearInterval(heartbeat);
      liveClients.delete(res);
    }
  }, 25000);
  heartbeat.unref?.();
  const cleanup = () => {
    clearInterval(heartbeat);
    liveClients.delete(res);
  };
  req.on("close", cleanup);
  res.on("error", cleanup);
}

async function readBody(req, limitBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function sendApiError(res, error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  sendJson(res, status, { ok: false, error: error?.message ?? "Request failed." });
}

function requireApiRequest(req, res, expectedType) {
  if (req.headers["sec-fetch-site"] === "cross-site") {
    sendJson(res, 403, { ok: false, error: "Cross-site API requests are not allowed." });
    return false;
  }
  const origin = req.headers.origin;
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = "";
    }
    const requestHost = String(req.headers.host ?? "").split(",")[0].trim().toLowerCase();
    if (!originHost || originHost !== requestHost) {
      sendJson(res, 403, { ok: false, error: "Cross-origin API requests are not allowed." });
      return false;
    }
  }
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== expectedType) {
    sendJson(res, 415, { ok: false, error: `Expected ${expectedType}.` });
    return false;
  }
  return true;
}

function resolveAppFile(pathname) {
  if (pathname === "/" || pathname === "/index.html") return resolve(root, "index.html");
  if (pathname === "/live" || pathname === "/live/" || pathname === "/live.html") {
    return resolve(root, "live.html");
  }
  if (pathname === "/style.css") return resolve(root, "style.css");
  if (Object.hasOwn(publicAssets, pathname)) return resolve(root, publicAssets[pathname]);
  if (pathname.startsWith("/src/") && pathname.endsWith(".js")) {
    const sourceRoot = resolve(root, "src");
    const file = resolve(root, pathname.slice(1));
    if (file.startsWith(sourceRoot + sep)) return file;
  }
  return null;
}

async function readJsonBody(req, limitBytes = 16 * 1024) {
  const raw = await readBody(req, limitBytes);
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    const error = new Error("Expected JSON.");
    error.status = 400;
    throw error;
  }
}

async function handleTwinklyCheck(req, res) {
  try {
    const body = await readJsonBody(req);
    const device = await checkTwinkly(body?.host);
    sendJson(res, 200, { ok: true, device });
  } catch (error) {
    sendApiError(res, error);
  }
}

async function handleTwinklyLayout(req, res) {
  try {
    const body = await readJsonBody(req);
    const { device, layout } = await getTwinklyLayout(body?.host);
    const geometry = fromTwinklyLayout(layout, "twinkly-controller");
    sendJson(res, 200, { ok: true, device, geometry });
  } catch (error) {
    sendApiError(res, error);
  }
}

async function handleTwinklyPush(req, res, url) {
  try {
    const host = normalizeTwinklyHost(url.searchParams.get("host") ?? "");
    const fps = Number(url.searchParams.get("fps"));
    const ledCount = Number(url.searchParams.get("ledCount"));
    const bytes = await readBody(req, MAX_BODY_BYTES);
    const result = await pushMovie(host, { bytes, ledCount, fps });
    sendJson(res, 200, { ok: true, ...result });
  } catch (error) {
    sendApiError(res, error);
  }
}

async function handleLivePost(req, res) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
      break;
    }
    chunks.push(chunk);
  }
  if (tooLarge) {
    res.writeHead(413, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Live payload is too large." }));
    return;
  }
  let event;
  try {
    event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Expected JSON." }));
    return;
  }
  if (!event || typeof event !== "object" || (event.type !== "preview" && event.type !== "activity")) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: 'Expected { "type": "preview" | "activity" }.' }));
    return;
  }
  event.hubId = liveHubId;
  event.seq = ++liveSequence;
  event.receivedAt = Date.now();
  if (event.type === "preview") latestPreview = event;
  else {
    latestActivity = event;
    scheduleBusyExpiry(event);
  }
  broadcastLive(event);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: true, clients: liveClients.size }));
}

async function handleRequest(req, res) {
  const url = new URL(req.url, "http://localhost");
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end("Bad request");
    return;
  }

  if (pathname.startsWith("/api/") && !isAllowedApiHost(req.headers.host)) {
    sendJson(res, 403, { ok: false, error: "Host is not allowed." });
    return;
  }

  if (pathname === "/api/events" && req.method === "GET") {
    handleEvents(req, res);
    return;
  }
  if (pathname === "/api/state" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ preview: latestPreview, activity: latestActivity }));
    return;
  }
  if (pathname === "/api/live" && req.method === "POST") {
    if (!requireApiRequest(req, res, "application/json")) return;
    await handleLivePost(req, res);
    return;
  }
  if (pathname === "/api/twinkly/check" && req.method === "POST") {
    if (!requireApiRequest(req, res, "application/json")) return;
    await handleTwinklyCheck(req, res);
    return;
  }
  if (pathname === "/api/twinkly/layout" && req.method === "POST") {
    if (!requireApiRequest(req, res, "application/json")) return;
    await handleTwinklyLayout(req, res);
    return;
  }
  if (pathname === "/api/twinkly/push" && req.method === "POST") {
    if (!requireApiRequest(req, res, "application/octet-stream")) return;
    await handleTwinklyPush(req, res, url);
    return;
  }
  if (pathname.startsWith("/api/")) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Not found." }));
    return;
  }

  const file = resolveAppFile(pathname);
  if (!file) {
    res.writeHead(404).end("Not found");
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": types[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}

const server = createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    if (req.aborted || req.destroyed || error?.code === "ECONNRESET") {
      if (!res.destroyed) res.destroy();
      return;
    }
    console.error("Request failed:", error);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "Internal server error." });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
});

server.listen(port, "127.0.0.1", () => {
  const actualPort = server.address().port;
  console.log(`HexWeave running at http://127.0.0.1:${actualPort}`);
  console.log(`Live preview: http://127.0.0.1:${actualPort}/live`);
});
