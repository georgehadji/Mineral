-- migrate:up

-- What the research wrote, in another language. Keyed by the text itself, so a
-- sentence used twice is paid for once, and a changed sentence can never be
-- shown with the translation of the old one. The English stays the record:
-- nothing is checked against, or concluded from, a row here.
create table research.translations (
  id uuid primary key default gen_random_uuid(),
  lang text not null check (lang in ('el')),
  source_text text not null,
  translated_text text not null check (translated_text <> ''),
  model_run_id uuid references research.model_runs(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index translations_text on research.translations (lang, md5(source_text));

alter table research.run_stages
  drop constraint run_stages_stage_check,
  add constraint run_stages_stage_check check (stage in ('verify','facilities','decide','translate'));

-- migrate:down

delete from research.run_stages where stage = 'translate';
alter table research.run_stages
  drop constraint run_stages_stage_check,
  add constraint run_stages_stage_check check (stage in ('verify','facilities','decide'));
drop table research.translations;
