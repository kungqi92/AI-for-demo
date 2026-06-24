const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = __dirname;
const dataDir = path.join(root, "data");
const recordsFile = path.join(dataDir, "ubti-records.json");
const port = Number(process.env.PORT || 8765);

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml; charset=utf-8"
};

function ensureStore() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(recordsFile)) fs.writeFileSync(recordsFile, "[]\n", "utf8");
}

function readRecords() {
  ensureStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(recordsFile, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRecords(records) {
  ensureStore();
  fs.writeFileSync(recordsFile, `${JSON.stringify(records, null, 2)}\n`, "utf8");
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        req.destroy();
        reject(new Error("payload too large"));
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function summarize(records) {
  const pct = (n, total) => total ? Math.round(n / total * 100) : 0;
  const avg = (values) => {
    const valid = values.filter(Number.isFinite);
    return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : 0;
  };
  const top = (items) => {
    const counts = new Map();
    items.filter(Boolean).forEach(item => counts.set(item, (counts.get(item) || 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "暂无";
  };
  const total = records.length;
  return {
    total,
    timeRiskPct: pct(records.filter(x => x.timeHoleHours >= 4).length, total),
    futureReadyPct: pct(records.filter(x => x.score >= 64).length, total),
    aiReadyPct: pct(records.filter(x => (x.dimensions?.ai || 0) >= 60).length, total),
    averageScore: Math.round(avg(records.map(x => x.score))),
    averageTimeHole: Number(avg(records.map(x => x.timeHoleHours)).toFixed(1)),
    topTitle: top(records.map(x => x.title)),
    topRisk: top(records.flatMap(x => x.risks || [])),
    gradeCounts: [1, 2, 3, 4].map(grade => ({
      grade,
      count: records.filter(x => x.grade === grade).length
    })),
    goalCounts: countBy(records.map(x => x.goal || "unknown")),
    majorCounts: countBy(records.map(x => x.major || "unknown")),
    titleCounts: countBy(records.map(x => x.title || "unknown")),
    riskCounts: countBy(records.flatMap(x => x.risks || [])),
    dimensionAverages: {
      learning: Math.round(avg(records.map(x => x.dimensions?.learning))),
      discipline: Math.round(avg(records.map(x => x.dimensions?.discipline))),
      assets: Math.round(avg(records.map(x => x.dimensions?.assets))),
      life: Math.round(avg(records.map(x => x.dimensions?.life))),
      ai: Math.round(avg(records.map(x => x.dimensions?.ai))),
      global: Math.round(avg(records.map(x => x.dimensions?.global)))
    }
  };
}

function countBy(items) {
  const counts = new Map();
  items.filter(Boolean).forEach(item => counts.set(item, (counts.get(item) || 0) + 1));
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}

function serveFile(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = decodeURIComponent(url.pathname === "/" ? "/student-growth-notion-demo.html" : url.pathname);
  const filePath = path.normalize(path.join(root, pathname));
  if (!filePath.startsWith(root)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
  fs.readFile(filePath, (err, data) => {
    if (err) return send(res, 404, "Not found", "text/plain; charset=utf-8");
    send(res, 200, data, mime[path.extname(filePath).toLowerCase()] || "application/octet-stream");
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, "");

  if (req.url === "/api/records" && req.method === "GET") {
    const records = readRecords();
    return send(res, 200, JSON.stringify({ records, summary: summarize(records) }));
  }

  if (req.url === "/api/records" && req.method === "POST") {
    try {
      const payload = JSON.parse(await readBody(req));
      const records = readRecords();
      const record = {
        ...payload,
        id: payload.id || `${Date.now()}-${crypto.randomUUID()}`,
        serverReceivedAt: new Date().toISOString()
      };
      records.push(record);
      writeRecords(records.slice(-5000));
      return send(res, 201, JSON.stringify({ ok: true, id: record.id }));
    } catch (error) {
      return send(res, 400, JSON.stringify({ ok: false, error: error.message }));
    }
  }

  serveFile(req, res);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`UBTI server running: http://127.0.0.1:${port}/`);
  console.log(`Admin dashboard: http://127.0.0.1:${port}/admin.html`);
});
