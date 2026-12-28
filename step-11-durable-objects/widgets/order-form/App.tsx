import { useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { parseToolPayload, useMcpApp, type McpToolResult } from "../shared/useMcpApp";

interface CustomerOption {
  customer_id: string;
  name: string;
}

interface ProductOption {
  product_id: string;
  name: string;
  catalog_price: string;
}

interface OrderFormPayload {
  customers: CustomerOption[];
  products: ProductOption[];
}

interface CreatedOrderResult {
  orderId: string;
  customerId: string;
  totalAmount: string;
}

function OrderFormApp() {
  const { app, data, connected, error, setError } = useMcpApp<OrderFormPayload>("OrderForm");
  const [customerId, setCustomerId] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<CreatedOrderResult | null>(null);

  const customers = data?.customers ?? [];
  const products = data?.products ?? [];
  const selectedCustomer = customerId || customers[0]?.customer_id || "";
  const selectedProduct = productId || products[0]?.product_id || "";
  const productObj = products.find((p) => p.product_id === selectedProduct);
  const estimatedTotal = productObj ? Number(productObj.catalog_price) * quantity : 0;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!app || !selectedCustomer || !selectedProduct || submitting) return;
    setSubmitting(true);
    setError(null);
    setCreated(null);
    try {
      const res = (await app.callServerTool({
        name: "create_order",
        arguments: {
          customerId: selectedCustomer,
          items: [{ productId: selectedProduct, quantity }],
        },
      })) as McpToolResult<CreatedOrderResult>;

      if (res.isError) {
        setError(res.content?.[0]?.text ?? "Order creation failed.");
      } else {
        const parsed = parseToolPayload<CreatedOrderResult>(res);
        if (parsed) {
          setCreated(parsed);
          await app.updateModelContext({
            content: [
              {
                type: "text",
                text: `User submitted order ${parsed.orderId} for customer ${parsed.customerId}, total PKR ${parsed.totalAmount}.`,
              },
            ],
          });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create order");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card">
      <div className="header">
        <div>
          <h1 className="title">Create Sales Order</h1>
          <span className="muted">
            {connected ? "Calls create_order through the signed-in host session" : "Connecting..."}
          </span>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {created && (
        <div className="alert alert-ok" role="status">
          Order <strong>{created.orderId}</strong> created (Total: PKR{" "}
          {Number(created.totalAmount).toLocaleString()}).
        </div>
      )}

      {!data ? (
        <p className="muted">Loading customers and products...</p>
      ) : (
        <form onSubmit={onSubmit} style={{ display: "grid", gap: 10 }}>
          <label style={{ display: "grid", gap: 4 }}>
            <span className="muted">Customer</span>
            <select
              value={selectedCustomer}
              onChange={(e) => setCustomerId(e.target.value)}
              required
            >
              {customers.map((c) => (
                <option key={c.customer_id} value={c.customer_id}>
                  {c.name} ({c.customer_id})
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: "grid", gap: 4 }}>
            <span className="muted">Product</span>
            <select
              value={selectedProduct}
              onChange={(e) => setProductId(e.target.value)}
              required
            >
              {products.map((p) => (
                <option key={p.product_id} value={p.product_id}>
                  {p.name} — PKR {Number(p.catalog_price).toLocaleString()}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: "grid", gap: 4 }}>
            <span className="muted">Quantity</span>
            <input
              type="number"
              min={1}
              max={1000}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
              required
            />
          </label>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
            <strong>Estimated total: PKR {estimatedTotal.toLocaleString()}</strong>
            <button type="submit" className="primary" disabled={submitting || !connected}>
              {submitting ? "Creating..." : "Create order"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrderFormApp />);
