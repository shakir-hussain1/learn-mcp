import { env } from "cloudflare:workers";
import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { renderConsentPage, renderLoginPage } from "./auth-pages.ts";
import { createAuth, ensurePersonalOrganization } from "./auth.ts";
import { forTenant } from "./db.ts";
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
  getCompanySettingsInputSchema,
  getCompanySettingsOutputSchema,
  getSalesSummaryInputSchema,
  getSalesSummaryOutputSchema,
  inviteMemberInputSchema,
  inviteMemberOutputSchema,
  listMyCompaniesInputSchema,
  listMyCompaniesOutputSchema,
  listOrdersInputSchema,
  listOrdersOutputSchema,
  removeMemberInputSchema,
  removeMemberOutputSchema,
  updateCompanySettingsInputSchema,
  updateCompanySettingsOutputSchema,
} from "./schemas.ts";
import {
  getTenant,
  resolveTenantContext,
  runWithTenant,
  tenantKey,
} from "./tenant.ts";

// Create the stateless handler once at module scope.
const mcpHandler = createMcpHandler(createServer);

function isAdmin(role: string): boolean {
  return role === "admin" || role === "owner";
}

// Fresh McpServer per authenticated request.
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-07",
    version: "1.0.0",
  });

  // ---------------------------------------------------------------------------
  // Multi-tenant company & membership tools (no tool accepts org_id / user_id)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description:
        "List every company (tenant) your signed-in account belongs to and show which company this token currently speaks for. To switch companies, reconnect the connector and choose the other company.",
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
        "Each OAuth token speaks for one company only. To work in another company, reconnect this connector and pick that company during sign-in.";

      return {
        content: [
          {
            type: "text",
            text: [
              `Active company: ${ctx.orgName} (role: ${ctx.role})`,
              `Companies (${companies.length}):`,
              ...companies.map(
                (c) => `- ${c.name} (${c.role})${c.isActive ? " [active]" : ""}`,
              ),
              switchNote,
            ].join("\n"),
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
    "get_company_settings",
    {
      title: "Get company settings",
      description:
        "Read your active company's settings (currency, fiscal year start, large-order sales threshold). Cached in Workers KV under a tenant-scoped key.",
      inputSchema: getCompanySettingsInputSchema,
      outputSchema: getCompanySettingsOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const ctx = getTenant();
      const cacheKey = tenantKey(ctx, "settings");
      const cached = await env.SETTINGS_CACHE.get(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as {
          currency: "PKR" | "USD" | "EUR" | "GBP" | "AED";
          fiscalYearStart: string;
          salesThreshold: string;
        };
        return {
          content: [
            {
              type: "text",
              text: `Settings for "${ctx.orgName}" (from cache): currency=${parsed.currency}, fiscalYearStart=${parsed.fiscalYearStart}, salesThreshold=${parsed.salesThreshold}.`,
            },
          ],
          structuredContent: {
            companyName: ctx.orgName,
            ...parsed,
            source: "cache" as const,
          },
        };
      }

      const dbRow = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          currency: "PKR" | "USD" | "EUR" | "GBP" | "AED";
          fiscal_year_start: string;
          sales_threshold: string;
        }>(
          `SELECT currency, fiscal_year_start, sales_threshold::text
           FROM company_settings
           WHERE org_id = $1`,
          [ctx.orgId],
        );
        return res.rows[0] ?? null;
      });

      const value = dbRow
        ? {
            currency: dbRow.currency,
            fiscalYearStart: dbRow.fiscal_year_start,
            salesThreshold: dbRow.sales_threshold,
          }
        : {
            currency: "PKR" as const,
            fiscalYearStart: "07-01",
            salesThreshold: "50000.00",
          };
      const source = dbRow ? ("database" as const) : ("default" as const);

      await env.SETTINGS_CACHE.put(cacheKey, JSON.stringify(value), {
        expirationTtl: 300,
      });

      return {
        content: [
          {
            type: "text",
            text: `Settings for "${ctx.orgName}" (${source}): currency=${value.currency}, fiscalYearStart=${value.fiscalYearStart}, salesThreshold=${value.salesThreshold}.`,
          },
        ],
        structuredContent: {
          companyName: ctx.orgName,
          ...value,
          source,
        },
      };
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      title: "Update company settings (admin only)",
      description:
        "Update your active company's currency, fiscal year start, or sales threshold. Admin role is required; regular members receive a 403 error. Clears the tenant KV cache.",
      inputSchema: updateCompanySettingsInputSchema,
      outputSchema: updateCompanySettingsOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ currency, fiscalYearStart, salesThreshold }) => {
      const ctx = getTenant();
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): Only company admins can update settings. Your current role in "${ctx.orgName}" is "${ctx.role}".`,
            },
          ],
        };
      }

      const saved = await forTenant(env, ctx, async (client) => {
        const res = await client.query<{
          currency: "PKR" | "USD" | "EUR" | "GBP" | "AED";
          fiscal_year_start: string;
          sales_threshold: string;
        }>(
          `INSERT INTO company_settings (org_id, currency, fiscal_year_start, sales_threshold, updated_at)
           VALUES (
             $1,
             COALESCE($2, 'PKR'),
             COALESCE($3, '07-01'),
             COALESCE($4::numeric(12, 2), 50000.00),
             now()
           )
           ON CONFLICT (org_id) DO UPDATE SET
             currency = COALESCE($2, company_settings.currency),
             fiscal_year_start = COALESCE($3, company_settings.fiscal_year_start),
             sales_threshold = COALESCE($4::numeric(12, 2), company_settings.sales_threshold),
             updated_at = now()
           RETURNING currency, fiscal_year_start, sales_threshold::text`,
          [ctx.orgId, currency ?? null, fiscalYearStart ?? null, salesThreshold ?? null],
        );
        return res.rows[0];
      });

      await env.SETTINGS_CACHE.delete(tenantKey(ctx, "settings"));

      return {
        content: [
          {
            type: "text",
            text: `Updated settings for "${ctx.orgName}": currency=${saved.currency}, fiscalYearStart=${saved.fiscal_year_start}, salesThreshold=${saved.sales_threshold}. Cache cleared.`,
          },
        ],
        structuredContent: {
          companyName: ctx.orgName,
          currency: saved.currency,
          fiscalYearStart: saved.fiscal_year_start,
          salesThreshold: saved.sales_threshold,
          cacheInvalidated: true,
        },
      };
    },
  );

  server.registerTool(
    "invite_member",
    {
      title: "Invite a company member (admin only)",
      description:
        "Create an invitation for an email address to join your active company as 'member' or 'admin'. Admin role is required. No email is sent; the invitee accepts once signed in with a verified matching email.",
      inputSchema: inviteMemberInputSchema,
      outputSchema: inviteMemberOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ email, role }) => {
      const ctx = getTenant();
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): Only company admins can invite members. Your current role in "${ctx.orgName}" is "${ctx.role}".`,
            },
          ],
        };
      }

      const invitationId = crypto.randomUUID();
      const expiresAt = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const assignedRole = role ?? "member";

      await env.DB.prepare(
        `INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, inviterId, createdAt)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
      )
        .bind(
          invitationId,
          ctx.orgId,
          email.toLowerCase(),
          assignedRole,
          expiresAt,
          ctx.userId,
          new Date().toISOString(),
        )
        .run();

      const note =
        "No email was sent. The invitee must sign in with a verified matching email to accept this invitation.";

      return {
        content: [
          {
            type: "text",
            text: `Invited ${email} to "${ctx.orgName}" as ${assignedRole} (invitation ID: ${invitationId}). ${note}`,
          },
        ],
        structuredContent: {
          invitationId,
          email: email.toLowerCase(),
          role: assignedRole,
          status: "pending",
          note,
        },
      };
    },
  );

  server.registerTool(
    "remove_member",
    {
      title: "Remove a company member (admin only)",
      description:
        "Remove a member by email from your active company. Admin role is required. Because membership is checked in D1 on every request, the removed member loses access on their very next call.",
      inputSchema: removeMemberInputSchema,
      outputSchema: removeMemberOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ email }) => {
      const ctx = getTenant();
      if (!isAdmin(ctx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): Only company admins can remove members. Your current role in "${ctx.orgName}" is "${ctx.role}".`,
            },
          ],
        };
      }

      const normalized = email.toLowerCase();
      const target = await env.DB.prepare(
        `SELECT m.id as memberId, m.userId as userId, m.role as role
         FROM member m
         JOIN user u ON u.id = m.userId
         WHERE m.organizationId = ? AND lower(u.email) = ?
         LIMIT 1`,
      )
        .bind(ctx.orgId, normalized)
        .first<{ memberId: string; userId: string; role: string }>();

      if (!target) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `No member with email "${normalized}" was found in "${ctx.orgName}".`,
            },
          ],
        };
      }

      if (target.userId === ctx.userId) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "You cannot remove your own membership from the active company.",
            },
          ],
        };
      }

      await env.DB.prepare(
        `DELETE FROM member WHERE id = ? AND organizationId = ?`,
      )
        .bind(target.memberId, ctx.orgId)
        .run();

      const note =
        "Access revoked immediately; the removed user's next /mcp call will be rejected.";
      return {
        content: [
          {
            type: "text",
            text: `Removed ${normalized} from "${ctx.orgName}". ${note}`,
          },
        ],
        structuredContent: {
          removed: true,
          email: normalized,
          note,
        },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Tenant-routed sales tools (no tool knows whether its tenant is shared or dedicated)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "List your company's sales orders as compact summaries with optional filters (startDate, endDate, customerId, productId) and cursor pagination.",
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
      const ctx = getTenant();
      const pageLimit = limit ?? 10;
      const offset = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;

      const result = await forTenant(env, ctx, async (client) => {
        const params: unknown[] = [ctx.orgId];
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
      return {
        content: [
          {
            type: "text",
            text:
              result.orders.length === 0
                ? "No orders matched your filters."
                : [
                    `Showing ${result.returned} order(s):`,
                    ...lines,
                    result.nextCursor
                      ? `More orders available. Pass cursor "${result.nextCursor}" for the next page.`
                      : "End of results.",
                  ].join("\n"),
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
        "Summarize your company's sales revenue and order counts grouped by 'month', 'product', or 'customer'.",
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
    "create_order",
    {
      title: "Create a sales order",
      description:
        "Create a new sales order and all its order_items atomically inside one tenant-scoped transaction.",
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
      const ctx = getTenant();
      const effectiveDate = orderDate ?? new Date().toISOString().slice(0, 10);

      const qtyByProduct = new Map<string, number>();
      for (const item of items) {
        qtyByProduct.set(
          item.productId,
          (qtyByProduct.get(item.productId) ?? 0) + item.quantity,
        );
      }

      try {
        const created = await forTenant(env, ctx, async (client) => {
          const custRes = await client.query<{
            customer_id: string;
            name: string;
          }>(
            `SELECT customer_id, name FROM customers
             WHERE org_id = $1 AND customer_id = $2`,
            [ctx.orgId, customerId],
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
            [ctx.orgId, productIds],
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
            [ctx.orgId, orderId, customerId, effectiveDate],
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
              [ctx.orgId, orderId, pid, product.catalog_price, quantity],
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
              text: `Created order ${created.order.orderId} for ${created.order.customerName} on ${created.order.orderDate} (total ${created.order.orderTotal}).`,
            },
          ],
          structuredContent: created.order,
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Could not create the order due to a validation or database constraint error.",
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
        "Inspect the normalized 3NF sales database tables, primary keys, and composite org_id foreign keys.",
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
      const ctx = getTenant();
      const targetSchemas = includeStaging
        ? ["public", "staging"]
        : ["public"];

      const tables = await forTenant(env, ctx, async (client) => {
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
             AND table_name IN ('categories','customers','products','orders','order_items','tenants','company_settings','flat_sales')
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
        "Run one of ten fixed, parameterized, read-only SQL queries against your company's normalized 3NF sales tables.",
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
      const ctx = getTenant();
      const spec = BUSINESS_QUERY_MAP[question];
      const rows = await forTenant(env, ctx, async (client) => {
        const res = spec.usesLimit
          ? await client.query(spec.sql, [ctx.orgId, limit ?? 10])
          : await client.query(spec.sql, [ctx.orgId]);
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
        "Run the same sales question against both staging.flat_sales and the normalized 3NF tables, explaining anomalies removed.",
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
      const ctx = getTenant();
      const flatSpec = FLAT_COMPARISON_QUERIES[question];
      const normSpec = BUSINESS_QUERY_MAP[question];

      const { flatRows, normalizedRows } = await forTenant(
        env,
        ctx,
        async (client) => {
          const flatRes = await client.query(flatSpec.sql, [ctx.orgId]);
          const normRes = normSpec.usesLimit
            ? await client.query(normSpec.sql, [ctx.orgId, 20])
            : await client.query(normSpec.sql, [ctx.orgId]);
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
          { error: "invalid_token", error_description: "Token missing sub claim." },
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

      // If the token did not name a company (brand new user), create a personal org.
      if (!tenant && !tokenOrgId) {
        await ensurePersonalOrganization(workerEnv.DB, {
          id: userId,
          email: email || userId,
        });
        tenant = await resolveTenantContext(workerEnv.DB, { userId, email });
      }

      // Removed member or token pointing at an unauthorized company -> 403 immediately.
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

      return runWithTenant(tenant, () => mcpHandler(req, workerEnv, ctx));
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
