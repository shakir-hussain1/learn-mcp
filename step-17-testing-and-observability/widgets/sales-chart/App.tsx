import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { parseToolPayload, useMcpApp, type McpToolResult } from "../shared/useMcpApp";

type GroupBy = "month" | "product" | "customer";

interface SalesSummaryPayload {
  groupBy: GroupBy;
  description: string;
  rows: Array<Record<string, unknown>>;
}

function getRowLabel(row: Record<string, unknown>): string {
  return String(
    row.month ?? row.product_name ?? row.name ?? row.customer_name ?? row.product_id ?? "Item",
  );
}

function getRowRevenue(row: Record<string, unknown>): number {
  const raw = row.revenue ?? row.total_revenue ?? row.total_spent ?? row.order_total ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
}

function SalesChartApp() {
  const { app, data, setData, connected, error, setError } =
    useMcpApp<SalesSummaryPayload>("SalesChart");
  const [switching, setSwitching] = useState(false);

  async function switchGroup(groupBy: GroupBy) {
    if (!app || switching) return;
    setSwitching(true);
    try {
      const res = (await app.callServerTool({
        name: "get_sales_summary",
        arguments: { groupBy, limit: 10 },
      })) as McpToolResult<SalesSummaryPayload>;
      const next = parseToolPayload<SalesSummaryPayload>(res);
      if (next) setData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load chart");
    } finally {
      setSwitching(false);
    }
  }

  const rows = data?.rows ?? [];
  const maxRevenue = Math.max(1, ...rows.map(getRowRevenue));
  const totalRevenue = rows.reduce((sum, r) => sum + getRowRevenue(r), 0);

  return (
    <div className="card">
      <div className="header">
        <div>
          <h1 className="title">Sales Summary Chart</h1>
          <span className="muted">
            {data
              ? `${data.description} · Total: PKR ${totalRevenue.toLocaleString()}`
              : connected
                ? "Waiting for sales data..."
                : "Connecting..."}
          </span>
        </div>
        <div className="controls" role="group" aria-label="Group sales by">
          {(["month", "product", "customer"] as GroupBy[]).map((g) => (
            <button
              key={g}
              type="button"
              className={data?.groupBy === g ? "primary" : ""}
              disabled={switching}
              onClick={() => switchGroup(g)}
            >
              By {g}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="muted">No sales rows to chart yet.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map((row, idx) => {
            const label = getRowLabel(row);
            const rev = getRowRevenue(row);
            const pct = Math.max(2, Math.round((rev / maxRevenue) * 100));
            return (
              <div
                key={`${label}-${idx}`}
                tabIndex={0}
                aria-label={`${label}: PKR ${rev.toLocaleString()}`}
                style={{ display: "grid", gridTemplateColumns: "160px 1fr 110px", gap: 8, alignItems: "center" }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {label}
                </span>
                <div
                  style={{
                    background: "var(--border)",
                    borderRadius: 4,
                    height: 18,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: "100%",
                      background: "var(--accent)",
                      borderRadius: 4,
                    }}
                  />
                </div>
                <span className="num">PKR {rev.toLocaleString()}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChartApp />);
