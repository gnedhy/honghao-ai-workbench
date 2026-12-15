-- AI成果共享 public reads share the per-run and per-file provenance of other business sources.
ALTER TABLE ai_business_queries DROP CONSTRAINT ai_business_queries_scope_check;
ALTER TABLE ai_business_queries ADD CONSTRAINT ai_business_queries_scope_check
    CHECK (scope IN ('procurement','research','sales','crm','mes','airesults'));
