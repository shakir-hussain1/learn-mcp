import { DurableObject } from "cloudflare:workers";
import { forTenant, resolveTenantConnectionString, type TenantDbEnv } from "./db.ts";
import { tenantObjectName, type TenantContext } from "./tenant.ts";

export type PlanTier = "free" | "pro" | "team";
export type PlanStatus = "active" | "past_due" | "cancelled";

export interface PlanDefinition {
  tier: PlanTier;
  name: string;
  monthlyPriceUsd: number;
  monthlyCallLimit: number;
}

export const PLANS: Record<PlanTier, PlanDefinition> = {
  free: {
    tier: "free",
    name: "Free",
    monthlyPriceUsd: 0,
    monthlyCallLimit: 30,
  },
  pro: {
    tier: "pro",
    name: "Pro",
    monthlyPriceUsd: 29,
    monthlyCallLimit: 500,
  },
  team: {
    tier: "team",
    name: "Team",
    monthlyPriceUsd: 99,
    monthlyCallLimit: 5000,
  },
};

export interface UsageResult {
  allowed: boolean;
  month: string;
  used: number;
  limit: number;
  remaining: number;
}

// ---------------------------------------------------------------------------
// Per-company Durable Object for atomic monthly usage metering (org:<orgId>).
// Serializes concurrent tool calls so 20 parallel calls cannot bypass limits.
// ---------------------------------------------------------------------------

export class CompanyBilling extends DurableObject {
  async getUsage(month: string): Promise<number> {
    return (await this.ctx.storage.get<number>(`usage:${month}`)) ?? 0;
  }

  async checkAndConsume(month: string, limit: number, units = 1): Promise<UsageResult> {
    const key = `usage:${month}`;
    const current = (await this.ctx.storage.get<number>(key)) ?? 0;
    if (current + units > limit) {
      return {
        allowed: false,
        month,
        used: current,
        limit,
        remaining: Math.max(0, limit - current),
      };
    }
    const next = current + units;
    await this.ctx.storage.put(key, next);
    return {
      allowed: true,
      month,
      used: next,
      limit,
      remaining: Math.max(0, limit - next),
    };
  }
}

export function getCompanyBillingStub(
  env: { COMPANY_BILLING: DurableObjectNamespace<CompanyBilling> | DurableObjectNamespace<undefined> },
  ctx: Pick<TenantContext, "orgId">,
): DurableObjectStub<CompanyBilling> {
  const name = tenantObjectName({ orgId: ctx.orgId, userId: "" }, "org");
  const id = env.COMPANY_BILLING.idFromName(name);
  return env.COMPANY_BILLING.get(id) as unknown as DurableObjectStub<CompanyBilling>;
}

export function currentBillingMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

export function formatLimitExceededMessage(params: {
  plan: PlanDefinition;
  used: number;
  limit: number;
  listingMode?: string;
  upgradeUrl?: string;
}): string {
  const nextReset = new Date();
  nextReset.setUTCMonth(nextReset.getUTCMonth() + 1, 1);
  const resetDate = nextReset.toISOString().slice(0, 10);

  // OpenAI Plugin Directory (section 5.1) forbids showing plans or checkout/upgrade links.
  if (params.listingMode === "chatgpt_directory") {
    return `Monthly usage limit reached (${params.used}/${params.limit}). Your monthly allowance resets on ${resetDate}.`;
  }

  const upgradeHint = params.upgradeUrl
    ? ` Upgrade at ${params.upgradeUrl} or run upgrade_plan.`
    : " Run upgrade_plan (admin/owner only) to open Stripe Checkout.";
  return `Monthly limit reached on ${params.plan.name} plan (${params.used}/${params.limit} calls). Resets on ${resetDate}.${upgradeHint}`;
}

// ---------------------------------------------------------------------------
// Stripe test-mode helpers (Web Crypto HMAC-SHA256 webhook verification + Checkout)
// ---------------------------------------------------------------------------

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  nowEpochSeconds: number = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(",").map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith("t="));
  const v1Parts = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!tPart || v1Parts.length === 0) return false;

  const timestamp = Number(tPart.slice(2));
  if (!Number.isFinite(timestamp) || Math.abs(nowEpochSeconds - timestamp) > toleranceSeconds) {
    return false;
  }

  const signedPayload = `${timestamp}.${rawBody}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(webhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signedPayload),
  );
  const expectedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return v1Parts.some((v1) => constantTimeEqualHex(v1.toLowerCase(), expectedHex));
}

export interface StripeCheckoutResult {
  sessionId: string;
  checkoutUrl: string;
  targetPlan: "pro" | "team";
}

export async function createStripeCheckoutSession(
  env: TenantDbEnv & { STRIPE_SECRET_KEY?: string; BETTER_AUTH_URL: string },
  ctx: TenantContext,
  targetPlan: "pro" | "team",
): Promise<StripeCheckoutResult> {
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    throw new Error("Forbidden: only company owners or admins can upgrade the company plan.");
  }

  const stripeKey = env.STRIPE_SECRET_KEY ?? "";
  if (stripeKey && !stripeKey.startsWith("sk_test_")) {
    throw new Error("Refused: Step 20 only permits Stripe test-mode keys (sk_test_...).");
  }

  const baseUrl = env.BETTER_AUTH_URL.replace(/\/+$/, "");
  let sessionId = `cs_test_${crypto.randomUUID().replaceAll("-", "")}`;
  let checkoutUrl = `https://checkout.stripe.com/c/pay/${sessionId}`;

  if (stripeKey.startsWith("sk_test_") && !stripeKey.includes("replace")) {
    const plan = PLANS[targetPlan];
    const body = new URLSearchParams({
      mode: "subscription",
      success_url: `${baseUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/billing/cancel`,
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": String(plan.monthlyPriceUsd * 100),
      "line_items[0][price_data][recurring][interval]": "month",
      "line_items[0][price_data][product_data][name]": `Stockroom ${plan.name} Plan`,
      "line_items[0][quantity]": "1",
    });

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });
    if (res.ok) {
      const json = (await res.json()) as { id?: string; url?: string };
      if (json.id && json.url) {
        sessionId = json.id;
        checkoutUrl = json.url;
      }
    }
  }

  await forTenant(env, ctx, async (client) => {
    await client.query(
      `INSERT INTO stripe_checkout_sessions (session_id, org_id, target_plan, created_by_user_id)
       VALUES ($1, $2, $3, $4)`,
      [sessionId, ctx.orgId, targetPlan, ctx.userId],
    );
  });

  return { sessionId, checkoutUrl, targetPlan };
}

