# Coffee Management Platform: Product Requirements Document

| | |
| --- | --- |
| Status | Backend v1 built; frontend and production hardening pending |
| Last updated | 2026-12-06 |
| Related | [`architecture.md`](architecture.md) (how it is built), `CoffeeManagement_All_Microservices.postman_collection.json` (manual API tests) |

Requirements marked **(built)** are implemented in the code today. Items marked **(planned)** are not.

## 1. Summary

A backend platform for running a coffee shop: a customer-facing menu and ordering flow, counter operations for baristas, and management tools for the owner (stock, staff scheduling, payments and sales reports). It is exposed as one REST API behind a single gateway, with three roles: `customer`, `barista` and `admin`.

## 2. Problem and goals

Small coffee shops juggle orders, stock and staff rosters across paper, spreadsheets and a till. The result is oversold drinks, ingredients that run out unnoticed, unclear shift coverage, and no view of what actually sells.

**Goals**

1. Take an order and know immediately whether the shop can make it, by tying each drink to its ingredients.
2. Keep stock accurate as a side effect of selling, with low-stock visibility for staff.
3. Give each role only the actions it needs, enforced centrally.
4. Show the owner revenue and best-selling drinks without manual tallying.
5. Run on cheap infrastructure (a single free-tier container up to a small multi-node cluster) with the same code.

**Non-goals (v1)**

- Real card processing or payouts, tips, refunds, receipts and tax.
- Delivery, table service, loyalty or promotions.
- Multi-shop or multi-tenant support.
- Payroll and time clock. Shifts are a schedule only.
- Supplier ordering and purchase management.

## 3. Users

| Persona | Needs | Role |
| --- | --- | --- |
| Customer | Browse the menu, order, pay, follow order status | `customer` |
| Barista | See incoming orders, move them through preparation, take counter payments, see low stock, see their own shifts | `barista` |
| Owner / manager | Maintain menu, stock and staff, schedule shifts, review payments and sales | `admin` |

Customers register themselves. Baristas and admins are created by an admin; the first admin is seeded from the command line.

## 4. Functional requirements

### 4.1 Accounts and authentication (register, login)

| ID | Requirement | Status |
| --- | --- | --- |
| AUTH-1 | Anyone can register; a public registration always creates a `customer` | built |
| AUTH-2 | Email is unique and case-insensitive; passwords are stored as bcrypt hashes and never returned | built |
| AUTH-3 | Login with email and password returns a signed JWT (user id, name, email, role) that expires after a configurable time (default 1h) | built |
| AUTH-4 | The role comes from the database, never from the request | built |
| AUTH-5 | Admin can create `admin` and `barista` accounts, list and view users, and delete users | built |
| AUTH-6 | A barista who still has a staff profile cannot be deleted | built |
| AUTH-7 | First admin is created by a seed script using env credentials | built |
| AUTH-8 | Rate limiting and lockout on login and register; refresh tokens and logout | planned |

### 4.2 Menu (menu)

| ID | Requirement | Status |
| --- | --- | --- |
| MENU-1 | Any signed-in user can list and view drinks | built |
| MENU-2 | Admin can create, update and delete drinks with name, price, category (`coffee`, `tea`, `pastry`, `other`), description and an `available` flag | built |
| MENU-3 | Each drink has a recipe: a list of stock items and the quantity of each used per drink, with no duplicates | built |
| MENU-4 | Unavailable drinks cannot be ordered | built |

### 4.3 Inventory (inventory)

| ID | Requirement | Status |
| --- | --- | --- |
| INV-1 | Admin can create, update and delete stock items (name, unit, quantity, low threshold); names are unique case-insensitively | built |
| INV-2 | Admin and barista can list stock and list items at or below their low threshold | built |
| INV-3 | Stock is deducted when an order is created, atomically for all ingredients, and returned when order creation fails afterward | built |
| INV-4 | Consume and restore are internal operations and are not reachable from the public API | built |
| INV-5 | Notifications when an item goes low | planned |

