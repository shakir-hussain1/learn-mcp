import { env } from "cloudflare:workers";
import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { declaresTasksExtension, TasksExtension } from "@modelcontextprotocol/server/ext/tasks";
import { createMcpHandler } from "agents/mcp/server";
import { renderConsentPage, renderLoginPage } from "./auth-pages.ts";
import { createAuth, ensurePersonalOrganization } from "./auth.ts";
import { forTenant } from "./db.ts";
import {
  DEFAULT_SIMILARITY_THRESHOLD,
  EMBED_DIMENSIONS,
  embedTexts,
  formatPgVector,
  splitIntoPassages,
} from "./embed.ts";
import {
  applyStripeWebhookEvent,
  CompanyBilling,
  createStripeCheckoutSession,
  currentBillingMonth,
  formatLimitExceededMessage,
  getCompanyBillingStub,
  PLANS,
  type PlanStatus,
  type PlanTier,
  type StripeEventPayload,
  verifyStripeWebhookSignature,
} from "./billing.ts";
import {
  checkMonthlyThresholdInTx,
  CompanyEvents,
  createEventsExtension,
  DEFAULT_SALES_THRESHOLD_PKR,
  type EventQueueMessage,
  getCompanyEventsStub,
  ORDER_CREATED_EVENT,
  type OutboxEventRecord,
  processEventDlqMessage,
  processEventQueueMessage,
  publishOutboxToQueue,
  SALES_THRESHOLD_REACHED_EVENT,
  writeOutboxEventInTx,
} from "./events.ts";
import { emitToolLog } from "./observability.ts";
import { BUSINESS_QUERY_MAP } from "./queries.ts";
import {
  APPROVAL_EVENT_TYPE,
  GenerateSalesReportWorkflow,
  type SalesReportParams,
} from "./sales-report-workflow.ts";
import {
  addPolicyDocumentInputSchema,
  addPolicyDocumentOutputSchema,
  addToDraftInputSchema,
  approveReportInputSchema,
  approveReportOutputSchema,
  cancelOrderInputSchema,
  cancelOrderOutputSchema,
  clearDraftInputSchema,
  clearDraftOutputSchema,
  createOrderInputSchema,
  createOrderOutputSchema,
  draftOutputSchema,
  findProductsInputSchema,
  findProductsOutputSchema,
  getReportStatusInputSchema,
  getReportStatusOutputSchema,
  getMyPlanInputSchema,
  getMyPlanOutputSchema,
  getSalesKpisInputSchema,
  getSalesKpisOutputSchema,
  getSalesSummaryInputSchema,
  getSalesSummaryOutputSchema,
  listAuditLogsInputSchema,
  listAuditLogsOutputSchema,
  listMyCompaniesInputSchema,
  listMyCompaniesOutputSchema,
  listOrdersInputSchema,
  listOrdersOutputSchema,
  listRecentEventsInputSchema,
  listRecentEventsOutputSchema,
  openOrderFormInputSchema,
  openOrderFormOutputSchema,
  searchSalesPolicyInputSchema,
  searchSalesPolicyOutputSchema,
  setSalesThresholdInputSchema,
  setSalesThresholdOutputSchema,
  startSalesReportInputSchema,
  startSalesReportOutputSchema,
  submitDraftInputSchema,
  updateCompanyPlaybookInputSchema,
  updateCompanyPlaybookOutputSchema,
  upgradePlanInputSchema,
  upgradePlanOutputSchema,
  viewDraftInputSchema,
} from "./schemas.ts";
import {
  createConfirmationCodec,
  recordAuditLog,
  redactSecrets,
  verifyTokenClaims,
} from "./security.ts";
import { createSkillsExtension } from "./skills-catalog.ts";
import { WorkflowTaskStore } from "./task-store.ts";
import { getTenant, resolveTenantContext, runWithTenant, type TenantContext } from "./tenant.ts";
import {
  enforceWriteRateLimit,
  getUserStateStub,
  UserState,
  type DraftItem,
} from "./user-state.ts";
export { UserState, CompanyEvents, CompanyBilling, GenerateSalesReportWorkflow };
import ordersTableHtml from "./widgets/dist/orders-table.html?raw";
import salesChartHtml from "./widgets/dist/sales-chart.html?raw";
import orderFormHtml from "./widgets/dist/order-form.html?raw";
import taskStatusHtml from "./widgets/dist/task-status.html?raw";
import kpiCardHtml from "./widgets/dist/kpi-card.html?raw";
import planUsageHtml from "./widgets/dist/plan-usage.html?raw";

const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";
const ORDERS_TABLE_URI = "ui://stockroom/orders-table.html";
const SALES_CHART_URI = "ui://stockroom/sales-chart.html";
const ORDER_FORM_URI = "ui://stockroom/order-form.html";
const TASK_STATUS_URI = "ui://stockroom/task-status.html";
const KPI_CARD_URI = "ui://stockroom/kpi-card.html";
const PLAN_USAGE_URI = "ui://stockroom/plan-usage.html";

// Create the stateless handler once at module scope.
const skillsExtension = createSkillsExtension(env);
const eventsHandle = createEventsExtension();
const tasksExtension = new TasksExtension(new WorkflowTaskStore(env), {
  defaultPollIntervalMs: 3000,
  principal: () => {
    try {
      const t = getTenant();
      return `${t.orgId}:${t.userId}`;
    } catch {
      return undefined;
    }
  },
});
const mcpHandler = createMcpHandler(createServer);

function isAdmin(role: string): boolean {
  return role === "admin" || role === "owner";
}

function getEmbedOptions() {
  const mode = (env as { EMBED_MODE?: string }).EMBED_MODE;
  return {
    ai: env.AI,
    embedMode: mode,
  };
}

