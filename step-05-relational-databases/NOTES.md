# Step 05 notes: Relational Databases and Normal Forms with Neon

Live server: https://learn-mcp-step-05.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

The Stockroom MCP server (`learn-mcp-step-05`) now keeps **Better Auth OAuth in Cloudflare D1** (`learn-mcp-step-05-auth`, UUID `50b4d904-bdc3-4701-b0b5-5190a65daf38`) and moves business data from Workers KV notes into **Neon serverless Postgres** via `node-postgres` (`pg`, with an `error` listener attached to every `Client`).

Three read-only, tenant-scoped MCP tools sit on top of fixed, parameterized SQL (never SQL written by the model):

- **`describe_schema`**: returns tables, columns, primary keys, and composite `org_id` foreign keys (`includeStaging: true` adds `staging.flat_sales`).
- **`answer_business_question`**: runs one of 10 named questions (`monthly_revenue`, `top_products`, `best_customers`, `revenue_by_category`, `revenue_by_city`, `average_order_value`, `order_count_by_customer`, `discount_vs_catalog`, `largest_single_orders`, `customer_city_anomalies`).
- **`compare_designs`**: runs the same question against both `staging.flat_sales` and the normalized 3NF tables, highlighting update and 1NF anomalies.

### Commands (run inside `step-05-relational-databases/`)

```bash
npm run typecheck          # cf workers types && tsc
npm test                   # vitest run in Workers runtime
npm run build              # bundle with cf build
npm run db:migrate         # apply db/migrations/001..003 to NEON_URL
npm run db:seed -- <orgId> # copy demo-org sample sales into your signed-in org_id
npx cf deploy --secrets-file .dev.vars
```

## Normalization walkthrough: flat spreadsheet → 1NF → 2NF → 3NF

### 0. Starting point: `staging.flat_sales` ([`001_staging_flat_sales.sql`](db/migrations/001_staging_flat_sales.sql))

One row per order line, repeating customer name, email, city, product name, category, and catalog price. It suffers from:
- **1NF violation:** `ORD-1007` (`'Cooking Oil 5L, Dish Soap 1L'`) and `ORD-1013` (`'Wheat Flour 20kg, Black Tea 1kg'`) pack two products into one cell.
- **Update anomaly:** `Karachi Foods` has city `'Karachi'` on most rows and `'Hyderabad'` on `ORD-1005` and `ORD-1021`, splitting one customer's revenue across two cities.
- **Insert anomaly:** you cannot record a new customer or product until they appear in an order.
- **Delete anomaly:** deleting a customer's only order erases the customer and product record.

### 1. First Normal Form — 1NF ([`002_normalize_1nf.sql`](db/migrations/002_normalize_1nf.sql))

- **Rule:** every cell holds one atomic value; no repeating groups inside a cell.
- **Fix:** `norm1.sales_1nf` splits `ORD-1007` and `ORD-1013` into individual order-line rows with primary key `(org_id, order_id, product_id)`.

### 2. Second Normal Form — 2NF ([`003_normalize_2nf_3nf.sql`](db/migrations/003_normalize_2nf_3nf.sql))

- **Rule:** every non-key column must depend on the **whole** composite key `(org_id, order_id, product_id)`, not just part of it.
- **Columns moved:**
  - `order_date` and `customer_id` depend only on `(org_id, order_id)` → moved to `orders`.
  - `product_name` and `catalog_price` depend only on `(org_id, product_id)` → moved to `products`.

### 3. Third Normal Form — 3NF ([`003_normalize_2nf_3nf.sql`](db/migrations/003_normalize_2nf_3nf.sql))

- **Rule:** no non-key column depends on another non-key column.
- **Columns moved:**
  - `customer_name`, `customer_email`, `customer_city` depend on `customer_id` → `customers` (each customer now has **one** canonical city).
  - `category_name` depends on `category_id` → `categories`.
- **Copy kept on purpose:** `order_items.unit_price` deliberately duplicates the price at the time of sale so historical invoices do not change when `products.catalog_price` is updated.
- **Multi-tenancy:** every table's primary key and foreign key includes `org_id`, with `NOT NULL`, `UNIQUE`, and `CHECK` constraints (`quantity > 0`, `unit_price >= 0`).

## ER Diagram (3NF schema)

```mermaid
erDiagram
  categories ||--o{ products : "has"
  customers ||--o{ orders : "places"
  orders ||--|{ order_items : "contains"
  products ||--o{ order_items : "sold_in"

  categories {
    text org_id PK
    text category_id PK
    text name UK
  }
  customers {
    text org_id PK
    text customer_id PK
    text name
    text email UK
    text city
  }
  products {
    text org_id PK
    text product_id PK
    text category_id FK
    text name UK
    numeric catalog_price
  }
  orders {
    text org_id PK
    text order_id PK
    text customer_id FK
    date order_date
  }
  order_items {
    text org_id PK, FK
    text order_id PK, FK
    text product_id PK, FK
    numeric unit_price
    int quantity
  }
```

