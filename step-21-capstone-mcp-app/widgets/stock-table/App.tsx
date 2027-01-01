import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { useMcpApp } from "../shared/useMcpApp";

interface StockItem {
  product_id: string;
  sku: string;
  name: string;
  unit_cost: string;
  reorder_point: number;
  current_stock: number;
  primary_supplier_id: string;
  supplier_name: string;
  low_stock: boolean;
}

interface StockPayload {
  items: StockItem[];
  returned: number;
  lowStockCount: number;
}

function StockTableApp() {
  const { data, connected, error } = useMcpApp<StockPayload>("StockTable");
  const [query, setQuery] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);

  const items = (data?.items ?? []).filter((item) => {
    if (onlyLow && !item.low_stock) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      item.sku.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.supplier_name.toLowerCase().includes(q)
    );
  });

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2>Stockroom Stock Levels</h2>
          <p className="subtitle">
            {data
              ? `${data.returned} SKUs · ${data.lowStockCount} low stock`
              : connected
                ? "Loading stock..."
                : "Connecting..."}
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <button
            type="button"
            className={onlyLow ? "primary" : "secondary"}
            onClick={() => setOnlyLow((v) => !v)}
          >
            {onlyLow ? "Showing Low Stock" : "Low Stock Only"}
          </button>
          <input
            type="search"
            placeholder="Filter SKU, product, supplier"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      <table>
        <thead>
          <tr>
            <th>SKU</th>
            <th>Product</th>
            <th>Supplier</th>
            <th className="num">Stock</th>
            <th className="num">Reorder Pt</th>
            <th className="num">Unit Cost</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={7} className="empty">
                No matching SKUs.
              </td>
            </tr>
          ) : (
            items.map((item) => (
              <tr key={item.product_id}>
                <td>{item.sku}</td>
                <td>{item.name}</td>
                <td>{item.supplier_name}</td>
                <td className="num">{item.current_stock}</td>
                <td className="num">{item.reorder_point}</td>
                <td className="num">PKR {Number(item.unit_cost).toLocaleString()}</td>
                <td>
                  <span className="badge">
                    {item.low_stock ? "LOW STOCK" : "OK"}
                  </span>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StockTableApp />);
