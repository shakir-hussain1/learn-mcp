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
import { withPgClient } from "./db.ts";
import { BUSINESS_QUERY_MAP, FLAT_COMPARISON_QUERIES } from "./queries.ts";
import {
  answerBusinessQuestionInputSchema,
  answerBusinessQuestionOutputSchema,
  compareDesignsInputSchema,
  compareDesignsOutputSchema,
  describeSchemaInputSchema,
  describeSchemaOutputSchema,
} from "./schemas.ts";

// Create the stateless handler once at module scope.
const mcpHandler = createMcpHandler(createServer);

// Fresh McpServer per authenticated request.
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-05",
    version: "1.0.0",
  });

  server.registerTool(
    "describe_schema",
    {
      title: "Describe sales database schema",
      description:
        "Inspect the normalized 3NF sales database tables (categories, customers, products, orders, order_items), columns, primary keys, and composite org_id foreign keys. Optionally include staging.flat_sales for comparison.",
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
      const targetSchemas = includeStaging
        ? ["public", "staging"]
        : ["public"];

      const tables = await withPgClient(env.NEON_URL, async (client) => {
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

      const summary = tables
        .map(
          (t) =>
            `- ${t.schema}.${t.table} (PK: ${t.primaryKey.join(", ") || "none"}; ${t.columns.length} columns)`,
        )
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `Schema summary (${tables.length} tables):\n${summary}`,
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
        "Run one of ten fixed, parameterized, read-only SQL queries against your company's normalized 3NF sales tables in Neon Postgres. Never accepts arbitrary SQL.",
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

      const rows = await withPgClient(env.NEON_URL, async (client) => {
        const res = spec.usesLimit
          ? await client.query(spec.sql, [caller.orgId, safeLimit])
          : await client.query(spec.sql, [caller.orgId]);
        return res.rows as Array<Record<string, unknown>>;
      });

      const text =
        rows.length === 0
          ? `${spec.description}\nNo rows returned for company "${caller.orgName}".`
          : `${spec.description}\nReturned ${rows.length} row(s):\n${JSON.stringify(rows, null, 2)}`;

      return {
        content: [{ type: "text", text }],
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
        "Run the same sales question against both the flat spreadsheet (staging.flat_sales) and the normalized 3NF tables, and explain the update or 1NF anomalies that normalization removes.",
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

      const { flatRows, normalizedRows } = await withPgClient(
        env.NEON_URL,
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

      const text = [
        `Comparison for "${question}":`,
        `Flat staging.flat_sales rows: ${flatRows.length}`,
        `Normalized 3NF rows: ${normalizedRows.length}`,
        `Why they differ: ${flatSpec.explanation}`,
      ].join("\n");

      return {
        content: [{ type: "text", text }],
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