### 4.4 Orders (order)

| ID | Requirement | Status |
| --- | --- | --- |
| ORD-1 | Customers and admins can create an order of one or more drinks with whole-number quantities | built |
| ORD-2 | Prices come from the menu at order time and are stored as a snapshot. Client-supplied prices are ignored | built |
| ORD-3 | An order is rejected with 409 if stock is insufficient for the combined recipes of all items | built |
| ORD-4 | Customers see only their own orders. Admin and barista see all | built |
| ORD-5 | Barista and admin move an order through `pending → preparing → ready → completed`, forward only | built |
| ORD-6 | An order cannot be completed until it is paid | built |
| ORD-7 | Only the Payment service can change `paymentStatus` | built |
| ORD-8 | Order can run as several instances, and each response identifies the instance that served it (`X-Served-By`) | built |
| ORD-9 | Order cancellation | planned |

### 4.5 Payments (payment)

| ID | Requirement | Status |
| --- | --- | --- |
| PAY-1 | A customer pays their own order, or a barista records a counter payment, with method `cash` or `card` | built |
| PAY-2 | The amount must equal the order total exactly; an already-paid order returns 409 | built |
| PAY-3 | Admin cannot create payments | built |
| PAY-4 | A payment moves `processing → paid` only after the order is marked paid; if the order update fails, the payment is rolled back, or kept as `processing` if the order's state cannot be confirmed | built |
| PAY-5 | Customers view their own payment; admin lists all payments | built |
| PAY-6 | Real payment provider integration; refunds | planned |

### 4.6 Staff and shifts (staff)

| ID | Requirement | Status |
| --- | --- | --- |
| STF-1 | Admin creates one staff profile (name, position, phone) per barista account and can list or delete profiles | built |
| STF-2 | Admin creates, lists (filter by `date`, `staffId`) and deletes shifts with a date and `HH:mm` start and end | built |
| STF-3 | A shift must end after it starts, and shifts for the same person cannot overlap | built |
| STF-4 | A barista can view their own profile and shifts | built |

### 4.7 Reports (report)

| ID | Requirement | Status |
| --- | --- | --- |
| REP-1 | Admin gets a daily report: order count, total revenue, average order value, and quantity and revenue per drink | built |
| REP-2 | Admin gets a top-drinks report | built |
| REP-3 | Only paid orders count. Date filters use `YYYY-MM-DD` and are validated | built |
| REP-4 | Export, charts, date-range comparison | planned |

### 4.8 Access control summary

| Capability | customer | barista | admin |
| --- | --- | --- | --- |
| Browse menu | ✓ | ✓ | ✓ |
| Edit menu | | | ✓ |
| View stock | | ✓ | ✓ |
| Edit stock | | | ✓ |
| Create order | ✓ | | ✓ |
| View orders | own | all | all |
| Update order status | | ✓ | ✓ |
| Create payment | own order | ✓ | |
| View payments | own | | all |
| Own profile and shifts | | ✓ | |
| Manage staff, shifts, users | | | ✓ |
| Reports | | | ✓ |

## 5. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Security | All client traffic enters through the gateway. It verifies the JWT, enforces role per route, strips client-supplied identity headers and injects trusted ones. Service ports must not be reachable by clients. Service-to-service calls carry a shared internal key. The route allowlist denies anything not explicitly exposed |
| Data integrity | A service writes only its own database. Orders keep a price snapshot. Stock never goes negative. Duplicate payments for an order are blocked by a unique index |
| Availability | Order scales horizontally behind Nginx (Compose) or Kubernetes Services. Every service exposes `/health` for container and cluster probes. Crashed processes restart (Compose `on-failure`, Kubernetes, `start.js` supervisor) |
| Resilience | Internal HTTP calls time out (default 5s) and a failing dependency yields a `502` rather than a hang. Downstream error codes are mapped to a safe set |
| Performance | Interactive operations (menu, order create, status update) should respond within about 500 ms at p95 under shop-scale load (tens of concurrent users). No load test has been run yet |
| Portability | Same images and code run under Compose (single host or three EC2 hosts), Kubernetes, and one container on Render |
| Observability | Container logs to stdout; in Kubernetes Order logs go to a shared volume with a read-only viewer at `/logs`. Structured logging and metrics are planned |
| Testability | Postman collection for the full API. Node test suites for register, report and staff. Tests for the remaining services are planned |
| Browser clients | The gateway allows cross-origin calls from the origins listed in `FRONTEND_ORIGIN` |

