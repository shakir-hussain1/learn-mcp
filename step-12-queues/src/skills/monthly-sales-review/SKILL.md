---
name: monthly-sales-review
description: Step-by-step playbook for preparing a monthly sales review using Stockroom's sales tools and MCP Apps widgets, plus short executive recommendations. Use when asked to prepare, run, or summarize a monthly or periodic sales review.
---

# Monthly Sales Review Playbook

Follow this sequence whenever a user asks for a monthly sales review:

1. **Confirm active company context:** If the user has not already checked their company or if multiple companies exist, keep every query scoped to the signed-in company. Check the `company-playbook` skill (if available) for this company's sales targets, product terms, and sign-off steps.
2. **Pull revenue trends first:** Call `get_sales_summary` with `groupBy: "month"` (and optionally `"product"` or `"customer"` for deeper breakdown). Let the **Sales Summary Chart** widget render in the chat.
3. **Inspect recent orders:** Call `list_orders` (limit `10`) to surface the most recent transactions in the **Company Orders** widget.
4. **Cross-check policies if needed:** If discounts, returns, or overdue credit come up, call `search_sales_policy` and cite `[document:line]`.
5. **Write the executive summary:**
   - **Headline numbers:** Total revenue, best month, lowest month, and order count from the tool outputs (never calculate sums by hand when the server already returned totals).
   - **Target & playbook check:** Compare results against the company's targets and note any required sign-off steps from `company-playbook`.
   - **Recommendations:** Give 2–3 concrete next actions (for example, follow up on top customers, restock top-selling SKUs, or open `open_order_form` if the user wants to enter a new order).
