# Coffee Management Platform Architecture

## 1. Overview

A backend-only coffee shop management platform made of **9 independent Node.js/Express microservices**. A shop can manage its menu, stock, orders, payments, staff shifts, and sales reports. Access is role-based, enforced at the API Gateway with JWTs. Everything is tested through Postman (`CoffeeManagement_All_Microservices.postman_collection.json`). Every service has a Dockerfile, and the platform can be deployed four ways: Docker Compose on one machine, Docker Compose across three EC2 instances, Kubernetes, or a single container on Render (see section 10). The product requirements are in [`PRD.md`](PRD.md).

### Roles

| Role | Can do |
| --- | --- |
| `admin` | Full control: menu, inventory, staff and shifts, payment history, reports, creating staff accounts, creating orders |
| `barista` | Views menu and stock, updates order status, records counter payments, reads own staff profile and shifts |
| `customer` | Browses the menu, places and views their own orders, pays for their own orders |

## 2. System map

```mermaid
flowchart LR
    C[Client / Postman]
    G[API Gateway :3000/4000<br/>JWT + RBAC + proxy]

    subgraph Services[Private services]
        REG[Register :3001]
        LOG[Login :3002]
        MEN[Menu :3003]
        INV[Inventory :3004]
        ORD[Order :3005]
        PAY[Payment :3006]
        STF[Staff :3007]
        REP[Report :3008]
    end

    C --> G
    G --> REG & LOG & MEN & INV & ORD & PAY & STF & REP

    ORD -->|get drink + recipe| MEN
    ORD -->|consume / restore| INV
    PAY -->|read order, set payment-status| ORD
    REP -->|read orders| ORD
    STF -->|validate user| REG
    REG -->|has staff profile?| STF
```

Solid arrows from the Gateway are public routes. Arrows between services are **internal HTTP calls** authenticated with `x-internal-key`; the Gateway never exposes them.

## 3. Services

| Service | Port | Database | Responsibility |
| --- | --- | --- | --- |
| `api-gateway` | 3000 (`.env.example` sets 4000) | none | Only public entry point. Verifies JWT, enforces roles, proxies |
| `register` | 3001 | `users` (Atlas, `Coffee`) | Owns user accounts. Public registration (always `customer`), admin-created `admin`/`barista`, list/get/delete users. `seed-admin.js` creates the first admin |
| `login` | 3002 | `users` (shared with register) | Checks email/password with bcrypt, signs the JWT. Runs from `authentication.js` |
| `menu` | 3003 | own DB | Drinks, prices, availability and **recipes** (`[{stockItemId, qty}]`). Owns drinks |
| `inventory` | 3004 | own DB | Stock items and quantities. Owns stock. Internal `consume`/`restore` |
| `order` | 3005 | `order_db` | Creates orders, status flow, ownership filtering. Can run as several instances |
| `payment` | 3006 | own DB | Payments, duplicate protection, tells Order an order is paid |
| `staff` | 3007 | own DB | Barista employment profile (by `userId`) and shifts |
| `report` | 3008 | **none** | Daily and top-drinks reports computed from Order's data |

Each service is its own package (`package.json`, `node_modules`, `.env`). There is no root package. Run with `cd <service> && npm start`; `register`, `report`, and `staff` also have `npm test` (`node --test test.js`).

### Data models

| Collection (service) | Key fields |
| --- | --- |
| `users` (register, login) | `name`, `email` (unique, lowercase), `passwordHash` (`select: false`), `role` (`admin`/`barista`/`customer`), `phone` |
| `drinks` (menu) | `name`, `price`, `category` (`coffee`/`tea`/`pastry`/`other`), `description`, `available`, `recipe[{stockItemId, qty}]` (no duplicate stock items) |
| `stock_items` (inventory) | `name` (unique, case-insensitive), `unit`, `quantity`, `lowThreshold` |
| `orders` (order) | `customerId`, `customerName`, `items[{drinkId, name, unitPrice, qty}]` (price snapshot, whole-number qty), `total`, `status`, `paymentStatus` (`unpaid`/`paid`) |
| `payments` (payment) | `orderId` (unique), `customerId`, `amount`, `method` (`cash`/`card`), `status` (`processing`/`paid`), `paidBy`, `paidByRole` |
| `staff` (staff) | `userId` (unique), `name`, `position`, `phone` |
| `shifts` (staff) | `staffId`, `name`, `date`, `startTime`/`endTime` (`HH:mm`); unique per staff, date and time range |

