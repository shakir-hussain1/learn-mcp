import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { useMcpApp } from "../shared/useMcpApp";

interface InventoryKpisPayload {
  company: string;
  totalSkus: number;
  lowStockSkus: number;
  totalStockValue: string;
  pendingPoCount: number;
  pendingPoValue: string;
}

function InventoryKpisApp() {
  const { data, connected, error } = useMcpApp<InventoryKpisPayload>("InventoryKpis");

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2>Inventory KPIs</h2>
          <p className="subtitle">
            {data ? data.company : connected ? "Loading inventory metrics..." : "Connecting..."}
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
            <div className="subtitle">Total Stock Value</div>
            <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "4px" }}>
              PKR {Number(data.totalStockValue).toLocaleString()}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Active SKUs</div>
            <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "4px" }}>
              {data.totalSkus}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Low-Stock SKUs</div>
            <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "4px", color: data.lowStockSkus > 0 ? "#dc2626" : "inherit" }}>
              {data.lowStockSkus}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)" }}>
            <div className="subtitle">Pending POs</div>
            <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "4px" }}>
              {data.pendingPoCount} (PKR {Number(data.pendingPoValue).toLocaleString()})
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

createRoot(document.getElementById("root")!).render(<InventoryKpisApp />);
