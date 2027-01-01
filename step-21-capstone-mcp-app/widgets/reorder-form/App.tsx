import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { parseToolPayload, useMcpApp, type McpToolResult } from "../shared/useMcpApp";

interface ReorderFormPayload {
  suppliers: Array<{ supplier_id: string; name: string; min_order_qty: number }>;
  products: Array<{
    product_id: string;
    sku: string;
    name: string;
    unit_cost: string;
    current_stock: number;
    reorder_point: number;
    primary_supplier_id: string;
  }>;
}

function ReorderFormApp() {
  const { app, data, connected, error, setError } =
    useMcpApp<ReorderFormPayload>("ReorderForm");
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState(20);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdMsg, setCreatedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (data?.suppliers?.length && !supplierId) {
      setSupplierId(data.suppliers[0].supplier_id);
    }
    if (data?.products?.length && !productId) {
      setProductId(data.products[0].product_id);
    }
  }, [data, supplierId, productId]);

  const selectedProduct = data?.products?.find((p) => p.product_id === productId);
  const estTotal = selectedProduct ? Number(selectedProduct.unit_cost) * quantity : 0;

  async function submitPo(e: React.FormEvent) {
    e.preventDefault();
    if (!app || submitting || !supplierId || !productId) return;
    setSubmitting(true);
    setCreatedMsg(null);
    setError(null);
    try {
      const res = (await app.callServerTool({
        name: "create_purchase_order",
        arguments: {
          supplierId,
          items: [{ productId, quantity }],
          notes,
        },
      })) as McpToolResult<{ poId: string; totalCost: string; status: string }>;
      const parsed = parseToolPayload<{ poId: string; totalCost: string; status: string }>(res);
      if (parsed) {
        setCreatedMsg(`Created ${parsed.poId} (${parsed.status}) — PKR ${parsed.totalCost}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create purchase order");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2>New Purchase Order (Reorder)</h2>
          <p className="subtitle">
            {connected ? "Calls create_purchase_order through your signed-in session" : "Connecting..."}
          </p>
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {createdMsg && <div className="badge" style={{ marginBottom: "10px" }}>{createdMsg}</div>}

      <form onSubmit={submitPo} style={{ display: "grid", gap: "10px", marginTop: "10px" }}>
        <label>
          Supplier
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {(data?.suppliers ?? []).map((s) => (
              <option key={s.supplier_id} value={s.supplier_id}>
                {s.name} ({s.supplier_id} · MOQ {s.min_order_qty})
              </option>
            ))}
          </select>
        </label>

        <label>
          Product
          <select value={productId} onChange={(e) => setProductId(e.target.value)}>
            {(data?.products ?? []).map((p) => (
              <option key={p.product_id} value={p.product_id}>
                {p.name} ({p.sku}) — Stock: {p.current_stock} / RP: {p.reorder_point}
              </option>
            ))}
          </select>
        </label>

        <label>
          Quantity
          <input
            type="number"
            min={1}
            max={10000}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
          />
        </label>

        <label>
          Notes
          <input
            type="text"
            placeholder="Optional reorder reason"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>Estimated Total: PKR {estTotal.toLocaleString()}</strong>
          <button type="submit" className="primary" disabled={submitting || !data}>
            {submitting ? "Creating PO..." : "Create Purchase Order"}
          </button>
        </div>
      </form>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<ReorderFormApp />);
