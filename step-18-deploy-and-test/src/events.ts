import { DurableObject } from "cloudflare:workers";
import {
  EventsExtension,
  type EmitOnlyEventHandle,
  type WebhookSender,
  type WebhookSendOutcome,
  type WebhookSendRequest,
} from "@modelcontextprotocol/server/ext/events";
import { withSpan } from "./observability.ts";
import { z } from "zod";
import { forTenant } from "./db.ts";
import {
  orderCreatedPayloadSchema,
  salesThresholdReachedPayloadSchema,
} from "./schemas.ts";
import {
  createTenantEnvelope,
  getTenant,
  resolveTenantContext,
  tenantObjectName,
  type TenantContext,
  type TenantEnvelope,
} from "./tenant.ts";

export const ORDER_CREATED_EVENT = "order.created";
export const SALES_THRESHOLD_REACHED_EVENT = "sales.threshold_reached";
export const DEFAULT_SALES_THRESHOLD_PKR = 50_000;

export type OrderCreatedPayload = z.infer<typeof orderCreatedPayloadSchema>;
export type SalesThresholdReachedPayload = z.infer<
  typeof salesThresholdReachedPayloadSchema
>;

export interface OutboxEventRecord {
  eventId: string;
  eventName: typeof ORDER_CREATED_EVENT | typeof SALES_THRESHOLD_REACHED_EVENT;
  payload: OrderCreatedPayload | SalesThresholdReachedPayload;
}

export interface EventQueueMessage {
  tenant: TenantEnvelope;
  eventId: string;
  eventName: typeof ORDER_CREATED_EVENT | typeof SALES_THRESHOLD_REACHED_EVENT;
  payload: OrderCreatedPayload | SalesThresholdReachedPayload;
}

// ---------------------------------------------------------------------------
// SSRF-hardened webhook validation & sender (https only, no private/local IPs,
// no redirects followed).
// ---------------------------------------------------------------------------

function isPrivateOrLocalIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrLocalIpv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (clean === "::" || clean === "::1") return true;
  if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // fc00::/7 ULA
  if (clean.startsWith("fe80:") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
    return true; // fe80::/10 link-local
  }
  if (clean.startsWith("::ffff:")) {
    const mapped = clean.slice("::ffff:".length);
    if (isPrivateOrLocalIpv4(mapped)) return true;
  }
  return false;
}

export function validateWebhookUrl(
  rawUrl: string,
  trusted = false,
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid webhook URL." };
  }

  if (trusted) {
    return { ok: true, url: parsed };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Webhook URL must use https://." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa")
  ) {
    return { ok: false, reason: `Webhook host "${host}" is a local or internal domain.` };
  }

  if (isPrivateOrLocalIpv4(host) || isPrivateOrLocalIpv6(host)) {
    return { ok: false, reason: `Webhook host "${host}" is a private or loopback IP address.` };
  }

  return { ok: true, url: parsed };
}

export const safeWebhookSender: WebhookSender = async (
  req: WebhookSendRequest,
): Promise<WebhookSendOutcome> => {
  const check = validateWebhookUrl(req.url, req.trusted);
  if (!check.ok) {
    return { error: "connection_refused" };
  }

  try {
    const timeoutSignal = AbortSignal.timeout(5000);
    const combinedSignal = req.signal
      ? AbortSignal.any([req.signal, timeoutSignal])
      : timeoutSignal;

    // Never follow redirects: a public HTTPS URL could 302 to a private IP.
    const res = await fetch(check.url.toString(), {
      method: "POST",
      headers: req.headers,
      body: req.body,
      redirect: "manual",
      signal: combinedSignal,
    });

    if (res.status >= 300 && res.status < 400) {
      return {
        error: "connection_refused",
      };
    }

    const text = await res.text();
    const body = text.slice(0, 64 * 1024);
    return { status: res.status, body };
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      return { error: "timeout" };
    }
    return {
      error: "connection_refused",
    };
  }
};

// ---------------------------------------------------------------------------
// Per-company Durable Object: stores threshold config, notified months,
// and bounded seen event IDs for idempotent queue delivery.
// Trade-off: one DO per company means company-wide events like
// sales.threshold_reached fan out from a single place without querying every
// user's UserState DO, at the cost of concentrating company event state in
// one DO (acceptable for Stockroom's company sizes).
// ---------------------------------------------------------------------------

const THRESHOLD_CONFIG_KEY = "threshold_pkr";
const NOTIFIED_MONTHS_KEY = "notified_months";
const SEEN_EVENTS_KEY = "seen_event_ids";
const MAX_SEEN_EVENT_IDS = 500;

