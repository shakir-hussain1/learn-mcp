-- 006_pgvector_policies.sql
-- Enables pgvector, adds policy_documents and policy_passages (vector(1024)),
-- adds description + description_embedding vector(1024) to products, creates an
-- HNSW cosine index, and forces Row-Level Security on every new table.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS policy_documents (
  org_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, document_id)
);

CREATE TABLE IF NOT EXISTS policy_passages (
  org_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  line INTEGER NOT NULL CHECK (line > 0),
  content TEXT NOT NULL,
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id)
    REFERENCES policy_documents (org_id, document_id)
    ON DELETE CASCADE
);

-- Add natural-language descriptions and embeddings to products for semantic product search.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS description_embedding vector(1024);

-- Populate plain-sentence descriptions for sample demo-org products.
UPDATE products SET description = CASE product_id
  WHEN 'PROD-01' THEN 'Refined vegetable cooking oil in a 5-liter jerrycan for everyday restaurant and household frying and food preparation.'
  WHEN 'PROD-02' THEN 'Aged long-grain aromatic basmati rice in a 10kg sack suited for catering, biryani, and bulk retail shelves.'
  WHEN 'PROD-03' THEN 'Concentrated lemon dishwashing liquid in a 1-liter bottle designed to cut grease on commercial kitchenware.'
  WHEN 'PROD-04' THEN 'Loose-leaf green tea in a 500g sealed pouch for cafes, offices, and specialty grocery buyers.'
  WHEN 'PROD-05' THEN 'Fine milled whole wheat flour in a 20kg bag for bakeries, flatbreads, and wholesale grocery stores.'
  WHEN 'PROD-06' THEN 'Heavy-duty enzymatic laundry detergent powder in a 2kg bag for commercial washrooms and retail packs.'
  WHEN 'PROD-07' THEN 'Strong Kenyan-blend black tea in a 1kg pack for hotels, tea stalls, and high-volume office pantries.'
  ELSE description
END
WHERE description IS NULL;

-- HNSW index for approximate nearest-neighbor cosine search once tables grow.
-- On small tables (< a few thousand rows), Postgres rightly picks a fast exact Seq Scan.
CREATE INDEX IF NOT EXISTS policy_passages_embedding_hnsw_idx
  ON policy_passages USING hnsw (embedding vector_cosine_ops);

-- Least-privilege grants to app_connector (no TRUNCATE, no DDL).
REVOKE ALL ON TABLE policy_documents, policy_passages FROM PUBLIC;
REVOKE TRUNCATE ON TABLE policy_documents, policy_passages FROM app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE policy_documents, policy_passages TO app_connector;

-- Enable AND FORCE Row-Level Security on both policy tables.
ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_documents FORCE ROW LEVEL SECURITY;

ALTER TABLE policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_passages FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON policy_documents;
CREATE POLICY tenant_isolation ON policy_documents
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON policy_passages;
CREATE POLICY tenant_isolation ON policy_passages
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
