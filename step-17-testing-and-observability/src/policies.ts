// Sample sales policies for two companies demonstrating tenant-scoped retrieval.
// Company B intentionally has a LOWER discount limit than Company A so the same
// question returns each company's own rule.

export interface PolicyDocSeed {
  documentId: string;
  title: string;
  rules: string[];
}

export const DEMO_ORG_POLICIES: PolicyDocSeed[] = [
  {
    documentId: "discounts.md",
    title: "Sales Discount Policy",
    rules: [
      "Sales reps may offer up to a 10% discount on orders above PKR 50,000 without manager approval.",
      "Discounts above 10% and up to 15% require written approval from the regional sales manager.",
      "New customers receive a 5% welcome discount on their first confirmed purchase order.",
    ],
  },
  {
    documentId: "returns.md",
    title: "Returns & Refunds Policy",
    rules: [
      "Unopened sealed items may be returned within 14 days of delivery for a full credit note.",
      "Opened food, oil, rice, or tea packages cannot be returned unless damaged or expired on arrival.",
      "Damaged deliveries must be photographed and reported to support within 48 hours of receipt.",
    ],
  },
  {
    documentId: "credit.md",
    title: "Credit & Payment Terms",
    rules: [
      "Approved wholesale accounts receive net-30 payment terms from the invoice date.",
      "Accounts overdue by more than 15 days are paused for new orders until cleared.",
      "Cash-on-delivery accounts must settle the full invoice amount upon delivery.",
    ],
  },
];

export const LOWER_LIMIT_ORG_POLICIES: PolicyDocSeed[] = [
  {
    documentId: "discounts.md",
    title: "Strict Discount Policy",
    rules: [
      "Sales reps may offer up to a 5% discount on orders above PKR 50,000 without manager approval.",
      "Any discount above 5% requires written approval from the finance director.",
      "New customers do not receive automatic welcome discounts without executive approval.",
    ],
  },
  {
    documentId: "returns.md",
    title: "Returns Policy",
    rules: [
      "Unopened sealed items may be returned within 7 days of delivery with a 10% restocking fee.",
      "Opened items are non-refundable unless a manufacturer recall applies.",
      "Defective items must be reported within 24 hours of delivery.",
    ],
  },
  {
    documentId: "credit.md",
    title: "Credit Terms",
    rules: [
      "Standard wholesale accounts receive net-15 payment terms from the invoice date.",
      "Accounts overdue by more than 7 days are automatically placed on credit hold.",
      "First three orders for new buyers require advance bank transfer.",
    ],
  },
];
