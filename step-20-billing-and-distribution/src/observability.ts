import { redactSecrets } from "./security.ts";
import type { TenantContext } from "./tenant.ts";

export interface StructuredToolLog {
  ts: string;
  level: "info" | "warn" | "error";
  event: "mcp_tool_call";
  traceId: string;
  tool: string;
  orgId: string;
  userId: string;
  durationMs: number;
  outcome: "ok" | "tool_error" | "error";
  errorType?: string;
}

export interface SpanRecord {
  ts: string;
  event: "trace_span";
  traceId: string;
  spanId: string;
  operation: string;
  orgId?: string;
  durationMs: number;
  outcome: "ok" | "error";
  errorType?: string;
}

export function createStructuredToolLog(params: {
  traceId?: string;
  tool: string;
  ctx?: Pick<TenantContext, "orgId" | "userId"> | null;
  durationMs: number;
  outcome: "ok" | "tool_error" | "error";
  errorType?: string;
}): StructuredToolLog {
  const entry: StructuredToolLog = {
    ts: new Date().toISOString(),
    level: params.outcome === "error" ? "error" : params.outcome === "tool_error" ? "warn" : "info",
    event: "mcp_tool_call",
    traceId: params.traceId ?? crypto.randomUUID(),
    tool: params.tool,
    orgId: params.ctx?.orgId ?? "anonymous",
    userId: params.ctx?.userId ?? "anonymous",
    durationMs: Math.max(0, Math.round(params.durationMs)),
    outcome: params.outcome,
  };
  if (params.errorType) {
    entry.errorType = redactSecrets(params.errorType).slice(0, 120);
  }
  return entry;
}

export function emitToolLog(params: Parameters<typeof createStructuredToolLog>[0]): StructuredToolLog {
  const entry = createStructuredToolLog(params);
  console.log(JSON.stringify(entry));
  return entry;
}

export async function withSpan<T>(
  operation: string,
  meta: { traceId?: string; orgId?: string },
  fn: () => Promise<T>,
): Promise<T> {
  const started = Date.now();
  const traceId = meta.traceId ?? crypto.randomUUID();
  const spanId = crypto.randomUUID().slice(0, 16);
  try {
    const result = await fn();
    const span: SpanRecord = {
      ts: new Date().toISOString(),
      event: "trace_span",
      traceId,
      spanId,
      operation,
      orgId: meta.orgId,
      durationMs: Date.now() - started,
      outcome: "ok",
    };
    console.log(JSON.stringify(span));
    return result;
  } catch (err) {
    const span: SpanRecord = {
      ts: new Date().toISOString(),
      event: "trace_span",
      traceId,
      spanId,
      operation,
      orgId: meta.orgId,
      durationMs: Date.now() - started,
      outcome: "error",
      errorType: err instanceof Error ? err.name : "Error",
    };
    console.log(JSON.stringify(span));
    throw err;
  }
}
