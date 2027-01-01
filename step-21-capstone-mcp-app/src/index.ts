import { env } from "cloudflare:workers";
import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { renderConsentPage, renderLoginPage } from "./auth-pages.ts";
import { createAuth, ensurePersonalOrganization } from "./auth.ts";
import { forTenant } from "./db.ts";
import {
  chunkRows,
  parseStockCsv,
  processStockImportMessage,
  type StockImportQueueMessage,
} from "./imports.ts";
import { emitToolLog } from "./observability.ts";
import {
  addToPoDraftInputSchema,
  approvePurchaseOrderInputSchema,
  approvePurchaseOrderOutputSchema,
  bulkImportStockInputSchema,
  bulkImportStockOutputSchema,
  cancelPurchaseOrderInputSchema,
  cancelPurchaseOrderOutputSchema,
  clearPoDraftOutputSchema,
  createPurchaseOrderInputSchema,
  createPurchaseOrderOutputSchema,
  emptyInputSchema,
  getImportStatusInputSchema,
  getImportStatusOutputSchema,
  getInventoryKpisInputSchema,
  getInventoryKpisOutputSchema,
  getReorderPlaybookInputSchema,
  getReorderPlaybookOutputSchema,
  listAuditLogsInputSchema,
  listAuditLogsOutputSchema,
  listMyCompaniesOutputSchema,
  listPurchaseOrdersInputSchema,
  listPurchaseOrdersOutputSchema,
  listStockInputSchema,
  listStockOutputSchema,
  listSuppliersInputSchema,
  listSuppliersOutputSchema,
  openReorderFormInputSchema,
  openReorderFormOutputSchema,
  poDraftOutputSchema,
  recordStockMovementInputSchema,
  recordStockMovementOutputSchema,
  updateReorderPlaybookInputSchema,
  updateReorderPlaybookOutputSchema,
} from "./schemas.ts";
import {
  createConfirmationCodec,
  recordAuditLog,
  redactSecrets,
  verifyTokenClaims,
} from "./security.ts";
import { createSkillsExtension } from "./skills-catalog.ts";
import { DEFAULT_PLAYBOOK_SETTINGS } from "./skills-source.ts";
import {
  createTenantEnvelope,
  getTenant,
  resolveTenantContext,
  runWithTenant,
  type TenantContext,
} from "./tenant.ts";
import {
  enforceWriteRateLimit,
  getUserStateStub,
  UserState,
  type DraftPoItem,
} from "./user-state.ts";
export { UserState };
import stockTableHtml from "./widgets/dist/stock-table.html?raw";
import reorderFormHtml from "./widgets/dist/reorder-form.html?raw";
import poCardHtml from "./widgets/dist/po-card.html?raw";
import inventoryKpisHtml from "./widgets/dist/inventory-kpis.html?raw";

const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";
const STOCK_TABLE_URI = "ui://stockroom-inventory/stock-table.html";
const REORDER_FORM_URI = "ui://stockroom-inventory/reorder-form.html";
const PO_CARD_URI = "ui://stockroom-inventory/po-card.html";
const INVENTORY_KPIS_URI = "ui://stockroom-inventory/inventory-kpis.html";

const skillsExtension = createSkillsExtension(env);
const mcpHandler = createMcpHandler(createServer);

function isManager(role: string): boolean {
  return role === "admin" || role === "owner" || role === "manager";
}

