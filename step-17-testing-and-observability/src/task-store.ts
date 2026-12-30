import type {
  CreateTaskParams,
  DetailedTask,
  InputResponses,
  Task,
  TaskAccess,
  TaskStore,
} from "@modelcontextprotocol/server/ext/tasks";
import { forTenant } from "./db.ts";
import {
  TASK_INPUT_EVENT_TYPE,
  type SalesReportParams,
} from "./sales-report-workflow.ts";
import { getTenant, resolveTenantContext, type TenantContext } from "./tenant.ts";

export function parsePrincipal(principal: string | undefined): { orgId: string; userId: string } | null {
  if (!principal) return null;
  const idx = principal.indexOf(":");
  if (idx <= 0 || idx === principal.length - 1) return null;
  return {
    orgId: principal.slice(0, idx),
    userId: principal.slice(idx + 1),
  };
}

export function mapWorkflowStatusToTaskStatus(
  dbStatus: string,
): "working" | "input_required" | "completed" | "failed" | "cancelled" {
  switch (dbStatus) {
    case "input_required":
      return "input_required";
    case "waiting_approval":
    case "published":
      return "completed";
    case "refused":
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    default:
      return "working";
  }
}

export function buildLargeReportInputRequests(months: number, year: number) {
  return {
    confirmLargeReport: {
      method: "elicitation/create",
      params: {
        message: `This report covers ${months} months (starting ${year}), which exceeds 12 months. Confirm to proceed.`,
        requestedSchema: {
          type: "object",
          properties: {
            confirmed: {
              type: "boolean",
              title: "Confirm large report",
              default: true,
            },
          },
          required: ["confirmed"],
        },
      },
    },
  };
}

export class WorkflowTaskStore implements TaskStore {
  constructor(private readonly env: Env) {}

  async create(params: CreateTaskParams): Promise<Task> {
    const ctx = getTenant();
    const year = typeof params.context?.year === "number" ? params.context.year : 2026;
    const months = typeof params.context?.months === "number" ? params.context.months : 12;

    const wfParams: SalesReportParams = {
      tenant: {
        orgId: ctx.orgId,
        userId: ctx.userId,
        requestId: crypto.randomUUID(),
      },
      year,
      months,
    };

    const instance = await this.env.GENERATE_SALES_REPORT.create({ params: wfParams });
    const nowIso = new Date().toISOString();

    await forTenant(this.env, ctx, async (client) => {
      await client.query(
        `INSERT INTO sales_reports (org_id, run_id, user_id, year, months, status, current_step, ttl_ms, poll_interval_ms)
         VALUES ($1, $2, $3, $4, $5, 'running', 'queued', $6, $7)
         ON CONFLICT (org_id, run_id) DO NOTHING`,
        [
          ctx.orgId,
          instance.id,
          ctx.userId,
          year,
          months,
          params.ttlMs,
          params.pollIntervalMs ?? 3000,
        ],
      );
    });

    return {
      taskId: instance.id,
      status: "working",
      statusMessage: `Started ${months}-month sales report for ${year}.`,
      createdAt: nowIso,
      lastUpdatedAt: nowIso,
      ttlMs: params.ttlMs,
      pollIntervalMs: params.pollIntervalMs ?? 3000,
    };
  }

  private resolveAccessTenant(access?: TaskAccess): TenantContext | null {
    const parsed = parsePrincipal(access?.principal);
    if (parsed) {
      return {
        orgId: parsed.orgId,
        orgName: "TaskCaller",
        userId: parsed.userId,
        email: "",
        role: "member",
        tier: "shared",
        dbBinding: "NEON_URL",
      };
    }
    try {
      return getTenant();
    } catch {
      return null;
    }
  }

