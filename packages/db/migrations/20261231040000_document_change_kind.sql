-- migrate:up

-- A document's versions are its history, and a history can return to an earlier
-- state. unique (document_id, content_hash) said it could not: a filing that
-- went A, B, A stayed on B, and the same bytes read by a better extractor kept
-- the old text. Whether a version is needed is now decided against the latest
-- one, under a lock on the document.
--
-- extractor_version is null for a version stored before extractors were
-- numbered and for a payload that is stored as fetched.
alter table evidence.document_versions
  drop constraint document_versions_document_id_content_hash_key,
  add column extractor_version text,
  add column change_kind text not null default 'new_content'
    check (change_kind in ('new_content', 're_extracted'));

comment on column evidence.document_versions.change_kind is
  're_extracted: the same filing read again by a newer extractor. It is not news, so monitoring passes over it.';

-- migrate:down

-- Fails where a document has returned to earlier bytes: those versions are
-- cited, and which of them to delete is not a migration's decision.
alter table evidence.document_versions
  drop column change_kind,
  drop column extractor_version,
  add constraint document_versions_document_id_content_hash_key unique (document_id, content_hash);
