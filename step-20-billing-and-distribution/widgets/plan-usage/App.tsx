import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { useMcpApp } from "../shared/useMcpApp";

interface PlanUsagePayload {
  company: string;
  planTier: string;
  planName: string;
  status: string;
  month: string;
  used: number;
  limit: number;
  remaining: number;
  upgradeNote: string;
}

function PlanUsageApp() {
  const { data, connected, error } = useMcpApp<PlanUsagePayload>("PlanUsage");
  const pct = data && data.limit > 0 ? Math.min(100, Math.round((data.used / data.limit) * 100)) : 0;

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2>Plan & Monthly Usage</h2>
          <p className="subtitle">
            {data ? `${data.company} · ${data.month}` : connected ? "Loading plan..." : "Connecting..."}
          </p>
        </div>
        {data && <span className="badge">{data.planName} ({data.status})</span>}
      </div>

      {error && <div className="error">{error}</div>}

      {data ? (
        <div style={{ marginTop: "12px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
            <span>API & Tool Calls</span>
            <strong>{data.used} / {data.limit}</strong>
          </div>
          <div
            style={{
              height: "10px",
              background: "var(--border)",
              borderRadius: "999px",
              overflow: "hidden",
              marginTop: "6px",
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: "100%",
                background: pct >= 90 ? "#dc2626" : "#2563eb",
              }}
            />
          </div>
          <p className="subtitle" style={{ marginTop: "10px" }}>
            Remaining this month: {data.remaining} calls. {data.upgradeNote}
          </p>
        </div>
      ) : (
        <p className="subtitle" style={{ marginTop: "12px" }}>
          Waiting for plan details...
        </p>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<PlanUsageApp />);
