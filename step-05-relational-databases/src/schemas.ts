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
