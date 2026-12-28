import { writeFileSync } from "node:fs";
import { betterAuth } from "better-auth";
import { getAuthTables } from "better-auth/db";
import { jwt, organization } from "better-auth/plugins";
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";

const auth = betterAuth({
  baseURL: "https://learn-mcp-step-04.shakirhussain.workers.dev",
  secret: "schema-generation-only-not-a-real-secret-value",
  plugins: [
    organization(),
    jwt(),
    mcp({
      resource: "https://learn-mcp-step-04.shakirhussain.workers.dev/mcp",
      loginPage: "/login",
      consentPage: "/consent",
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
    }),
    cimd({
      fetchClientMetadataResource: async () => new Response("", { status: 404 }),
      metadataProfile: "mcp-2026-07-28",
    }),
  ],
});

const tables = getAuthTables(auth.options);
const parts = [
  "-- Better Auth 1.7.32 schema for Cloudflare D1 (SQLite)",
  "-- Generated from better-auth/db getAuthTables()",
  "",
];

for (const [name, def] of Object.entries(tables)) {
  const tableName = def.modelName || name;
  const cols = ['  "id" TEXT PRIMARY KEY NOT NULL'];
  for (const [fieldKey, field] of Object.entries(def.fields)) {
    const colName = field.fieldName || fieldKey;
    if (colName === "id") continue;
    const sqlType =
      field.type === "number" || field.type === "boolean" ? "INTEGER" : "TEXT";
    const nn = field.required ? " NOT NULL" : "";
    const uq = field.unique ? " UNIQUE" : "";
    cols.push(`  "${colName}" ${sqlType}${nn}${uq}`);
  }
  parts.push(`CREATE TABLE IF NOT EXISTS "${tableName}" (`);
  parts.push(cols.join(",\n"));
  parts.push(");\n");
}

writeFileSync("migrations/0001_better_auth.sql", parts.join("\n"), "utf8");
console.log(`Wrote ${Object.keys(tables).length} tables to migrations/0001_better_auth.sql`);
