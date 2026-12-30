# Observability Guide (`step-17-testing-and-observability`)

## 1. Structured Logs (Workers Logs)
Every MCP tool call emits a single-line JSON log via `emitToolLog()` in `src/observability.ts` with:
- `event`: `"mcp_tool_call"`
- `traceId`: correlation ID for the request
- `tool`: MCP tool name
- `orgId` & `userId`: verified tenant identifiers (never email, password, or tokens)
- `durationMs`: execution time
- `outcome`: `"ok"`, `"tool_error"`, or `"error"`
- `errorType`: sanitized error class/name when present

Custom spans (`event: "trace_span"`) wrap database transactions (`neon.forTenant`), queue publishes (`queue.event_outbox`), and Workflow triggers (`workflow.sales_report`).

## 2. Where to Look When Something Breaks
1. **Live Worker logs (real-time):**
   ```powershell
   npx cf observability tail --worker learn-mcp-step-17
   ```
2. **Historical telemetry & metrics (errors, latency, invocations):**
   ```powershell
   npx cf o11y telemetry query --worker learn-mcp-step-17
   ```
3. **Security refusals & destructive actions:** query `audit_logs` in Neon (or call `list_audit_logs`).
4. **Event delivery failures / DLQ:** query `event_outbox` (`WHERE status = 'failed'`) in Neon.
5. **Durable report failures:** query `sales_reports` (`WHERE status IN ('failed', 'refused')`) in Neon.
