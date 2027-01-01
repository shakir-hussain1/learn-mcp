import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { useMcpApp } from "../shared/useMcpApp";

interface PoSummary {
  po_id: string;
  supplier_id: string;
  supplier_name: string;
  status: string;
  total_cost: string;
  notes: string;
  created_at: string;
  items: Array<{
    product_id: string;
    product_name: string;
    quantity: number;
    unit_cost: string;
  }>;
}

interface PoListPayload {
  purchaseOrders?: PoSummary[];
  poId?: string;
  supplierId?: string;
  status?: string;
  totalCost?: string;
  itemCount?: number;
}

function PoCardApp() {
  const { data, connected, error } = useMcpApp<PoListPayload>("PoCard");

  const list: PoSummary[] = data?.purchaseOrders
    ? data.purchaseOrders
    : data?.poId
      ? [
          {
            po_id: data.poId,
            supplier_id: data.supplierId ?? "",
            supplier_name: data.supplierId ?? "Supplier",
            status: data.status ?? "pending_approval",
            total_cost: data.totalCost ?? "0.00",
            notes: "",
            created_at: new Date().toISOString(),
            items: [],
          },
        ]
      : [];

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2>Purchase Orders</h2>
          <p className="subtitle">
            {connected ? `${list.length} purchase order(s)` : "Connecting..."}
          </p>
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      <div style={{ display: "grid", gap: "10px", marginTop: "10px" }}>
        {list.length === 0 ? (
          <p className="subtitle">No purchase orders found.</p>
        ) : (
          list.map((po) => (
            <div
              key={po.po_id}
              style={{
                padding: "12px",
                borderRadius: "8px",
                border: "1px solid var(--border)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>{po.po_id} · {po.supplier_name}</strong>
                <span className="badge">{po.status}</span>
              </div>
              <div className="subtitle" style={{ marginTop: "4px" }}>
                Total: PKR {Number(po.total_cost).toLocaleString()}
                {po.notes ? ` · ${po.notes}` : ""}
              </div>
              {po.items.length > 0 && (
                <ul style={{ margin: "6px 0 0 18px", fontSize: "13px" }}>
                  {po.items.map((it) => (
                    <li key={`${po.po_id}-${it.product_id}`}>
                      {it.product_name} ({it.product_id}) × {it.quantity}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<PoCardApp />);
