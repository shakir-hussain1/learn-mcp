import { z } from "zod";

export const BUSINESS_QUESTIONS = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_category",
  "revenue_by_city",
  "average_order_value",
  "order_count_by_customer",
  "discount_vs_catalog",
  "largest_single_orders",
  "customer_city_anomalies",
] as const;

export const businessQuestionSchema = z.enum(BUSINESS_QUESTIONS);
export type BusinessQuestion = z.infer<typeof businessQuestionSchema>;

export const describeSchemaInputSchema = z.object({
  includeStaging: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "If true, also describe the legacy staging.flat_sales table for comparison.",
    ),
});

export const describeSchemaOutputSchema = z.object({
  tables: z.array(
    z.object({
      schema: z.string(),
      table: z.string(),
      columns: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          nullable: z.boolean(),
        }),
      ),
      primaryKey: z.array(z.string()),
      foreignKeys: z.array(z.string()),
    }),
  ),
});

export const answerBusinessQuestionInputSchema = z.object({
  question: businessQuestionSchema.describe(
    "Named business question to run as a fixed, parameterized SQL query scoped to your company.",
  ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(10)
    .describe("Maximum number of rows to return (1 to 50)."),
});

export const answerBusinessQuestionOutputSchema = z.object({
  question: businessQuestionSchema,
  description: z.string(),
  rowCount: z.number().int(),
  rows: z.array(z.record(z.string(), z.unknown())),
});

export const compareDesignsInputSchema = z.object({
  question: z
    .enum([
      "revenue_by_city",
      "customer_city_anomalies",
      "top_products",
      "monthly_revenue",
    ])
    .describe(
      "Question to run against BOTH staging.flat_sales and the normalized 3NF tables.",
    ),
});

export const compareDesignsOutputSchema = z.object({
  question: z.string(),
  flatRows: z.array(z.record(z.string(), z.unknown())),
  normalizedRows: z.array(z.record(z.string(), z.unknown())),
  anomaliesExplained: z.string(),
});

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format.");

export const listOrdersInputSchema = z.object({
  startDate: isoDateSchema
    .optional()
    .describe("Filter orders on or after this date (YYYY-MM-DD)."),
  endDate: isoDateSchema
    .optional()
    .describe("Filter orders on or before this date (YYYY-MM-DD)."),
  customerId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("Optional customer ID filter (e.g. 'CUST-01')."),
  productId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("Optional product ID filter (e.g. 'PROD-01')."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(10)
    .describe("Maximum orders per page (1 to 50)."),
  cursor: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Pagination cursor returned by a previous list_orders call."),
});

export const orderSummaryItemSchema = z.object({
  order_id: z.string(),
  order_date: z.string(),
  customer_id: z.string(),
  customer_name: z.string(),
  item_count: z.number().int(),
  order_total: z.string(),
});

export const listOrdersOutputSchema = z.object({
  orders: z.array(orderSummaryItemSchema),
  returned: z.number().int(),
  nextCursor: z.string().nullable(),
});

export const getSalesSummaryInputSchema = z.object({
  groupBy: z
    .enum(["month", "product", "customer"])
    .describe("Aggregate sales totals by 'month', 'product', or 'customer'."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(12)
    .describe("Maximum rows to return (1 to 50)."),
});

export const getSalesSummaryOutputSchema = z.object({
  groupBy: z.enum(["month", "product", "customer"]),
  description: z.string(),
  rows: z.array(z.record(z.string(), z.unknown())),
});

export const createOrderLineSchema = z.object({
  productId: z
    .string()
    .trim()
    .min(1, "productId is required.")
    .max(64)
    .describe("Existing product ID from products (e.g. 'PROD-01')."),
  quantity: z
    .number()
    .int()
    .min(1, "Quantity must be at least 1.")
    .max(10000, "Quantity must be 10,000 or fewer.")
    .describe("Positive whole number of units ordered."),
});

export const createOrderInputSchema = z.object({
  customerId: z
    .string()
    .trim()
    .min(1, "customerId is required.")
    .max(64)
    .describe("Existing customer ID from customers (e.g. 'CUST-01')."),
  orderDate: isoDateSchema
    .optional()
    .describe("Optional order date (YYYY-MM-DD). Defaults to today in UTC."),
  items: z
    .array(createOrderLineSchema)
    .min(1, "At least one order item is required.")
    .max(50, "An order can have at most 50 line items.")
    .describe("Line items to insert atomically inside one transaction."),
});

export const createOrderOutputSchema = z.object({
  orderId: z.string(),
  customerId: z.string(),
  customerName: z.string(),
  orderDate: z.string(),
  items: z.array(
    z.object({
      productId: z.string(),
      productName: z.string(),
      quantity: z.number().int(),
      unitPrice: z.string(),
      lineTotal: z.string(),
    }),
  ),
  orderTotal: z.string(),
});

// Multi-tenant company tools (Step 07).
// IMPORTANT: NONE of these tools accept a company/org ID or user ID as input.

export const listMyCompaniesInputSchema = z.object({});

export const listMyCompaniesOutputSchema = z.object({
  activeCompany: z.string(),
  activeRole: z.string(),
  companies: z.array(
    z.object({
      name: z.string(),
      role: z.string(),
      isActive: z.boolean(),
    }),
  ),
  switchNote: z.string(),
});

export const companyCurrencySchema = z.enum(["PKR", "USD", "EUR", "GBP", "AED"]);

export const getCompanySettingsInputSchema = z.object({});

export const getCompanySettingsOutputSchema = z.object({
  companyName: z.string(),
  currency: companyCurrencySchema,
  fiscalYearStart: z.string(),
  salesThreshold: z.string(),
  source: z.enum(["cache", "database", "default"]),
});

export const updateCompanySettingsInputSchema = z.object({
  currency: companyCurrencySchema
    .optional()
    .describe("Currency code ('PKR', 'USD', 'EUR', 'GBP', or 'AED')."),
  fiscalYearStart: z
    .string()
    .regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/, "Use MM-DD format.")
    .optional()
    .describe("Fiscal year start in MM-DD format (e.g. '07-01')."),
  salesThreshold: z
    .number()
    .min(0)
    .max(100000000)
    .optional()
    .describe("Large-order alert threshold in the company's currency."),
});

export const updateCompanySettingsOutputSchema = z.object({
  companyName: z.string(),
  currency: companyCurrencySchema,
  fiscalYearStart: z.string(),
  salesThreshold: z.string(),
  cacheInvalidated: z.boolean(),
});

export const inviteMemberInputSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Provide a valid email address.")
    .max(200)
    .describe("Email address of the person to invite to your current company."),
  role: z
    .enum(["member", "admin"])
    .optional()
    .default("member")
    .describe("Role to assign once the invitee accepts ('member' or 'admin')."),
});

export const inviteMemberOutputSchema = z.object({
  invitationId: z.string(),
  email: z.string(),
  role: z.enum(["member", "admin"]),
  status: z.string(),
  note: z.string(),
});

export const removeMemberInputSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Provide a valid email address.")
    .max(200)
    .describe("Email address of the member to remove from your current company."),
});

export const removeMemberOutputSchema = z.object({
  removed: z.boolean(),
  email: z.string(),
  note: z.string(),
});