  async get(taskId: string, access?: TaskAccess): Promise<DetailedTask | undefined> {
    const ctx = this.resolveAccessTenant(access);
    if (!ctx) return undefined;

    const row = await forTenant(this.env, ctx, async (client) => {
      const res = await client.query<{
        run_id: string;
        user_id: string;
        year: number;
        months: number;
        status: string;
        current_step: string;
        refused_reason: string | null;
        summary_json: unknown | null;
        ttl_ms: string | null;
        poll_interval_ms: number | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT run_id, user_id, year, months, status, current_step, refused_reason, summary_json,
                ttl_ms, poll_interval_ms, created_at, updated_at
         FROM sales_reports
         WHERE org_id = $1 AND run_id = $2`,
        [ctx.orgId, taskId],
      );
      return res.rows[0] ?? null;
    });

    if (!row) return undefined;

    const status = mapWorkflowStatusToTaskStatus(row.status);
    const base = {
      taskId: row.run_id,
      createdAt: new Date(row.created_at).toISOString(),
      lastUpdatedAt: new Date(row.updated_at).toISOString(),
      ttlMs: row.ttl_ms !== null ? Number(row.ttl_ms) : null,
      pollIntervalMs: row.poll_interval_ms ?? 3000,
    };

    if (status === "input_required") {
      return {
        ...base,
        status: "input_required",
        statusMessage: `Confirm ${row.months}-month report (${row.year}) before running.`,
        inputRequests: buildLargeReportInputRequests(row.months, row.year),
      };
    }

    if (status === "completed") {
      const summary = row.summary_json;
      return {
        ...base,
        status: "completed",
        statusMessage: `Report for ${row.year} (${row.status}).`,
        result: {
          content: [
            {
              type: "text",
              text: `Sales report ${row.run_id} (${row.year}) status=${row.status}: ${JSON.stringify(summary)}`,
            },
          ],
          structuredContent: {
            taskId: row.run_id,
            runId: row.run_id,
            year: row.year,
            status: row.status,
            currentStep: row.current_step,
            summary,
          },
        },
      };
    }

    if (status === "failed") {
      const message = row.refused_reason ?? "Sales report failed or was refused.";
      return {
        ...base,
        status: "failed",
        statusMessage: message,
        error: {
          code: -32000,
          message,
        },
      };
    }

    if (status === "cancelled") {
      return {
        ...base,
        status: "cancelled",
        statusMessage: row.refused_reason ?? "Sales report task was cancelled.",
      };
    }

    return {
      ...base,
      status: "working",
      statusMessage: `Running step: ${row.current_step}`,
    };
  }

  async update(
    taskId: string,
    inputResponses: InputResponses,
    access?: TaskAccess,
  ): Promise<boolean> {
    const ctx = this.resolveAccessTenant(access);
    if (!ctx) return false;

    const row = await forTenant(this.env, ctx, async (client) => {
      const res = await client.query<{ user_id: string; status: string }>(
        `SELECT user_id, status FROM sales_reports WHERE org_id = $1 AND run_id = $2`,
        [ctx.orgId, taskId],
      );
      return res.rows[0] ?? null;
    });

    if (!row || row.status !== "input_required") return false;
    // Must be answered by the same user in the same company who started it.
    if (row.user_id !== ctx.userId) return false;

    const activeMember = await resolveTenantContext(this.env.DB, {
      userId: ctx.userId,
      email: "",
      tokenOrgId: ctx.orgId,
    });
    if (!activeMember) {
      await this.cancel(taskId, access);
      return false;
    }

    const answer = inputResponses.confirmLargeReport as { confirmed?: boolean } | undefined;
    const confirmed = answer?.confirmed === true;

    const instance = await this.env.GENERATE_SALES_REPORT.get(taskId);
    await instance.sendEvent({
      type: TASK_INPUT_EVENT_TYPE,
      payload: { confirmed, userId: ctx.userId },
    });
    return true;
  }

  async cancel(taskId: string, access?: TaskAccess): Promise<boolean> {
    const ctx = this.resolveAccessTenant(access);
    if (!ctx) return false;

    const exists = await forTenant(this.env, ctx, async (client) => {
      const res = await client.query<{ run_id: string }>(
        `SELECT run_id FROM sales_reports WHERE org_id = $1 AND run_id = $2`,
        [ctx.orgId, taskId],
      );
      return res.rows.length > 0;
    });

    if (!exists) return false;

    try {
      const instance = await this.env.GENERATE_SALES_REPORT.get(taskId);
      await instance.terminate();
    } catch {
      // Instance may already be in a terminal state.
    }

    await forTenant(this.env, ctx, async (client) => {
      await client.query(
        `UPDATE sales_reports
         SET status = 'cancelled',
             current_step = 'cancelled',
             refused_reason = COALESCE(refused_reason, 'Cancelled via tasks/cancel.'),
             updated_at = now()
         WHERE org_id = $1 AND run_id = $2
           AND status NOT IN ('published', 'cancelled')`,
        [ctx.orgId, taskId],
      );
    });

    return true;
  }
}