export interface StripeWebhookOutcome {
  ok: boolean;
  deduplicated?: boolean;
  ignoredStale?: boolean;
  orgId?: string;
  planTier?: PlanTier;
  status?: PlanStatus;
}

export interface StripeEventPayload {
  id: string;
  type: string;
  created: number;
  data: {
    object: {
      id?: string;
      customer?: string;
      subscription?: string;
      metadata?: Record<string, string>;
    };
  };
}

export async function applyStripeWebhookEvent(
  env: TenantDbEnv,
  event: StripeEventPayload,
  options?: {
    lookupSessionOrg?: (sessionId: string) => Promise<{ org_id: string; target_plan: "pro" | "team" } | null>;
    dedupeEvent?: (eventId: string) => Promise<boolean>;
    readPrevEpoch?: (orgId: string) => Promise<number>;
    savePlan?: (orgId: string, tier: PlanTier, status: PlanStatus, epoch: number) => Promise<void>;
  },
): Promise<StripeWebhookOutcome> {
  let resolved: { org_id: string; target_plan: "pro" | "team" } | null = null;
  const sessionId = event.data?.object?.id ?? "";

  if (options?.dedupeEvent) {
    const isNew = await options.dedupeEvent(event.id);
    if (!isNew) return { ok: true, deduplicated: true };
  }

  if (options?.lookupSessionOrg) {
    resolved = await options.lookupSessionOrg(sessionId);
  } else {
    const { default: pgMod } = await import("pg");
    const connectionString = resolveTenantConnectionString(env, {
      tier: "shared",
      dbBinding: "NEON_URL",
    });
    const client = new pgMod.Client({ connectionString });
    await client.connect();
    try {
      const inserted = await client.query<{ event_id: string }>(
        `INSERT INTO stripe_webhook_events (event_id, event_type, event_created_epoch)
         VALUES ($1, $2, $3)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING event_id`,
        [event.id, event.type, event.created],
      );
      if (inserted.rows.length === 0) {
        return { ok: true, deduplicated: true };
      }

      if (sessionId) {
        const res = await client.query<{ org_id: string; target_plan: "pro" | "team" }>(
          `SELECT org_id, target_plan FROM lookup_checkout_session_org($1)`,
          [sessionId],
        );
        resolved = res.rows[0] ?? null;
      }
    } finally {
      await client.end();
    }
  }

  if (!resolved) {
    return { ok: true };
  }

  const nextTier: PlanTier =
    event.type === "customer.subscription.deleted" ? "free" : resolved.target_plan;
  const nextStatus: PlanStatus =
    event.type === "customer.subscription.deleted" ? "cancelled" : "active";

  if (options?.readPrevEpoch && options?.savePlan) {
    const prevEpoch = await options.readPrevEpoch(resolved.org_id);
    if (event.created < prevEpoch) {
      return { ok: true, ignoredStale: true, orgId: resolved.org_id };
    }
    await options.savePlan(resolved.org_id, nextTier, nextStatus, event.created);
    return { ok: true, orgId: resolved.org_id, planTier: nextTier, status: nextStatus };
  }

  // Never trust event.data.object.metadata.org_id — use server-recorded org_id only.
  const tenantCtx: TenantContext = {
    orgId: resolved.org_id,
    orgName: "StripeWebhook",
    userId: "stripe-webhook",
    email: "",
    role: "owner",
    tier: "shared",
    dbBinding: "NEON_URL",
  };

  const updated = await forTenant(env, tenantCtx, async (client) => {
    const existing = await client.query<{ plan_updated_at_epoch: string }>(
      `SELECT plan_updated_at_epoch::text FROM company_plans WHERE org_id = $1`,
      [resolved.org_id],
    );
    const prevEpoch = Number(existing.rows[0]?.plan_updated_at_epoch ?? 0);
    if (event.created < prevEpoch) {
      return { ignoredStale: true };
    }

    await client.query(
      `INSERT INTO company_plans (org_id, plan_tier, status, stripe_customer_id, stripe_subscription_id, plan_updated_at_epoch)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (org_id) DO UPDATE SET
         plan_tier = EXCLUDED.plan_tier,
         status = EXCLUDED.status,
         stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, company_plans.stripe_customer_id),
         stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, company_plans.stripe_subscription_id),
         plan_updated_at_epoch = EXCLUDED.plan_updated_at_epoch,
         updated_at = now()`,
      [
        resolved.org_id,
        nextTier,
        nextStatus,
        event.data?.object?.customer ?? null,
        event.data?.object?.subscription ?? null,
        event.created,
      ],
    );
    return { ignoredStale: false };
  });

  if (updated.ignoredStale) {
    return { ok: true, ignoredStale: true, orgId: resolved.org_id };
  }

  return {
    ok: true,
    orgId: resolved.org_id,
    planTier: nextTier,
    status: nextStatus,
  };
}
