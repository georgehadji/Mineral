-- migrate:up

-- A valuation set against what the market pays for the same business. Stored
-- like every other number a page shows, because a page computes none (C.9).
-- The typed price, its date and its source live in the run's input snapshot.
alter table valuation.calculation_runs
  drop constraint calculation_runs_method_check,
  add constraint calculation_runs_method_check check (method in (
    'ratios','dcf','reverse_dcf','pe','ev_ebitda','ev_sales','fcf_yield',
    'nav','sotp','scenario','concentration','value_check'
  ));

-- migrate:down

delete from valuation.calculation_run_inputs
 where calculation_run_id in (select id from valuation.calculation_runs where method = 'value_check');
delete from valuation.calculation_runs where method = 'value_check';
alter table valuation.calculation_runs
  drop constraint calculation_runs_method_check,
  add constraint calculation_runs_method_check check (method in (
    'ratios','dcf','reverse_dcf','pe','ev_ebitda','ev_sales','fcf_yield',
    'nav','sotp','scenario','concentration'
  ));
