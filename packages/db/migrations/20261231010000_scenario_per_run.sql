-- migrate:up

begin;

-- A scenario is the set of assumptions one decision approved, and calculation
-- runs point at it. One mutable `base` row per company meant that a later run
-- both inherited assumptions it had never approved and rewrote what earlier
-- valuations claim to rest on. Now each run's approved set is its own row,
-- never updated. Rows from before this have no run and stay as they are.
alter table valuation.scenarios
  add column research_run_id uuid references research.runs(id),
  add column membership_hash text,
  drop constraint scenarios_subject_id_name_key,
  add constraint scenarios_membership_key
    unique nulls not distinct (subject_id, name, research_run_id, membership_hash);
create index idx_scenarios_run on valuation.scenarios (research_run_id);

-- The valuation this thesis was written over, whether or not a node cites it.
-- Null means the thesis has none, which a page must be able to say.
alter table research.thesis_versions
  add column calculation_run_id uuid references valuation.calculation_runs(id);

update research.thesis_versions tv
   set calculation_run_id = (
     select n.calculation_run_id from research.thesis_nodes n
      where n.thesis_version_id = tv.id and n.calculation_run_id is not null
      limit 1);

update research.thesis_versions tv
   set calculation_run_id = (
     select cr.id from valuation.calculation_runs cr
      where cr.research_run_id = tv.research_run_id and cr.method = 'dcf'
        and cr.status = 'completed' and cr.calculated_at <= tv.created_at
      order by cr.calculated_at desc limit 1)
 where tv.calculation_run_id is null;

commit;

-- migrate:down

-- Restoring one `base` row per company would mean deleting scenarios that
-- valuations refer to, so this refuses once a company has two.
begin;
alter table research.thesis_versions drop column if exists calculation_run_id;
alter table valuation.scenarios
  drop constraint scenarios_membership_key,
  drop column if exists research_run_id,
  drop column if exists membership_hash,
  add constraint scenarios_subject_id_name_key unique (subject_id, name);
commit;
