import { SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { forTenant, type TenantDbEnv } from "./db.ts";
import {
  createTenantSkillSource,
  DEFAULT_PLAYBOOK_SETTINGS,
  type ReorderPlaybookSettings,
} from "./skills-source.ts";
import { getTenant } from "./tenant.ts";

export function createSkillsExtension(env: TenantDbEnv): SkillsExtension {
  const source = createTenantSkillSource(async () => {
    const ctx = getTenant();
    const settings = await forTenant(env, ctx, async (client) => {
      const res = await client.query<{
        reorder_rules: string;
        approver_rules: string;
        safety_stock_days: number;
      }>(
        `SELECT reorder_rules, approver_rules, safety_stock_days
         FROM company_playbook WHERE org_id = $1`,
        [ctx.orgId],
      );
      const row = res.rows[0];
      if (!row) return DEFAULT_PLAYBOOK_SETTINGS;
      return {
        reorderRules: row.reorder_rules,
        approverRules: row.approver_rules,
        safetyStockDays: row.safety_stock_days,
      } satisfies ReorderPlaybookSettings;
    });
    return { orgId: ctx.orgId, orgName: ctx.orgName, settings };
  });

  return new SkillsExtension({
    source,
  });
}
