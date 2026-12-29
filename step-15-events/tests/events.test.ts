import { describe, expect, it } from "vitest";
import migration011 from "../db/migrations/011_events.sql?raw";
import {
  canDeliverEventToPrincipal,
  createEventsExtension,
  processEventQueueMessage,
  safeWebhookSender,
  validateWebhookUrl,
  type EventQueueMessage,
} from "../src/events.ts";
import {
  orderCreatedPayloadSchema,
  salesThresholdReachedPayloadSchema,
} from "../src/schemas.ts";

describe("MCP Events extension, SSRF protection, and migration 011", () => {
  it("enforces FORCE ROW LEVEL SECURITY and revokes TRUNCATE in migration 011", () => {
    expect(migration011).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration011).toContain("REVOKE TRUNCATE ON TABLE event_outbox, event_subscriptions");
    expect(migration011).toContain("current_setting('app.tenant_id', true)");
  });

  it("validates order.created and sales.threshold_reached payload schemas", () => {
    const id = crypto.randomUUID();
    expect(
      orderCreatedPayloadSchema.safeParse({
        eventId: id,
        orderId: "ORD-1234",
        total: "4800.00",
        customerName: "Karachi Foods",
      }).success,
    ).toBe(true);

    expect(
      salesThresholdReachedPayloadSchema.safeParse({
        eventId: id,
        month: "2026-12",
        total: "52000.00",
        threshold: "50000.00",
      }).success,
    ).toBe(true);
  });

  it("isolates event delivery strictly to principals in the same company", () => {
    expect(canDeliverEventToPrincipal("org-a", "org-a:user-1")).toBe(true);
    expect(canDeliverEventToPrincipal("org-a", "org-b:user-1")).toBe(false);
    expect(canDeliverEventToPrincipal("org-a", "org-a-clone:user-1")).toBe(false);
    expect(canDeliverEventToPrincipal("org-a", null)).toBe(false);
    expect(canDeliverEventToPrincipal("", "org-a:user-1")).toBe(false);

    const handle = createEventsExtension();
    expect(handle.extension.id).toBe("io.modelcontextprotocol/events");
  });

  it("blocks non-HTTPS, localhost, and private/metadata IP webhook URLs", async () => {
    const blocked = [
      "http://example.com/hook",
      "https://localhost/hook",
      "https://127.0.0.1/hook",
      "https://10.0.0.1/hook",
      "https://172.16.5.4/hook",
      "https://192.168.1.10/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/hook",
      "https://[fc00::1]/hook",
      "https://printer.local/hook",
      "https://service.internal/hook",
    ];
    for (const url of blocked) {
      expect(validateWebhookUrl(url).ok).toBe(false);
      const outcome = await safeWebhookSender({
        url,
        headers: {},
        body: "{}",
        trusted: false,
        signal: new AbortController().signal,
      });
      expect(outcome).toMatchObject({ error: "connection_refused" });
    }

    expect(validateWebhookUrl("https://hooks.example.com/stockroom").ok).toBe(true);
  });

  it("ignores duplicate eventId deliveries in processEventQueueMessage", async () => {
    const seen = new Set<string>();
    const fakeEnv = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({
              orgId: "org-a",
              orgName: "Org A",
              role: "admin",
            }),
          }),
        }),
      } as unknown as D1Database,
      COMPANY_EVENTS: {
        idFromName: () => "do-id",
        get: () => ({
          markEventProcessed: async (eventId: string) => {
            if (seen.has(eventId)) return false;
            seen.add(eventId);
            return true;
          },
        }),
      },
      NEON_URL: "postgresql://test:test@localhost:5432/test?sslmode=disable",
    } as unknown as Env;

    const eventId = crypto.randomUUID();
    const msg: EventQueueMessage = {
      tenant: { orgId: "org-a", userId: "user-1", requestId: "req-1" },
      eventId,
      eventName: "order.created",
      payload: {
        eventId,
        orderId: "ORD-9999",
        total: "1200.00",
        customerName: "Karachi Foods",
      },
    };

    // First delivery attempts Neon update (which fails on dummy URL), so verify
    // deduplication when eventId is already in seen set:
    seen.add(eventId);
    const dupResult = await processEventQueueMessage(fakeEnv, msg);
    expect(dupResult).toEqual({
      delivered: false,
      deduplicated: true,
      refused: false,
    });
  });

  it("refuses delivery when the user is no longer a member of the company", async () => {
    const fakeEnv = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => null,
          }),
        }),
      } as unknown as D1Database,
    } as unknown as Env;

    const eventId = crypto.randomUUID();
    const res = await processEventQueueMessage(fakeEnv, {
      tenant: { orgId: "org-a", userId: "removed-user", requestId: "req-2" },
      eventId,
      eventName: "order.created",
      payload: {
        eventId,
        orderId: "ORD-1",
        total: "500.00",
        customerName: "Test",
      },
    });
    expect(res).toEqual({ delivered: false, deduplicated: false, refused: true });
  });
});