export class CompanyEvents extends DurableObject {
  async getThreshold(defaultPkr: number = DEFAULT_SALES_THRESHOLD_PKR): Promise<number> {
    const stored = await this.ctx.storage.get<number>(THRESHOLD_CONFIG_KEY);
    return typeof stored === "number" && stored > 0 ? stored : defaultPkr;
  }

  async setThreshold(thresholdPkr: number): Promise<number> {
    if (!Number.isFinite(thresholdPkr) || thresholdPkr <= 0) {
      throw new Error("Threshold must be a positive number.");
    }
    await this.ctx.storage.put(THRESHOLD_CONFIG_KEY, thresholdPkr);
    return thresholdPkr;
  }

  async markEventProcessed(eventId: string): Promise<boolean> {
    const seen = (await this.ctx.storage.get<string[]>(SEEN_EVENTS_KEY)) ?? [];
    if (seen.includes(eventId)) {
      return false;
    }
    const next = [...seen, eventId].slice(-MAX_SEEN_EVENT_IDS);
    await this.ctx.storage.put(SEEN_EVENTS_KEY, next);
    return true;
  }

  async markThresholdNotifiedIfNew(month: string, thresholdPkr: number): Promise<boolean> {
    const notified =
      (await this.ctx.storage.get<Record<string, number>>(NOTIFIED_MONTHS_KEY)) ?? {};
    const prev = notified[month];
    if (typeof prev === "number" && prev >= thresholdPkr) {
      return false;
    }
    notified[month] = thresholdPkr;
    await this.ctx.storage.put(NOTIFIED_MONTHS_KEY, notified);
    return true;
  }
}

export function getCompanyEventsStub(
  env: { COMPANY_EVENTS: DurableObjectNamespace<CompanyEvents> | DurableObjectNamespace<undefined> },
  ctx: Pick<TenantContext, "orgId">,
): DurableObjectStub<CompanyEvents> {
  const objectName = tenantObjectName({ orgId: ctx.orgId, userId: "" }, "org");
  const id = env.COMPANY_EVENTS.idFromName(objectName);
  return env.COMPANY_EVENTS.get(id) as unknown as DurableObjectStub<CompanyEvents>;
}

// ---------------------------------------------------------------------------
// Tenant-isolated event matching & MCP EventsExtension registration
// ---------------------------------------------------------------------------

export function canDeliverEventToPrincipal(
  eventOrgId: unknown,
  principal: string | null | undefined,
): boolean {
  if (typeof eventOrgId !== "string" || !eventOrgId) return false;
  if (typeof principal !== "string" || !principal) return false;
  return principal.startsWith(`${eventOrgId}:`);
}

export interface StockroomEventsHandle {
  extension: EventsExtension;
  orderCreated: EmitOnlyEventHandle<OrderCreatedPayload>;
  salesThresholdReached: EmitOnlyEventHandle<SalesThresholdReachedPayload>;
}

export function createEventsExtension(): StockroomEventsHandle {
  const extension = new EventsExtension({
    getPrincipal: () => {
      try {
        const t = getTenant();
        return `${t.orgId}:${t.userId}`;
      } catch {
        return null;
      }
    },
    webhookTtlMs: 24 * 60 * 60 * 1000,
    webhookSender: safeWebhookSender,
    webhookRetryDelaysMs: [5000, 30000, 120000],
  });

  const emptyArgsSchema = z.object({});

  const orderCreated = extension.registerEvent(ORDER_CREATED_EVENT, {
    description:
      "Emitted whenever a sales order is created in your company. Carries orderId, total, and customerName (no personal contact data).",
    inputSchema: emptyArgsSchema,
    payloadSchema: orderCreatedPayloadSchema,
    emitOnly: true,
    replay: false,
    match: (ctx, event) => canDeliverEventToPrincipal(event._meta?.orgId, ctx.principal),
    transform: (_ctx, event) => ({
      eventId: event.eventId,
      timestamp: event.timestamp,
      data: event.data,
    }),
  });

  const salesThresholdReached = extension.registerEvent(SALES_THRESHOLD_REACHED_EVENT, {
    description:
      "Emitted when your company's monthly sales cross its configured PKR threshold. Ideal trigger to run generate_sales_report or open the sales chart.",
    inputSchema: emptyArgsSchema,
    payloadSchema: salesThresholdReachedPayloadSchema,
    emitOnly: true,
    replay: false,
    match: (ctx, event) => canDeliverEventToPrincipal(event._meta?.orgId, ctx.principal),
    transform: (_ctx, event) => ({
      eventId: event.eventId,
      timestamp: event.timestamp,
      data: event.data,
    }),
  });

  return { extension, orderCreated, salesThresholdReached };
}

// ---------------------------------------------------------------------------
// Transactional outbox helpers (called inside forTenant() transaction)
// ---------------------------------------------------------------------------

