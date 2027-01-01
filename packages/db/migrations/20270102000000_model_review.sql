-- migrate:up

-- A model reads every claim against its evidence, beside the fixed rules. Its
-- verdict has its own type, so a reader can tell a reading from a rule.
alter table research.verification_checks
  drop constraint verification_checks_check_type_check,
  add constraint verification_checks_check_type_check check (check_type in (
    'quote_containment','number_vs_fact','unit_consistency','date_consistency',
    'source_tier','contradiction','schema','model_review','other'
  ));

-- migrate:down

update research.verification_checks set check_type = 'other' where check_type = 'model_review';
alter table research.verification_checks
  drop constraint verification_checks_check_type_check,
  add constraint verification_checks_check_type_check check (check_type in (
    'quote_containment','number_vs_fact','unit_consistency','date_consistency',
    'source_tier','contradiction','schema','other'
  ));
