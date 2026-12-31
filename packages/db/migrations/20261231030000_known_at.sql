-- migrate:up

begin;

-- When the world could first know this value: the day the earliest filing that
-- carried it was filed, or for a calculated value the latest of its inputs'.
-- Null means nobody recorded it, and a backdated run has to leave it out.
alter table evidence.fact_versions add column known_at date;
create index idx_fact_versions_known_at on evidence.fact_versions (fact_id, known_at desc);

-- A filing date was stored as midnight in whatever zone the session was in.
-- East of UTC that is the evening before. Only rows that are exactly midnight
-- here and not in UTC were written that way.
update evidence.documents
   set published_at = (published_at::date)::timestamp at time zone 'UTC'
 where published_at = published_at::date::timestamptz
   and (published_at at time zone 'UTC')::time <> time '00:00';

-- The filing a revision cites may repeat an older figure, so this is no earlier
-- than the truth: safe for a backdated run, and `pnpm repair facts` replaces it
-- with the first filing's date.
update evidence.fact_versions fv
   set known_at = (d.published_at at time zone 'UTC')::date
  from evidence.document_versions dv
  join evidence.documents d on d.id = dv.document_id
 where dv.id = fv.source_document_version_id and d.published_at is not null;

commit;

-- migrate:down

begin;

drop index evidence.idx_fact_versions_known_at;
alter table evidence.fact_versions drop column known_at;

commit;