## Test prompts for Claude and ChatGPT

1. *"Explain the sales database schema and how the tables connect."* (`describe_schema`)
2. *"Who are my top customers by total spend?"* (`answer_business_question`: `best_customers`)
3. *"Show me monthly revenue for the year."* (`answer_business_question`: `monthly_revenue`)
4. *"Which products generated the most revenue?"* (`answer_business_question`: `top_products`)
5. *"Why did the old spreadsheet give Karachi Foods two different cities?"* (`compare_designs`: `customer_city_anomalies`)

## Verification results

- D1 migration `0001_better_auth.sql` applied cleanly (`✅`) to both local and remote `learn-mcp-step-05-auth`.
- Neon Postgres migrations `001_staging_flat_sales.sql`, `002_normalize_1nf.sql`, and `003_normalize_2nf_3nf.sql` applied cleanly (`npm run db:migrate`).
- `npm run typecheck` (`0` errors), `npm test` (`3/3`), `npm run build` (`884 modules`), and `work-checker rules` (`0` exceptions) all passed.
- Live deploy (`npx cf deploy --prebuilt --secrets-file .dev.vars`): passed — `https://learn-mcp-step-05.shakirhussain.workers.dev/mcp` (Worker startup `93 ms`, Version ID `be7fffcc-e32d-4c0e-9f92-1d93628e6315`).
- Live HTTPS probe (`curl`): `GET /` → `404`; `GET /login` → `200`; `GET /.well-known/oauth-protected-resource/mcp` → `200`; unauthenticated `POST /mcp` → `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata=...`.
- Sample sales data seeded into signed-in workspace `Shakir Hussain's Workspace` (`cb28509f-0b61-4b3f-9174-fadf309e7ac0`) via `npm run db:seed`.

## Cross-client verification

- **Claude Desktop** (`claude-mcp.png`, `claude.png`, `claude1.png`, `claude2.png`, `claude3.png`):
  - `claude.png`: `describe_schema` explained the 5 normalized 3NF tables (`categories`, `products`, `customers`, `orders`, `order_items`), relationships, and composite `org_id` keys.
  - `claude1.png`: `answer_business_question` (`best_customers`) ranked Karachi Foods #1 (`306,100`, 8 orders), Lahore Mart (`132,220`), Multan Cash & Carry (`118,700`), Islamabad Grocers (`117,600`), and Peshawar Traders (`99,600`) — total `774,220`.
  - `claude2.png`: `answer_business_question` (`monthly_revenue`) rendered a 12-month bar chart for 2026 (average ~`64,500`/month; peak months May `85,200` and November `85,100`).
  - `claude3.png`: `compare_designs` (`customer_city_anomalies`) explained the update anomaly where Karachi Foods appeared under both `Hyderabad` and `Karachi` in `staging.flat_sales`.
- **ChatGPT Plugins** (`chatgpt-mcp.png`, `chatgpt.png`, `chatgpt1.png`, `chatgpt2.png`, `chatgpt3.png`):
  - `chatgpt.png`: `@learn-mcp-step-05` `describe_schema` displayed the 5 normalized 3NF tables and composite primary key structure.
  - `chatgpt1.png`: `best_customers` rendered a horizontal bar chart matching the exact 5-customer ranking.
  - `chatgpt2.png`: `monthly_revenue` retrieved all 12 months (Jan–Dec 2026) and rendered the matching revenue chart.
  - `chatgpt3.png`: `customer_city_anomalies` flagged `Karachi Foods` (`CUST-01`) with 2 conflicting cities (`Hyderabad` and `Karachi`) in `staging.flat_sales` and explained the update anomaly.

## Reflection

- What I learned: I moved business data out of Workers KV into Neon serverless Postgres while keeping Better Auth in D1, designed numbered SQL migrations taking `staging.flat_sales` through 1NF, 2NF, and 3NF with composite `org_id` keys, and exposed three safe read-only MCP tools powered strictly by fixed, parameterized SQL. I also learned why `order_items.unit_price` is kept deliberately as a historical copy and why `node-postgres` clients need an `error` listener on Workers.
- What was hard, and how I got past it: Catching both 1NF multi-product cells and the update anomaly (`Karachi Foods` split between `Karachi` and `Hyderabad`) in the sample spreadsheet so `compare_designs` demonstrates real, measurable differences between the flat and normalized schemas. Carrying forward the Better Auth `issuer: ${baseUrl}/api/auth` and `/consent` `url` redirect fixes from Step 04 kept OAuth working cleanly without repeating those bugs.
- What I will learn next on my own: In Step 06 I will add Cloudflare Hyperdrive pooling, paginated and transactional write tools, and Postgres row-level security (RLS) forced on every business table.
