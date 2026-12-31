-- migrate:up

begin;

-- A run is worked on by one process at a time. The token says which, and the
-- expiry is how a run whose process died becomes claimable again. A row with
-- no lease that says `running` predates this, and nothing is working on it.
alter table research.runs
  add column attempt integer not null default 1 check (attempt > 0),
  add column lease_token uuid,
  add column lease_expires_at timestamptz;

-- What happens after the research completes. A completed run is never edited,
-- so the later stages report here rather than on it: a thesis that could not
-- be written used to leave a run that said `completed` and nothing else.
create table research.run_stages (
  run_id uuid not null references research.runs(id) on delete cascade,
  stage text not null check (stage in ('verify','facilities','decide')),
  attempt integer not null check (attempt > 0),
  status text not null default 'running' check (status in ('running','completed','failed')),
  lease_expires_at timestamptz not null,
  error jsonb,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (run_id, stage, attempt)
);

commit;

-- migrate:down

begin;

drop table research.run_stages;
alter table research.runs
  drop column attempt,
  drop column lease_token,
  drop column lease_expires_at;

commit;