## 6. Key user flows

1. **Customer orders and pays.** Register, log in, browse the menu, place an order (stock is reserved), pay the exact total, and poll the order until it is `ready`.
2. **Barista serves.** Log in, list orders, move each to `preparing` and `ready`, record a counter payment if unpaid, mark `completed`. Check low stock at the start of a shift.
3. **Owner sets up.** Seed the admin, log in, add stock items, add drinks with recipes, create barista accounts and profiles, schedule shifts.
4. **Owner reviews.** Pull the daily and top-drinks reports, and the payment list.

## 7. Success metrics

| Metric | Target |
| --- | --- |
| Orders accepted that could not be fulfilled from stock | 0 |
| Stock drift (recorded vs. counted) caused by failed orders | 0, since consume and restore are paired |
| Paid orders with no payment record, or payment records for unpaid orders | 0 after reconciliation |
| Unauthorized access (wrong-role requests that succeed) | 0 |
| Postman collection passing against a fresh deployment | 100% |
| Order create latency p95 | under 500 ms |

## 8. Constraints and assumptions

- Node.js (CommonJS), Express, Mongoose and MongoDB (Atlas), with one database per service.
- JWT secret is named `JWT_SECRETE` and must match in the gateway and login.
- A single shop and currency. Prices are decimal amounts compared in cents.
- Deployment targets are free or low-cost tiers, so the system is sized for a single shop.
- The stack is backend-only. A web or mobile frontend is out of scope for this document but is expected (hence CORS support).

## 9. Risks and open questions

| Risk or question | Impact | Mitigation or next step |
| --- | --- | --- |
| Service ports published on hosts in Compose could let a client forge identity headers | Privilege escalation | Restrict with security groups or firewall. Consider binding to private interfaces only |
| Stock consume and order save are not one transaction | Stock lost if a process dies between the calls | Add a reconciliation job or an outbox pattern |
| Payment stuck in `processing` if the order's state is unknown | Revenue mismatch | Add a reconciliation job for `processing` payments |
| No login rate limiting | Credential stuffing | Add limits at the gateway |
| `ReadWriteOnce` log PVC with 2 Order replicas | Pods on different nodes cannot mount the volume | Use `ReadWriteMany` storage or ship logs to a log service |
| Auth DB shared by register and login | Coupled schemas | Acceptable for now. Revisit if login needs its own store |
| Which frontend is first (web, tablet at the counter, customer app)? | Shapes the next phase | Product decision needed |
| Do customers need to cancel orders or get refunds? | Affects order and payment state machines | Product decision needed |

## 10. Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Gateway, register, login, JWT and RBAC | Done |
| 2 | Menu with recipes, inventory | Done |
| 3 | Orders, payments | Done |
| 4 | Staff and shifts, reports | Done |
| 5 | Docker, Compose, Nginx load balancer, 3-EC2 deploy | Done |
| 6 | Kubernetes manifests, shared log volume | Done |
| 7 | Render single-container deploy (`render.yaml`), CORS | In progress (`hosting` branch; not yet deployed) |
| 8 | Test coverage for all services, CI | Planned |
| 9 | Hardening: rate limiting, reconciliation jobs, cancellation and refunds | Planned |
| 10 | Frontend (customer ordering and staff or admin console) | Planned |
