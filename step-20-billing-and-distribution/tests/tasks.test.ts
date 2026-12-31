import { describe, expect, it } from "vitest";
import migration010 from "../db/migrations/010_tasks.sql?raw";
import {
  buildLargeReportInputRequests,
  mapWorkflowStatusToTaskStatus,
  parsePrincipal,
  WorkflowTaskStore,
} from "../src/task-store.ts";

describe("MCP Tasks extension & WorkflowTaskStore", () => {
  it("maps Workflow states to standard MCP Task statuses", () => {
    expect(mapWorkflowStatusToTaskStatus("running")).toBe("working");
    expect(mapWorkflowStatusToTaskStatus("input_required")).toBe("input_required");
    expect(mapWorkflowStatusToTaskStatus("waiting_approval")).toBe("completed");
    expect(mapWorkflowStatusToTaskStatus("published")).toBe("completed");
    expect(mapWorkflowStatusToTaskStatus("refused")).toBe("failed");
    expect(mapWorkflowStatusToTaskStatus("cancelled")).toBe("cancelled");
  });

  it("parses orgId:userId principals and builds elicitation requests for >12 month reports", () => {
    expect(parsePrincipal("org-a:user-1")).toEqual({ orgId: "org-a", userId: "user-1" });
    expect(parsePrincipal("invalid")).toBeNull();

    const req = buildLargeReportInputRequests(18, 2026);
    expect(req.confirmLargeReport.method).toBe("elicitation/create");
    expect(req.confirmLargeReport.params.message).toContain("18 months");
  });

  it("refuses cross-company task lookup and cancel without leaking existence", async () => {
    const fakeEnv = {
      DB: {} as D1Database,
      NEON_URL: "postgresql://test:test@localhost:5432/test?sslmode=disable",
      GENERATE_SALES_REPORT: {
        get: async () => ({
          terminate: async () => {},
          sendEvent: async () => {},
        }),
      },
    } as unknown as Env;

    const store = new WorkflowTaskStore(fakeEnv);
    // Without verified tenant/principal context, get and cancel return undefined / false.
    await expect(store.get("run-from-org-a")).resolves.toBeUndefined();
    await expect(store.cancel("run-from-org-a")).resolves.toBe(false);
    expect(migration010).toContain("input_required");
    expect(migration010).toContain("cancelled");
  });
});