export function createServer(): McpServer {
  const server = new McpServer(
    {
      name: "learn-mcp-step-21",
      version: "1.0.0",
    },
    {
      extensions: [skillsExtension],
    },
  );

  const uiResources = [
    {
      name: "Stock Levels Table",
      uri: STOCK_TABLE_URI,
      description: "Searchable stock levels table with low-stock indicators.",
      html: stockTableHtml,
    },
    {
      name: "New Purchase Order Form",
      uri: REORDER_FORM_URI,
      description: "Interactive reorder form pre-loaded with company suppliers and SKUs.",
      html: reorderFormHtml,
    },
    {
      name: "Purchase Orders Card",
      uri: PO_CARD_URI,
      description: "Purchase order status and line-item summary card.",
      html: poCardHtml,
    },
    {
      name: "Inventory KPIs",
      uri: INVENTORY_KPIS_URI,
      description: "Executive inventory KPI card (total stock value, SKUs, low-stock count, pending POs).",
      html: inventoryKpisHtml,
    },
  ];

  for (const res of uiResources) {
    server.registerResource(
      res.name,
      res.uri,
      { description: res.description, mimeType: MCP_APP_MIME_TYPE },
      async () => ({
        contents: [{ uri: res.uri, mimeType: MCP_APP_MIME_TYPE, text: res.html }],
      }),
    );
  }

  // ---------------------------------------------------------------------------
  // Core Inventory & Purchasing Tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    "list_stock",
    {
      title: "List stock levels",
      description:
        "Show the Stockroom Stock Levels table widget with current stock, reorder points, suppliers, and low-stock flags for your active company.",
      inputSchema: listStockInputSchema,
      outputSchema: listStockOutputSchema,
      _meta: { ui: { resourceUri: STOCK_TABLE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ lowStockOnly, limit }) => {
      const ctx = getTenant();
      const rows = await forTenant(env, ctx, async (client) => {
        const where = lowStockOnly
          ? `WHERE p.org_id = $1 AND p.current_stock <= p.reorder_point`
          : `WHERE p.org_id = $1`;
        const res = await client.query<{
          product_id: string;
          sku: string;
          name: string;
          unit_cost: string;
          reorder_point: number;
          current_stock: number;
          primary_supplier_id: string;
          supplier_name: string;
        }>(
          `SELECT p.product_id, p.sku, p.name, p.unit_cost::text AS unit_cost,
                  p.reorder_point, p.current_stock, p.primary_supplier_id,
                  s.name AS supplier_name
           FROM products p
           JOIN suppliers s ON s.org_id = p.org_id AND s.supplier_id = p.primary_supplier_id
           ${where}
           ORDER BY (p.current_stock <= p.reorder_point) DESC, p.product_id ASC
           LIMIT $2`,
          [ctx.orgId, limit ?? 50],
        );
        return res.rows;
      });

      const items = rows.map((r) => ({
        ...r,
        low_stock: r.current_stock <= r.reorder_point,
      }));
      const lowStockCount = items.filter((i) => i.low_stock).length;

      return {
        content: [{ type: "text", text: JSON.stringify(items, null, 2) }],
        structuredContent: { items, returned: items.length, lowStockCount },
      };
    },
  );

  server.registerTool(
    "get_inventory_kpis",
    {
      title: "Get inventory KPIs",
      description:
        "Show the Inventory KPIs widget with total stock valuation, SKU count, low-stock SKU count, and pending purchase orders for your company.",
      inputSchema: getInventoryKpisInputSchema,
      outputSchema: getInventoryKpisOutputSchema,
      _meta: { ui: { resourceUri: INVENTORY_KPIS_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const kpis = await forTenant(env, ctx, async (client) => {
        const stockRes = await client.query<{
          total_skus: number;
          low_stock_skus: number;
          total_value: string;
        }>(
          `SELECT COUNT(*)::int AS total_skus,
                  COUNT(*) FILTER (WHERE current_stock <= reorder_point)::int AS low_stock_skus,
                  COALESCE(SUM(current_stock * unit_cost), 0)::numeric(12,2)::text AS total_value
           FROM products WHERE org_id = $1`,
          [ctx.orgId],
        );
        const poRes = await client.query<{ pending_count: number; pending_value: string }>(
          `SELECT COUNT(*)::int AS pending_count,
                  COALESCE(SUM(total_cost), 0)::numeric(12,2)::text AS pending_value
           FROM purchase_orders WHERE org_id = $1 AND status = 'pending_approval'`,
          [ctx.orgId],
        );
        return {
          company: ctx.orgName,
          totalSkus: stockRes.rows[0]?.total_skus ?? 0,
          lowStockSkus: stockRes.rows[0]?.low_stock_skus ?? 0,
          totalStockValue: stockRes.rows[0]?.total_value ?? "0.00",
          pendingPoCount: poRes.rows[0]?.pending_count ?? 0,
          pendingPoValue: poRes.rows[0]?.pending_value ?? "0.00",
        };
      });

      return {
        content: [
          {
            type: "text",
            text: `${ctx.orgName}: ${kpis.totalSkus} SKUs (${kpis.lowStockSkus} low stock), stock value PKR ${kpis.totalStockValue}, ${kpis.pendingPoCount} pending PO(s).`,
          },
        ],
        structuredContent: kpis,
      };
    },
  );

  server.registerTool(
    "list_suppliers",
    {
      title: "List suppliers",
      description: "List approved suppliers, lead times, and minimum order quantities for your active company.",
      inputSchema: listSuppliersInputSchema,
      outputSchema: listSuppliersOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const suppliers = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          supplier_id: string;
          name: string;
          email: string;
          lead_time_days: number;
          min_order_qty: number;
        }>(
          `SELECT supplier_id, name, email, lead_time_days, min_order_qty
           FROM suppliers WHERE org_id = $1 ORDER BY supplier_id ASC`,
          [ctx.orgId],
        );
        return res.rows;
      });
      return {
        content: [{ type: "text", text: JSON.stringify(suppliers, null, 2) }],
        structuredContent: { suppliers, returned: suppliers.length },
      };
    },
  );

  server.registerTool(
    "list_purchase_orders",
    {
      title: "List purchase orders",
      description:
        "Show the Purchase Orders Card widget for your active company, optionally filtered by status (pending_approval, approved, received, cancelled).",
      inputSchema: listPurchaseOrdersInputSchema,
      outputSchema: listPurchaseOrdersOutputSchema,
      _meta: { ui: { resourceUri: PO_CARD_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ status, limit }) => {
      const ctx = getTenant();
      const purchaseOrders = await forTenant(env, ctx, async (client) => {
        const params: unknown[] = [ctx.orgId];
        let where = `po.org_id = $1`;
        if (status) {
          params.push(status);
          where += ` AND po.status = $${params.length}`;
        }
        params.push(limit ?? 20);
        const res = await client.query<{
          po_id: string;
          supplier_id: string;
          supplier_name: string;
          status: string;
          total_cost: string;
          notes: string;
          created_at: Date;
        }>(
          `SELECT po.po_id, po.supplier_id, s.name AS supplier_name, po.status,
                  po.total_cost::text AS total_cost, po.notes, po.created_at
           FROM purchase_orders po
           JOIN suppliers s ON s.org_id = po.org_id AND s.supplier_id = po.supplier_id
           WHERE ${where}
           ORDER BY po.created_at DESC
           LIMIT $${params.length}`,
          params,
        );

        const out = [];
        for (const r of res.rows) {
          const itemRes = await client.query<{
            product_id: string;
            product_name: string;
            quantity: number;
            unit_cost: string;
          }>(
            `SELECT poi.product_id, p.name AS product_name, poi.quantity, poi.unit_cost::text AS unit_cost
             FROM purchase_order_items poi
             JOIN products p ON p.org_id = poi.org_id AND p.product_id = poi.product_id
             WHERE poi.org_id = $1 AND poi.po_id = $2`,
            [ctx.orgId, r.po_id],
          );
          out.push({
            ...r,
            created_at: new Date(r.created_at).toISOString(),
            items: itemRes.rows,
          });
        }
        return out;
      });

      return {
        content: [{ type: "text", text: JSON.stringify(purchaseOrders, null, 2) }],
        structuredContent: { purchaseOrders, returned: purchaseOrders.length },
      };
    },
  );

  server.registerTool(
    "open_reorder_form",
    {
      title: "Open reorder form",
      description:
        "Show the interactive New Purchase Order form pre-loaded with your company's suppliers and SKUs.",
      inputSchema: openReorderFormInputSchema,
      outputSchema: openReorderFormOutputSchema,
      _meta: { ui: { resourceUri: REORDER_FORM_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const data = await forTenant(env, ctx, async (client) => {
        const suppliers = (
          await client.query<{ supplier_id: string; name: string; min_order_qty: number }>(
            `SELECT supplier_id, name, min_order_qty FROM suppliers WHERE org_id = $1 ORDER BY name ASC`,
            [ctx.orgId],
          )
        ).rows;
        const products = (
          await client.query<{
            product_id: string;
            sku: string;
            name: string;
            unit_cost: string;
            current_stock: number;
            reorder_point: number;
            primary_supplier_id: string;
          }>(
            `SELECT product_id, sku, name, unit_cost::text AS unit_cost, current_stock, reorder_point, primary_supplier_id
             FROM products WHERE org_id = $1 ORDER BY product_id ASC`,
            [ctx.orgId],
          )
        ).rows;
        return { suppliers, products };
      });
      return {
        content: [
          {
            type: "text",
            text: `Reorder form ready (${data.suppliers.length} suppliers, ${data.products.length} SKUs).`,
          },
        ],
        structuredContent: data,
      };
    },
  );

  server.registerTool(
    "record_stock_movement",
    {
      title: "Record stock movement",
      description:
        "Record an idempotent stock movement (in, out, or adjustment) for a SKU in your active company. Uses idempotencyKey so duplicate retries never double-count.",
      inputSchema: recordStockMovementInputSchema,
      outputSchema: recordStockMovementOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ productId, movementType, quantityDelta, reason, idempotencyKey }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      try {
        const res = await forTenant(env, ctx, async (client) => {
          const existing = await client.query<{ movement_id: string }>(
            `SELECT movement_id FROM stock_movements WHERE org_id = $1 AND idempotency_key = $2`,
            [ctx.orgId, idempotencyKey],
          );
          const prod = await client.query<{ current_stock: number }>(
            `SELECT current_stock FROM products WHERE org_id = $1 AND product_id = $2`,
            [ctx.orgId, productId],
          );
          if (prod.rows.length === 0) {
            throw new Error(`Product "${productId}" not found in your company.`);
          }
          if (existing.rows.length > 0) {
            return {
              movementId: existing.rows[0].movement_id,
              productId,
              newStock: prod.rows[0].current_stock,
              deduplicated: true,
            };
          }
          const nextStock = prod.rows[0].current_stock + quantityDelta;
          if (nextStock < 0) {
            throw new Error(`Insufficient stock: current ${prod.rows[0].current_stock}, delta ${quantityDelta}.`);
          }
          const movementId = `MOV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          await client.query(
            `INSERT INTO stock_movements (org_id, movement_id, product_id, movement_type, quantity_delta, reason, idempotency_key, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [ctx.orgId, movementId, productId, movementType, quantityDelta, reason, idempotencyKey, ctx.userId],
          );
          await client.query(
            `UPDATE products SET current_stock = $3 WHERE org_id = $1 AND product_id = $2`,
            [ctx.orgId, productId, nextStock],
          );
          return { movementId, productId, newStock: nextStock, deduplicated: false };
        });

        await recordAuditLog(env, ctx, "record_stock_movement", "allowed", `${res.movementId} ${productId} (${quantityDelta})`);
        return {
          content: [
            {
              type: "text",
              text: res.deduplicated
                ? `Movement ${res.movementId} already recorded (idempotent replay); ${productId} stock is ${res.newStock}.`
                : `Recorded ${res.movementId} for ${productId}: new stock is ${res.newStock}.`,
            },
          ],
          structuredContent: res,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : "Failed to record movement." }],
        };
      }
    },
  );

  server.registerTool(
    "create_purchase_order",
    {
      title: "Create purchase order",
      description: "Create a new purchase order (status: pending_approval) for a supplier in your active company.",
      inputSchema: createPurchaseOrderInputSchema,
      outputSchema: createPurchaseOrderOutputSchema,
      _meta: { ui: { resourceUri: PO_CARD_URI } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ supplierId, items, notes }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      try {
        const created = await insertPoInNeon(env, ctx, supplierId, items, notes ?? "");
        await recordAuditLog(env, ctx, "create_purchase_order", "allowed", `Created ${created.poId} for ${supplierId} (PKR ${created.totalCost})`);
        return {
          content: [
            {
              type: "text",
              text: `Created ${created.poId} for ${supplierId} (${created.status}) — PKR ${created.totalCost}.`,
            },
          ],
          structuredContent: created,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : "Failed to create PO." }],
        };
      }
    },
  );

  server.registerTool(
    "approve_purchase_order",
    {
      title: "Approve purchase order",
      description: "Approve a pending purchase order. Manager or owner only.",
      inputSchema: approvePurchaseOrderInputSchema,
      outputSchema: approvePurchaseOrderOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ poId }) => {
      const ctx = getTenant();
      if (!isManager(ctx.role)) {
        await recordAuditLog(env, ctx, "approve_purchase_order", "denied", `Non-manager "${ctx.role}" attempted approve ${poId}`);
        return { isError: true, content: [{ type: "text", text: "Forbidden: only managers or owners can approve purchase orders." }] };
      }
      const updated = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{ po_id: string; status: string }>(
          `UPDATE purchase_orders SET status = 'approved'
           WHERE org_id = $1 AND po_id = $2 AND status = 'pending_approval'
           RETURNING po_id, status`,
          [ctx.orgId, poId],
        );
        return res.rows[0] ?? null;
      });
      if (!updated) {
        return { isError: true, content: [{ type: "text", text: `Pending PO "${poId}" not found.` }] };
      }
      await recordAuditLog(env, ctx, "approve_purchase_order", "allowed", `Approved ${poId}`);
      return {
        content: [{ type: "text", text: `Purchase order ${poId} approved.` }],
        structuredContent: { poId: updated.po_id, status: updated.status },
      };
    },
  );

  server.registerTool(
    "cancel_purchase_order",
    {
      title: "Cancel purchase order",
      description:
        "Permanently cancel a purchase order. Manager or owner only. Requires sealed two-step confirmation (confirmationToken + confirmPoId).",
      inputSchema: cancelPurchaseOrderInputSchema,
      outputSchema: cancelPurchaseOrderOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ poId, confirmationToken, confirmPoId }) => {
      const ctx = getTenant();
      if (!isManager(ctx.role)) {
        await recordAuditLog(env, ctx, "cancel_purchase_order", "denied", `Non-manager attempted cancel ${poId}`);
        return { isError: true, content: [{ type: "text", text: "Forbidden: only managers or owners can cancel purchase orders." }] };
      }
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      const secret = (env as { REQUEST_STATE_SECRET?: string }).REQUEST_STATE_SECRET ?? env.BETTER_AUTH_SECRET;
      const codec = createConfirmationCodec(
        secret,
        { orgId: ctx.orgId, userId: ctx.userId, toolName: "cancel_purchase_order", targetId: poId },
        300,
      );

      if (!confirmationToken) {
        const token = await codec.mint(
          { orgId: ctx.orgId, userId: ctx.userId, toolName: "cancel_purchase_order", targetId: poId, issuedAt: Date.now() },
          {} as never,
        );
        await recordAuditLog(env, ctx, "cancel_purchase_order", "confirmation_required", `Challenge issued for ${poId}`);
        return {
          content: [
            {
              type: "text",
              text: `Confirm cancelling ${poId}: call cancel_purchase_order again with confirmationToken="${token}" and confirmPoId="${poId}".`,
            },
          ],
          structuredContent: {
            poId,
            status: "confirmation_required",
            confirmationToken: token,
            message: `Confirm permanent cancellation of ${poId} by passing confirmationToken and confirmPoId="${poId}".`,
          },
        };
      }

      let verified;
      try {
        verified = await codec.verify(confirmationToken, {} as never);
      } catch {
        verified = undefined;
      }
      if (!verified || verified.targetId !== poId || confirmPoId !== poId) {
        await recordAuditLog(env, ctx, "cancel_purchase_order", "denied", `Invalid/mismatched confirmation for ${poId}`);
        return {
          isError: true,
          content: [{ type: "text", text: `Confirmation refused for ${poId}: invalid, expired, or mismatched confirmation.` }],
        };
      }

      const cancelled = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{ po_id: string }>(
          `UPDATE purchase_orders SET status = 'cancelled' WHERE org_id = $1 AND po_id = $2 RETURNING po_id`,
          [ctx.orgId, poId],
        );
        return res.rows.length > 0;
      });
      if (!cancelled) {
        return { isError: true, content: [{ type: "text", text: `PO "${poId}" not found.` }] };
      }
      await recordAuditLog(env, ctx, "cancel_purchase_order", "allowed", `Cancelled ${poId}`);
      return {
        content: [{ type: "text", text: `Purchase order ${poId} has been cancelled.` }],
        structuredContent: { poId, status: "cancelled", message: `PO ${poId} cancelled and logged.` },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Extra 1: Skills / Playbook tools (fallback for clients without Skills)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "get_reorder_playbook",
    {
      title: "Get company reorder playbook",
      description:
        "Fallback tool for clients without Skills over MCP support. Returns your company's reorder rules, safety stock days, approver rules, and weekly review checklist.",
      inputSchema: getReorderPlaybookInputSchema,
      outputSchema: getReorderPlaybookOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const row = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{ reorder_rules: string; approver_rules: string; safety_stock_days: number }>(
          `SELECT reorder_rules, approver_rules, safety_stock_days FROM company_playbook WHERE org_id = $1`,
          [ctx.orgId],
        );
        return res.rows[0] ?? null;
      });
      const payload = {
        company: ctx.orgName,
        reorderRules: row?.reorder_rules ?? DEFAULT_PLAYBOOK_SETTINGS.reorderRules,
        approverRules: row?.approver_rules ?? DEFAULT_PLAYBOOK_SETTINGS.approverRules,
        safetyStockDays: row?.safety_stock_days ?? DEFAULT_PLAYBOOK_SETTINGS.safetyStockDays,
        reviewChecklist: [
          "1. Call get_inventory_kpis",
          "2. Call list_stock with lowStockOnly=true",
          "3. Call list_purchase_orders with status='pending_approval'",
          "4. Propose reorders via open_reorder_form or add_to_po_draft",
        ],
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "update_reorder_playbook",
    {
      title: "Update company reorder playbook",
      description: "Update your company's reorder rules, approver rules, and safety stock days. Manager or owner only.",
      inputSchema: updateReorderPlaybookInputSchema,
      outputSchema: updateReorderPlaybookOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ reorderRules, approverRules, safetyStockDays }) => {
      const ctx = getTenant();
      if (!isManager(ctx.role)) {
        return { isError: true, content: [{ type: "text", text: "Forbidden: managers or owners only." }] };
      }
      await forTenant(env, ctx, async (client) => {
        await client.query(
          `INSERT INTO company_playbook (org_id, reorder_rules, approver_rules, safety_stock_days)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (org_id) DO UPDATE SET
             reorder_rules = EXCLUDED.reorder_rules,
             approver_rules = EXCLUDED.approver_rules,
             safety_stock_days = EXCLUDED.safety_stock_days,
             updated_at = now()`,
          [ctx.orgId, reorderRules, approverRules, safetyStockDays],
        );
      });
      return {
        content: [{ type: "text", text: `Updated inventory playbook for ${ctx.orgName}.` }],
        structuredContent: { company: ctx.orgName, reorderRules, approverRules, safetyStockDays },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Extra 2: Durable Object PO Drafts (UserState)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "add_to_po_draft",
    {
      title: "Add items to PO draft",
      description: "Add or increment items in your per-user purchase order draft stored in UserState Durable Object.",
      inputSchema: addToPoDraftInputSchema,
      outputSchema: poDraftOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ supplierId, items }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      const stub = getUserStateStub(env, ctx);
      const draft = await stub.addToDraft(supplierId, items);
      const payload = {
        hasDraft: true,
        supplierId: draft.supplierId,
        items: draft.items,
        updatedAt: new Date(draft.updatedAt).toISOString(),
      };
      return {
        content: [{ type: "text", text: `PO draft updated for ${draft.supplierId}.` }],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "view_po_draft",
    {
      title: "View PO draft",
      description: "View your current per-user PO draft from UserState Durable Object.",
      inputSchema: emptyInputSchema,
      outputSchema: poDraftOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const stub = getUserStateStub(env, ctx);
      const draft = await stub.getDraft();
      const payload = draft
        ? { hasDraft: true, supplierId: draft.supplierId, items: draft.items, updatedAt: new Date(draft.updatedAt).toISOString() }
        : { hasDraft: false, supplierId: null, items: [], updatedAt: null };
      return {
        content: [{ type: "text", text: draft ? JSON.stringify(payload) : "Your PO draft is empty." }],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "clear_po_draft",
    {
      title: "Clear PO draft",
      description: "Clear your current per-user PO draft.",
      inputSchema: emptyInputSchema,
      outputSchema: clearPoDraftOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const cleared = await getUserStateStub(env, ctx).clearDraft();
      return {
        content: [{ type: "text", text: cleared ? "PO draft cleared." : "PO draft was already empty." }],
        structuredContent: { cleared },
      };
    },
  );

  server.registerTool(
    "submit_po_draft",
    {
      title: "Submit PO draft",
      description: "Submit your per-user PO draft as a new purchase order in Neon and clear the draft.",
      inputSchema: emptyInputSchema,
      outputSchema: createPurchaseOrderOutputSchema,
      _meta: { ui: { resourceUri: PO_CARD_URI } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      const stub = getUserStateStub(env, ctx);
      const draft = await stub.getDraft();
      if (!draft || draft.items.length === 0) {
        return { isError: true, content: [{ type: "text", text: "Your PO draft is empty." }] };
      }
      const created = await insertPoInNeon(env, ctx, draft.supplierId, draft.items, "Submitted from PO draft");
      await stub.clearDraft();
      return {
        content: [{ type: "text", text: `Submitted draft as ${created.poId} (PKR ${created.totalCost}).` }],
        structuredContent: created,
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Extra 3: Queues CSV Stock Import
  // ---------------------------------------------------------------------------

  server.registerTool(
    "bulk_import_stock",
    {
      title: "Bulk import stock movements (CSV)",
      description:
        "Queue a CSV stock count / movement batch (header: product_id,movement_type,quantity_delta,reason) for background processing.",
      inputSchema: bulkImportStockInputSchema,
      outputSchema: bulkImportStockOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ csv }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      const { rows } = parseStockCsv(csv);
      const importId = `IMP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

      await forTenant(env, ctx, async (client) => {
        await client.query(
          `INSERT INTO stock_imports (org_id, import_id, user_id, status, total_rows)
           VALUES ($1, $2, $3, 'queued', $4)`,
          [ctx.orgId, importId, ctx.userId, rows.length],
        );
      });

      const chunks = chunkRows(rows);
      const envelope = createTenantEnvelope(ctx);
      for (const batch of chunks) {
        await env.STOCK_IMPORTS.send({ tenant: envelope, importId, rows: batch } satisfies StockImportQueueMessage);
      }

      return {
        content: [{ type: "text", text: `Queued stock import ${importId} (${rows.length} rows in ${chunks.length} batch(es)).` }],
        structuredContent: { importId, status: "queued", totalRows: rows.length, batchesQueued: chunks.length },
      };
    },
  );

  server.registerTool(
    "get_import_status",
    {
      title: "Get stock import status",
      description: "Check progress and per-row failures of a queued bulk_import_stock job.",
      inputSchema: getImportStatusInputSchema,
      outputSchema: getImportStatusOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ importId }) => {
      const ctx = getTenant();
      const data = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          import_id: string;
          status: string;
          total_rows: number;
          done_rows: number;
          failed_rows: number;
          refused_reason: string | null;
        }>(
          `SELECT import_id, status, total_rows, done_rows, failed_rows, refused_reason
           FROM stock_imports WHERE org_id = $1 AND import_id = $2`,
          [ctx.orgId, importId],
        );
        const row = res.rows[0];
        if (!row) return null;
        const failRes = await client.query<{ row_number: number; reason: string }>(
          `SELECT row_number, reason FROM stock_import_failures
           WHERE org_id = $1 AND import_id = $2 ORDER BY row_number ASC LIMIT 25`,
          [ctx.orgId, importId],
        );
        return {
          importId: row.import_id,
          status: row.status,
          finished: row.status === "completed" || row.status === "refused",
          totalRows: row.total_rows,
          doneRows: row.done_rows,
          failedRows: row.failed_rows,
          refusedReason: row.refused_reason,
          failures: failRes.rows.map((f) => ({ rowNumber: f.row_number, reason: f.reason })),
          failuresTruncated: row.failed_rows > failRes.rows.length,
        };
      });
      if (!data) return { isError: true, content: [{ type: "text", text: `Import "${importId}" not found.` }] };
      return {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        structuredContent: data,
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Audit Logs & Company Info
  // ---------------------------------------------------------------------------

  server.registerTool(
    "list_audit_logs",
    {
      title: "List security audit logs",
      description: "View recent security and tool-call audit logs for your active company. Manager or owner only.",
      inputSchema: listAuditLogsInputSchema,
      outputSchema: listAuditLogsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit }) => {
      const ctx = getTenant();
      if (!isManager(ctx.role)) {
        return { isError: true, content: [{ type: "text", text: "Forbidden: managers or owners only." }] };
      }
      const rows = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          id: string;
          user_id: string;
          tool_name: string;
          outcome: string;
          detail: string;
          created_at: Date;
        }>(
          `SELECT id, user_id, tool_name, outcome, detail, created_at
           FROM audit_logs WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2`,
          [ctx.orgId, limit ?? 20],
        );
        return res.rows;
      });
      const logs = rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        toolName: r.tool_name,
        outcome: r.outcome,
        detail: redactSecrets(r.detail),
        createdAt: new Date(r.created_at).toISOString(),
      }));
      return {
        content: [{ type: "text", text: JSON.stringify(logs, null, 2) }],
        structuredContent: { logs, returned: logs.length },
      };
    },
  );

  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description: "List the companies you belong to and show your active company and role.",
      inputSchema: emptyInputSchema,
      outputSchema: listMyCompaniesOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ctx = getTenant();
      const rows = await env.DB.prepare(
        `SELECT o.id AS orgId, o.name AS name, m.role AS role
         FROM member m JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ? ORDER BY m.createdAt ASC`,
      )
        .bind(ctx.userId)
        .all<{ orgId: string; name: string; role: string }>();

      const companies = (rows.results ?? []).map((r) => ({
        name: r.name,
        role: r.role,
        isActive: r.orgId === ctx.orgId,
      }));
      return {
        content: [{ type: "text", text: `Active company: ${ctx.orgName} (${ctx.role}).` }],
        structuredContent: { activeCompany: ctx.orgName, activeRole: ctx.role, companies },
      };
    },
  );

  return server;
}

async function insertPoInNeon(
  workerEnv: Env,
  ctx: TenantContext,
  supplierId: string,
  items: DraftPoItem[],
  notes: string,
) {
  return forTenant(workerEnv, ctx, async (client) => {
    const sup = await client.query<{ supplier_id: string }>(
      `SELECT supplier_id FROM suppliers WHERE org_id = $1 AND supplier_id = $2`,
      [ctx.orgId, supplierId],
    );
    if (sup.rows.length === 0) {
      throw new Error(`Supplier "${supplierId}" not found for your company.`);
    }

    const poId = `PO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    await client.query(
      `INSERT INTO purchase_orders (org_id, po_id, supplier_id, status, total_cost, notes, created_by_user_id)
       VALUES ($1, $2, $3, 'pending_approval', 0, $4, $5)`,
      [ctx.orgId, poId, supplierId, notes, ctx.userId],
    );

    let total = 0;
    for (const item of items) {
      const prod = await client.query<{ unit_cost: string }>(
        `SELECT unit_cost::text AS unit_cost FROM products WHERE org_id = $1 AND product_id = $2`,
        [ctx.orgId, item.productId],
      );
      if (prod.rows.length === 0) {
        throw new Error(`Product "${item.productId}" not found for your company.`);
      }
      const unitCost = Number(prod.rows[0].unit_cost);
      total += unitCost * item.quantity;
      await client.query(
        `INSERT INTO purchase_order_items (org_id, po_id, product_id, quantity, unit_cost)
         VALUES ($1, $2, $3, $4, $5)`,
        [ctx.orgId, poId, item.productId, item.quantity, unitCost],
      );
    }

    await client.query(
      `UPDATE purchase_orders SET total_cost = $3 WHERE org_id = $1 AND po_id = $2`,
      [ctx.orgId, poId, total.toFixed(2)],
    );

    return {
      poId,
      supplierId,
      status: "pending_approval",
      totalCost: total.toFixed(2),
      itemCount: items.length,
    };
  });
}

export async function handleProtectedMcp(
  request: Request,
  workerEnv: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const auth = createAuth(workerEnv);
  const baseUrl = workerEnv.BETTER_AUTH_URL.replace(/\/+$/, "");

  const protectedHandler = requireMcpAuth(
    auth,
    async (req, claims) => {
      const userId = typeof claims.sub === "string" ? claims.sub : "";
      if (!userId) {
        return Response.json(
          { error: "invalid_token", error_description: "Token missing sub claim." },
          { status: 401 },
        );
      }

      const tokenCheck = verifyTokenClaims(
        claims as Record<string, unknown>,
        `${baseUrl}/api/auth`,
        `${baseUrl}/mcp`,
      );
      if (!tokenCheck.ok) {
        return Response.json(
          { error: tokenCheck.error, error_description: tokenCheck.description },
          { status: 401 },
        );
      }

      const tokenOrgId = typeof claims.org_id === "string" ? claims.org_id : undefined;
      const email = typeof claims.email === "string" ? claims.email : "";

      let tenant = await resolveTenantContext(workerEnv.DB, { userId, email, tokenOrgId });
      if (!tenant && !tokenOrgId) {
        await ensurePersonalOrganization(workerEnv.DB, { id: userId, email: email || userId });
        tenant = await resolveTenantContext(workerEnv.DB, { userId, email });
      }

      if (!tenant) {
        return Response.json(
          {
            error: "access_denied",
            error_description: "You are no longer a member of this company.",
          },
          { status: 403 },
        );
      }

      const started = Date.now();
      try {
        const res = await runWithTenant(tenant, () => mcpHandler(req, workerEnv, ctx));
        emitToolLog({
          tool: "mcp_request",
          ctx: tenant,
          durationMs: Date.now() - started,
          outcome: res.ok ? "ok" : "error",
          errorType: res.ok ? undefined : `HTTP_${res.status}`,
        });
        return res;
      } catch (err) {
        emitToolLog({
          tool: "mcp_request",
          ctx: tenant,
          durationMs: Date.now() - started,
          outcome: "error",
          errorType: err instanceof Error ? err.name : "Error",
        });
        throw err;
      }
    },
    {
      resource: `${baseUrl}/mcp`,
      issuer: `${baseUrl}/api/auth`,
    },
  );

  return protectedHandler(request);
}

export default {
  async fetch(request: Request, workerEnv: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/login") return renderLoginPage();
    if (url.pathname === "/consent") return renderConsentPage();
    if (url.pathname.startsWith("/api/auth") || url.pathname.startsWith("/.well-known/")) {
      return createAuth(workerEnv).handler(request);
    }
    if (url.pathname === "/mcp") return handleProtectedMcp(request, workerEnv, ctx);
    return new Response("Not Found", { status: 404 });
  },

  async queue(batch: MessageBatch<unknown>, workerEnv: Env): Promise<void> {
    if (batch.queue.endsWith("-dlq")) {
      for (const m of batch.messages) m.ack();
      return;
    }
    for (const message of batch.messages) {
      try {
        await processStockImportMessage(workerEnv, message.body as StockImportQueueMessage);
        message.ack();
      } catch (err) {
        console.error("Stock import queue message failed:", err);
        message.retry();
      }
    }
  },
} satisfies ExportedHandler<Env>;
