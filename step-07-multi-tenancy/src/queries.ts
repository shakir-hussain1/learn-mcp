import type { BusinessQuestion } from "./schemas.ts";

export interface QuestionSpec {
  description: string;
  sql: string;
  usesLimit?: boolean;
}

// Every query is fixed, reviewed, parameterized, and strictly scoped by org_id = $1.
// No SQL is ever accepted from the model.
export const BUSINESS_QUERY_MAP: Record<BusinessQuestion, QuestionSpec> = {
  monthly_revenue: {
    description: "Total sales revenue and order count per month (3NF tables).",
    sql: `
      SELECT
        to_char(o.order_date, 'YYYY-MM') AS month,
        COUNT(DISTINCT o.order_id)::int AS orders,
        SUM(oi.unit_price * oi.quantity)::numeric(12, 2) AS revenue
      FROM orders o
      JOIN order_items oi
        ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY month
      ORDER BY month ASC
      LIMIT $2`,
    usesLimit: true,
  },
  top_products: {
    description: "Top products ranked by total revenue.",
    sql: `
      SELECT
        p.product_id,
        p.name AS product_name,
        c.name AS category_name,
        SUM(oi.quantity)::int AS units_sold,
        SUM(oi.unit_price * oi.quantity)::numeric(12, 2) AS revenue
      FROM order_items oi
      JOIN products p
        ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories c
        ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY p.product_id, p.name, c.name
      ORDER BY revenue DESC
      LIMIT $2`,
    usesLimit: true,
  },
  best_customers: {
    description: "Customers ranked by total spend.",
    sql: `
      SELECT
        cu.customer_id,
        cu.name AS customer_name,
        cu.city,
        COUNT(DISTINCT o.order_id)::int AS orders,
        SUM(oi.unit_price * oi.quantity)::numeric(12, 2) AS total_spend
      FROM customers cu
      JOIN orders o
        ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
      JOIN order_items oi
        ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE cu.org_id = $1
      GROUP BY cu.customer_id, cu.name, cu.city
      ORDER BY total_spend DESC
      LIMIT $2`,
    usesLimit: true,
  },
  revenue_by_category: {
    description: "Total revenue and units sold grouped by product category.",
    sql: `
      SELECT
        c.name AS category_name,
        SUM(oi.quantity)::int AS units_sold,
        SUM(oi.unit_price * oi.quantity)::numeric(12, 2) AS revenue
      FROM order_items oi
      JOIN products p
        ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories c
        ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY c.name
      ORDER BY revenue DESC
      LIMIT $2`,
    usesLimit: true,
  },
  revenue_by_city: {
    description: "Total revenue grouped by canonical customer city.",
    sql: `
      SELECT
        cu.city,
        COUNT(DISTINCT o.order_id)::int AS orders,
        SUM(oi.unit_price * oi.quantity)::numeric(12, 2) AS revenue
      FROM customers cu
      JOIN orders o
        ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
      JOIN order_items oi
        ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE cu.org_id = $1
      GROUP BY cu.city
      ORDER BY revenue DESC
      LIMIT $2`,
    usesLimit: true,
  },
  average_order_value: {
    description: "Average, minimum, and maximum order total.",
    sql: `
      WITH order_totals AS (
        SELECT
          o.order_id,
          SUM(oi.unit_price * oi.quantity) AS total
        FROM orders o
        JOIN order_items oi
          ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE o.org_id = $1
        GROUP BY o.order_id
      )
      SELECT
        COUNT(*)::int AS total_orders,
        AVG(total)::numeric(12, 2) AS avg_order_value,
        MIN(total)::numeric(12, 2) AS min_order_value,
        MAX(total)::numeric(12, 2) AS max_order_value
      FROM order_totals`,
  },
  order_count_by_customer: {
    description: "Number of orders placed by each customer.",
    sql: `
      SELECT
        cu.name AS customer_name,
        cu.city,
        COUNT(o.order_id)::int AS order_count
      FROM customers cu
      LEFT JOIN orders o
        ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
      WHERE cu.org_id = $1
      GROUP BY cu.customer_id, cu.name, cu.city
      ORDER BY order_count DESC, cu.name ASC
      LIMIT $2`,
    usesLimit: true,
  },
  discount_vs_catalog: {
    description:
      "Total discount given compared to current products.catalog_price (shows why order_items.unit_price is kept on purpose).",
    sql: `
      SELECT
        p.name AS product_name,
        p.catalog_price,
        ROUND(AVG(oi.unit_price), 2) AS avg_sale_price,
        SUM((p.catalog_price - oi.unit_price) * oi.quantity)::numeric(12, 2) AS total_discount_given
      FROM order_items oi
      JOIN products p
        ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      WHERE oi.org_id = $1
      GROUP BY p.product_id, p.name, p.catalog_price
      ORDER BY total_discount_given DESC
      LIMIT $2`,
    usesLimit: true,
  },
  largest_single_orders: {
    description: "Largest individual orders ranked by total value.",
    sql: `
      SELECT
        o.order_id,
        o.order_date,
        cu.name AS customer_name,
        SUM(oi.unit_price * oi.quantity)::numeric(12, 2) AS order_total
      FROM orders o
      JOIN customers cu
        ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      JOIN order_items oi
        ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY o.order_id, o.order_date, cu.name
      ORDER BY order_total DESC
      LIMIT $2`,
    usesLimit: true,
  },
  customer_city_anomalies: {
    description:
      "Shows any customers with conflicting cities (returns 0 rows in 3NF, unlike staging.flat_sales).",
    sql: `
      SELECT
        customer_id,
        name AS customer_name,
        COUNT(DISTINCT city)::int AS distinct_cities,
        string_agg(DISTINCT city, ', ' ORDER BY city) AS cities
      FROM customers
      WHERE org_id = $1
      GROUP BY customer_id, name
      HAVING COUNT(DISTINCT city) > 1`,
  },
};