// Fresh McpServer per authenticated request.
export function createServer(): McpServer {
  const server = new McpServer(
    {
      name: "learn-mcp-step-20",
      version: "1.0.0",
    },
    {
      extensions: [skillsExtension, tasksExtension, eventsHandle.extension],
    },
  );

  // ---------------------------------------------------------------------------
  // MCP Apps UI resources (ui:// self-contained React single-file bundles)
  // ---------------------------------------------------------------------------

  const uiResources: Array<{ name: string; uri: string; description: string; html: string }> = [
    {
      name: "Orders Table",
      uri: ORDERS_TABLE_URI,
      description: "Interactive searchable and paginated table of company orders.",
      html: ordersTableHtml,
    },
    {
      name: "Sales Chart",
      uri: SALES_CHART_URI,
      description: "Interactive sales summary bar chart grouped by month, product, or customer.",
      html: salesChartHtml,
    },
    {
      name: "New Sales Order Form",
      uri: ORDER_FORM_URI,
      description: "Interactive order-entry form that submits create_order through the host.",
      html: orderFormHtml,
    },
    {
      name: "Task Status",
      uri: TASK_STATUS_URI,
      description: "Interactive sales report task progress and summary viewer.",
      html: taskStatusHtml,
    },
    {
      name: "Sales KPI Card",
      uri: KPI_CARD_URI,
      description: "Executive KPI summary card showing total revenue, order count, average order value, top product, and top customer.",
      html: kpiCardHtml,
    },
    {
      name: "Plan & Usage",
      uri: PLAN_USAGE_URI,
      description: "Shows the company's current plan tier, monthly call usage meter, and remaining allowance (no checkout inside widget).",
      html: planUsageHtml,
    },
  ];

  for (const res of uiResources) {
    server.registerResource(
      res.name,
      res.uri,
      {
        description: res.description,
        mimeType: MCP_APP_MIME_TYPE,
      },
      async () => ({
        contents: [
          {
            uri: res.uri,
            mimeType: MCP_APP_MIME_TYPE,
            text: res.html,
          },
        ],
      }),
    );
  }

  // ---------------------------------------------------------------------------
  // Semantic search tools (pgvector + Workers AI bge-m3 under FORCE RLS)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "search_sales_policy",
    {
      title: "Search sales policy",
      description:
        "Search your active company's sales policies (discounts, returns, credit terms) by meaning using pgvector. Always cite the returned document and line number. If abstained is true, tell the user plainly that the policies do not cover this question.",
      inputSchema: searchSalesPolicyInputSchema,
      outputSchema: searchSalesPolicyOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ question }) => {
      const ctx = getTenant();
      const [queryVec] = await embedTexts([question], getEmbedOptions());
      const vecLiteral = formatPgVector(queryVec);
      const threshold = DEFAULT_SIMILARITY_THRESHOLD;

      const rows = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          document_id: string;
          title: string;
          line: number;
          content: string;
          similarity: number;
        }>(
          `SELECT
             p.document_id,
             d.title,
             p.line,
             p.content,
             (1 - (p.embedding <=> $2::vector))::float8 AS similarity
           FROM policy_passages p
           JOIN policy_documents d
             ON d.org_id = p.org_id AND d.document_id = p.document_id
           WHERE p.org_id = $1
           ORDER BY p.embedding <=> $2::vector ASC
           LIMIT 3`,
          [ctx.orgId, vecLiteral],
        );
        return res.rows;
      });

      const matching = rows.filter((r) => r.similarity >= threshold);
      if (matching.length === 0) {
        const msg =
          "The company's sales policies do not cover this question. Tell the user plainly that it is not covered and to check with their manager.";
        return {
          content: [{ type: "text", text: `Abstained (threshold ${threshold}). ${msg}` }],
          structuredContent: {
            question,
            abstained: true,
            threshold,
            message: msg,
            passages: [],
          },
        };
      }

      const passages = matching.map((r) => ({
        document: r.document_id,
        title: r.title,
        line: r.line,
        content: r.content,
        similarity: Number(r.similarity.toFixed(4)),
      }));

      const text = [
        `Found ${passages.length} matching policy passage(s) for "${ctx.orgName}". Cite document and line in your answer:`,
        ...passages.map(
          (p) =>
            `- [${p.document}:${p.line}] (similarity ${p.similarity}): ${p.content}`,
        ),
      ].join("\n");

      return {
        content: [{ type: "text", text }],
        structuredContent: {
          question,
          abstained: false,
          threshold,
          message: "Answer using only the cited passages below.",
          passages,
        },
      };
    },
  );

  server.registerTool(
    "find_products",
    {
      title: "Find products by meaning",
      description:
        "Find products in your active company's catalog by natural-language description (for example 'something for commercial kitchens' or 'loose tea for offices') using pgvector cosine similarity.",
      inputSchema: findProductsInputSchema,
      outputSchema: findProductsOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ query, limit }) => {
      const ctx = getTenant();
      const [queryVec] = await embedTexts([query], getEmbedOptions());
      const vecLiteral = formatPgVector(queryVec);
      const maxRows = limit ?? 5;

      const rows = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          product_id: string;
          name: string;
          category: string;
          catalog_price: string;
          description: string;
          similarity: number;
        }>(
          `SELECT
             p.product_id,
             p.name,
             c.name AS category,
             p.catalog_price::text AS catalog_price,
             COALESCE(p.description, p.name) AS description,
             (1 - (p.description_embedding <=> $2::vector))::float8 AS similarity
           FROM products p
           JOIN categories c
             ON c.org_id = p.org_id AND c.category_id = p.category_id
           WHERE p.org_id = $1
             AND p.description_embedding IS NOT NULL
           ORDER BY p.description_embedding <=> $2::vector ASC
           LIMIT $3`,
          [ctx.orgId, vecLiteral, maxRows],
        );
        return res.rows;
      });

      const products = rows.map((r) => ({
        productId: r.product_id,
        name: r.name,
        category: r.category,
        catalogPrice: r.catalog_price,
        description: r.description,
        similarity: Number(r.similarity.toFixed(4)),
      }));

      const text =
        products.length === 0
          ? "No embedded products found for your company yet."
          : [
              `Top ${products.length} matching product(s):`,
              ...products.map(
                (p) =>
                  `- ${p.productId}: ${p.name} (${p.category}, ${p.catalogPrice}, sim ${p.similarity}) — ${p.description}`,
              ),
            ].join("\n");

      return {
        content: [{ type: "text", text }],
        structuredContent: { query, products },
      };
    },
  );

  server.registerTool(
    "add_policy_document",
    {
      title: "Add or replace policy document (admin only)",
      description:
        "Split a policy document into one passage per line, embed every passage with @cf/baai/bge-m3 via Workers AI, and replace any previous version of that document for your company in one transaction. Admin role is required.",
      inputSchema: addPolicyDocumentInputSchema,
      outputSchema: addPolicyDocumentOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ documentId, title, content }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): Only company admins can add or update policy documents. Your current role in "${ctx.orgName}" is "${ctx.role}".`,
            },
          ],
        };
      }

      const passages = splitIntoPassages(content);
      if (passages.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Document contains no non-empty rule lines. Provide at least one rule per line.",
            },
          ],
        };
      }
      if (passages.length > 100) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Document has ${passages.length} lines, which exceeds the 100-rule limit per document.`,
            },
          ],
        };
      }

      const vectors = await embedTexts(
        passages.map((p) => p.content),
        getEmbedOptions(),
      );

      await forTenant(env, ctx, async (client) => {
        await client.query(
          `INSERT INTO policy_documents (org_id, document_id, title, updated_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (org_id, document_id) DO UPDATE SET title = $3, updated_at = now()`,
          [ctx.orgId, documentId, title],
        );
        await client.query(
          `DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2`,
          [ctx.orgId, documentId],
        );
        for (let i = 0; i < passages.length; i++) {
          await client.query(
            `INSERT INTO policy_passages (org_id, document_id, line, content, embedding)
             VALUES ($1, $2, $3, $4, $5::vector)`,
            [
              ctx.orgId,
              documentId,
              passages[i].line,
              passages[i].content,
              formatPgVector(vectors[i]),
            ],
          );
        }
      });

      return {
        content: [
          {
            type: "text",
            text: `Saved "${title}" (${documentId}) with ${passages.length} embedded passage(s) (${EMBED_DIMENSIONS} dimensions each).`,
          },
        ],
        structuredContent: {
          documentId,
          title,
          passagesStored: passages.length,
          dimensions: EMBED_DIMENSIONS,
        },
      };
    },
  );

  server.registerTool(
    "update_company_playbook",
    {
      title: "Update company playbook (admin only)",
      description:
        "Update your signed-in company's sales targets, product terms, and sign-off steps stored in Neon. Admin role is required; each field is capped at 500 characters and rendered as passive data in the company-playbook skill.",
      inputSchema: updateCompanyPlaybookInputSchema,
      outputSchema: updateCompanyPlaybookOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ salesTargets, productTerms, signOffSteps }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): Only company admins can update the company playbook. Your current role in "${ctx.orgName}" is "${ctx.role}".`,
            },
          ],
        };
      }

      await forTenant(env, ctx, async (client) => {
        await client.query(
          `INSERT INTO company_settings (org_id, sales_targets, product_terms, sign_off_steps, updated_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (org_id) DO UPDATE SET
             sales_targets = EXCLUDED.sales_targets,
             product_terms = EXCLUDED.product_terms,
             sign_off_steps = EXCLUDED.sign_off_steps,
             updated_at = now()`,
          [ctx.orgId, salesTargets, productTerms, signOffSteps],
        );
      });

      return {
        content: [
          {
            type: "text",
            text: `Updated company-playbook settings for "${ctx.orgName}". Skill digest updated; clients will prompt for re-approval before loading the new playbook.`,
          },
        ],
        structuredContent: {
          company: ctx.orgName,
          salesTargets,
          productTerms,
          signOffSteps,
          digestChangedNote:
            "The company-playbook SKILL.md digest changed so clients re-approve the updated skill.",
        },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Existing company & sales tools carried forward from Step 07
  // ---------------------------------------------------------------------------

  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description:
        "List every company your signed-in account belongs to and show which one is active.",
      inputSchema: listMyCompaniesInputSchema,
      outputSchema: listMyCompaniesOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const ctx = getTenant();
      const rows = await env.DB.prepare(
        `SELECT o.id as id, o.name as name, m.role as role
         FROM member m
         JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ?
         ORDER BY m.createdAt ASC`,
      )
        .bind(ctx.userId)
        .all<{ id: string; name: string; role: string }>();

      const companies = (rows.results ?? []).map((r) => ({
        name: r.name,
        role: r.role,
        isActive: r.id === ctx.orgId,
      }));
      const switchNote =
        "Each OAuth token speaks for one company only. Reconnect to switch companies.";

      return {
        content: [
          {
            type: "text",
            text: `Active company: ${ctx.orgName} (role: ${ctx.role}). ${switchNote}`,
          },
        ],
        structuredContent: {
          activeCompany: ctx.orgName,
          activeRole: ctx.role,
          companies,
          switchNote,
        },
      };
    },
  );

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "Show an interactive Orders Table widget of your company's sales orders with search and cursor pagination. Use when the user asks to see, list, browse, or filter orders.",
      inputSchema: listOrdersInputSchema,
      outputSchema: listOrdersOutputSchema,
      _meta: { ui: { resourceUri: ORDERS_TABLE_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ limit, cursor }) => {
      const ctx = getTenant();
      const pageLimit = limit ?? 10;
      const offset = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;

      const result = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          order_id: string;
          order_date: string;
          customer_id: string;
          customer_name: string;
          item_count: number;
          order_total: string;
        }>(
          `SELECT
             o.order_id,
             to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
             cu.customer_id,
             cu.name AS customer_name,
             COUNT(oi.product_id)::int AS item_count,
             COALESCE(SUM(oi.unit_price * oi.quantity), 0)::numeric(12, 2)::text AS order_total
           FROM orders o
           JOIN customers cu
             ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
           LEFT JOIN order_items oi
             ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1
           GROUP BY o.order_id, o.order_date, cu.customer_id, cu.name
           ORDER BY o.order_date DESC, o.order_id DESC
           LIMIT $2 OFFSET $3`,
          [ctx.orgId, pageLimit + 1, offset],
        );
        const hasMore = res.rows.length > pageLimit;
        const orders = hasMore ? res.rows.slice(0, pageLimit) : res.rows;
        return {
          orders,
          returned: orders.length,
          nextCursor: hasMore ? String(offset + pageLimit) : null,
        };
      });

      return {
        content: [
          {
            type: "text",
            text: `Showing ${result.returned} order(s).`,
          },
        ],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get sales summary",
      description:
        "Show an interactive Sales Summary bar chart widget grouped by 'month', 'product', or 'customer'. Use when the user asks for charts, trends, revenue breakdowns, top products, or best customers.",
      inputSchema: getSalesSummaryInputSchema,
      outputSchema: getSalesSummaryOutputSchema,
      _meta: { ui: { resourceUri: SALES_CHART_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ groupBy, limit }) => {
      const ctx = getTenant();
      const queryKey =
        groupBy === "month"
          ? "monthly_revenue"
          : groupBy === "product"
            ? "top_products"
            : "best_customers";
      const spec = BUSINESS_QUERY_MAP[queryKey];

      const rows = await forTenant(env, ctx, async (client) => {
        const res = await client.query(spec.sql, [ctx.orgId, limit ?? 12]);
        return res.rows as Array<Record<string, unknown>>;
      });

      return {
        content: [
          {
            type: "text",
            text: `${spec.description}\n${JSON.stringify(rows, null, 2)}`,
          },
        ],
        structuredContent: { groupBy, description: spec.description, rows },
      };
    },
  );

  server.registerTool(
    "open_order_form",
    {
      title: "Open new sales order form",
      description:
        "Show an interactive New Sales Order form widget pre-loaded with your company's customers and products. Use when the user wants to create, place, or enter a new order interactively.",
      inputSchema: openOrderFormInputSchema,
      outputSchema: openOrderFormOutputSchema,
      _meta: { ui: { resourceUri: ORDER_FORM_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const ctx = getTenant();
      const data = await forTenant(env, ctx, async (client) => {
        const custRes = await client.query<{ customer_id: string; name: string }>(
          `SELECT customer_id, name FROM customers WHERE org_id = $1 ORDER BY name ASC`,
          [ctx.orgId],
        );
        const prodRes = await client.query<{
          product_id: string;
          name: string;
          catalog_price: string;
        }>(
          `SELECT product_id, name, catalog_price::text AS catalog_price
           FROM products WHERE org_id = $1 ORDER BY product_id ASC`,
          [ctx.orgId],
        );
        return { customers: custRes.rows, products: prodRes.rows };
      });

      return {
        content: [
          {
            type: "text",
            text: `Order form ready (${data.customers.length} customers, ${data.products.length} products).`,
          },
        ],
        structuredContent: data,
      };
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create sales order",
      description:
        "Create a new sales order for a customer in your active company inside a single transaction. Used by the OrderForm widget or directly when all product IDs and quantities are provided.",
      inputSchema: createOrderInputSchema,
      outputSchema: createOrderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ customerId, items }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      try {
        const created = await insertOrderInNeon(env, ctx, customerId, items);

        return {
          content: [
            {
              type: "text",
              text: `Created order ${created.orderId} for ${created.customerId} (total PKR ${created.totalAmount}).`,
            },
          ],
          structuredContent: created,
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to create order.",
            },
          ],
        };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Per-user Draft Order tools backed by UserState Durable Object
  // ---------------------------------------------------------------------------

  server.registerTool(
    "add_to_draft",
    {
      title: "Add items to draft order",
      description:
        "Add or increment items in your per-user draft order stored in your UserState Durable Object (expires after 24 hours of inactivity).",
      inputSchema: addToDraftInputSchema,
      outputSchema: draftOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ customerId, items }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      const stub = getUserStateStub(env, ctx);
      const draft = await stub.addToDraft(customerId, items);
      const payload = {
        hasDraft: true,
        customerId: draft.customerId,
        items: draft.items,
        updatedAt: new Date(draft.updatedAt).toISOString(),
      };
      return {
        content: [
          {
            type: "text",
            text: `Draft updated for ${draft.customerId}: ${draft.items.map((i) => `${i.productId} x${i.quantity}`).join(", ")}.`,
          },
        ],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "view_draft",
    {
      title: "View draft order",
      description: "View your current per-user draft order from your UserState Durable Object.",
      inputSchema: viewDraftInputSchema,
      outputSchema: draftOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const ctx = getTenant();
      const stub = getUserStateStub(env, ctx);
      const draft = await stub.getDraft();
      if (!draft) {
        return {
          content: [{ type: "text", text: "Your draft order is currently empty." }],
          structuredContent: {
            hasDraft: false,
            customerId: null,
            items: [],
            updatedAt: null,
          },
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `Draft for ${draft.customerId}: ${draft.items.map((i) => `${i.productId} x${i.quantity}`).join(", ")}.`,
          },
        ],
        structuredContent: {
          hasDraft: true,
          customerId: draft.customerId,
          items: draft.items,
          updatedAt: new Date(draft.updatedAt).toISOString(),
        },
      };
    },
  );

  server.registerTool(
    "clear_draft",
    {
      title: "Clear draft order",
      description: "Discard your current per-user draft order.",
      inputSchema: clearDraftInputSchema,
      outputSchema: clearDraftOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      const stub = getUserStateStub(env, ctx);
      const cleared = await stub.clearDraft();
      return {
        content: [
          {
            type: "text",
            text: cleared ? "Draft order cleared." : "Draft order was already empty.",
          },
        ],
        structuredContent: { cleared },
      };
    },
  );

  server.registerTool(
    "submit_draft",
    {
      title: "Submit draft order",
      description:
        "Validate your current draft order, save it to Neon inside a single transaction, and clear the draft only after the order is saved.",
      inputSchema: submitDraftInputSchema,
      outputSchema: createOrderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      const stub = getUserStateStub(env, ctx);
      const draft = await stub.getDraft();
      if (!draft || draft.items.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "No active draft order to submit. Use add_to_draft first.",
            },
          ],
        };
      }

      try {
        const created = await insertOrderInNeon(env, ctx, draft.customerId, draft.items);
        await stub.clearDraft();
        return {
          content: [
            {
              type: "text",
              text: `Submitted draft as order ${created.orderId} for ${created.customerId} (total PKR ${created.totalAmount}) and cleared draft.`,
            },
          ],
          structuredContent: created,
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to submit draft order.",
            },
          ],
        };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // MCP Tasks + durable year-end sales report tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    "generate_sales_report",
    {
      title: "Generate year-end sales report (MCP Task)",
      description:
        "Generate a sales report backed by a durable Cloudflare Workflow. Returns an MCP Task handle when the client supports io.modelcontextprotocol/tasks, or a runId for get_report_status on clients without Tasks support.",
      inputSchema: startSalesReportInputSchema,
      _meta: { ui: { resourceUri: TASK_STATUS_URI } },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ year, months }, toolCtx) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      const reportMonths = months ?? 12;
      if (declaresTasksExtension(toolCtx)) {
        return tasksExtension.create(toolCtx, {
          context: { year, months: reportMonths },
        });
      }

      const params: SalesReportParams = {
        tenant: {
          orgId: ctx.orgId,
          userId: ctx.userId,
          requestId: crypto.randomUUID(),
        },
        year,
        months: reportMonths,
      };
      const instance = await env.GENERATE_SALES_REPORT.create({ params });
      return {
        content: [
          {
            type: "text",
            text: `Started ${reportMonths}-month sales report for ${year} (runId: ${instance.id}). Call get_report_status to track progress.`,
          },
        ],
        structuredContent: {
          runId: instance.id,
          year,
          months: reportMonths,
          status: "running",
        },
      };
    },
  );

  server.registerTool(
    "start_sales_report",
    {
      title: "Start year-end sales report (fallback)",
      description:
        "Fallback tool for clients without MCP Tasks: starts GenerateSalesReportWorkflow for your active company and returns its runId immediately.",
      inputSchema: startSalesReportInputSchema,
      outputSchema: startSalesReportOutputSchema,
      _meta: { ui: { resourceUri: TASK_STATUS_URI } },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ year, months }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      const reportMonths = months ?? 12;
      const params: SalesReportParams = {
        tenant: {
          orgId: ctx.orgId,
          userId: ctx.userId,
          requestId: crypto.randomUUID(),
        },
        year,
        months: reportMonths,
      };
      const instance = await env.GENERATE_SALES_REPORT.create({ params });
      return {
        content: [
          {
            type: "text",
            text: `Started sales report Workflow for ${year} (runId: ${instance.id}). Call get_report_status to check progress, and approve_report (admin only) once it reaches waiting_approval.`,
          },
        ],
        structuredContent: {
          runId: instance.id,
          year,
          status: "running",
        },
      };
    },
  );

  server.registerTool(
    "get_report_status",
    {
      title: "Get sales report status",
      description:
        "Check the current step, Workflow status, and summary for a sales report run belonging to your active company (renders TaskStatus widget).",
      inputSchema: getReportStatusInputSchema,
      outputSchema: getReportStatusOutputSchema,
      _meta: { ui: { resourceUri: TASK_STATUS_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ runId }) => {
      const ctx = getTenant();
      const record = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          run_id: string;
          year: number;
          status: string;
          current_step: string;
          refused_reason: string | null;
          summary_json: unknown | null;
        }>(
          `SELECT run_id, year, status, current_step, refused_reason, summary_json
           FROM sales_reports
           WHERE org_id = $1 AND run_id = $2`,
          [ctx.orgId, runId],
        );
        return res.rows[0] ?? null;
      });

      if (!record) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Sales report "${runId}" was not found for your company.`,
            },
          ],
        };
      }

      let workflowStatus = "unknown";
      try {
        const instance = await env.GENERATE_SALES_REPORT.get(runId);
        const st = await instance.status();
        workflowStatus = st.status;
      } catch {
        workflowStatus = record.status;
      }

      const payload = {
        runId: record.run_id,
        year: record.year,
        status: record.status,
        currentStep: record.current_step,
        workflowStatus,
        refusedReason: record.refused_reason,
        summary: record.summary_json,
      };

      return {
        content: [
          {
            type: "text",
            text: `Report ${payload.runId} (${payload.year}): status=${payload.status}, step=${payload.currentStep}, workflow=${payload.workflowStatus}${payload.refusedReason ? `, refused=${payload.refusedReason}` : ""}${payload.summary ? `\nSummary: ${JSON.stringify(payload.summary)}` : ""}`,
          },
        ],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "approve_report",
    {
      title: "Approve or reject sales report (admin only)",
      description:
        "Send an approval or rejection event to a waiting sales report Workflow belonging to your active company. Admin role is required.",
      inputSchema: approveReportInputSchema,
      outputSchema: approveReportOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ runId, approved, note }) => {
      const ctx = getTenant();
      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): Only company admins can approve or reject sales reports. Your role is "${ctx.role}".`,
            },
          ],
        };
      }

      const owned = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{ run_id: string }>(
          `SELECT run_id FROM sales_reports WHERE org_id = $1 AND run_id = $2`,
          [ctx.orgId, runId],
        );
        return res.rows.length > 0;
      });
      if (!owned) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Sales report "${runId}" was not found for your company.`,
            },
          ],
        };
      }

      const instance = await env.GENERATE_SALES_REPORT.get(runId);
      await instance.sendEvent({
        type: APPROVAL_EVENT_TYPE,
        payload: {
          approvedByUserId: ctx.userId,
          approved,
          note,
        },
      });

      return {
        content: [
          {
            type: "text",
            text: `Sent ${approved ? "approval" : "rejection"} event to report ${runId}. Call get_report_status to confirm publication.`,
          },
        ],
        structuredContent: {
          runId,
          eventSent: true,
          approved,
        },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // MCP Events fallback & threshold configuration tools (Step 15)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "list_recent_events",
    {
      title: "List recent company events",
      description:
        "Fallback tool for clients that do not yet support the MCP Events extension. Returns recent order.created and sales.threshold_reached events for your active company, plus suggested next actions (such as starting generate_sales_report or opening the sales chart).",
      inputSchema: listRecentEventsInputSchema,
      outputSchema: listRecentEventsOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ limit, eventType }) => {
      const ctx = getTenant();
      const rows = await forTenant(env, ctx, async (client) => {
        const params: unknown[] = [ctx.orgId];
        let where = `org_id = $1`;
        if (eventType) {
          params.push(eventType);
          where += ` AND event_name = $${params.length}`;
        }
        params.push(limit ?? 20);
        const res = await client.query<{
          event_id: string;
          event_name: string;
          status: string;
          created_at: Date;
          payload: Record<string, unknown>;
        }>(
          `SELECT event_id, event_name, status, created_at, payload
           FROM event_outbox
           WHERE ${where}
           ORDER BY created_at DESC
           LIMIT $${params.length}`,
          params,
        );
        return res.rows;
      });

      const events = rows.map((r) => ({
        eventId: r.event_id,
        eventName: r.event_name,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
        payload: r.payload,
        suggestedNextAction:
          r.event_name === SALES_THRESHOLD_REACHED_EVENT
            ? "Monthly target crossed: call generate_sales_report to start a durable report task or get_sales_summary to show the sales chart widget."
            : "New order recorded: call list_orders or open_order_form if you need line-item details.",
      }));

      return {
        content: [
          {
            type: "text",
            text:
              events.length === 0
                ? "No recent events recorded for your company yet."
                : JSON.stringify(events, null, 2),
          },
        ],
        structuredContent: {
          events,
          returned: events.length,
          note: "Clients supporting io.modelcontextprotocol/events receive these via poll, push, or webhook automatically; other clients can poll this tool.",
        },
      };
    },
  );

  server.registerTool(
    "set_sales_threshold",
    {
      title: "Set monthly sales threshold",
      description:
        "Configure the monthly sales threshold (in PKR) that triggers a sales.threshold_reached event for your company. Admin or owner only.",
      inputSchema: setSalesThresholdInputSchema,
      outputSchema: setSalesThresholdOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ thresholdPkr }) => {
      const ctx = getTenant();
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Only company admins or owners can change the monthly sales threshold.",
            },
          ],
        };
      }
      const stub = getCompanyEventsStub(env, ctx);
      const saved = await stub.setThreshold(thresholdPkr);
      return {
        content: [
          {
            type: "text",
            text: `Monthly sales threshold for ${ctx.orgName} set to PKR ${saved.toFixed(2)}.`,
          },
        ],
        structuredContent: {
          company: ctx.orgName,
          thresholdPkr: saved.toFixed(2),
        },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Security hardening tools: destructive confirmation & audit log (Step 16)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel sales order",
      description:
        "Permanently cancel and delete a sales order in your active company. Admin or owner only. Requires sealed confirmation (two-call confirmationToken + typed confirmOrderId) before executing.",
      inputSchema: cancelOrderInputSchema,
      outputSchema: cancelOrderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ orderId, confirmationToken, confirmOrderId }) => {
      const ctx = getTenant();
      if (!isAdmin(ctx.role)) {
        await recordAuditLog(env, ctx, "cancel_order", "denied", `Non-admin role "${ctx.role}" attempted cancel_order ${orderId}.`);
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Forbidden: only company admins or owners can cancel orders.",
            },
          ],
        };
      }

      const rateErr = await enforceWriteRateLimit(env, ctx);
      if (rateErr) return rateErr;

      const secret = (env as { REQUEST_STATE_SECRET?: string }).REQUEST_STATE_SECRET ?? env.BETTER_AUTH_SECRET;
      const codec = createConfirmationCodec(
        secret,
        { orgId: ctx.orgId, userId: ctx.userId, toolName: "cancel_order", targetId: orderId },
        300,
      );

      // First call (or missing confirmation): mint sealed token bound to orgId+userId+tool+orderId.
      if (!confirmationToken) {
        const token = await codec.mint(
          {
            orgId: ctx.orgId,
            userId: ctx.userId,
            toolName: "cancel_order",
            targetId: orderId,
            issuedAt: Date.now(),
          },
          {} as never,
        );
        await recordAuditLog(env, ctx, "cancel_order", "confirmation_required", `Issued confirmation challenge for ${orderId}.`);
        return {
          content: [
            {
              type: "text",
              text: `Confirm permanent cancellation of order ${orderId}: call cancel_order again with confirmationToken and confirmOrderId="${orderId}".`,
            },
          ],
          structuredContent: {
            orderId,
            status: "confirmation_required",
            confirmationToken: token,
            message: `This will permanently delete ${orderId} and its line items. Pass confirmationToken and confirmOrderId="${orderId}" to confirm.`,
          },
        };
      }

      // Second call: verify sealed token AND exact typed orderId.
      let verified;
      try {
        verified = await codec.verify(confirmationToken, {} as never);
      } catch {
        verified = undefined;
      }
      if (!verified || verified.targetId !== orderId || confirmOrderId !== orderId) {
        await recordAuditLog(env, ctx, "cancel_order", "denied", `Invalid, expired, or mismatched confirmation for ${orderId}.`);
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Confirmation refused: token is invalid, expired, or belongs to a different user/company/order, or confirmOrderId did not match "${orderId}".`,
            },
          ],
        };
      }

      const deleted = await forTenant(env, ctx, async (client) => {
        await client.query(
          `DELETE FROM order_items WHERE org_id = $1 AND order_id = $2`,
          [ctx.orgId, orderId],
        );
        const res = await client.query<{ order_id: string }>(
          `DELETE FROM orders WHERE org_id = $1 AND order_id = $2 RETURNING order_id`,
          [ctx.orgId, orderId],
        );
        return res.rows.length > 0;
      });

      if (!deleted) {
        await recordAuditLog(env, ctx, "cancel_order", "error", `Order ${orderId} not found for cancellation.`);
        return {
          isError: true,
          content: [{ type: "text", text: `Order "${orderId}" was not found in your company.` }],
        };
      }

      await recordAuditLog(env, ctx, "cancel_order", "allowed", `Permanently cancelled order ${orderId}.`);
      return {
        content: [
          {
            type: "text",
            text: `Order ${orderId} has been permanently cancelled.`,
          },
        ],
        structuredContent: {
          orderId,
          status: "cancelled",
          message: `Order ${orderId} permanently cancelled and logged to audit_logs.`,
        },
      };
    },
  );

  server.registerTool(
    "list_audit_logs",
    {
      title: "List security audit logs",
      description:
        "View recent security and tool-call audit log entries for your active company. Admin or owner only.",
      inputSchema: listAuditLogsInputSchema,
      outputSchema: listAuditLogsOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ limit }) => {
      const ctx = getTenant();
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [{ type: "text", text: "Forbidden: only company admins or owners can view audit logs." }],
        };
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
           FROM audit_logs
           WHERE org_id = $1
           ORDER BY created_at DESC
           LIMIT $2`,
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

  // ---------------------------------------------------------------------------
  // Intent-driven Generative UI KPI Card tool (Step 19)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "get_sales_kpis",
    {
      title: "Get executive sales KPIs",
      description:
        "Show the Sales KPI Card widget with headline revenue, order count, average order value, top customer, and top product for a period (this_year, last_quarter, this_month, or all). Use when asked 'how did we do last quarter?', 'headline numbers', or 'executive KPIs'.",
      inputSchema: getSalesKpisInputSchema,
      outputSchema: getSalesKpisOutputSchema,
      _meta: { ui: { resourceUri: KPI_CARD_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ period }) => {
      const ctx = getTenant();
      const chosen = period ?? "this_year";
      const dateFilter =
        chosen === "this_month"
          ? `AND date_trunc('month', o.order_date) = date_trunc('month', CURRENT_DATE)`
          : chosen === "last_quarter"
            ? `AND o.order_date >= date_trunc('quarter', CURRENT_DATE) - INTERVAL '3 months' AND o.order_date < date_trunc('quarter', CURRENT_DATE)`
            : chosen === "this_year"
              ? `AND date_trunc('year', o.order_date) = date_trunc('year', CURRENT_DATE)`
              : "";

      const periodLabel =
        chosen === "this_month"
          ? "This Month"
          : chosen === "last_quarter"
            ? "Last Quarter"
            : chosen === "this_year"
              ? "This Year"
              : "All Time";

      const result = await forTenant(env, ctx, async (client) => {
        const totals = await client.query<{
          order_count: number;
          total_revenue: string;
        }>(
          `SELECT
             COUNT(DISTINCT o.order_id)::int AS order_count,
             COALESCE(SUM(oi.quantity * oi.unit_price), 0)::numeric(12,2)::text AS total_revenue
           FROM orders o
           JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1 ${dateFilter}`,
          [ctx.orgId],
        );
        const topCust = await client.query<{ name: string }>(
          `SELECT c.name
           FROM orders o
           JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
           JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1 ${dateFilter}
           GROUP BY c.name
           ORDER BY SUM(oi.quantity * oi.unit_price) DESC
           LIMIT 1`,
          [ctx.orgId],
        );
        const topProd = await client.query<{ name: string }>(
          `SELECT p.name
           FROM orders o
           JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
           WHERE o.org_id = $1 ${dateFilter}
           GROUP BY p.name
           ORDER BY SUM(oi.quantity * oi.unit_price) DESC
           LIMIT 1`,
          [ctx.orgId],
        );

        const count = totals.rows[0]?.order_count ?? 0;
        const revNum = Number(totals.rows[0]?.total_revenue ?? 0);
        const avg = count > 0 ? (revNum / count).toFixed(2) : "0.00";

        return {
          period: chosen,
          periodLabel,
          totalRevenue: revNum.toFixed(2),
          orderCount: count,
          averageOrderValue: avg,
          topProduct: topProd.rows[0]?.name ?? null,
          topCustomer: topCust.rows[0]?.name ?? null,
        };
      });

      return {
        content: [
          {
            type: "text",
            text: `${periodLabel} KPIs for ${ctx.orgName}: PKR ${result.totalRevenue} across ${result.orderCount} orders (avg PKR ${result.averageOrderValue}). Top customer: ${result.topCustomer ?? "N/A"}; Top product: ${result.topProduct ?? "N/A"}.`,
          },
        ],
        structuredContent: result,
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Billing, Plan & Usage Metering tools (Step 20)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "get_my_plan",
    {
      title: "Get company plan & monthly usage",
      description:
        "Show your active company's current subscription plan (Free, Pro, or Team), monthly call usage, and remaining allowance in the Plan & Usage widget.",
      inputSchema: getMyPlanInputSchema,
      outputSchema: getMyPlanOutputSchema,
      _meta: { ui: { resourceUri: PLAN_USAGE_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const ctx = getTenant();
      const row = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{ plan_tier: PlanTier; status: PlanStatus }>(
          `SELECT plan_tier, status FROM company_plans WHERE org_id = $1`,
          [ctx.orgId],
        );
        return res.rows[0] ?? { plan_tier: "free" as PlanTier, status: "active" as PlanStatus };
      });
      const plan = PLANS[row.plan_tier] ?? PLANS.free;
      const month = currentBillingMonth();
      const stub = getCompanyBillingStub(env, ctx);
      const used = await stub.getUsage(month);
      const remaining = Math.max(0, plan.monthlyCallLimit - used);
      const listingMode = (env as { CLIENT_LISTING_MODE?: string }).CLIENT_LISTING_MODE;
      const upgradeNote =
        listingMode === "chatgpt_directory"
          ? "Allowance resets on the 1st of next month."
          : "Admins/owners can run upgrade_plan to open Stripe Checkout outside the chat.";

      const payload = {
        company: ctx.orgName,
        planTier: plan.tier,
        planName: plan.name,
        status: row.status,
        month,
        used,
        limit: plan.monthlyCallLimit,
        remaining,
        upgradeNote,
      };

      return {
        content: [
          {
            type: "text",
            text: `${ctx.orgName} is on ${plan.name} (${row.status}) — ${used}/${plan.monthlyCallLimit} calls used in ${month} (${remaining} remaining). ${upgradeNote}`,
          },
        ],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "upgrade_plan",
    {
      title: "Upgrade company plan (Stripe Checkout)",
      description:
        "Create a Stripe Checkout session (test mode) to upgrade your company to Pro ($29/mo) or Team ($99/mo). Company owner or admin only. Payment happens on Stripe's page outside the chat.",
      inputSchema: upgradePlanInputSchema,
      outputSchema: upgradePlanOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ targetPlan }) => {
      const ctx = getTenant();
      const listingMode = (env as { CLIENT_LISTING_MODE?: string }).CLIENT_LISTING_MODE;
      if (listingMode === "chatgpt_directory") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Plan upgrades and checkout links are disabled in ChatGPT Directory listing mode.",
            },
          ],
        };
      }

      if (ctx.role !== "owner" && ctx.role !== "admin") {
        await recordAuditLog(env, ctx, "upgrade_plan", "denied", `Non-admin role "${ctx.role}" attempted upgrade_plan.`);
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Forbidden: only a company owner or admin can upgrade the plan.",
            },
          ],
        };
      }

      const chosen = targetPlan ?? "pro";
      const session = await createStripeCheckoutSession(env, ctx, chosen);
      await recordAuditLog(env, ctx, "upgrade_plan", "allowed", `Created Stripe Checkout session ${session.sessionId} for ${chosen}.`);

      return {
        content: [
          {
            type: "text",
            text: `Open Stripe Checkout to upgrade ${ctx.orgName} to ${PLANS[chosen].name} ($${PLANS[chosen].monthlyPriceUsd}/mo): ${session.checkoutUrl}`,
          },
        ],
        structuredContent: {
          company: ctx.orgName,
          targetPlan: chosen,
          sessionId: session.sessionId,
          checkoutUrl: session.checkoutUrl,
          message: "Complete payment on Stripe Checkout outside the chat; your plan updates automatically via webhook.",
        },
      };
    },
  );

  return server;
}

