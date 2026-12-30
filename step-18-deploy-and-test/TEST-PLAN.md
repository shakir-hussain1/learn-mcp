# Cross-Client Manual Test Plan (`step-18-deploy-and-test`)

Run this checklist against `https://learn-mcp-step-18.shakirhussain1.workers.dev/mcp` in **claude.ai**, **Claude Desktop**, and **ChatGPT**:

## 1. Auth & Tenant Context
- [ ] Connect custom MCP connector and complete OAuth sign-in (`/login` -> `/consent`).
- [ ] Run `list_my_companies` -> returns active company and role.

## 2. Core Read Tools & MCP App Widgets
- [ ] `list_orders` ("Show me the latest 10 sales orders in an interactive table.") -> renders **Company Orders** (`OrdersTable`) widget with search & pagination.
- [ ] `get_sales_summary` ("Show me a monthly sales revenue chart for this year.") -> renders **Sales Summary Chart** (`SalesChart`) widget; annual total matches `npm run verify:oracle`.
- [ ] `search_sales_policy` & `find_products` -> returns cited passages / semantic product matches; out-of-scope policy question abstains (`abstained: true`).

## 3. Write Tools, Drafts & Queues
- [ ] `open_order_form` -> renders **New Sales Order** (`OrderForm`) widget; submitting creates an order via `create_order`.
- [ ] `add_to_draft`, `view_draft`, `submit_draft`, `clear_draft` -> per-user `UserState` DO persists and clears cleanly.
- [ ] `bulk_import_orders` & `get_import_status` -> processes valid CSV rows via Queue and records invalid rows without crashing.

## 4. Workflows, Tasks & Events
- [ ] `generate_sales_report` -> renders **Sales Report Task** (`TaskStatus`) widget; `>12` months enters `input_required` confirmation; `approve_report` publishes report.
- [ ] `set_sales_threshold` + `create_order` + `list_recent_events` -> emits `order.created` and `sales.threshold_reached` (fallback tool works in all 3 clients).

## 5. Security Hardening
- [ ] `cancel_order` -> first call returns `confirmation_required` + sealed token; invalid/wrong confirmation is refused; `list_audit_logs` records `confirmation_required` / `denied`.