**Data ownership rules:** a service only writes its own database. Menu never uses Mongoose population across databases; it stores `stockItemId` as a plain ObjectId. Report never connects to the order database; it asks Order over HTTP. Staff stores only the barista's `userId`, while Register owns the account.

## 4. Gateway route map and roles

The Gateway has an **explicit allowlist**; anything else returns `404 Route not found`. A new service endpoint is unreachable until a route is added in `api-gateway/gateway.js`, before the catch-all.

| Route | Roles | Service |
| --- | --- | --- |
| `GET /`, `GET /health` | public | Gateway |
| `POST /register` | public | Register |
| `POST /auth/login` | public (rewritten to `/login`) | Login |
| `/admin/users`, `/admin/users/:id` (GET, POST, DELETE) | admin (`/admin` prefix is stripped) | Register |
| `GET /menu`, `GET /menu/:id` | any authenticated | Menu |
| `POST /menu`, `PUT /menu/:id`, `DELETE /menu/:id` | admin | Menu |
| `GET /inventory`, `GET /inventory/low` | admin, barista | Inventory |
| `POST /inventory`, `PUT/DELETE /inventory/:id` | admin | Inventory |
| `POST /orders` | admin, customer | Order |
| `GET /orders`, `GET /orders/:id` | any authenticated (Order filters customers to their own) | Order |
| `PUT /orders/:id/status` | admin, barista | Order |
| `POST /payments` | customer, barista | Payment |
| `GET /payments/:orderId` | any authenticated (customers: own only) | Payment |
| `GET /payments` | admin | Payment |
| `GET /staff/me`, `GET /staff/me/shifts` | barista | Staff |
| `POST/GET /staff`, `DELETE /staff/:id`, `POST/GET /shifts`, `DELETE /shifts/:id` | admin | Staff |
| `GET /reports/daily`, `GET /reports/top-drinks` | admin | Report |

**Deliberately not mounted** (internal only): `/inventory/consume`, `/inventory/restore`, `/orders/:id/payment-status`, `/internal/*`.

## 5. Authentication and trust boundaries

1. **Login** verifies credentials and signs an HS256 JWT containing `userId`, `name`, `email`, `role`. The role comes from the database, never from the request. Lifetime is `JWT_EXPIRES_IN` (default `1h`).
2. **Gateway** verifies signature, expiry, and claim shapes, then checks the role for the route.
3. Before proxying, the Gateway **deletes any client-supplied `x-user-*` / `x-auth-*` headers** and sets `x-user-id`, `x-user-name`, `x-user-email`, `x-user-role` from the verified token.
4. **Downstream services trust these headers** and do their own role checks. They do not verify JWTs.
5. **Service-to-service calls** carry `x-internal-key` (`INTERNAL_API_KEY`, identical in every service that uses it) plus forwarded identity headers.

Because downstream services trust headers, **they must not be reachable by clients directly**. If a client could call port 3005, it could forge `x-user-role: admin`. In deployment, only the Gateway may reach the service ports.

`JWT_SECRETE` is intentionally spelled that way and must be identical in the Gateway and Login.

**CORS.** For browser frontends on another origin, the Gateway reads `FRONTEND_ORIGIN` (comma-separated). Listed origins get `Access-Control-Allow-*` headers, and `OPTIONS` preflights are answered with `204` before authentication. Unlisted origins get no CORS headers. This code is in the working tree but not yet committed.

## 6. Key flows

### 6.1 Order creation (Order → Menu → Inventory)

```text
Customer/admin POST /orders  (via Gateway)
  → for each item: GET Menu /menu/:id         reject missing/unavailable drinks
  → use Menu prices (client prices are ignored)
  → combine recipe quantities across items
  → POST Inventory /inventory/consume          fails 409 if stock is short
  → save order in order_db                     (paymentStatus unpaid, status pending)
  → if saving fails: POST Inventory /inventory/restore   (compensation)
```

Status can only move `pending → preparing → ready → completed`, and a completed order must already be paid. Only Payment can change `paymentStatus`. Every Order response carries `X-Served-By: <INSTANCE_ID>` (default `order-A`), so the same code can run twice with different `PORT` and `INSTANCE_ID` for load balancing.

### 6.2 Payment (Payment → Order)

```text
POST /payments {orderId, amount, method: cash|card}  (customer for own order, or barista at counter)
  → GET Order /orders/:id                      order exists and is unpaid
  → verify customer ownership and exact amount (wrong amount: 400, already paid: 409)
  → create payment with status "processing"
  → PUT Order /orders/:id/payment-status        internal route
  → on success set payment status "paid"
  → on failure re-read the order: if it is paid, keep the payment;
    if unpaid, delete the payment and return the error;
    if the order cannot be read, keep the "processing" record for reconciliation
```

