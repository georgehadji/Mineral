-- migrate:up

-- Figures read by fixed rules from a printed report's statements. Not 'xbrl',
-- which the filer tagged itself, and not 'llm': no model takes part. Like a
-- model's reading, though, each one has to show where it was read.
alter table evidence.fact_versions
  drop constraint fact_versions_extraction_method_check,
  add constraint fact_versions_extraction_method_check
    check (extraction_method in ('xbrl','provider','manual','llm','calculated','statement')),
  add constraint fact_versions_statement_quote_check
    check (extraction_method <> 'statement' or (source_chunk_id is not null and quote_excerpt is not null));

-- migrate:down

alter table evidence.fact_versions drop constraint fact_versions_statement_quote_check;
update evidence.fact_versions set extraction_method = 'manual' where extraction_method = 'statement';
alter table evidence.fact_versions
  drop constraint fact_versions_extraction_method_check,
  add constraint fact_versions_extraction_method_check
    check (extraction_method in ('xbrl','provider','manual','llm','calculated'));
