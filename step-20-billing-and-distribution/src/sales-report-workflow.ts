import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { forTenant } from "./db.ts";
import { resolveTenantContext, type TenantContext, type TenantEnvelope } from "./tenant.ts";

export interface SalesReportParams {
  tenant: TenantEnvelope;
  year: number;
  months?: number;
}

export interface TaskInputConfirmEvent {
  confirmed: boolean;
  userId: string;
}

export interface ReportApprovalEvent {
  approvedByUserId: string;
  approved: boolean;
  note?: string;
}

export interface OrderSummaryRow {
  order_id: string;
  order_date: string;
  customer_id: string;
  customer_name: string;
  product_id: string;
  product_name: string;
  line_total: number;
}

export interface SalesReportSummary {
  year: number;
  totalOrders: number;
  totalRevenue: number;
  byMonth: Array<{ month: string; revenue: number }>;
  byProduct: Array<{ product: string; revenue: number }>;
  byCustomer: Array<{ customer: string; revenue: number }>;
}

export const APPROVAL_EVENT_TYPE = "report-approval";
export const TASK_INPUT_EVENT_TYPE = "task-input-confirm";
export const REPORT_PAGE_SIZE = 100;

export function aggregateSalesReport(year: number, rows: OrderSummaryRow[]): SalesReportSummary {
  const orderIds = new Set<string>();
  const monthMap = new Map<string, number>();
  const productMap = new Map<string, number>();
  const customerMap = new Map<string, number>();
  let totalRevenue = 0;

  for (const r of rows) {
    orderIds.add(r.order_id);
    const amount = Number(r.line_total) || 0;
    totalRevenue += amount;

    const month = r.order_date.slice(0, 7);
    monthMap.set(month, (monthMap.get(month) ?? 0) + amount);
    productMap.set(r.product_name, (productMap.get(r.product_name) ?? 0) + amount);
    customerMap.set(r.customer_name, (customerMap.get(r.customer_name) ?? 0) + amount);
  }

  return {
    year,
    totalOrders: orderIds.size,
    totalRevenue: Number(totalRevenue.toFixed(2)),
    byMonth: [...monthMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, revenue]) => ({ month, revenue: Number(revenue.toFixed(2)) })),
    byProduct: [...productMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([product, revenue]) => ({ product, revenue: Number(revenue.toFixed(2)) })),
    byCustomer: [...customerMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([customer, revenue]) => ({ customer, revenue: Number(revenue.toFixed(2)) })),
  };
}