Admins cannot create payments. There is no real card processor; `method` is recorded only.

### 6.3 Reports

Report has no database. It calls Order internally, counts only paid orders, validates `YYYY-MM-DD` filters, and computes order count, total revenue, average order value, and quantity and revenue per drink.

### 6.4 Staff and users

An admin creates a barista account through `POST /admin/users` (Register), then creates the staff profile through `POST /staff` (one profile per barista `userId`). Staff checks the user with Register's internal `/internal/users/:id`. Register refuses to delete a barista who still has a staff profile, asking Staff over `/internal/staff/by-user/:id`. Shifts validate dates and `HH:mm` times, require `startTime < endTime`, and reject overlaps; they can be filtered by `date` and `staffId`.

### 6.5 Bootstrapping the first admin

Public registration always yields `customer`. Run `npm run seed:admin` in `register` (needs `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`) to insert the first admin directly in MongoDB. It skips if the email exists.

## 7. Configuration

Each service reads its own `.env` (git-ignored; most have a `.env.example`).

```text
Gateway.JWT_SECRETE = Login.JWT_SECRETE
Gateway.*_SERVICE_URL   -> the 8 service base URLs (all required at startup)
INTERNAL_API_KEY        -> same value in inventory, order, payment, register, report, staff
Order.MENU_SERVICE_URL, INVENTORY_SERVICE_URL
Payment.ORDER_SERVICE_URL          Report.ORDER_SERVICE_URL
Staff.REGISTRATION_SERVICE_URL     Register.STAFF_SERVICE_URL
Order.INSTANCE_ID       -> value of X-Served-By
SERVICE_REQUEST_TIMEOUT_MS (default 5000) for internal HTTP calls
Gateway.FRONTEND_ORIGIN   -> comma-separated browser origins allowed by CORS (optional)
Gateway.PORT            -> 3000 by default; Compose and K8s set 4000; Render injects 10000
```

Data services use `URI` (MongoDB connection string); Register and Login build the Atlas connection from `db_password` instead. Services connect to MongoDB before they open their HTTP port. Mismatched secrets cause `401 Invalid token` everywhere, wrong URLs cause `502 Microservice is unavailable`, and a wrong `INTERNAL_API_KEY` causes `401` on internal calls.

## 8. Error conventions

`400` invalid input · `401` bad credentials, missing/invalid/expired token, or bad internal key · `403` wrong role · `404` unknown route or resource · `409` conflict (duplicate email, duplicate payment, insufficient stock) · `502` a downstream service is unreachable or returned something unusable. Internal `serviceClient.js` helpers pass through only 400/403/404/409 from dependencies and map everything else to 502.

## 9. Project status

| Area | Status |
| --- | --- |
| Gateway, Register, Login | Done |
| Menu (with recipes), Inventory | Done |
| Order, Payment | Done |
| Staff/Shift, Report | Done |
| Gateway routes for all services | Done |
| Dockerfiles, Compose (single host and 3-EC2), Nginx order load balancer | Done |
| Kubernetes manifests (`K8s/`) | Done |
| Render single-container deploy (`render.yaml`, `render-hosting/`) | Present, on the `hosting` branch; not yet deployed or tested on Render. Gateway CORS change not yet committed |
| Postman collection | Present; re-run it end to end against all services |
| Automated tests | `register`, `report`, `staff` only |

## 10. Deployment

All four options run the same service code. Only how the services find each other changes.

### 10.1 Docker Compose (`docker-compose.yaml`)

One file for every machine. `COMPOSE_PROFILES` picks which services a machine runs, and `*_HOST` variables say where the others live. Defaults match single-host Docker networking, so locally no root `.env` is needed: `docker compose --profile all up -d`.

| Profile | Services |
| --- | --- |
| `edge` | register, login, nginx, api-gateway |
| `ec2-2` | menu, inventory, order-a, payment |
| `ec2-3` | staff, report, order-b |
| `all` | everything on one host |

