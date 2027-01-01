# Runs and evidence

Decision record. The audit of `24c6d79` found runs that two processes wrote at
once, backdated runs that saw the future, and filings whose first pages were
hidden XBRL. These are the decisions that closed those, and what they rule out.

1. **A run has one owner, held by a lease.** `research.runs` carries an attempt,
   a token and an expiry; every write checks the token inside its transaction.
   A process that stops is replaced when its lease expires, and one that comes
   back late cannot write. A job queue was rejected: there is one kind of job.
2. **What follows a run is a pipeline with recorded stages.** `verify`,
   `facilities`, `decide` and `translate` each have a row in `research.run_stages`, because a
   completed run is never edited. `pnpm pipeline` and the web trigger are the
   same function, and a retry resumes at the stage that failed.
3. **An answer is accepted before it is cached.** `callModel` takes an `accept`
   check that runs first, so an answer the rules refuse is asked again rather
   than replayed forever.
4. **`fact_versions.known_at` decides what a dated run may see**, together with
   `documents.published_at`. `packages/db/src/visible.ts` is the only place that
   applies them. A restated figure is shown as it stood on the run's date, a
   calculated one only when all its inputs are visible, and an undated one not
   at all, with the number left out shown on the run page.
5. **Filing HTML is read with `htmlparser2`.** Regular expressions cannot match
   nested hidden elements or tell a bare `<` from a tag. It is a tokenizer with
   no network and no DOM, and only `packages/ingest/src/content.ts` imports it.
6. **A document's versions are its history.** The latest version is compared,
   under a lock, by its text. `change_kind` separates a filing that changed from
   one that a newer extractor read better; only the first is news to monitoring.
   Bump `EXTRACTOR_VERSION` whenever `htmlToText` changes.
7. **Modules declare topics; a pure function picks the passages**
   (`packages/research/src/selection.ts`). Embeddings were deferred again: they
   would add a service and a model to a step that has to be reproducible, and
   term matching already reaches the right note. The module run records which
   chunks it was shown and how many it was not.
8. **The engine answers in part.** A ratio that means nothing on the given
   figures is named with its reason instead of failing the rest, and an earlier
   stored value for it is withdrawn.
9. **Quantities are compared as quantities.** Verification parses value, unit
   and scale; production is converted to tonnes and compared on one period and
   one basis; a changed unit is a changed fact.
10. **Old data is repaired by command, not by migration.** `pnpm repair` reports,
    `--apply` makes the two mechanical repairs, and conclusions already drawn are
    left as the record of what was concluded.
