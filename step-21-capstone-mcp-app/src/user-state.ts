import { DurableObject } from "cloudflare:workers";
import { tenantObjectName, type TenantContext } from "./tenant.ts";

export interface DraftPoItem {
  productId: string;
  quantity: number;
}

export interface DraftPurchaseOrder {
  supplierId: string;
  items: DraftPoItem[];
  updatedAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
}

export const WRITE_RATE_LIMIT = 20;
export const WRITE_RATE_WINDOW_MS = 60_000;
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

interface RateState {
  windowStart: number;
  count: number;
}

const DRAFT_KEY = "po_draft";
const RATE_KEY = "rate_limit";

export class UserState extends DurableObject {
  async getDraft(): Promise<DraftPurchaseOrder | null> {
    const draft = await this.ctx.storage.get<DraftPurchaseOrder>(DRAFT_KEY);
    return draft ?? null;
  }

  async addToDraft(supplierId: string, items: DraftPoItem[]): Promise<DraftPurchaseOrder> {
    const existing = await this.ctx.storage.get<DraftPurchaseOrder>(DRAFT_KEY);
    const mergedItems: DraftPoItem[] =
      existing && existing.supplierId === supplierId ? [...existing.items] : [];

    for (const incoming of items) {
      const idx = mergedItems.findIndex((i) => i.productId === incoming.productId);
      if (idx >= 0) {
        mergedItems[idx] = {
          productId: incoming.productId,
          quantity: mergedItems[idx].quantity + incoming.quantity,
        };
      } else {
        mergedItems.push({ ...incoming });
      }
    }

    const next: DraftPurchaseOrder = {
      supplierId,
      items: mergedItems,
      updatedAt: Date.now(),
    };
    await this.ctx.storage.put(DRAFT_KEY, next);
    await this.ctx.storage.setAlarm(next.updatedAt + DRAFT_TTL_MS);
    return next;
  }

  async clearDraft(): Promise<boolean> {
    const hadDraft = (await this.ctx.storage.get<DraftPurchaseOrder>(DRAFT_KEY)) !== undefined;
    await this.ctx.storage.delete(DRAFT_KEY);
    await this.ctx.storage.deleteAlarm();
    return hadDraft;
  }

  async checkAndConsumeWriteRateLimit(
    limit: number = WRITE_RATE_LIMIT,
    windowMs: number = WRITE_RATE_WINDOW_MS,
  ): Promise<RateLimitResult> {
    const now = Date.now();
    const current = await this.ctx.storage.get<RateState>(RATE_KEY);

    if (!current || now - current.windowStart >= windowMs) {
      await this.ctx.storage.put(RATE_KEY, { windowStart: now, count: 1 });
      return {
        allowed: true,
        count: 1,
        limit,
        retryAfterSeconds: Math.ceil(windowMs / 1000),
      };
    }

    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((current.windowStart + windowMs - now) / 1000),
    );
    if (current.count >= limit) {
      return {
        allowed: false,
        count: current.count,
        limit,
        retryAfterSeconds,
      };
    }

    const nextCount = current.count + 1;
    await this.ctx.storage.put(RATE_KEY, {
      windowStart: current.windowStart,
      count: nextCount,
    });
    return {
      allowed: true,
      count: nextCount,
      limit,
      retryAfterSeconds,
    };
  }

  override async alarm(): Promise<void> {
    const draft = await this.ctx.storage.get<DraftPurchaseOrder>(DRAFT_KEY);
    if (!draft) return;
    if (Date.now() - draft.updatedAt >= DRAFT_TTL_MS) {
      await this.ctx.storage.delete(DRAFT_KEY);
    } else {
      await this.ctx.storage.setAlarm(draft.updatedAt + DRAFT_TTL_MS);
    }
  }
}

export function getUserStateStub(
  env: { USER_STATE: DurableObjectNamespace<UserState> | DurableObjectNamespace<undefined> },
  ctx: Pick<TenantContext, "orgId" | "userId">,
): DurableObjectStub<UserState> {
  const objectName = tenantObjectName(ctx, "user");
  const id = env.USER_STATE.idFromName(objectName);
  return env.USER_STATE.get(id) as unknown as DurableObjectStub<UserState>;
}

export async function enforceWriteRateLimit(
  env: { USER_STATE: DurableObjectNamespace<UserState> | DurableObjectNamespace<undefined> },
  ctx: Pick<TenantContext, "orgId" | "userId">,
): Promise<{
  isError: true;
  content: Array<{ type: "text"; text: string }>;
} | null> {
  const stub = getUserStateStub(env, ctx);
  const status = await stub.checkAndConsumeWriteRateLimit();
  if (status.allowed) return null;

  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `Rate limit exceeded (${status.count}/${status.limit} write-tool calls per minute). Wait ${status.retryAfterSeconds} second(s) before trying again.`,
      },
    ],
  };
}
