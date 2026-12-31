import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { parseToolPayload, useMcpApp, type McpToolResult } from "../shared/useMcpApp";

interface TaskStatusPayload {
  runId?: string;
  taskId?: string;
  year?: number;
  status?: string;
  currentStep?: string;
  workflowStatus?: string;
  refusedReason?: string | null;
  summary?: {
    year: number;
    totalOrders: number;
    totalRevenue: number;
    byMonth?: Array<{ month: string; revenue: number }>;
    byProduct?: Array<{ product: string; revenue: number }>;
  } | null;
}

function statusBadgeClass(status: string | undefined): string {
  if (status === "published" || status === "completed") return "badge badge-confirmed";
  if (status === "failed" || status === "refused" || status === "cancelled") return "badge badge-cancelled";
  return "badge badge-pending";
}

function TaskStatusApp() {
  const { app, data, setData, connected, error, setError } =
    useMcpApp<TaskStatusPayload>("TaskStatus");
  const [refreshing, setRefreshing] = useState(false);

  const id = data?.taskId ?? data?.runId ?? "";

  async function refresh() {
    if (!app || !id || refreshing) return;
    setRefreshing(true);
    try {
      const res = (await app.callServerTool({
        name: "get_report_status",
        arguments: { runId: id },
      })) as McpToolResult<TaskStatusPayload>;
      const next = parseToolPayload<TaskStatusPayload>(res);
      if (next) setData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh task status");
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="card">
      <div className="header">
        <div>
          <h1 className="title">Sales Report Task</h1>
          <span className="muted">
            {id ? `ID: ${id}` : connected ? "Waiting for task..." : "Connecting..."}
          </span>
        </div>
        <div className="controls">
          {data?.status && <span className={statusBadgeClass(data.status)}>{data.status}</span>}
          {id && (
            <button type="button" onClick={refresh} disabled={refreshing || !connected}>
              {refreshing ? "Refreshing..." : "Refresh"}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {data?.refusedReason && (
        <div className="alert alert-error" role="alert">
          {data.refusedReason}
        </div>
      )}

      {data && (
        <div style={{ display: "grid", gap: 8 }}>
          <div className="muted">
            Year: <strong>{data.year ?? "-"}</strong> · Step: <strong>{data.currentStep ?? "-"}</strong>
          </div>

          {data.summary && (
            <div style={{ display: "grid", gap: 6, marginTop: 4 }}>
              <div>
                <strong>Total Orders:</strong> {data.summary.totalOrders} ·{" "}
                <strong>Total Revenue:</strong> PKR {Number(data.summary.totalRevenue).toLocaleString()}
              </div>
              {data.summary.byProduct && data.summary.byProduct.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th>Top Product</th>
                      <th className="num">Revenue (PKR)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.summary.byProduct.slice(0, 5).map((p) => (
                      <tr key={p.product}>
                        <td>{p.product}</td>
                        <td className="num">{Number(p.revenue).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<TaskStatusApp />);