export async function writeOutboxEventInTx(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  orgId: string,
  event: OutboxEventRecord,
): Promise<void> {
  await client.query(
    `INSERT INTO event_outbox (org_id, event_id, event_name, payload, status)
     VALUES ($1, $2, $3, $4::jsonb, 'pending')
     ON CONFLICT (event_id) DO NOTHING`,
    [orgId, event.eventId, event.eventName, JSON.stringify(event.payload)],
  );
}

export async function checkMonthlyThresholdInTx(
  client: { query: <R = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }> },
  orgId: string,
  thresholdPkr: number,
): Promise<{ month: string; monthlyTotal: number; crossed: boolean }> {
  const res = await client.query<{ month: string; monthly_total: string }>(
    `SELECT
       to_char(CURRENT_DATE, 'YYYY-MM') AS month,
       COALESCE(SUM(oi.quantity * oi.unit_price), 0)::text AS monthly_total
     FROM orders o
     JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
     WHERE o.org_id = $1
       AND date_trunc('month', o.order_date) = date_trunc('month', CURRENT_DATE)`,
    [orgId],
  );
  const row = res.rows[0];
  const month = row?.month ?? new Date().toISOString().slice(0, 7);
  const monthlyTotal = Number(row?.monthly_total ?? 0);
  return {
    month,
    monthlyTotal,
    crossed: monthlyTotal >= thresholdPkr,
  };
}

export async function publishOutboxToQueue(
  env: { EVENT_QUEUE?: Queue<EventQueueMessage> },
  ctx: Pick<TenantContext, "orgId" | "userId">,
  events: OutboxEventRecord[],
): Promise<void> {
  if (!env.EVENT_QUEUE || events.length === 0) return;
  const queue = env.EVENT_QUEUE;
  return withSpan("queue.event_outbox", { orgId: ctx.orgId }, async () => {
    const tenant = createTenantEnvelope(ctx);
    for (const ev of events) {
      const msg: EventQueueMessage = {
        tenant,
        eventId: ev.eventId,
        eventName: ev.eventName,
        payload: ev.payload,
      };
      await queue.send(msg);
    }
  });
}

// ---------------------------------------------------------------------------
// Queue consumer (idempotent deduplication + runtime membership check)
// ---------------------------------------------------------------------------

export async function processEventQueueMessage(
  env: Env,
  msg: EventQueueMessage,
  eventsHandle?: StockroomEventsHandle,
): Promise<{ delivered: boolean; deduplicated: boolean; refused: boolean }> {
  // Re-check membership at consumer execution time.
  const tenantCtx = await resolveTenantContext(env.DB, {
    userId: msg.tenant.userId,
    email: "",
    tokenOrgId: msg.tenant.orgId,
  });
  if (!tenantCtx) {
    return { delivered: false, deduplicated: false, refused: true };
  }

  const stub = getCompanyEventsStub(env, tenantCtx);
  const isNew = await stub.markEventProcessed(msg.eventId);
  if (!isNew) {
    return { delivered: false, deduplicated: true, refused: false };
  }

  if (eventsHandle) {
    const nowIso = new Date().toISOString();
    if (msg.eventName === ORDER_CREATED_EVENT) {
      eventsHandle.orderCreated.emit({
        eventId: msg.eventId,
        timestamp: nowIso,
        data: msg.payload as OrderCreatedPayload,
        _meta: { orgId: tenantCtx.orgId },
      });
    } else if (msg.eventName === SALES_THRESHOLD_REACHED_EVENT) {
      eventsHandle.salesThresholdReached.emit({
        eventId: msg.eventId,
        timestamp: nowIso,
        data: msg.payload as SalesThresholdReachedPayload,
        _meta: { orgId: tenantCtx.orgId },
      });
    }
    await eventsHandle.extension.settled({ signal: AbortSignal.timeout(4000) }).catch(() => {});
  }

  await forTenant(env, tenantCtx, async (client) => {
    await client.query(
      `UPDATE event_outbox
       SET status = 'published', published_at = now()
       WHERE org_id = $1 AND event_id = $2`,
      [tenantCtx.orgId, msg.eventId],
    );
  });

  return { delivered: true, deduplicated: false, refused: false };
}

export async function processEventDlqMessage(
  env: Env,
  msg: EventQueueMessage,
): Promise<void> {
  const ctx: TenantContext = {
    orgId: msg.tenant.orgId,
    orgName: "DLQ",
    userId: msg.tenant.userId,
    email: "",
    role: "member",
    tier: "shared",
    dbBinding: "NEON_URL",
  };
  await forTenant(env, ctx, async (client) => {
    await client.query(
      `UPDATE event_outbox
       SET status = 'failed', retry_count = retry_count + 1
       WHERE org_id = $1 AND event_id = $2`,
      [msg.tenant.orgId, msg.eventId],
    );
  });
}
