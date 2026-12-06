require("dotenv").config();

const express = require("express");
const jwt = require("jsonwebtoken");
const { createProxyMiddleware } = require("http-proxy-middleware");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const {
  JWT_SECRETE,
  REGISTRATION_SERVICE_URL,
  LOGIN_SERVICE_URL,
  MENU_SERVICE_URL,
  INVENTORY_SERVICE_URL,
  ORDER_SERVICE_URL,
  PAYMENT_SERVICE_URL,
  STAFF_SERVICE_URL,
  REPORT_SERVICE_URL,
} = process.env;

for (const [name, value] of Object.entries({
  JWT_SECRETE,
  REGISTRATION_SERVICE_URL,
  LOGIN_SERVICE_URL,
  MENU_SERVICE_URL,
  INVENTORY_SERVICE_URL,
  ORDER_SERVICE_URL,
  PAYMENT_SERVICE_URL,
  STAFF_SERVICE_URL,
  REPORT_SERVICE_URL,
})) {
  if (!value) throw new Error(`${name} is required in the .env file`);
}

app.disable("x-powered-by");
// Browser frontends on another origin (e.g. Cloudflare Pages) must be listed here.
const allowedOrigins = (process.env.FRONTEND_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && allowedOrigins.includes(origin)) {
    res.set({
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "Access-Control-Max-Age": "600",
    });
  }
  // Preflight requests carry no token, so answer them before authentication.
  if (req.method === "OPTIONS") return res.sendStatus(204);
  return next();
});

// Leave request bodies untouched so the proxy can stream them to each service.

function authenticateToken(req, res, next) {
  const match = req.get("authorization")?.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    return res.status(401).json({ error: "Bearer token is required" });
  }
  try {
    const user = jwt.verify(match[1], JWT_SECRETE, { algorithms: ["HS256"] });
    if (
      !user ||
      typeof user !== "object" ||
      typeof user.userId !== "string" ||
      !user.userId ||
      typeof user.name !== "string" ||
      !user.name.trim() ||
      typeof user.email !== "string" ||
      !user.email ||
      !["admin", "barista", "customer"].includes(user.role)
    ) {
      return res.status(401).json({ error: "Invalid token claims" });
    }
    req.user = user;
    return next();
  } catch (error) {
    return res.status(401).json({
      error:
        error.name === "TokenExpiredError" ? "Token expired" : "Invalid token",
    });
  }
}

// Note: Only admin users can access certain routes.
function requireAdmin(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({ error: "Admin access required" });
  }
  return next();
}
function requireAdminOrBarista(req, res, next) {
  if (!["admin", "barista"].includes(req.user.role)) {
    return res.status(403).json({ error: "Admin or Barista access required" });
  }
  return next();
}

function requireBarista(req, res, next) {
  if (req.user.role !== "barista") {
    return res.status(403).json({ error: "Barista access required" });
  }
  return next();
}

function requireAdminOrCustomer(req, res, next) {
  if (!["admin", "customer"].includes(req.user.role)) {
    return res.status(403).json({ error: "Admin or Customer access required" });
  }
  return next();
}

function requireCustomerOrBarista(req, res, next) {
  if (!["customer", "barista"].includes(req.user.role)) {
    return res
      .status(403)
      .json({ error: "Customer or Barista access required" });
  }
  return next();
}

function serviceProxy(target, pathRewrite) {
  return createProxyMiddleware({
    target,
    changeOrigin: true,
    ...(pathRewrite ? { pathRewrite } : {}),
    on: {
      proxyReq(proxyReq, req) {
        // Never trust identity headers supplied by a client.
        for (const header of proxyReq.getHeaderNames()) {
          if (header.startsWith("x-user-") || header.startsWith("x-auth-")) {
            proxyReq.removeHeader(header);
          }
        }
        if (req.user) {
          proxyReq.setHeader("x-user-id", req.user.userId);
          proxyReq.setHeader("x-user-name", req.user.name.trim());
          proxyReq.setHeader("x-user-email", req.user.email);
          proxyReq.setHeader("x-user-role", req.user.role);
        }
      },
      error(error, req, res) {
        console.error(
          "Proxy connection failed:",
          error.code || "unknown error",
        );
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Microservice is unavailable" }));
        }
      },
    },
  });
}

app.get("/", (req, res) =>
  res.json({ message: "Coffee Management API Gateway" }),
);
app.get("/health", (req, res) => res.json({ status: "ok" }));

