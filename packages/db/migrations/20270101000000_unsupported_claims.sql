-- migrate:up

-- CONTRADICTED means two answers disagree. Verification also used it for a claim
-- whose own citation did not bear it out, which reads as a dispute nobody had.
-- Labels already given are corrected by verifying the run again, because only
-- the rules can tell which of the two each one is.
alter table research.claims
  drop constraint claims_epistemic_status_check,
  add constraint claims_epistemic_status_check check (epistemic_status in (
    'VERIFIED','CALCULATED','DERIVED','INFERRED','HYPOTHESIS','UNKNOWN','CONTRADICTED','UNSUPPORTED','STALE'
  ));

-- migrate:down

update research.claims set epistemic_status = 'CONTRADICTED' where epistemic_status = 'UNSUPPORTED';
alter table research.claims
  drop constraint claims_epistemic_status_check,
  add constraint claims_epistemic_status_check check (epistemic_status in (
    'VERIFIED','CALCULATED','DERIVED','INFERRED','HYPOTHESIS','UNKNOWN','CONTRADICTED','STALE'
  ));
