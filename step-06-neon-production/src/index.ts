import { env } from "cloudflare:workers";
import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { getCaller, runWithCaller } from "./auth-context.ts";
import { renderConsentPage, renderLoginPage } from "./auth-pages.ts";
import {
  createAuth,
  ensurePersonalOrganization,
  lookupMembership,
} from "./auth.ts";
import { forTenant, getDbConnectionString } from "./db.ts";
import { BUSINESS_QUERY_MAP, FLAT_COMPARISON_QUERIES } from "./queries.ts";
import {
  answerBusinessQuestionInputSchema,
  answerBusinessQuestionOutputSchema,
  compareDesignsInputSchema,
  compareDesignsOutputSchema,
  createOrderInputSchema,
  createOrderOutputSchema,
  describeSchemaInputSchema,
  describeSchemaOutputSchema,
  getSalesSummaryInputSchema,
  getSalesSummaryOutputSchema,
  listOrdersInputSchema,
  listOrdersOutputSchema,
} from "./schemas.ts";

// Create the stateless handler once at module scope.
const mcpHandler = createMcpHandler(createServer);

// Fresh McpServer per authenticated request.
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-06",
    version: "1.0.0",
  });

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "List your company's sales orders as compact summaries with optional filters (startDate, endDate, customerId, productId) and cursor pagination. Use this when the user wants to browse, filter, or page through orders.",
      inputSchema: listOrdersInputSchema,
      outputSchema: listOrdersOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ startDate, endDate, customerId, productId, limit, cursor }) => {
      const caller = getCaller();
      const pageLimit = limit ?? 10;
      const offset = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;

      const conn = getDbConnectionString(env);
      const result = await forTenant(conn, caller, async (client) => {
        const params: unknown[] = [caller.orgId];
        const where: string[] = ["o.org_id = $1"];

        if (startDate) {
          params.push(startDate);
          where.push(`o.order_date >= $${params.length}::date`);
        }
        if (endDate) {
          params.push(endDate);
          where.push(`o.order_date <= $${params.length}::date`);
        }
        if (customerId) {
          params.push(customerId);
          where.push(`o.customer_id = $${params.length}`);
        }
        if (productId) {
          params.push(productId);
          where.push(
            `EXISTS (
              SELECT 1 FROM order_items pcheck
              WHERE pcheck.org_id = o.org_id
                AND pcheck.order_id = o.order_id
                AND pcheck.product_id = $${params.length}
            )`,
          );
        }

        // Fetch one extra row to determine whether nextCursor exists.
        params.push(pageLimit + 1);
        const limitParam = `$${params.length}`;
        params.push(offset);
        const offsetParam = `$${params.length}`;

        const sql = `
          SELECT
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
          WHERE ${where.join(" AND ")}
          GROUP BY o.order_id, o.order_date, cu.customer_id, cu.name
          ORDER BY o.order_date DESC, o.order_id DESC
          LIMIT ${limitParam} OFFSET ${offsetParam}`;

        const res = await client.query<{
          order_id: string;
          order_date: string;
          customer_id: string;
          customer_name: string;
          item_count: number;
          order_total: string;
        }>(sql, params);

        const hasMore = res.rows.length > pageLimit;
        const orders = hasMore ? res.rows.slice(0, pageLimit) : res.rows;
        return {
          orders,
          returned: orders.length,
          nextCursor: hasMore ? String(offset + pageLimit) : null,
        };
      });

      const lines = result.orders.map(
        (o) =>
          `- ${o.order_id} (${o.order_date}) · ${o.customer_name} · ${o.item_count} item(s) · ${o.order_total}`,
      );
      const text =
        result.orders.length === 0
          ? "No orders matched your filters."
          : [
              `Showing ${result.returned} order(s):`,
              ...lines,
              result.nextCursor
                ? `More orders available. Pass cursor "${result.nextCursor}" for the next page.`
                : "End of results.",
            ].join("\n");

      return {
        content: [{ type: "text", text }],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get sales summary",
      description:
        "Summarize your company's sales revenue and order counts grouped by 'month', 'product', or 'customer'. Reuses the fixed, parameterized queries behind answer_business_question.",
      inputSchema: getSalesSummaryInputSchema,
      outputSchema: getSalesSummaryOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ groupBy, limit }) => {
      const caller = getCaller();
      const queryKey =
        groupBy === "month"
          ? "monthly_revenue"
          : groupBy === "product"
            ? "top_products"
            : "best_customers";
      const spec = BUSINESS_QUERY_MAP[queryKey];
      const safeLimit = limit ?? 12;

      const conn = getDbConnectionString(env);
      const rows = await forTenant(conn, caller, async (client) => {
        const res = await client.query(spec.sql, [caller.orgId, safeLimit]);
        return res.rows as Array<Record<string, unknown>>;
      });

      return {
        content: [
          {
            type: "text",
            text: `${spec.description}\n${JSON.stringify(rows, null, 2)}`,
          },
        ],
        structuredContent: {
          groupBy,
          description: spec.description,
          rows,
        },
      };
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create a sales order",
      description:
        "Create a new sales order and all its order_items atomically inside a single transaction under your signed-in company. Copies each product's current catalog_price into unit_price so future price changes never alter historical invoices.",
      inputSchema: createOrderInputSchema,
      outputSchema: createOrderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ customerId, orderDate, items }) => {
      const caller = getCaller();
      const effectiveDate = orderDate ?? new Date().toISOString().slice(0, 10);

      // Merge duplicate productIds inside one order so (org_id, order_id, product_id) stays unique.
      const qtyByProduct = new Map<string, number>();
      for (const item of items) {
        qtyByProduct.set(
          item.productId,
          (qtyByProduct.get(item.productId) ?? 0) + item.quantity,
        );
      }

      const conn = getDbConnectionString(env);
      try {
        const created = await forTenant(conn, caller, async (client) => {
          // Verify customer exists inside this company (identical error whether missing or foreign).
          const custRes = await client.query<{
            customer_id: string;
            name: string;
          }>(
            `SELECT customer_id, name FROM customers
             WHERE org_id = $1 AND customer_id = $2`,
            [caller.orgId, customerId],
          );
          if (custRes.rowCount === 0) {
            return {
              ok: false as const,
              error: `Customer "${customerId}" was not found.`,
            };
          }
          const customer = custRes.rows[0];

          const productIds = [...qtyByProduct.keys()];
          const prodRes = await client.query<{
            product_id: string;
            name: string;
            catalog_price: string;
          }>(
            `SELECT product_id, name, catalog_price::text
             FROM products
             WHERE org_id = $1 AND product_id = ANY($2::text[])`,
            [caller.orgId, productIds],
          );

          const productMap = new Map(
            prodRes.rows.map((p) => [p.product_id, p]),
          );
          for (const pid of productIds) {
            if (!productMap.has(pid)) {
              return {
                ok: false as const,
                error: `Product "${pid}" was not found.`,
              };
            }
          }

          const orderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          await client.query(
            `INSERT INTO orders (org_id, order_id, customer_id, order_date)
             VALUES ($1, $2, $3, $4::date)`,
            [caller.orgId, orderId, customerId, effectiveDate],
          );

          let total = 0;
          const savedItems: Array<{
            productId: string;
            productName: string;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
          }> = [];

          for (const [pid, quantity] of qtyByProduct.entries()) {
            const product = productMap.get(pid)!;
            const unitPriceNum = Number(product.catalog_price);
            const lineTotalNum = unitPriceNum * quantity;
            total += lineTotalNum;

            await client.query(
              `INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity)
               VALUES ($1, $2, $3, $4::numeric(10, 2), $5)`,
              [caller.orgId, orderId, pid, product.catalog_price, quantity],
            );

            savedItems.push({
              productId: pid,
              productName: product.name,
              quantity,
              unitPrice: unitPriceNum.toFixed(2),
              lineTotal: lineTotalNum.toFixed(2),
            });
          }

          return {
            ok: true as const,
            order: {
              orderId,
              customerId: customer.customer_id,
              customerName: customer.name,
              orderDate: effectiveDate,
              items: savedItems,
              orderTotal: total.toFixed(2),
            },
          };
        });

        if (!created.ok) {
          return {
            isError: true,
            content: [{ type: "text", text: created.error }],
          };
        }

        return {
          content: [
            {
              type: "text",
              text: `Created order ${created.order.orderId} for ${created.order.customerName} on ${created.order.orderDate} (${created.order.items.length} line item(s), total ${created.order.orderTotal}).`,
            },
          ],
          structuredContent: created.order,
        };
      } catch {
        // Never leak raw database error details or row contents to callers.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Could not create the order due to a validation or database constraint error. Verify customerId, productIds, and quantities and try again.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "describe_schema",
    {
      title: "Describe sales database schema",
      description:
        "Inspect the normalized 3NF sales database tables (categories, customers, products, orders, order_items), columns, primary keys, and composite org_id foreign keys. Optionally include staging.flat_sales.",
      inputSchema: describeSchemaInputSchema,
      outputSchema: describeSchemaOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ includeStaging }) => {
      const caller = getCaller();
      const targetSchemas = includeStaging
        ? ["public", "staging"]
        : ["public"];

      const conn = getDbConnectionString(env);
      const tables = await forTenant(conn, caller, async (client) => {
        const colsRes = await client.query<{
          table_schema: string;
          table_name: string;
          column_name: string;
          data_type: string;
          is_nullable: string;
        }>(
          `SELECT table_schema, table_name, column_name, data_type, is_nullable
           FROM information_schema.columns
           WHERE table_schema = ANY($1::text[])
             AND table_name IN ('categories','customers','products','orders','order_items','flat_sales')
           ORDER BY table_schema, table_name, ordinal_position`,
          [targetSchemas],
        );

        const pkRes = await client.query<{
          table_schema: string;
          table_name: string;
          column_name: string;
        }>(
          `SELECT tc.table_schema, tc.table_name, kcu.column_name
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name
            AND tc.table_schema = kcu.table_schema
           WHERE tc.constraint_type = 'PRIMARY KEY'
             AND tc.table_schema = ANY($1::text[])
           ORDER BY tc.table_schema, tc.table_name, kcu.ordinal_position`,
          [targetSchemas],
        );

        const fkRes = await client.query<{
          table_schema: string;
          table_name: string;
          description: string;
        }>(
          `SELECT
             tc.table_schema,
             tc.table_name,
             kcu.column_name || ' -> ' || ccu.table_name || '(' || ccu.column_name || ')' AS description
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name
            AND tc.table_schema = kcu.table_schema
           JOIN information_schema.constraint_column_usage ccu
             ON ccu.constraint_name = tc.constraint_name
            AND ccu.table_schema = tc.table_schema
           WHERE tc.constraint_type = 'FOREIGN KEY'
             AND tc.table_schema = ANY($1::text[])
           ORDER BY tc.table_schema, tc.table_name, kcu.ordinal_position`,
          [targetSchemas],
        );

        const map = new Map<
          string,
          {
            schema: string;
            table: string;
            columns: Array<{ name: string; type: string; nullable: boolean }>;
            primaryKey: string[];
            foreignKeys: string[];
          }
        >();

        for (const row of colsRes.rows) {
          const key = `${row.table_schema}.${row.table_name}`;
          if (!map.has(key)) {
            map.set(key, {
              schema: row.table_schema,
              table: row.table_name,
              columns: [],
              primaryKey: [],
              foreignKeys: [],
            });
          }
          map.get(key)!.columns.push({
            name: row.column_name,
            type: row.data_type,
            nullable: row.is_nullable === "YES",
          });
        }
        for (const row of pkRes.rows) {
          map.get(`${row.table_schema}.${row.table_name}`)?.primaryKey.push(
            row.column_name,
          );
        }
        for (const row of fkRes.rows) {
          map.get(`${row.table_schema}.${row.table_name}`)?.foreignKeys.push(
            row.description,
          );
        }
        return [...map.values()];
      });

      return {
        content: [
          {
            type: "text",
            text: `Schema summary (${tables.length} tables):\n${tables
              .map(
                (t) =>
                  `- ${t.schema}.${t.table} (PK: ${t.primaryKey.join(", ") || "none"}; ${t.columns.length} columns)`,
              )
              .join("\n")}`,
          },
        ],
        structuredContent: { tables },
      };
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a sales business question",
      description:
        "Run one of ten fixed, parameterized, read-only SQL queries against your company's normalized 3NF sales tables under forced row-level security.",
      inputSchema: answerBusinessQuestionInputSchema,
      outputSchema: answerBusinessQuestionOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ question, limit }) => {
      const caller = getCaller();
      const spec = BUSINESS_QUERY_MAP[question];
      const safeLimit = limit ?? 10;

      const conn = getDbConnectionString(env);
      const rows = await forTenant(conn, caller, async (client) => {
        const res = spec.usesLimit
          ? await client.query(spec.sql, [caller.orgId, safeLimit])
          : await client.query(spec.sql, [caller.orgId]);
        return res.rows as Array<Record<string, unknown>>;
      });

      return {
        content: [
          {
            type: "text",
            text:
              rows.length === 0
                ? `${spec.description}\nNo rows returned.`
                : `${spec.description}\nReturned ${rows.length} row(s):\n${JSON.stringify(rows, null, 2)}`,
          },
        ],
        structuredContent: {
          question,
          description: spec.description,
          rowCount: rows.length,
          rows,
        },
      };
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare flat spreadsheet vs 3NF design",
      description:
        "Run the same sales question against both staging.flat_sales and the normalized 3NF tables, and explain the update or 1NF anomalies removed.",
      inputSchema: compareDesignsInputSchema,
      outputSchema: compareDesignsOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ question }) => {
      const caller = getCaller();
      const flatSpec = FLAT_COMPARISON_QUERIES[question];
      const normSpec = BUSINESS_QUERY_MAP[question];

      const conn = getDbConnectionString(env);
      const { flatRows, normalizedRows } = await forTenant(
        conn,
        caller,
        async (client) => {
          const flatRes = await client.query(flatSpec.sql, [caller.orgId]);
          const normRes = normSpec.usesLimit
            ? await client.query(normSpec.sql, [caller.orgId, 20])
            : await client.query(normSpec.sql, [caller.orgId]);
          return {
            flatRows: flatRes.rows as Array<Record<string, unknown>>,
            normalizedRows: normRes.rows as Array<Record<string, unknown>>,
          };
        },
      );

      return {
        content: [
          {
            type: "text",
            text: [
              `Comparison for "${question}":`,
              `Flat staging.flat_sales rows: ${flatRows.length}`,
              `Normalized 3NF rows: ${normalizedRows.length}`,
              `Why they differ: ${flatSpec.explanation}`,
            ].join("\n"),
          },
        ],
        structuredContent: {
          question,
          flatRows,
          normalizedRows,
          anomaliesExplained: flatSpec.explanation,
        },
      };
    },
  );

  return server;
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
          {
            error: "invalid_token",
            error_description: "Token missing sub claim.",
          },
          { status: 401 },
        );
      }

      const tokenOrgId =
        typeof claims.org_id === "string" ? claims.org_id : undefined;
      const email = typeof claims.email === "string" ? claims.email : "";

      let membership = await lookupMembership(workerEnv.DB, userId, tokenOrgId);
      if (!membership) {
        membership = await ensurePersonalOrganization(workerEnv.DB, {
          id: userId,
          email: email || userId,
        });
      }

      return runWithCaller(
        {
          userId,
          email,
          orgId: membership.orgId,
          orgName: membership.orgName,
          role: membership.role,
        },
        () => mcpHandler(req, workerEnv, ctx),
      );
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

    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
