import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { useMcpApp } from "../shared/useMcpApp";

interface SalesKpisPayload {
  period: string;
  periodLabel: string;
  totalRevenue: string;
  orderCount: number;
  averageOrderValue: string;
  topProduct: string | null;
  topCustomer: string | null;
}

function KpiCardApp() {
  const { data, connected, error } = useMcpApp<SalesKpisPayload>("SalesKpiCard");

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2>Sales KPIs</h2>
          <p className="subtitle">
            {data ? data.periodLabel : connected ? "Loading metrics..." : "Connecting..."}
          </p>
        </div>
        <span className="badge">Live Neon</span>
      </div>

      {error && <div className="error">{error}</div>}

      {data ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: "12px",
            marginTop: "12px",
          }}
        >
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Total Revenue</div>
            <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "4px" }}>
              PKR {Number(data.totalRevenue).toLocaleString()}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Orders</div>
            <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "4px" }}>
              {data.orderCount}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Avg Order Value</div>
            <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "4px" }}>
              PKR {Number(data.averageOrderValue).toLocaleString()}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Top Customer</div>
            <div style={{ fontSize: "15px", fontWeight: 600, marginTop: "4px" }}>
              {data.topCustomer ?? "—"}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Top Product</div>
            <div style={{ fontSize: "15px", fontWeight: 600, marginTop: "4px" }}>
              {data.topProduct ?? "—"}
            </div>
          </div>
        </div>
      ) : (
        <p className="subtitle" style={{ marginTop: "12px" }}>
          Waiting for KPI summary...
        </p>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<KpiCardApp />);
