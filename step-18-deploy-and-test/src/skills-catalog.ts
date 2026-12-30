import { SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { forTenant } from "./db.ts";
import {
  createTenantSkillSource,
  DEFAULT_PLAYBOOK_SETTINGS,
  type PlaybookSettings,
} from "./skills-source.ts";
import { getTenant } from "./tenant.ts";

export async function loadPlaybookSettings(env: Env): Promise<PlaybookSettings> {
  const ctx = getTenant();
  return forTenant(env, ctx, async (client) => {
    const res = await client.query<{
      sales_targets: string;
      product_terms: string;
      sign_off_steps: string;
    }>(
      `SELECT sales_targets, product_terms, sign_off_steps
       FROM company_settings
       WHERE org_id = $1`,
      [ctx.orgId],
    );
    const row = res.rows[0];
    if (!row) return DEFAULT_PLAYBOOK_SETTINGS;
    return {
      salesTargets: row.sales_targets,
      productTerms: row.product_terms,
      signOffSteps: row.sign_off_steps,
    };
  });
}

export function createSkillsExtension(env: Env): SkillsExtension {
  const source = createTenantSkillSource(async () => {
    const ctx = getTenant();
    const settings = await loadPlaybookSettings(env);
    return { orgId: ctx.orgId, orgName: ctx.orgName, settings };
  });

  // Per-caller skill lists and contents MUST use private cache scope.
  return new SkillsExtension({
    source,
    cacheHint: { cacheScope: "private", ttlMs: 0 },
  });
}
