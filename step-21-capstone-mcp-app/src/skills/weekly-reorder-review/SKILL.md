---
name: weekly-reorder-review
description: Playbook for conducting a weekly inventory & reorder review using Stockroom Inventory tools and MCP Apps widgets. Use when asked to review low stock, propose reorders, or prepare weekly purchasing recommendations.
---

# Weekly Reorder Review Playbook

Follow this sequence whenever a manager or buyer asks for a weekly stock or reorder review:

1. **Load company reorder rules:** Read `company-playbook` (or call `get_reorder_playbook` if Skills are unsupported) to check safety stock days and PO approval thresholds.
2. **Check headline KPIs:** Call `get_inventory_kpis` to render the **Inventory KPIs** widget (`ui://stockroom-inventory/inventory-kpis.html`).
3. **Inspect low-stock SKUs:** Call `list_stock` with `lowStockOnly: true` to render the **Stock Levels Table** widget (`ui://stockroom-inventory/stock-table.html`).
4. **Review open purchase orders:** Call `list_purchase_orders` (`status: "pending_approval"`) so you do not double-order SKUs already waiting for approval.
5. **Propose reorders:** Suggest quantities up to target cover while respecting each supplier's `min_order_qty`, and offer `open_reorder_form` or `add_to_po_draft` to place the order.
