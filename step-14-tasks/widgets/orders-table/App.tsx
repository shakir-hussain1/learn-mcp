import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { parseToolPayload, useMcpApp, type McpToolResult } from "../shared/useMcpApp";

interface OrderRow {
  order_id: string;
  order_date: string;
  customer_id: string;
  customer_name: string;
  item_count: number;
  order_total: string;
}

interface OrdersPayload {
  orders: OrderRow[];
  returned: number;
  nextCursor: string | null;
}

function OrdersTableApp() {
  const { app, data, setData, connected, error, setError } = useMcpApp<OrdersPayload>("OrdersTable");
  const [search, setSearch] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);

  const filtered = useMemo(() => {
    const rows = data?.orders ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.order_id.toLowerCase().includes(q) ||
        r.customer_name.toLowerCase().includes(q) ||
        r.order_date.includes(q),
    );
  }, [data, search]);

  async function loadMore() {
    if (!app || !data?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = (await app.callServerTool({
        name: "list_orders",
        arguments: { cursor: data.nextCursor, limit: 10 },
      })) as McpToolResult<OrdersPayload>;
      const next = parseToolPayload<OrdersPayload>(res);
      if (next) {
        setData({
          orders: [...data.orders, ...next.orders],
          returned: data.orders.length + next.orders.length,
          nextCursor: next.nextCursor,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load next page");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="card">
      <div className="header">
        <div>
          <h1 className="title">Company Orders</h1>
          <span className="muted">
            {data ? `Showing ${filtered.length} of ${data.orders.length} loaded` : connected ? "Waiting for orders..." : "Connecting..."}
          </span>
        </div>
        <div className="controls">
          <label htmlFor="order-search" className="muted">
            Filter
          </label>
          <input
            id="order-search"
            type="search"
            placeholder="Order ID, customer, date..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {!data ? (
        <p className="muted">No orders loaded yet.</p>
      ) : filtered.length === 0 ? (
        <p className="muted">No matching orders found.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Order ID</th>
                <th>Date</th>
                <th>Customer</th>
                <th className="num">Items</th>
                <th className="num">Total (PKR)</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((o) => (
                <tr key={o.order_id}>
                  <td>
                    <code>{o.order_id}</code>
                  </td>
                  <td>{o.order_date}</td>
                  <td>{o.customer_name}</td>
                  <td className="num">{o.item_count}</td>
                  <td className="num">{Number(o.order_total).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data?.nextCursor && (
        <div style={{ marginTop: 10, display: "flex", justifyContent: "flex-end" }}>
          <button type="button" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? "Loading..." : "Load next page"}
          </button>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrdersTableApp />);
