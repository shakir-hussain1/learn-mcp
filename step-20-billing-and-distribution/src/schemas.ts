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

export const listOrdersInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(10),
  cursor: z.string().trim().min(1).max(200).optional(),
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
  groupBy: z.enum(["month", "product", "customer"]),
  limit: z.number().int().min(1).max(50).optional().default(12),
});

export const getSalesSummaryOutputSchema = z.object({
  groupBy: z.enum(["month", "product", "customer"]),
  description: z.string(),
  rows: z.array(z.record(z.string(), z.unknown())),
});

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

// Events extension - order.created and sales.threshold_reached (Step 15)
export const orderCreatedPayloadSchema = z.object({
  eventId: z.string().uuid(),
  orderId: z.string(),
  total: z.string(),
  customerName: z.string(),
});

export const salesThresholdReachedPayloadSchema = z.object({
  eventId: z.string().uuid(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  total: z.string(),
  threshold: z.string(),
});

export const listRecentEventsInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(20),
  eventType: z.enum(["order.created", "sales.threshold_reached"]).optional(),
});

export const listRecentEventsOutputSchema = z.object({
  events: z.array(
    z.object({
      eventId: z.string(),
      eventName: z.string(),
      status: z.string(),
      createdAt: z.string(),
      payload: z.record(z.string(), z.unknown()),
      suggestedNextAction: z.string(),
    }),
  ),
  returned: z.number().int(),
  note: z.string(),
});

export const setSalesThresholdInputSchema = z.object({
  thresholdPkr: z
    .number()
    .positive("Threshold must be a positive amount in PKR.")
    .max(100_000_000)
    .describe("Monthly sales threshold in PKR that triggers sales.threshold_reached."),
});

export const setSalesThresholdOutputSchema = z.object({
  company: z.string(),
  thresholdPkr: z.string(),
});

// Semantic search & pgvector tools (Step 08)

export const searchSalesPolicyInputSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, "Question must be at least 3 characters.")
    .max(500, "Question must be 500 characters or fewer.")
    .describe("Natural-language question about sales policies, discounts, returns, or credit terms."),
});

export const citedPassageSchema = z.object({
  document: z.string(),
  title: z.string(),
  line: z.number().int(),
  content: z.string(),
  similarity: z.number(),
});

export const searchSalesPolicyOutputSchema = z.object({
  question: z.string(),
  abstained: z.boolean(),
  threshold: z.number(),
  message: z.string(),
  passages: z.array(citedPassageSchema),
});

export const findProductsInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(2, "Query must be at least 2 characters.")
    .max(300, "Query must be 300 characters or fewer.")
    .describe("Natural-language description of the product you are looking for."),
  limit: z.number().int().min(1).max(10).optional().default(5),
});

export const findProductsOutputSchema = z.object({
  query: z.string(),
  products: z.array(
    z.object({
      productId: z.string(),
      name: z.string(),
      category: z.string(),
      catalogPrice: z.string(),
      description: z.string(),
      similarity: z.number(),
    }),
  ),
});

export const addPolicyDocumentInputSchema = z.object({
  documentId: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9._-]{1,63}$/i, "Use a simple filename like 'shipping.md'.")
    .describe("Document identifier (e.g. 'discounts.md' or 'shipping.md')."),
  title: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .describe("Human-readable policy document title."),
  content: z
    .string()
    .trim()
    .min(10, "Document content must be at least 10 characters.")
    .max(12000, "Document content must be 12,000 characters or fewer.")
    .describe("Policy rules, one rule per line."),
});

export const addPolicyDocumentOutputSchema = z.object({
  documentId: z.string(),
  title: z.string(),
  passagesStored: z.number().int(),
  dimensions: z.number().int(),
});

export const openOrderFormInputSchema = z.object({});

export const openOrderFormOutputSchema = z.object({
  customers: z.array(
    z.object({
      customer_id: z.string(),
      name: z.string(),
    }),
  ),
  products: z.array(
    z.object({
      product_id: z.string(),
      name: z.string(),
      catalog_price: z.string(),
    }),
  ),
});

export const createOrderInputSchema = z.object({
  customerId: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .describe("Customer ID (e.g. 'CUST-01') belonging to your company."),
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1).max(32),
        quantity: z.number().int().min(1).max(1000),
      }),
    )
    .min(1)
    .max(20)
    .describe("One or more line items to include in the order."),
});

export const createOrderOutputSchema = z.object({
  orderId: z.string(),
  customerId: z.string(),
  totalAmount: z.string(),
  itemCount: z.number().int(),
});

export const updateCompanyPlaybookInputSchema = z.object({
  salesTargets: z
    .string()
    .trim()
    .min(5, "Sales targets must be at least 5 characters.")
    .max(500, "Sales targets must be 500 characters or fewer.")
    .describe("Plain-text sales targets for your company."),
  productTerms: z
    .string()
    .trim()
    .min(5, "Product terms must be at least 5 characters.")
    .max(500, "Product terms must be 500 characters or fewer.")
    .describe("Plain-text product and delivery terms for your company."),
  signOffSteps: z
    .string()
    .trim()
    .min(5, "Sign-off steps must be at least 5 characters.")
    .max(500, "Sign-off steps must be 500 characters or fewer.")
    .describe("Plain-text sign-off steps for your company."),
});

export const updateCompanyPlaybookOutputSchema = z.object({
  company: z.string(),
  salesTargets: z.string(),
  productTerms: z.string(),
  signOffSteps: z.string(),
  digestChangedNote: z.string(),
});

const draftItemSchema = z.object({
  productId: z.string().trim().min(1).max(32),
  quantity: z.number().int().min(1).max(1000),
});

