---
name: monthly-sales-review
description: Intent-to-UI playbook for Stockroom's generative sales dashboard. Maps plain-language manager questions ("how did we do last quarter?", "headline KPIs", "monthly trend", "place an order", "year-end report") to the right combination of tools and composable MCP Apps widgets.
---

# Intent-Driven Sales Dashboard & Review Playbook

Compose the right view from Stockroom's widget library based on user intent (never force menus):

1. **Executive KPIs / "How did we do last quarter?" / "Headline numbers":**
   - Call `get_sales_kpis` (`period: "last_quarter"` or `"this_year"`) to render the **Sales KPI Card** (`ui://stockroom/kpi-card.html`).
2. **Trends / Comparisons / "Revenue by month, product, or customer":**
   - Call `get_sales_summary` (`groupBy: "month" | "product" | "customer"`) to render the **Sales Summary Chart** (`ui://stockroom/sales-chart.html`).
3. **Order Lookup / Recent Transactions:**
   - Call `list_orders` to render the **Company Orders** table (`ui://stockroom/orders-table.html`).
4. **Order Entry:**
   - Call `open_order_form` to render the **New Sales Order** form (`ui://stockroom/order-form.html`).
5. **Formal Year-End Report / Background Job:**
   - Call `generate_sales_report` to render the **Sales Report Task** tracker (`ui://stockroom/task-status.html`).
6. **Governance & Summary:**
   - Keep every call scoped to the active company, cite policies with `search_sales_policy`, and write 2–3 concrete executive recommendations.
