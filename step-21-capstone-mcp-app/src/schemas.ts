import { z } from "zod";

export const listStockInputSchema = z.object({
  lowStockOnly: z
    .boolean()
    .optional()
    .default(false)
    .describe("If true, return only SKUs at or below their reorder_point."),
  limit: z.number().int().min(1).max(100).optional().default(50),
});

export const stockItemSchema = z.object({
  product_id: z.string(),
  sku: z.string(),
  name: z.string(),
  unit_cost: z.string(),
  reorder_point: z.number().int(),
  current_stock: z.number().int(),
  primary_supplier_id: z.string(),
  supplier_name: z.string(),
  low_stock: z.boolean(),
});

export const listStockOutputSchema = z.object({
  items: z.array(stockItemSchema),
  returned: z.number().int(),
  lowStockCount: z.number().int(),
});

export const getInventoryKpisInputSchema = z.object({});

export const getInventoryKpisOutputSchema = z.object({
  company: z.string(),
  totalSkus: z.number().int(),
  lowStockSkus: z.number().int(),
  totalStockValue: z.string(),
  pendingPoCount: z.number().int(),
  pendingPoValue: z.string(),
});

export const listSuppliersInputSchema = z.object({});

export const listSuppliersOutputSchema = z.object({
  suppliers: z.array(
    z.object({
      supplier_id: z.string(),
      name: z.string(),
      email: z.string(),
      lead_time_days: z.number().int(),
      min_order_qty: z.number().int(),
    }),
  ),
  returned: z.number().int(),
});

export const listPurchaseOrdersInputSchema = z.object({
  status: z.enum(["pending_approval", "approved", "received", "cancelled"]).optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

export const poSummarySchema = z.object({
  po_id: z.string(),
  supplier_id: z.string(),
  supplier_name: z.string(),
  status: z.string(),
  total_cost: z.string(),
  notes: z.string(),
  created_at: z.string(),
  items: z.array(
    z.object({
      product_id: z.string(),
      product_name: z.string(),
      quantity: z.number().int(),
      unit_cost: z.string(),
    }),
  ),
});

export const listPurchaseOrdersOutputSchema = z.object({
  purchaseOrders: z.array(poSummarySchema),
  returned: z.number().int(),
});

export const openReorderFormInputSchema = z.object({});

export const openReorderFormOutputSchema = z.object({
  suppliers: z.array(
    z.object({
      supplier_id: z.string(),
      name: z.string(),
      min_order_qty: z.number().int(),
    }),
  ),
  products: z.array(
    z.object({
      product_id: z.string(),
      sku: z.string(),
      name: z.string(),
      unit_cost: z.string(),
      current_stock: z.number().int(),
      reorder_point: z.number().int(),
      primary_supplier_id: z.string(),
    }),
  ),
});

export const recordStockMovementInputSchema = z.object({
  productId: z.string().trim().min(1).max(32),
  movementType: z.enum(["in", "out", "adjustment"]),
  quantityDelta: z
    .number()
    .int()
    .refine((n) => n !== 0, "quantityDelta cannot be 0.")
    .describe("Positive for stock in, negative for stock out, non-zero for adjustments."),
  reason: z.string().trim().min(3).max(200),
  idempotencyKey: z
    .string()
    .trim()
    .min(4)
    .max(100)
    .describe("Unique key so duplicate scans/retries never apply the same movement twice."),
});

export const recordStockMovementOutputSchema = z.object({
  movementId: z.string(),
  productId: z.string(),
  newStock: z.number().int(),
  deduplicated: z.boolean(),
});

export const poLineItemInputSchema = z.object({
  productId: z.string().trim().min(1).max(32),
  quantity: z.number().int().min(1).max(10_000),
});

export const createPurchaseOrderInputSchema = z.object({
  supplierId: z.string().trim().min(1).max(32),
  items: z.array(poLineItemInputSchema).min(1).max(20),
  notes: z.string().trim().max(300).optional().default(""),
});

export const createPurchaseOrderOutputSchema = z.object({
  poId: z.string(),
  supplierId: z.string(),
  status: z.string(),
  totalCost: z.string(),
  itemCount: z.number().int(),
});

export const approvePurchaseOrderInputSchema = z.object({
  poId: z.string().trim().regex(/^PO-[A-Z0-9-]{3,32}$/),
});

export const approvePurchaseOrderOutputSchema = z.object({
  poId: z.string(),
  status: z.string(),
});

export const cancelPurchaseOrderInputSchema = z.object({
  poId: z.string().trim().regex(/^PO-[A-Z0-9-]{3,32}$/),
  confirmationToken: z.string().trim().min(10).max(2048).optional(),
  confirmPoId: z.string().trim().max(64).optional(),
});

export const cancelPurchaseOrderOutputSchema = z.object({
  poId: z.string(),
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

// Extra 1: Skills / Playbook fallback
export const getReorderPlaybookInputSchema = z.object({});

export const getReorderPlaybookOutputSchema = z.object({
  company: z.string(),
  reorderRules: z.string(),
  approverRules: z.string(),
  safetyStockDays: z.number().int(),
  reviewChecklist: z.array(z.string()),
});

export const updateReorderPlaybookInputSchema = z.object({
  reorderRules: z.string().trim().min(5).max(500),
  approverRules: z.string().trim().min(5).max(500),
  safetyStockDays: z.number().int().min(1).max(180),
});

export const updateReorderPlaybookOutputSchema = z.object({
  company: z.string(),
  reorderRules: z.string(),
  approverRules: z.string(),
  safetyStockDays: z.number().int(),
});

// Extra 2: Durable Object PO Drafts
export const addToPoDraftInputSchema = z.object({
  supplierId: z.string().trim().min(1).max(32),
  items: z.array(poLineItemInputSchema).min(1).max(20),
});

export const poDraftOutputSchema = z.object({
  hasDraft: z.boolean(),
  supplierId: z.string().nullable(),
  items: z.array(poLineItemInputSchema),
  updatedAt: z.string().nullable(),
});

export const emptyInputSchema = z.object({});

export const clearPoDraftOutputSchema = z.object({
  cleared: z.boolean(),
});

// Extra 3: Queues CSV Stock Import
export const bulkImportStockInputSchema = z.object({
  csv: z
    .string()
    .trim()
    .min(10)
    .max(200_000)
    .describe("CSV with header product_id,movement_type,quantity_delta,reason"),
});

export const bulkImportStockOutputSchema = z.object({
  importId: z.string(),
  status: z.string(),
  totalRows: z.number().int(),
  batchesQueued: z.number().int(),
});

export const getImportStatusInputSchema = z.object({
  importId: z.string().trim().min(1).max(64),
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
});