async function insertOrderInNeon(
  workerEnv: Env,
  ctx: TenantContext,
  customerId: string,
  items: DraftItem[],
) {
  const defaultThreshold = Number(
    (workerEnv as { SALES_THRESHOLD_PKR?: string }).SALES_THRESHOLD_PKR ??
      DEFAULT_SALES_THRESHOLD_PKR,
  );
  const eventsStub = getCompanyEventsStub(workerEnv, ctx);
  const thresholdPkr = await eventsStub.getThreshold(
    Number.isFinite(defaultThreshold) && defaultThreshold > 0
      ? defaultThreshold
      : DEFAULT_SALES_THRESHOLD_PKR,
  );

  const outboxEvents: OutboxEventRecord[] = [];
  let thresholdCrossedInfo: { month: string; monthlyTotal: number } | null = null;

  const created = await forTenant(workerEnv, ctx, async (client) => {
    const cust = await client.query<{ customer_id: string; name: string }>(
      `SELECT customer_id, name FROM customers WHERE org_id = $1 AND customer_id = $2`,
      [ctx.orgId, customerId],
    );
    if (cust.rows.length === 0) {
      throw new Error(`Customer "${customerId}" not found for your company.`);
    }

    const orderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    await client.query(
      `INSERT INTO orders (org_id, order_id, customer_id, order_date)
       VALUES ($1, $2, $3, CURRENT_DATE)`,
      [ctx.orgId, orderId, customerId],
    );

    let total = 0;
    for (const item of items) {
      const prod = await client.query<{ catalog_price: string }>(
        `SELECT catalog_price::text AS catalog_price
         FROM products WHERE org_id = $1 AND product_id = $2`,
        [ctx.orgId, item.productId],
      );
      if (prod.rows.length === 0) {
        throw new Error(`Product "${item.productId}" not found for your company.`);
      }
      const unitPrice = Number(prod.rows[0].catalog_price);
      total += unitPrice * item.quantity;
      await client.query(
        `INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
         VALUES ($1, $2, $3, $4, $5)`,
        [ctx.orgId, orderId, item.productId, item.quantity, unitPrice],
      );
    }

    // Write order.created into the transactional outbox inside the SAME DB transaction.
    const orderEvent: OutboxEventRecord = {
      eventId: crypto.randomUUID(),
      eventName: ORDER_CREATED_EVENT,
      payload: {
        eventId: "", // filled below with same UUID
        orderId,
        total: total.toFixed(2),
        customerName: cust.rows[0].name,
      },
    };
    orderEvent.payload.eventId = orderEvent.eventId;
    await writeOutboxEventInTx(client, ctx.orgId, orderEvent);
    outboxEvents.push(orderEvent);

    // Check if monthly sales crossed the company threshold inside the same transaction.
    const thresholdCheck = await checkMonthlyThresholdInTx(client, ctx.orgId, thresholdPkr);
    if (thresholdCheck.crossed) {
      thresholdCrossedInfo = {
        month: thresholdCheck.month,
        monthlyTotal: thresholdCheck.monthlyTotal,
      };
      const isNewCrossing = await eventsStub.markThresholdNotifiedIfNew(
        thresholdCheck.month,
        thresholdPkr,
      );
      if (isNewCrossing) {
        const thresholdEventId = crypto.randomUUID();
        const thresholdEvent: OutboxEventRecord = {
          eventId: thresholdEventId,
          eventName: SALES_THRESHOLD_REACHED_EVENT,
          payload: {
            eventId: thresholdEventId,
            month: thresholdCheck.month,
            total: thresholdCheck.monthlyTotal.toFixed(2),
            threshold: thresholdPkr.toFixed(2),
          },
        };
        await writeOutboxEventInTx(client, ctx.orgId, thresholdEvent);
        outboxEvents.push(thresholdEvent);
      }
    }

    return {
      orderId,
      customerId,
      totalAmount: total.toFixed(2),
      itemCount: items.length,
    };
  });

  // Publish committed outbox events asynchronously through Cloudflare Queue.
  await publishOutboxToQueue(workerEnv, ctx, outboxEvents);
  void thresholdCrossedInfo;

  return created;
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

      const tokenOrgId =
        typeof claims.org_id === "string" ? claims.org_id : undefined;
      const email = typeof claims.email === "string" ? claims.email : "";

      let tenant = await resolveTenantContext(workerEnv.DB, {
        userId,
        email,
        tokenOrgId,
      });

      if (!tenant && !tokenOrgId) {
        await ensurePersonalOrganization(workerEnv.DB, {
          id: userId,
          email: email || userId,
        });
        tenant = await resolveTenantContext(workerEnv.DB, { userId, email });
      }

      if (!tenant) {
        return Response.json(
          {
            error: "access_denied",
            error_description:
              "You are no longer a member of this company. Reconnect to select an active company.",
          },
          { status: 403 },
        );
      }

      const started = Date.now();
      try {
        // Meter monthly usage in CompanyBilling Durable Object (org:<orgId>).
        const planRow = await forTenant(workerEnv, tenant, async (client) => {
          const r = await client.query<{ plan_tier: PlanTier }>(
            `SELECT plan_tier FROM company_plans WHERE org_id = $1`,
            [tenant.orgId],
          );
          return r.rows[0]?.plan_tier ?? "free";
        }).catch(() => "free" as PlanTier);
        const planDef = PLANS[planRow] ?? PLANS.free;
        const billingStub = getCompanyBillingStub(workerEnv, tenant);
        const usage = await billingStub.checkAndConsume(
          currentBillingMonth(),
          planDef.monthlyCallLimit,
          1,
        );
        if (!usage.allowed) {
          const msg = formatLimitExceededMessage({
            plan: planDef,
            used: usage.used,
            limit: usage.limit,
            listingMode: (workerEnv as { CLIENT_LISTING_MODE?: string }).CLIENT_LISTING_MODE,
          });
          return Response.json(
            { error: "usage_limit_reached", error_description: msg },
            { status: 429 },
          );
        }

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
      // Match Better Auth's published OAuth issuer claim (includes /api/auth).
      issuer: `${baseUrl}/api/auth`,
    },
  );

  return protectedHandler(request);
}