- Images are named `coffee-<service>:1.1` (gateway: `coffee-gateway`). `IMAGE_PREFIX` (e.g. `danan22/`) and `PULL_POLICY` pull them from Docker Hub on EC2.
- The Gateway listens on **4000** inside Compose. Nginx publishes port **80** and forwards all client traffic to it.
- **Nginx** (`nginx/nginx.conf`, rendered as a template from env) has two listeners: `:80` proxies to the Gateway, and `:8081` is an internal round-robin upstream over `order-a` and `order-b`. The Gateway, Payment and Report use `http://<nginx>:8081` as `ORDER_SERVICE_URL`, so Order is load balanced. Responses carry `X-Served-By` (the order instance) and `X-Upstream`.
- Each service is healthchecked through `GET /health` on its own `$PORT`.
- Root `.env.example` holds the three-instance values: private IPs, secrets and one MongoDB URI per service (`URI_AUTH`, `URI_MENU`, `URI_INVENTORY`, `URI_ORDER`, `URI_PAYMENT`, `URI_STAFF`). The file is identical on all three machines except `COMPOSE_PROFILES`.
- Dockerfiles use `node:24-alpine`, `npm ci --omit=dev`, and run as the unprivileged `node` user.

### 10.2 Kubernetes (`K8s/`)

Namespace `coffee-management`. One Deployment and ClusterIP Service per microservice (Order has 2 replicas, all others 1). A shared `coffee-config` ConfigMap holds the service DNS URLs, and `coffee-secrets` (see `secrets.example.yaml`; the real `secrets.yaml` is git-ignored) holds `JWT_SECRETE`, `INTERNAL_API_KEY` and the Mongo URIs. Kubernetes' own Service load balancing replaces Nginx for Order.

- **Ingress** (`ingress.yaml`, class `nginx`, host `coffee.management.com`): `/` goes to the Gateway on 4000, and `/logs` goes to the `log-viewer`.
- **Shared log volume**: `coffee-logs` PVC (1Gi). Order pods tee their output to `/var/log/coffee/order-<pod>.log` and a `log-reader` sidecar tails it. `log-viewer` is a read-only Nginx that serves the directory listing.
- Probes call `/health`; each container has CPU and memory requests and limits.
- Caveat: the PVC is `ReadWriteOnce`. Order replicas that land on different nodes cannot all mount it.

### 10.3 Render (`render.yaml`, `render-hosting/`)

All nine services run in **one container** as a single free Render web service. Only the Gateway is public, on Render's injected `PORT` (10000); the others listen on `localhost:3001-3008`. A single container is deliberate: Render's free tier gives public URLs only to web services, so splitting the services would expose them to clients and defeat the gateway's trust boundary.

- `render.yaml` is a Blueprint: one `runtime: docker` web service on the `free` plan, built from `render-hosting/Dockerfile` with the repository root as context, health check `/health`, auto-deploy on push. `JWT_SECRETE` and `INTERNAL_API_KEY` are generated on creation; the six `URI_*` values and `FRONTEND_ORIGIN` are `sync: false`, so you enter them in the dashboard.
- `start.js` is a supervisor. It checks the required secrets, starts each service as a child process with only the env vars it needs, prefixes the logs (`[order] ...`), and restarts a crashed service with exponential backoff (1s to 30s, reset after 60s of stable running). It handles `SIGTERM` and `SIGINT`.
- `Dockerfile` installs each service's dependencies in a cached layer, then copies the code.
- There is one Order instance (`INSTANCE_ID=order-1`) and no Nginx.
- MongoDB Atlas must allow `0.0.0.0/0`, because the free tier has no fixed outbound IP.
- Free-tier limits: 512 MB RAM shared by nine Node processes (watch for out-of-memory restarts), and the service sleeps after about 15 minutes idle, so the first request takes 30 to 60 seconds. An external ping to `/health` every 10 to 14 minutes keeps it awake.
- The admin is seeded from a developer machine against `URI_AUTH`; the container has no seed step.

### 10.4 Network rule that applies everywhere

Downstream services trust `x-user-*` headers, so only the Gateway (and Nginx in front of it) may be reachable from clients. In Compose every service currently publishes its port to the host, so on EC2 the security group must restrict ports 3001 to 3008, 3015 and 8081 to the three private IPs.

## 11. Known gaps

- No rate limiting or account lockout on `/auth/login` or `/register`.
- No refresh tokens or logout. A JWT stays valid until it expires (default 1 hour).
- Payment is simulated: `method` is recorded but no card processor is called.
- The inventory `consume` and the order save are not one transaction. Compensation through `restore` covers a failed save, but not a crash between the two calls.
- Customers cannot cancel an order, and there is no refund flow.
- Tests exist only for `register`, `report` and `staff`.
- `login` is started from `authentication.js`, not `index.js`.