export const addToDraftInputSchema = z.object({
  customerId: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .describe("Customer ID (e.g. 'CUST-01') for the draft order."),
  items: z
    .array(draftItemSchema)
    .min(1)
    .max(20)
    .describe("One or more items to add or increment in your draft order."),
});

export const draftOutputSchema = z.object({
  hasDraft: z.boolean(),
  customerId: z.string().nullable(),
  items: z.array(draftItemSchema),
  updatedAt: z.string().nullable(),
});

export const viewDraftInputSchema = z.object({});

export const clearDraftInputSchema = z.object({});

export const clearDraftOutputSchema = z.object({
  cleared: z.boolean(),
});

export const submitDraftInputSchema = z.object({});

export const bulkImportOrdersInputSchema = z.object({
  csv: z
    .string()
    .trim()
    .min(10, "CSV text is required.")
    .max(200_000, "CSV must be 200,000 characters or fewer.")
    .describe("CSV text with header customer_id,product_id,quantity,order_date."),
});

export const bulkImportOrdersOutputSchema = z.object({
  importId: z.string(),
  status: z.string(),
  totalRows: z.number().int(),
  batchesQueued: z.number().int(),
});

export const getImportStatusInputSchema = z.object({
  importId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .describe("The importId returned by bulk_import_orders."),
});

export const getImportStatusOutputSchema = z.object({
  importId: z.string(),
  status: z.string(),
  finished: z.boolean(),
  totalRows: z.number().int(),
  doneRows: z.number().int(),
  failedRows: z.number().int(),
  refusedReason: z.string().nullable(),
  failures: z.array(
    z.object({
      rowNumber: z.number().int(),
      reason: z.string(),
    }),
  ),
  failuresTruncated: z.boolean(),
});

export const startSalesReportInputSchema = z.object({
  year: z
    .number()
    .int()
    .min(2000)
    .max(2100)
    .default(2026)
    .describe("Calendar year for the sales report (e.g. 2026)."),
  months: z
    .number()
    .int()
    .min(1)
    .max(36)
    .default(12)
    .describe("Number of months to include (values > 12 trigger an input_required confirmation)."),
});

export const startSalesReportOutputSchema = z.object({
  runId: z.string(),
  year: z.number().int(),
  status: z.string(),
});

export const getReportStatusInputSchema = z.object({
  runId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe("The Workflow runId returned by start_sales_report."),
});

export const getReportStatusOutputSchema = z.object({
  runId: z.string(),
  year: z.number().int(),
  status: z.string(),
  currentStep: z.string(),
  workflowStatus: z.string(),
  refusedReason: z.string().nullable(),
  summary: z.unknown().nullable(),
});

export const approveReportInputSchema = z.object({
  runId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe("The Workflow runId waiting for admin approval."),
  approved: z.boolean().default(true).describe("True to approve and publish, false to reject."),
  note: z.string().trim().max(300).optional().describe("Optional approval or rejection note."),
});

export const approveReportOutputSchema = z.object({
  runId: z.string(),
  eventSent: z.boolean(),
  approved: z.boolean(),
});

// Security hardening tools (Step 16)

export const cancelOrderInputSchema = z.object({
  orderId: z
    .string()
    .trim()
    .regex(/^ORD-[A-Z0-9-]{4,32}$/, "Use a valid order ID like 'ORD-1234ABCD'.")
    .describe("Order ID to permanently cancel."),
  confirmationToken: z
    .string()
    .trim()
    .min(10)
    .max(2048)
    .optional()
    .describe("Sealed confirmation token returned by the first cancel_order call (two-call fallback for clients without form elicitation)."),
  confirmOrderId: z
    .string()
    .trim()
    .max(64)
    .optional()
    .describe("Type the exact orderId to confirm permanent cancellation."),
});

export const cancelOrderOutputSchema = z.object({
  orderId: z.string(),
  status: z.enum(["confirmation_required", "cancelled"]),
  confirmationToken: z.string().optional(),
  message: z.string(),
});

export const listAuditLogsInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(20),
});

export const listAuditLogsOutputSchema = z.object({
  logs: z.array(
    z.object({
      id: z.string(),
      userId: z.string(),
      toolName: z.string(),
      outcome: z.string(),
      detail: z.string(),
      createdAt: z.string(),
    }),
  ),
  returned: z.number().int(),
});

// Intent-driven generative UI KPI card (Step 19)

export const getSalesKpisInputSchema = z.object({
  period: z
    .enum(["this_year", "last_quarter", "this_month", "all"])
    .optional()
    .default("this_year")
    .describe("Time window for executive KPI headline metrics."),
});

export const getSalesKpisOutputSchema = z.object({
  period: z.enum(["this_year", "last_quarter", "this_month", "all"]),
  periodLabel: z.string(),
  totalRevenue: z.string(),
  orderCount: z.number().int(),
  averageOrderValue: z.string(),
  topProduct: z.string().nullable(),
  topCustomer: z.string().nullable(),
});

// Billing & Plan tools (Step 20)

export const getMyPlanInputSchema = z.object({});

export const getMyPlanOutputSchema = z.object({
  company: z.string(),
  planTier: z.enum(["free", "pro", "team"]),
  planName: z.string(),
  status: z.enum(["active", "past_due", "cancelled"]),
  month: z.string(),
  used: z.number().int(),
  limit: z.number().int(),
  remaining: z.number().int(),
  upgradeNote: z.string(),
});

export const upgradePlanInputSchema = z.object({
  targetPlan: z
    .enum(["pro", "team"])
    .default("pro")
    .describe("Target subscription plan to upgrade to ('pro' or 'team')."),
});

export const upgradePlanOutputSchema = z.object({
  company: z.string(),
  targetPlan: z.enum(["pro", "team"]),
  sessionId: z.string(),
  checkoutUrl: z.string().url(),
  message: z.string(),
});