export default {
  async fetch(
    request: Request,
    workerEnv: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/login") {
      return renderLoginPage();
    }
    if (url.pathname === "/consent") {
      return renderConsentPage();
    }
    if (
      url.pathname.startsWith("/api/auth") ||
      url.pathname.startsWith("/.well-known/")
    ) {
      const auth = createAuth(workerEnv);
      return auth.handler(request);
    }
    if (url.pathname === "/mcp") {
      return handleProtectedMcp(request, workerEnv, ctx);
    }
    if (url.pathname === "/webhooks/stripe" && request.method === "POST") {
      const rawBody = await request.text();
      const sig = request.headers.get("stripe-signature");
      const webhookSecret = (workerEnv as { STRIPE_WEBHOOK_SECRET?: string }).STRIPE_WEBHOOK_SECRET ?? "";
      const valid = await verifyStripeWebhookSignature(rawBody, sig, webhookSecret);
      if (!valid) {
        return Response.json({ error: "invalid_stripe_signature" }, { status: 400 });
      }
      const event = JSON.parse(rawBody) as StripeEventPayload;
      const outcome = await applyStripeWebhookEvent(workerEnv, event);
      return Response.json(outcome, { status: 200 });
    }

    return new Response("Not Found", { status: 404 });
  },

  async queue(
    batch: MessageBatch<unknown>,
    workerEnv: Env,
  ): Promise<void> {
    const isDlq = batch.queue.endsWith("-dlq");
    for (const message of batch.messages) {
      const body = message.body as EventQueueMessage;
      try {
        if (isDlq) {
          await processEventDlqMessage(workerEnv, body);
        } else {
          await processEventQueueMessage(workerEnv, body, eventsHandle);
        }
        message.ack();
      } catch (err) {
        console.error("Event queue message failed:", err);
        message.retry();
      }
    }
  },
} satisfies ExportedHandler<Env>;
