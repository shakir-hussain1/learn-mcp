// Embeds and loads policy documents and product descriptions into Neon Postgres
// under FORCE ROW LEVEL SECURITY.
// Uses Workers AI REST API if WORKERS_AI_API_TOKEN + CF_ACCOUNT_ID are set,
// otherwise falls back to deterministic 1,024-dim vectors for offline setup.
//
// Usage: npm run embed -- [target-org-id]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import {
  EMBED_DIMENSIONS,
  EMBED_MODEL,
  deterministicEmbed,
  formatPgVector,
} from "../src/embed.ts";
import { DEMO_ORG_POLICIES } from "../src/policies.ts";

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvFile(".dev.vars");

const targetOrgId = process.argv[2]?.trim() || "demo-org";
const connectionString = process.env.NEON_OWNER_URL || process.env.NEON_URL;
if (!connectionString) {
  console.error("Missing NEON_OWNER_URL (or NEON_URL) in .dev.vars or environment.");
  process.exit(1);
}

const aiToken = process.env.WORKERS_AI_API_TOKEN;
const accountId = process.env.CF_ACCOUNT_ID;

async function embedBatch(texts) {
  if (aiToken && accountId) {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${EMBED_MODEL}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${aiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: texts }),
      },
    );
    if (!res.ok) {
      throw new Error(`Workers AI API error: HTTP ${res.status}`);
    }
    const json = await res.json();
    const vectors = json?.result?.data;
    if (!Array.isArray(vectors) || vectors.length !== texts.length) {
      throw new Error("Unexpected Workers AI response shape.");
    }
    for (const v of vectors) {
      if (!Array.isArray(v) || v.length !== EMBED_DIMENSIONS) {
        throw new Error(`Expected ${EMBED_DIMENSIONS} dims, got ${v?.length}`);
      }
    }
    return vectors;
  }
  if (process.env.EMBED_MODE === "test") {
    console.log("EMBED_MODE=test; using deterministic 1,024-dim embedder.");
    return texts.map((t) => deterministicEmbed(t));
  }
  const cfBin = resolve("node_modules/cf/bin/cf");
  if (existsSync(cfBin)) {
    const raw = execFileSync(
      process.execPath,
      [cfBin, "ai", "run", EMBED_MODEL, "--body", JSON.stringify({ text: texts })],
      { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
    );
    const json = JSON.parse(raw);
    const vectors = json?.result?.data ?? json?.data;
    if (!Array.isArray(vectors) || vectors.length !== texts.length) {
      throw new Error(`Unexpected cf ai run response shape: ${raw.slice(0, 300)}`);
    }
    for (const v of vectors) {
      if (!Array.isArray(v) || v.length !== EMBED_DIMENSIONS) {
        throw new Error(`Expected ${EMBED_DIMENSIONS} dims, got ${v?.length}`);
      }
    }
    return vectors;
  }
  throw new Error(
    "Set WORKERS_AI_API_TOKEN + CF_ACCOUNT_ID, install cf CLI, or set EMBED_MODE=test.",
  );
}

const client = new pg.Client({ connectionString });
client.on("error", (err) => console.error("Postgres error:", err.message));
await client.connect();

try {
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [targetOrgId]);

  for (const doc of DEMO_ORG_POLICIES) {
    await client.query(
      `INSERT INTO policy_documents (org_id, document_id, title, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (org_id, document_id) DO UPDATE SET title = $3, updated_at = now()`,
      [targetOrgId, doc.documentId, doc.title],
    );
    await client.query(
      `DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2`,
      [targetOrgId, doc.documentId],
    );

    const vectors = await embedBatch(doc.rules);
    for (let i = 0; i < doc.rules.length; i++) {
      await client.query(
        `INSERT INTO policy_passages (org_id, document_id, line, content, embedding)
         VALUES ($1, $2, $3, $4, $5::vector)`,
        [targetOrgId, doc.documentId, i + 1, doc.rules[i], formatPgVector(vectors[i])],
      );
    }
    console.log(`Loaded ${doc.rules.length} passages for ${doc.documentId} into org="${targetOrgId}"`);
  }

  // Populate sample plain-sentence descriptions when newly seeded products lack them.
  await client.query(
    `UPDATE products SET description = CASE product_id
       WHEN 'PROD-01' THEN 'Refined vegetable cooking oil in a 5-liter jerrycan for everyday restaurant and household frying and food preparation.'
       WHEN 'PROD-02' THEN 'Aged long-grain aromatic basmati rice in a 10kg sack suited for catering, biryani, and bulk retail shelves.'
       WHEN 'PROD-03' THEN 'Concentrated lemon dishwashing liquid in a 1-liter bottle designed to cut grease on commercial kitchenware.'
       WHEN 'PROD-04' THEN 'Loose-leaf green tea in a 500g sealed pouch for cafes, offices, and specialty grocery buyers.'
       WHEN 'PROD-05' THEN 'Fine milled whole wheat flour in a 20kg bag for bakeries, flatbreads, and wholesale grocery stores.'
       WHEN 'PROD-06' THEN 'Heavy-duty enzymatic laundry detergent powder in a 2kg bag for commercial washrooms and retail packs.'
       WHEN 'PROD-07' THEN 'Strong Kenyan-blend black tea in a 1kg pack for hotels, tea stalls, and high-volume office pantries.'
       ELSE description
     END
     WHERE org_id = $1 AND description IS NULL`,
    [targetOrgId],
  );

  // Embed product descriptions for semantic product search.
  const prodRes = await client.query(
    `SELECT product_id, description FROM products WHERE org_id = $1 AND description IS NOT NULL`,
    [targetOrgId],
  );
  if (prodRes.rows.length > 0) {
    const prodVecs = await embedBatch(prodRes.rows.map((r) => r.description));
    for (let i = 0; i < prodRes.rows.length; i++) {
      await client.query(
        `UPDATE products SET description_embedding = $3::vector
         WHERE org_id = $1 AND product_id = $2`,
        [targetOrgId, prodRes.rows[i].product_id, formatPgVector(prodVecs[i])],
      );
    }
    console.log(`Embedded ${prodRes.rows.length} product descriptions for org="${targetOrgId}".`);
  }

  await client.query("COMMIT");
  console.log("Embedding load complete.");
} catch (err) {
  await client.query("ROLLBACK");
  throw err;
} finally {
  await client.end();
}
