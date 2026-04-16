const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json());

// ─── Config ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
const CONTROL_API_URL = process.env.CONTROL_API_URL || "https://fggfgfg.onrender.com/status";
const CONTROL_POLL_MS = parseInt(process.env.CONTROL_POLL_MS || "1000"); // Poll every 1s
const DATA_FILE = path.join(__dirname, "data.json");
const LOG_FILE = path.join(__dirname, "visitors.json");

// ─── State ────────────────────────────────────────────────────────────────────
let isShutdown = false;
let server = null;

// ─── Helpers ──────────────────────────────────────────────────────────────────
function readJSON(file) {
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function getClientIP(req) {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0].trim() ||
    req.headers["x-real-ip"] ||
    req.socket.remoteAddress ||
    "unknown"
  );
}

function logVisitor(req, route) {
  const visitors = readJSON(LOG_FILE);
  visitors.push({
    ip: getClientIP(req),
    route,
    userAgent: req.headers["user-agent"] || "unknown",
    timestamp: Date.now(),
    time: new Date().toISOString(),
  });
  writeJSON(LOG_FILE, visitors);
}

// ─── Global Middleware ────────────────────────────────────────────────────────

// Kill all caching so browsers never serve stale responses
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
});

// Global shutdown check — blocks everything except /health and /status
app.use((req, res, next) => {
  const allowed = ["/health", "/status"];
  if (isShutdown && !allowed.includes(req.path)) {
    return res.status(503).json({
      status: "offline",
      message: "API is currently shut down by external control signal.",
    });
  }
  next();
});

// ─── Routes ───────────────────────────────────────────────────────────────────

// Health check (always available, even when shut down)
app.get("/health", (req, res) => {
  logVisitor(req, "/health");
  res.json({
    status: isShutdown ? "shutdown" : "online",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// POST /data — receive egg/mutation/tier events
app.post("/data", (req, res) => {
  logVisitor(req, "/data");

  const { name, value, mutation, tier, job_id, timestamp } = req.body;

  // Basic validation
  if (!job_id) {
    return res.status(400).json({ error: "job_id is required" });
  }

  const entry = {
    name: name || null,
    value: value ?? null,
    mutation: mutation || null,
    tier: tier || null,
    job_id,
    timestamp: timestamp || Date.now(),
    received_at: new Date().toISOString(),
    sender_ip: getClientIP(req),
  };

  const data = readJSON(DATA_FILE);
  data.push(entry);
  writeJSON(DATA_FILE, data);

  console.log(`[DATA] Received entry: ${job_id} | ${name} | ${tier}`);

  res.status(201).json({
    status: "ok",
    message: "Entry recorded",
    job_id,
  });
});

// GET /data — retrieve all stored entries
app.get("/data", (req, res) => {
  logVisitor(req, "/data");
  const data = readJSON(DATA_FILE);

  // Optional filters via query params
  const { tier, mutation, limit } = req.query;
  let filtered = data;
  if (tier) filtered = filtered.filter((d) => d.tier === tier);
  if (mutation) filtered = filtered.filter((d) => d.mutation === mutation);
  if (limit) filtered = filtered.slice(-parseInt(limit));

  res.json({ count: filtered.length, entries: filtered });
});

// GET /data/:job_id — get a specific entry
app.get("/data/:job_id", (req, res) => {
  logVisitor(req, `/data/${req.params.job_id}`);
  const data = readJSON(DATA_FILE);
  const entry = data.find((d) => d.job_id === req.params.job_id);
  if (!entry) return res.status(404).json({ error: "Not found" });
  res.json(entry);
});

// GET /visitors — see all logged IPs/visits
app.get("/visitors", (req, res) => {
  logVisitor(req, "/visitors");
  const visitors = readJSON(LOG_FILE);
  res.json({ count: visitors.length, visitors });
});

// GET /status — current API state
app.get("/status", (req, res) => {
  logVisitor(req, "/status");
  res.json({
    online: !isShutdown,
    control_api: CONTROL_API_URL || "not configured",
    poll_interval_ms: CONTROL_POLL_MS,
    uptime_seconds: Math.floor(process.uptime()),
  });
});

// ─── External Control Poller ──────────────────────────────────────────────────
async function pollControlAPI() {
  if (!CONTROL_API_URL) return; // No control API configured, skip

  try {
    const res = await fetch(CONTROL_API_URL, { signal: AbortSignal.timeout(4000) });
    const json = await res.json();

    // Reads { "shutdown": true/false } from your control API's /status
    if (json.shutdown === true) {
      if (!isShutdown) {
        isShutdown = true;
        console.log("[CONTROL] Shutdown signal received. API entering offline mode.");
      }
    } else {
      if (isShutdown) {
        isShutdown = false;
        console.log("[CONTROL] Signal cleared. API back online.");
      }
    }
  } catch (err) {
    // If control API is unreachable, bring API back online (fail-open)
    if (isShutdown) {
      isShutdown = false;
      console.log("[CONTROL] Control API unreachable. Bringing API back online (fail-open).");
    }
    console.warn("[CONTROL] Poll error:", err.message);
  }
}

// ─── Start ────────────────────────────────────────────────────────────────────
server = app.listen(PORT, () => {
  console.log(`\n🚀 Railway API running on port ${PORT}`);
  console.log(`   Control API: ${CONTROL_API_URL || "not set (set CONTROL_API_URL env var)"}`);
  console.log(`   Poll interval: ${CONTROL_POLL_MS}ms\n`);
});

// Start polling the control API
setInterval(pollControlAPI, CONTROL_POLL_MS);
pollControlAPI(); // Also poll immediately on start
