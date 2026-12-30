# Business Verification Oracle (`step-17-testing-and-observability`)

## Browser Driver Choice
- **Driver:** Chrome DevTools / Claude in Chrome against the live deployed server in `claude.ai` and ChatGPT.
- **Why:** Shows the exact MCP App widgets (`orders-table`, `sales-chart`, `order-form`, `task-status`) rendered inside the real host iframe with zero custom harness drift.

## Oracle Questions (Seed Data)
*(Work out expected answers from your own SQL query on Neon `step-17` branch before running `npm run verify:oracle`.)*

1. **Money total (yearly):** Total revenue across all 24 seeded orders in 2026 (`SELECT SUM(quantity * unit_price) FROM order_items WHERE org_id = ...`).
2. **Monthly total (2026-12):** Total revenue for December 2026.
3. **Top-N ranking (top 1 product):** Highest-revenue product in 2026 (`Cooking Oil 5L` or top seeded product).
4. **Top-N ranking (top 1 customer):** Highest-revenue customer in 2026.
5. **Date edge (2026-01-01 to 2026-01-31):** January 2026 revenue total.
6. **Empty result:** Querying `orders` with a non-existent cursor or future year returns `0` rows.
7. **Cross-tenant isolation:** Querying as `other-tenant-probe` returns `0` rows for `demo-org` / workspace orders.
8. **Policy abstention:** Asking `search_sales_policy` about `"cryptocurrency refunds"` returns `abstained: true`.
9. **Destructive guard:** Calling `cancel_order` once returns `confirmation_required` and leaves order count unchanged.
10. **Canary mismatch check:** Deliberately assert `totalRevenue === 1` in a canary run to verify `verify-oracle.mjs` catches mismatches.