// Exact public routes: do not expose the service's other endpoints publicly.
app.post(
  "/register",
  serviceProxy(REGISTRATION_SERVICE_URL, () => "/register"),
);
app.post(
  "/auth/login",
  serviceProxy(LOGIN_SERVICE_URL, () => "/login"),
);

// Mounting at /admin strips that prefix: /admin/users becomes /users.
const adminRoutes = express.Router();
const registrationProxy = serviceProxy(REGISTRATION_SERVICE_URL);
const menuProxy = serviceProxy(MENU_SERVICE_URL);
const inventoryProxy = serviceProxy(INVENTORY_SERVICE_URL);
const orderProxy = serviceProxy(ORDER_SERVICE_URL);
const paymentProxy = serviceProxy(PAYMENT_SERVICE_URL);
const staffProxy = serviceProxy(STAFF_SERVICE_URL);
const reportProxy = serviceProxy(REPORT_SERVICE_URL);

adminRoutes.use(authenticateToken, requireAdmin);
adminRoutes.route("/users").get(registrationProxy).post(registrationProxy);
adminRoutes
  .route("/users/:id")
  .get(registrationProxy)
  .delete(registrationProxy);
app.use("/admin", adminRoutes);

//Note: Menu servic mounting
// Authenticated users can view menu items.
app.get("/menu", authenticateToken, menuProxy);
app.get("/menu/:id", authenticateToken, menuProxy);

// Only admin and barista can manage menu items.
app.post("/menu", authenticateToken, requireAdmin, menuProxy);
app.put("/menu/:id", authenticateToken, requireAdmin, menuProxy);
app.delete("/menu/:id", authenticateToken, requireAdmin, menuProxy);

//NOTE: Inventory service mounting
//Either admin or barista can view inventory items. But not customers
app.get("/inventory", authenticateToken, requireAdminOrBarista, inventoryProxy);
app.get(
  "/inventory/low",
  authenticateToken,
  requireAdminOrBarista,
  inventoryProxy,
);
// Only admin can manage inventory items.
app.post("/inventory", authenticateToken, requireAdmin, inventoryProxy);
app.put("/inventory/:id", authenticateToken, requireAdmin, inventoryProxy);
app.delete("/inventory/:id", authenticateToken, requireAdmin, inventoryProxy);

//NOTE: Order service mounting
// Admin and customer can create orders.
app.post("/orders", authenticateToken, requireAdminOrCustomer, orderProxy);

// Admin and barista see all orders; customers see only their own orders.
// The Order service performs the customer ownership filtering.
app.get("/orders", authenticateToken, orderProxy);
app.get("/orders/:id", authenticateToken, orderProxy);

// Only admin and barista can move an order through its status flow.
app.put(
  "/orders/:id/status",
  authenticateToken,
  requireAdminOrBarista,
  orderProxy,
);

// Do not mount /orders/:id/payment-status. It is private to Payment.

//NOTE: Payment service mounting
// Customers pay their own orders; baristas can record counter payments.
app.post(
  "/payments",
  authenticateToken,
  requireCustomerOrBarista,
  paymentProxy,
);

// Admin and barista can read any payment; customers can read only their own.
app.get("/payments/:orderId", authenticateToken, paymentProxy);

// Only admin can list payment history.
app.get("/payments", authenticateToken, requireAdmin, paymentProxy);

// NOTE: Staff and Shift service mounting
// Baristas can read only the profile and shifts resolved from their JWT userId.
app.get("/staff/me", authenticateToken, requireBarista, staffProxy);
app.get("/staff/me/shifts", authenticateToken, requireBarista, staffProxy);

// Staff and shift administration remains admin-only.
app.post("/staff", authenticateToken, requireAdmin, staffProxy);
app.get("/staff", authenticateToken, requireAdmin, staffProxy);
app.delete("/staff/:id", authenticateToken, requireAdmin, staffProxy);
app.post("/shifts", authenticateToken, requireAdmin, staffProxy);
app.get("/shifts", authenticateToken, requireAdmin, staffProxy);
app.delete("/shifts/:id", authenticateToken, requireAdmin, staffProxy);

// NOTE: Sales Report service mounting
app.get("/reports/daily", authenticateToken, requireAdmin, reportProxy);
app.get("/reports/top-drinks", authenticateToken, requireAdmin, reportProxy);

// The catch-all 404 handler must remain after every public route.
app.use((req, res) => res.status(404).json({ error: "Route not found" }));

if (require.main === module) {
  app.listen(PORT, () => console.log(`API Gateway is running on port ${PORT}`));
}

module.exports = { app };
