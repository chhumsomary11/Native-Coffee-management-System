//Note: It is similar to docker-compose up, but runs in one container instead of nine. It is used for local development and testing.

// Supervisor: runs the gateway and all eight services as child processes in one
// container, prefixes their logs, and restarts any that exit.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

// In the image start.js sits beside the service folders; in the repo it is one level down.
const ROOT = fs.existsSync(path.join(__dirname, "register"))
  ? __dirname
  : path.join(__dirname, "..");

const GATEWAY_PORT = process.env.PORT || "10000";

const REQUIRED = [
  "JWT_SECRETE",
  "INTERNAL_API_KEY",
  "URI_AUTH",
  "URI_MENU",
  "URI_INVENTORY",
  "URI_ORDER",
  "URI_PAYMENT",
  "URI_STAFF",
];
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`[start] missing required secrets: ${missing.join(", ")}`);
  process.exit(1);
}

const {
  JWT_SECRETE,
  INTERNAL_API_KEY,
  FRONTEND_ORIGIN = "",
  SERVICE_REQUEST_TIMEOUT_MS = "5000",
  JWT_EXPIRES_IN = "1h",
} = process.env;

// Same wiring the K8s ConfigMap provides, but every service is on localhost.
const peerUrls = {
  REGISTRATION_SERVICE_URL: "http://localhost:3001",
  LOGIN_SERVICE_URL: "http://localhost:3002",
  MENU_SERVICE_URL: "http://localhost:3003",
  INVENTORY_SERVICE_URL: "http://localhost:3004",
  ORDER_SERVICE_URL: "http://localhost:3005",
  PAYMENT_SERVICE_URL: "http://localhost:3006",
  STAFF_SERVICE_URL: "http://localhost:3007",
  REPORT_SERVICE_URL: "http://localhost:3008",
};

// Each child gets only the secrets it needs, mirroring the K8s manifests.
const services = [
  {
    name: "register",
    entry: "index.js",
    port: "3001",
    env: { URI: process.env.URI_AUTH, INTERNAL_API_KEY },
  },
  {
    name: "login",
    entry: "authentication.js",
    port: "3002",
    env: { URI: process.env.URI_AUTH, JWT_SECRETE },
  },
  {
    name: "menu",
    entry: "index.js",
    port: "3003",
    env: { URI: process.env.URI_MENU },
  },
  {
    name: "inventory",
    entry: "index.js",
    port: "3004",
    env: { URI: process.env.URI_INVENTORY, INTERNAL_API_KEY },
  },
  {
    name: "order",
    entry: "index.js",
    port: "3005",
    env: {
      URI: process.env.URI_ORDER,
      INTERNAL_API_KEY,
      INSTANCE_ID: "order-1",
    },
  },
  {
    name: "payment",
    entry: "index.js",
    port: "3006",
    env: { URI: process.env.URI_PAYMENT, INTERNAL_API_KEY },
  },
  {
    name: "staff",
    entry: "index.js",
    port: "3007",
    env: { URI: process.env.URI_STAFF, INTERNAL_API_KEY },
  },
  {
    name: "report",
    entry: "index.js",
    port: "3008",
    env: { INTERNAL_API_KEY },
  },
  {
    name: "api-gateway",
    entry: "gateway.js",
    port: GATEWAY_PORT,
    env: { JWT_SECRETE, FRONTEND_ORIGIN },
  },
];

const MIN_DELAY_MS = 1000;
const MAX_DELAY_MS = 30000;
const STABLE_AFTER_MS = 60000;

let shuttingDown = false;
const children = new Map();

function log(name, chunk) {
  for (const line of chunk.toString().split("\n")) {
    if (line) console.log(`[${name}] ${line}`);
  }
}

function run(service, delay = MIN_DELAY_MS) {
  const startedAt = Date.now();
  const child = spawn(
    process.execPath,
    [path.join(ROOT, service.name, service.entry)],
    {
      cwd: path.join(ROOT, service.name),
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        SERVICE_REQUEST_TIMEOUT_MS,
        JWT_EXPIRES_IN,
        ...peerUrls,
        ...service.env,
        PORT: service.port,
      },
    },
  );
  children.set(service.name, child);
  child.stdout.on("data", (chunk) => log(service.name, chunk));
  child.stderr.on("data", (chunk) => log(service.name, chunk));

  child.on("error", (error) => {
    console.error(`[start] ${service.name} failed to spawn: ${error.message}`);
  });
  child.on("exit", (code, signal) => {
    children.delete(service.name);
    if (shuttingDown) return;
    const ranFor = Date.now() - startedAt;
    const nextDelay =
      ranFor > STABLE_AFTER_MS
        ? MIN_DELAY_MS
        : Math.min(delay * 2, MAX_DELAY_MS);
    console.error(
      `[start] ${service.name} exited (code=${code}, signal=${signal}); restarting in ${delay}ms`,
    );
    setTimeout(() => run(service, nextDelay), delay);
  });
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[start] ${signal} received, stopping services`);
  for (const child of children.values()) child.kill("SIGTERM");
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

for (const service of services) run(service);
