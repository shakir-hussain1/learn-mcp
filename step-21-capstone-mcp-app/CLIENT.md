# Client Handover & Validation (`CLIENT.md`)

## 1. Client Discovery Summary
- **Client:** Lahore Wholesale Distributors (simulated pilot client for Stockroom Inventory).
- **Current pain:** Staff track stock in spreadsheets and WhatsApp messages; buyers double-order items or miss low-stock thresholds.
- **Scope:** Multi-tenant inventory & purchasing MCP App inside Claude and ChatGPT (`list_stock`, `get_inventory_kpis`, `open_reorder_form`, `record_stock_movement`, `create_purchase_order`, `approve_purchase_order`, `cancel_purchase_order`), plus `weekly-reorder-review` skill, `UserState` PO drafts, and `STOCK_IMPORTS` CSV queue.
- **Out of scope:** Accounting/GL sync, multi-warehouse bin transfers, and self-serve Stripe checkout.

## 2. Pricing & Running Costs
- **Cloudflare Workers Paid + D1 + DO + Queues:** ~\$5/month base
- **Neon Postgres (Launch):** \$0–\$19/month
- **Suggested Client Price:** **\$49/month per company** (pilot tier)

## 3. Live Demo Notes & Feedback
- **Format:** 15-minute live walkthrough of Stockroom Inventory (`inventory-kpis`, `stock-table`, `reorder-form`, `po-card`, CSV bulk import, and sealed `cancel_purchase_order` confirmation).
- **Client feedback:**
  - Liked seeing `reorder_point` badges directly in `stock-table` and building a multi-item PO draft across messages before submitting.
  - Requested keeping PO approval and cancellation restricted to `admin` / `owner` roles while allowing warehouse `member` staff to draft POs and upload CSV stock counts.
  - Confirmed that `get_reorder_playbook` fallback is useful when teammates open the connector in a client without native Skills support.

## 4. Five Acceptance Tests (In Client's Words)
1. *"Show me all items that are running low."* -> `list_stock` (`lowStockOnly: true`) highlights `SKU-101` (`Cooking Oil 5L`, 14 <= 25), `SKU-103` (`Black Tea 1kg`, 18 <= 30), and `SKU-105` (`Dish Soap 1L`, 22 <= 40). (**Pass**)
2. *"What is our total stock value right now?"* -> `get_inventory_kpis` matches SQL oracle (`verify:oracle`). (**Pass**)
3. *"Scan 10 units in twice by mistake."* -> `record_stock_movement` with same `idempotencyKey` applies the delta once (`deduplicated: true` on second call). (**Pass**)
4. *"Let a buyer draft a PO and let a manager approve or cancel it."* -> `add_to_po_draft` -> `submit_po_draft` -> `approve_purchase_order`; `cancel_purchase_order` enforces sealed two-step confirmation and manager role. (**Pass**)
5. *"Ensure Company B can never see our stock or POs."* -> `db:verify-rls` and `tests/inventory.test.ts` prove `FORCE ROW LEVEL SECURITY` and DO isolation. (**Pass**)
