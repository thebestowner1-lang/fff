// control-server.js
// Deploy this separately. Point your main API's CONTROL_API_URL to this.

const express = require("express");
const app = express();
app.use(express.json());

const PORT = process.env.PORT || 4000;
let shutdown = false;

// The main API polls this endpoint
app.get("/", (req, res) => {
  res.send(shutdown ? "Shut" : "OK");
});

// Toggle shutdown on/off
app.post("/shutdown", (req, res) => {
  shutdown = true;
  console.log("[CONTROL] Shutdown activated");
  res.json({ status: "shutdown", message: "Main API will go offline shortly" });
});

app.post("/restore", (req, res) => {
  shutdown = false;
  console.log("[CONTROL] Restored");
  res.json({ status: "online", message: "Main API will come back online shortly" });
});

app.get("/status", (req, res) => {
  res.json({ shutdown });
});

app.listen(PORT, () => {
  console.log(`Control API running on port ${PORT}`);
  console.log(`  POST /shutdown  → shut down main API`);
  console.log(`  POST /restore   → bring main API back up`);
  console.log(`  GET  /status    → check current state`);
});