export class GenerateSalesReportWorkflow extends WorkflowEntrypoint<Env, SalesReportParams> {
  override async run(event: WorkflowEvent<SalesReportParams>, step: WorkflowStep) {
    const { tenant, year } = event.payload;
    const months = event.payload.months ?? 12;
    const runId = event.instanceId;

    const tenantCtx: TenantContext = {
      orgId: tenant.orgId,
      orgName: "Workflow",
      userId: tenant.userId,
      email: "",
      role: "member",
      tier: "shared",
      dbBinding: "NEON_URL",
    };

    // Step 1: Idempotent initialization of the sales_reports row.
    await step.do("init-report-record", async () => {
      await forTenant(this.env, tenantCtx, async (client) => {
        await client.query(
          `INSERT INTO sales_reports (org_id, run_id, user_id, year, months, status, current_step)
           VALUES ($1, $2, $3, $4, $5, 'running', 'reading_orders')
           ON CONFLICT (org_id, run_id) DO NOTHING`,
          [tenant.orgId, runId, tenant.userId, year, months],
        );
      });
    });

    // Step 1b: For large (>12 month) reports, move task to input_required and wait for tasks/update.
    if (months > 12) {
      await step.do("mark-input-required", async () => {
        await forTenant(this.env, tenantCtx, async (client) => {
          await client.query(
            `UPDATE sales_reports
             SET status = 'input_required',
                 current_step = 'awaiting_large_report_confirmation',
                 updated_at = now()
             WHERE org_id = $1 AND run_id = $2`,
            [tenant.orgId, runId],
          );
        });
      });

      let confirmEvt: TaskInputConfirmEvent | null = null;
      try {
        const evt = await step.waitForEvent<TaskInputConfirmEvent>("wait-for-large-report-confirm", {
          type: TASK_INPUT_EVENT_TYPE,
          timeout: "24 hours",
        });
        confirmEvt = evt.payload;
      } catch {
        await step.do("cancel-large-report-timeout", async () => {
          await forTenant(this.env, tenantCtx, async (client) => {
            await client.query(
              `UPDATE sales_reports
               SET status = 'cancelled',
                   current_step = 'confirmation_timed_out',
                   refused_reason = 'Large report confirmation was not received within 24 hours.',
                   updated_at = now()
               WHERE org_id = $1 AND run_id = $2`,
              [tenant.orgId, runId],
            );
          });
        });
        return { status: "cancelled", reason: "confirmation_timed_out" };
      }

      const memberStillActive = await step.do("recheck-starter-membership", async () => {
        const memberCtx = await resolveTenantContext(this.env.DB, {
          userId: tenant.userId,
          email: "",
          tokenOrgId: tenant.orgId,
        });
        return memberCtx !== null;
      });

      if (!memberStillActive || !confirmEvt?.confirmed) {
        const reason = !memberStillActive
          ? "Task cancelled because the starting user is no longer a member of this company."
          : "User declined to run the multi-year report.";
        await step.do("cancel-large-report", async () => {
          await forTenant(this.env, tenantCtx, async (client) => {
            await client.query(
              `UPDATE sales_reports
               SET status = 'cancelled',
                   current_step = 'cancelled',
                   refused_reason = $3,
                   updated_at = now()
               WHERE org_id = $1 AND run_id = $2`,
              [tenant.orgId, runId, reason],
            );
          });
        });
        return { status: "cancelled", reason };
      }

      await step.do("resume-after-confirmation", async () => {
        await forTenant(this.env, tenantCtx, async (client) => {
          await client.query(
            `UPDATE sales_reports
             SET status = 'running',
                 current_step = 'reading_orders',
                 updated_at = now()
             WHERE org_id = $1 AND run_id = $2`,
            [tenant.orgId, runId],
          );
        });
      });
    }

    // Step 2: Read a year of orders from Neon in deterministic pages.
    const allRows: OrderSummaryRow[] = [];
    for (let page = 0; page < 50; page++) {
      const pageRows = await step.do(`read-orders-page-${page}`, async () => {
        return forTenant(this.env, tenantCtx, async (client) => {
          const res = await client.query<{
            order_id: string;
            order_date: string;
            customer_id: string;
            customer_name: string;
            product_id: string;
            product_name: string;
            line_total: string;
          }>(
            `SELECT
               o.order_id,
               to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
               cu.customer_id,
               cu.name AS customer_name,
               p.product_id,
               p.name AS product_name,
               (oi.unit_price * oi.quantity)::numeric(12, 2)::text AS line_total
             FROM orders o
             JOIN customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
             JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
             JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
             WHERE o.org_id = $1
               AND EXTRACT(YEAR FROM o.order_date)::int = $2
             ORDER BY o.order_date ASC, o.order_id ASC, p.product_id ASC
             LIMIT $3 OFFSET $4`,
            [tenant.orgId, year, REPORT_PAGE_SIZE, page * REPORT_PAGE_SIZE],
          );
          return res.rows.map((r) => ({
            ...r,
            line_total: Number(r.line_total),
          }));
        });
      });

      allRows.push(...pageRows);
      if (pageRows.length < REPORT_PAGE_SIZE) break;
    }

    // Step 3: Compute summaries and persist draft report awaiting admin approval.
    const summary = await step.do("compute-and-save-summary", async () => {
      const computed = aggregateSalesReport(year, allRows);
      await forTenant(this.env, tenantCtx, async (client) => {
        await client.query(
          `UPDATE sales_reports
           SET summary_json = $3::jsonb,
               status = 'waiting_approval',
               current_step = 'waiting_approval',
               updated_at = now()
           WHERE org_id = $1 AND run_id = $2`,
          [tenant.orgId, runId, JSON.stringify(computed)],
        );
      });
      return computed;
    });

    // Step 4: Pause with zero CPU while waiting for an admin's approval event.
    let approval: ReportApprovalEvent | null = null;
    try {
      const evt = await step.waitForEvent<ReportApprovalEvent>("wait-for-admin-approval", {
        type: APPROVAL_EVENT_TYPE,
        timeout: "7 days",
      });
      approval = evt.payload;
    } catch {
      await step.do("mark-approval-timeout", async () => {
        await forTenant(this.env, tenantCtx, async (client) => {
          await client.query(
            `UPDATE sales_reports
             SET status = 'refused',
                 current_step = 'approval_timed_out',
                 refused_reason = 'Approval event was not received within 7 days.',
                 updated_at = now()
             WHERE org_id = $1 AND run_id = $2`,
            [tenant.orgId, runId],
          );
        });
      });
      return { status: "refused", reason: "approval_timed_out" };
    }

    // Step 5: Re-check runtime authority of BOTH starter and approver before publishing.
    return step.do("verify-authority-and-publish", async () => {
      if (!approval?.approved) {
        await forTenant(this.env, tenantCtx, async (client) => {
          await client.query(
            `UPDATE sales_reports
             SET status = 'refused',
                 current_step = 'rejected',
                 refused_reason = $3,
                 updated_at = now()
             WHERE org_id = $1 AND run_id = $2`,
            [tenant.orgId, runId, approval?.note || "Report was rejected by an admin."],
          );
        });
        return { status: "refused", reason: "rejected_by_admin" };
      }

      const starterCtx = await resolveTenantContext(this.env.DB, {
        userId: tenant.userId,
        email: "",
        tokenOrgId: tenant.orgId,
      });
      const approverCtx = await resolveTenantContext(this.env.DB, {
        userId: approval.approvedByUserId,
        email: "",
        tokenOrgId: tenant.orgId,
      });

      const approverIsAdmin =
        approverCtx !== null &&
        (approverCtx.role === "admin" || approverCtx.role === "owner");

      if (!starterCtx || !approverIsAdmin) {
        const reason = !starterCtx
          ? "The user who started this report is no longer a member of this company."
          : "The approver is no longer an admin of this company.";
        await forTenant(this.env, tenantCtx, async (client) => {
          await client.query(
            `UPDATE sales_reports
             SET status = 'refused',
                 current_step = 'authority_revoked',
                 refused_reason = $3,
                 updated_at = now()
             WHERE org_id = $1 AND run_id = $2`,
            [tenant.orgId, runId, reason],
          );
        });
        return { status: "refused", reason };
      }

      await forTenant(this.env, tenantCtx, async (client) => {
        await client.query(
          `UPDATE sales_reports
           SET status = 'published',
               current_step = 'published',
               approved_by = $3,
               updated_at = now()
           WHERE org_id = $1 AND run_id = $2`,
          [tenant.orgId, runId, approval.approvedByUserId],
        );
      });

      return { status: "published", year, summary };
    });
  }
}