export const FLAT_COMPARISON_QUERIES = {
  revenue_by_city: {
    sql: `
      SELECT
        customer_city AS city,
        COUNT(DISTINCT order_id)::int AS orders,
        SUM(COALESCE(unit_price, 0) * COALESCE(quantity, 0))::numeric(12, 2) AS revenue
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY customer_city
      ORDER BY revenue DESC`,
    explanation:
      "In staging.flat_sales, Karachi Foods was updated inconsistently ('Karachi' on most rows, 'Hyderabad' on ORD-1005 and ORD-1021). That splits one customer's revenue across two cities. In 3NF, customers.city lives in one place, so Hyderabad disappears and Karachi gets the true total.",
  },
  customer_city_anomalies: {
    sql: `
      SELECT
        customer_id,
        customer_name,
        COUNT(DISTINCT customer_city)::int AS distinct_cities,
        string_agg(DISTINCT customer_city, ', ' ORDER BY customer_city) AS cities
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY customer_id, customer_name
      HAVING COUNT(DISTINCT customer_city) > 1`,
    explanation:
      "Update anomaly: staging.flat_sales repeats customer_city on every order line, so Karachi Foods ended up with both 'Hyderabad' and 'Karachi'. The normalized customers table stores each customer's city once, so it returns 0 anomalies.",
  },
  top_products: {
    sql: `
      SELECT
        COALESCE(product_name, product_cell) AS product_label,
        SUM(COALESCE(quantity, 0))::int AS units_sold,
        SUM(COALESCE(unit_price, 0) * COALESCE(quantity, 0))::numeric(12, 2) AS revenue
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY COALESCE(product_name, product_cell)
      ORDER BY revenue DESC
      LIMIT 10`,
    explanation:
      "1NF violation: staging.flat_sales stuffs two products into one cell on ORD-1007 ('Cooking Oil 5L, Dish Soap 1L') and ORD-1013 ('Wheat Flour 20kg, Black Tea 1kg'). Those lines appear as bogus combo labels instead of rolling into real product totals.",
  },
  monthly_revenue: {
    sql: `
      SELECT
        to_char(order_date, 'YYYY-MM') AS month,
        COUNT(DISTINCT order_id)::int AS orders,
        SUM(COALESCE(unit_price, 0) * COALESCE(quantity, 0))::numeric(12, 2) AS revenue
      FROM staging.flat_sales
      WHERE org_id = $1
      GROUP BY month
      ORDER BY month ASC`,
    explanation:
      "Because ORD-1007 and ORD-1013 pack two products into one row with only a single unit_price and quantity, April and July totals in staging.flat_sales diverge from the normalized 3NF order_items rows.",
  },
} as const;
