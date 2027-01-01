# Mineral

Continuous investment-research platform. Turns fragmented financial, corporate, industrial, commodity and geopolitical information into a versioned, evidence-backed investment thesis. First domain: rare earths and permanent-magnet supply chains.

Evidence before prose. Deterministic calculations before LLM conclusions. Versioned research instead of static reports.

## Layout

| Path | Purpose |
|---|---|
| `docs/spec/` | Frozen product and architecture spec (brief, rules, original schema draft, domain types, events, recipe) |
| `docs/architecture/` | Architecture understanding report and layout decisions |
| `docs/domain/` | Domain semantics (time axes, epistemic status, source tiers) |
| `apps/web/` | Next.js app: plain-language company page with charts, evidence drill-down, run trigger, Better Auth |
| `packages/domain/` | Canonical TypeScript types, no runtime dependencies |
| `packages/events/` | Versioned event envelope and payload contracts |
| `packages/schemas/` | Zod mirrors, parsed at every trust boundary |
| `packages/research/` | Module registry, recipes, DAG derivation, verification rules, assumption policy |
| `packages/identity/` | Identifier normalisation and resolution planning |
| `packages/ingest/` | SEC EDGAR connector, XBRL concept map, content hashing and chunking |
| `packages/ai/` | Model gateway: OpenRouter adapter, Zod to JSON Schema, tier routing |
| `packages/monitoring/` | Deterministic drift rules: new sources, invalidated assumptions, valuation moves |
| `packages/db/` | PostgreSQL schema, seeds, SQL invariant tests, SQL-first repositories, read models |
| `evals/` | Labelled datasets and the scorer that gates changes to the deterministic layer |
| `services/analytics/` | Python deterministic calculations behind `POST /calc/{method}`, including the concentration indices |
| `infra/docker/` | Local PostgreSQL |

## Development

Requires Node 22.18 or newer with pnpm 9, Python 3.12 with uv, and PostgreSQL 16 or Docker.

```bash
pnpm install && pnpm check
```

```bash
cd services/analytics && uv sync --extra dev && uv run pytest
```

`pnpm check` runs the TypeScript typecheck and the Vitest suite. Database-backed
tests are skipped unless `TEST_DATABASE_URL` is set, so the default run is
hermetic. They never read `DATABASE_URL`: they delete what they plant by
company, and the companies are real members of the universe, so they refuse any
database whose name does not end in `_test`. `pnpm test:db` rebuilds that
database from the migrations and seeds.
Verified locally: 440 tests with a database, and 99 Python tests.

Configuration lives in `.env`, which Git ignores. Copy the example and fill
in what you have:

```bash
cp .env.example .env
```

The CLIs load it themselves (`node --env-file-if-exists=.env`) and dbmate
reads it natively, so a credential never has to be typed at a prompt where
the shell history would keep it. Vitest reads one key from it,
`TEST_DATABASE_URL`, and ignores the rest, so a model key in `.env` never
turns a test run into a paid one.

On Windows, one command brings the whole thing up -- the database cluster, the
analytics service and the web app -- starting only what is not already
running, with analytics and web in windows of their own:

```bash
pnpm local
```

It expects a native PostgreSQL 16 cluster at `%USERPROFILE%\mineral-pgdata` on
port 55432 (`scripts/start-local.ps1 -DataDir ... -Port ...` to point it
elsewhere). Nothing here is a Windows service, so this is also what to run
after a reboot; a cluster killed by a logoff recovers on its own.

## Entity resolution

Apply the migrations, then the seeds. Both can be run again without harm:

```bash
pnpm db:up
pnpm db:seed
```

```bash
pnpm resolve "MP"
```

Resolution walks a ladder from exact registry identifier to name prefix and
reports which strategy matched. A query that matches several companies is
returned as ambiguous rather than resolved to a guess: `600111` is tried both as
a CIK and as a Shanghai ticker. An exchange can be named, as in `TSXV:UCU`, and
one this project does not know is reported rather than ignored. Every CIK in the seed
comes from the SEC registry file; fields that could not be verified against a
primary source are left null.

## Ingestion

SEC refuses anonymous traffic, so the connector needs a contact in the shape
the SEC documents. A URL is not accepted in place of an address. In `.env`:

```
SEC_USER_AGENT=Your Name your.address@example.com
```

```bash
pnpm ingest "MP" --forms 10-K,10-Q,20-F --limit 2 --since 2019-01-01
```

A company that files nothing with the SEC (Lynas, Iluka, Arafura) is read from
its own reports. Save the PDF yourself, then:

```bash
pnpm ingest:pdf "Lynas" "C:\Reports\lynas-2026.pdf" --type annual-report --published 2026-08-26
```

Types: `annual-report`, `half-year-report`, `quarterly-report` (tier 1),
`presentation` and `other` (tier 2). `--published` is the day it came out, which
decides the runs that may see it. `--title` and `--url` are optional. The ASX
does not allow automated downloads from its site, so nothing here fetches them.
An annual report also gives its yearly figures: revenue, profit, cash flow,
capital expenditure and the balance sheet, in English or Chinese. Fixed rules
read them, not a model, and a statement that does not add up is left out with
the reason. `pnpm figures "Lynas"` reads the reports already stored. Scanned pages
hold no text and are reported. Research reads Chinese reports as well: it writes its claims in English and
keeps every quote in Chinese.

Filings are stored as immutable document versions addressed by the SHA-256 of
the bytes as fetched. Re-running the same ingest writes nothing: a filing that
reads the same as its latest version keeps it, however the bytes were
re-rendered, and identical numbers match the current fact revision.
Changed text adds a version rather than replacing one, and a restated number
supersedes its predecessor instead of overwriting it.

XBRL company facts reach the record as promoted `VERIFIED` revisions without
passing through a language model: an explicit concept map (`us-gaap`, and
`ifrs-full` for foreign issuers filing 20-F), the
latest-filed value per period, and the filing itself as the cited source. The
epistemic ceiling is the same one claims obey — source tier caps status, so a
tier-1 filing is what makes `VERIFIED` available here at all.

Filers move a figure to another concept without notice, and the old series
simply ends: Ramaco's capex moved to `PaymentsForCapitalImprovements` in 2024.
`pnpm coverage` reads the stored company facts and lists each mapped figure
the latest filing no longer carries under a mapped concept, with the concepts
that carry the same value for the same period in that filer's history.

## Analytics

Every formula is a pure function with no network, no database and no model in
the path, so the same inputs give the same number from a test, a script or the
service. `ENGINE_VERSION` is stored with each result; it is bumped whenever a
formula changes, which is what makes a stored number recomputable.

```bash
pnpm analytics
```

```bash
curl -s localhost:8000/calc/dcf -H 'content-type: application/json' -d '{"inputs":{"base_cash_flow":100,"growth_rates":[0.10,0.10],"discount_rate":0.10,"terminal_growth":0.02,"net_debt":275,"shares_outstanding":100}}'
```

Methods: `ratios`, `dcf`, `reverse_dcf`, `pe`, `ev_ebitda`, `ev_sales`,
`fcf_yield`, `value_check`, `concentration`. `GET /methods` reports what each one accepts. An input the method
does not take is refused rather than ignored, and a multiple on a negative
denominator is refused rather than returned, because it would rank the deepest
loss maker as the cheapest stock. `ratios` returns every ratio that means
something and lists the others under `not_meaningful` with the reason.

## Calculated facts

```bash
pnpm calc "MP" ratios --period-end 2024-12-31 --period-start 2024-01-01
```

Reads the promoted facts for that period, calculates, and stores each result as
a promoted `CALCULATED` fact linked through `evidence.fact_derivations` to the
revisions it came from, so a ratio can be traced to the filing underneath it.
Facts from different periods are never mixed: durations and instants each have
to agree, and a code that matches twice is reported as ambiguous instead of
guessed. Re-running writes no new revision; it does write a new
`valuation.calculation_runs` row, because a calculation is an event and two
runs with different assumptions both have to stay readable.

## Model gateway

Every model call goes through one gateway, is logged to `research.model_runs`,
and has its response stored in `research.model_cache` under a hash of the
request. Structured output comes from a tool call, not from parsing prose, and a
stored answer is replayed, so the same request has one answer. The keys go in
`.env`, and nothing else in the repo needs them:

```
ANTHROPIC_API_KEY=sk-ant-...
OPENROUTER_API_KEY=sk-or-v1-...
```

With both keys, Anthropic's models are asked at Anthropic first and through
OpenRouter when that fails. Either key works alone, but the last fallback of
each tier is only on OpenRouter.

```bash
pnpm ask "What does MP Materials mine?"
```

Run it twice. The first call reaches the provider; the second reports `cached`,
costs nothing, and never opens a socket. A replay needs no API key at all,
which is what makes a recorded run reproducible on a machine with no
credentials. The request hash covers the model, system prompt, user prompt,
response schema and token limit, so anything that could change
the answer misses the cache, and nothing else does.

Routing sends mechanical work to the cheap tier and judgement to the strong
one. Those tiers have a first model and two fallbacks, asked in order:

| Tier | Tasks | First | Fallbacks |
| --- | --- | --- | --- |
| cheap | extraction, classification | `anthropic/claude-haiku-5.5` | `anthropic/claude-haiku-4.5`, `google/gemini-helium` |
| strong | synthesis | `anthropic/claude-opus-5.6` | `anthropic/claude-opus-5`, `openai/gpt-6.2-sol` |
| reviewer | verification | `anthropic/claude-sonnet-5.6` | none, so every finding is checked by the same model |
| translator | translation | `anthropic/claude-sonnet-5.6` | none; a page shows the English until it answers |

A fallback is asked when a model is down, refuses the request, or gives an
answer that cannot be used. A provider with no credit or a refused key is left
out of the rest of the call, and a model whose answer was unusable is not asked
again elsewhere. The daily budget stops everything.
Every attempt reserves budget and is logged under the model that was asked.

Change `ROUTING` in `packages/ai/src/gateway.ts` to move a tier, and add the
model to `MODELS` beside it: its highest price, which the daily budget reserves,
and whether it accepts a forced tool call. `provider.require_parameters` keeps a
request away from any upstream endpoint that would drop the tool definition.

OpenRouter reports what each call was charged and that number is stored; a call
it does not cost records null rather than a guess. Anthropic reports tokens and
not dollars, so its calls are costed from the price list in
`packages/ai/src/anthropic.ts`, which has to be kept current. Set
`OPENROUTER_SITE_URL` to attribute calls on the OpenRouter dashboard, or leave
it unset and no referrer is sent.

Nothing here writes canonical state. A model proposes; promotion happens
elsewhere, under the rules in `docs/domain/`.

## Research runs

A run takes a recipe, freezes what the subject's evidence looks like right now,
and walks the module DAG against that frozen set.

```bash
pnpm research "MP"
```

Modules are pure: each receives a context and returns claims, and none of them
touches the database. Persistence, and the citation check, live in
`packages/db/src/research-repository.ts`. Nothing a module returns is written
until every quote has been found in the chunk it cites and every cited id has
been found inside the snapshot -- a claim with a fabricated quote fails its
module, and a failed required module fails the run.

A module may assert DERIVED, INFERRED, HYPOTHESIS or UNKNOWN. VERIFIED and
CALCULATED are not in its vocabulary: the validator assigns the first and the
analytics engine the second. UNKNOWN with no evidence is a real answer and is
accepted as one; anything else with no evidence is rejected.

Each module declares what it needs from the filings, and is shown the forty
passages that match best, with room kept for the newest filings. Figures are
shown with the period they cover. The module run records which chunks it saw and
how many it did not.

A run sees only what was known on its date: filings published by then, and each
figure as it stood then, before any later restatement.

Runs are keyed by subject, recipe version, date and snapshot hash, so asking
twice for the same thing returns the first run rather than writing a second. A
run against a subject with no ingested evidence is refused outright, because an
empty snapshot produces confident UNKNOWNs that read like findings.

`pnpm pipeline "MP"` runs all of it: research, verification, facilities, the
decision and the Greek translation, the same steps the web trigger takes. A run that stops part way is
picked up where it stopped, and finished modules are not paid for twice.

`pnpm research` runs `CORE_RECIPE`, the cheap path: nine modules, enough to
reach a valuation. `DEEP_RECIPE` adds project pipeline, management, competitive landscape, risks, catalysts and the
bear case, fifteen modules in all. The bear case runs last and argues against
the proposed valuation inputs rather than the computed total, because an input
is what the total is made of and is the more checkable thing to dispute.

## Verification

A separate pass over what a run wrote: fixed rules, then a second model that
reads every claim.

```bash
pnpm verify "MP"
```

Four of the rules: a quote must appear in the chunk it
cites, every number in a statement must appear in the evidence that statement
cites, a financial claim may not rest only on a tier 4 or 5 source, and two
claims sharing a `claim_key` must not say different things. Each rule writes a
`research.verification_checks` row whether it passes or fails, so a later reader
can see what was checked rather than inferring it from silence.

The rules only work together. A fabricated quote can perfectly well contain the
fabricated number that cites it, so the number rule alone would pass it;
containment is what anchors the quote to a document. A claim that fails a check
at error or critical severity is set aside, and the status event records which
check did it. It becomes `CONTRADICTED` when another claim disagrees with it and
`UNSUPPORTED` when the evidence it cites does not show what it says, which
includes a real figure cited to the wrong passage. Neither is used further on. A
figure the quote cut off but its own passage contains is only a warning, and so
is a correct total of figures the claim lists and cites.
Verifying a run again corrects the labels an earlier pass gave.

The rules cannot tell that a real quote says something other than the claim
does. So Claude Sonnet 5.6, which writes none of the findings, reads each claim
with the whole passage it cites and calls it supported, overstated or
unsupported. Overstated is a warning; unsupported sets the claim aside like a
failed rule. It can only add a failure and never clears one. Its verdicts are
stored as `model_review` checks with the reason it gave. This runs in every
`pnpm pipeline` and every `pnpm verify`. If the model cannot be reached the
verification fails and can be tried again, and no thesis is written from
findings nobody checked. Checking an unchanged run again replays the stored
answers and costs nothing.

This repeats work the module runtime already does at write time, on purpose. A
check that only runs on the way in cannot catch a row that arrived another way,
and cannot be re-run in a year against a claim whose source has since changed.

## Greek

The research is written and checked in English. The last step of the pipeline
has Claude Sonnet 5.6 put what the pages show into Greek: the thesis, the
statements and the reasons behind the assumptions. `research.translations` keeps
it by the English text, so the same sentence is paid for once and a changed one
is never shown with an old translation. Quotes stay as the filing has them, and
the notes of the checks stay in English.

```bash
pnpm translate "MP"
pnpm translate "MP" --again    # replace the Greek it has, and pay for it again
pnpm translate --all           # every company with a thesis
```

Every number has to survive: a translation that loses, adds or changes one, or
drops a "million", is refused and asked for once more. If that fails too, the
sentence stays in English on the Greek page. Text that has its Greek already is
not asked for again.

## Price against value

```bash
pnpm price "Lynas" --currency AUD --price 16.11 --date 2026-12-24 \
  --shares 1.01B --debt 338.34M --cash 1.21B --source https://...
```

Sets the latest valuation against what the market pays for the same business:
its shares at that price, plus debt, less cash (`--minority` adds the part of
subsidiaries others own). The `value_check` method compares that with the low,
middle and high case, and works out the margin of safety and the yearly growth
the price takes for granted. Everything is typed, because the exchanges' terms
do not allow fetching, and is on the statistics page of any quote site. The
figures stay in the calculation's input snapshot with their date and source.
They are not facts and no research run sees them. A new valuation is checked
against the price typed last. Needs `pnpm analytics`; calls no model.

Without a price, `value_check` still records how much of the estimate lies
beyond the years it projects, and the free cash flow of up to five years ending
with the one the estimate starts from, with its average. That average is never
the starting point itself: miners build in bursts, and the average of a few
years is often below zero. `pnpm decide "<company>"` adds both to an older
valuation, and picks up years from annual reports loaded since.

## Decisions

What a completed run is for. Four steps, in order, over stored rows:

```bash
pnpm decide "MP"
```

**Policy.** A module proposes assumptions at status `proposed`; a deterministic
rule in `packages/research/src/decision.ts` approves or refuses each one. A
value outside its band, outside the range the proposal itself stated, without a
rationale, or resting on a claim verification has thrown out is refused. A
terminal growth less than two points below the discount rate is refused as a set,
because the Gordon terminal value would be infinite, negative, or the whole of
the answer. Approval is recorded as
`approved_by = 'policy'`: the model that proposed the number never approves it.

**Scenario.** The approved revisions, held together under one name. A database
trigger refuses to put a version in a scenario unless it is already approved,
and the table allows one version per assumption, so a scenario cannot quietly
hold two answers to the same question.

**Valuation.** One DCF through the Python engine, recorded as a
`valuation.calculation_runs` row that names the research run, the scenario, the
promoted fact revisions and the approved assumption revisions it consumed. The
outputs come back as `CALCULATED` facts with derivation edges to their inputs.
Without a full approved set there is no valuation, and the thesis says so.

**Synthesis.** One model call turns findings, approved assumptions and the
valuation into a thesis version with nodes and edges. Every node that asserts
something names the claim, approved assumption or calculation it rests on, and
every name is resolved against what the run actually produced before anything is
written -- a node citing a finding nobody made fails the decision. A run that
left no evidenced finding standing produces no thesis at all.

Deciding the same run twice returns the thesis already written. Note that
deciding promotes calculated facts, which belong in the next snapshot: asking
for a research run "as of" the same date afterwards correctly yields a new run,
because the evidence is no longer the same evidence.

## Web

```bash
pnpm web
```

Then http://localhost:3000. It reads the repository's `.env` like the CLIs do,
so `DATABASE_URL` is enough to look around; model calls additionally need
`OPENROUTER_API_KEY`, and a valuation needs `pnpm analytics` running.

The pages are read models and nothing else (invariant C.9). Every figure is read
back from the row that recorded it: `packages/db/src/read-repository.ts` holds
the queries, it never writes, and it computes no number that is not already
stored. A page can be stale. It cannot disagree with the record.

**The company page** shows the latest thesis version -- verdict, confidence,
summary -- then its nodes grouped by type, the valuation with the range it has
taken across scenarios, the assumptions behind it with the ones policy refused
still visible, the evidence counts, and what changed since the previous thesis
version. The diff is derived on read from two immutable versions rather than
stored, and nodes are matched across versions by `claim_key` or assumption code,
so a claim restated by a later run is recognised as the same subject rather than
reported as new.

**The drill-down** is the point. Every node names what it rests on, and the name
is a link: a claim goes to its statement, its citations, its verification checks
and the other runs that answered the same `claim_key`; each citation goes to the
stored filing with the cited chunk highlighted. A valuation input takes the
other route -- a promoted fact revision names the document version it was read
off, so a number reaches its filing without a claim in between.

**Starting a run** needs an account; reading does not. Better Auth is configured
for email and password only, in its own prefixed tables, because the one thing a
passer-by must not be able to do is spend money on model calls. The trigger runs
research, then verification, then the decision, and returns as soon as the run
row exists so the status page has something to show.

Accounts are created by the operator. There is no sign-up page and the sign-up
endpoint is closed, because an open one is a stranger's way to the model key:

```bash
pnpm user add someone@example.com
```

```bash
pnpm user list
```

`pnpm user approve` links an account that existed before approval did, and
`pnpm user remove` ends its sessions and deletes it. Signing in is limited per
address and per account.

One person may have one run going and start ten a day. Model calls share a
budget of `MINERAL_DAILY_SPEND_USD` (default $1, `none` for no limit) per UTC day, over the web app
and the CLIs together: each call reserves the most it could cost before it is
sent, so the budget cannot be overrun by calls that go out together.

On one machine there is no passer-by, so `MINERAL_LOCAL_OPERATOR` disconnects
the sign-in rather than removing it: set it to an address and the app skips the
session, attributes runs to that person's `core.users` row, and sends
`/sign-in` back to the index. Unset it and Better Auth guards the trigger
again, unchanged. It is opt-in for the obvious reason -- an environment that
never sets it is closed. A production build ignores it, and `pnpm web` listens on
this machine only.

## Supply chain

```bash
pnpm chain ndpr_oxide
```

```bash
pnpm chain ndpr_oxide --measure
```

A company is one position in a chain. Seed 002 lays the first one down: nine
stages from mining to recycling, the materials that sit at each, the elements
they carry, and `SUPPLIES` edges between them, so asking about separated oxide
reaches both the mine and the motor.

The seed carries no quantity. Stages and flows are definitions of the chain;
who produces how much is measurement, and measurement arrives as a promoted
fact with a filing under it. `pnpm production:record` is the entry point, and it
demands the period, the basis (`actual`, `nameplate`, ...), the source document
version and a quote that is really in it.

`--measure` converts the quantities to tonnes, picks the period most producers
report on the same basis, names who has no such figure, and stores
what the analytics engine answers as a calculation run, with one `calculation_run_inputs` row per
producer revision. The page at `/supply-chain/ndpr_oxide` reads the index back
from that run; it never computes one (invariant C.9). A stage nobody has
measured shows a gap, because a bottleneck is the easiest claim in this domain
to assert and the hardest to support.

## Monitoring

```bash
pnpm monitor "MP"
```

A thesis is a statement made at one moment from one set of documents, and the
world then carries on. Monitoring is the deterministic answer to whether that
statement still rests on what it rested on. It reads the latest thesis version
and reports three things: primary sources that arrived after the run behind it
started reading, thesis nodes whose evidence has moved underneath them, and how
far the valuation has travelled from the one the thesis was written against.

Each finding is matched against the enabled rules on that company and recorded
in `monitoring.alert_events` with a reference to the row that caused it -- the
new document version, the promoted fact revision, the later calculation run --
so an alert is a pointer into the record rather than a sentence about it.

`packages/monitoring/src/drift.ts` holds the rules as pure functions; nothing in
them writes, and nothing recomputes a number. The valuation rule compares two
stored calculation runs rather than running the engine again, because a watch
that recalculates its own evidence is a second opinion.

Running it twice is free. Every alert carries a dedupe key that is a function of
its cause and the schema holds that column unique, so the same drift reported
again writes nothing.

Rules belong to a user: `pnpm monitor` creates the three default rules for the
only account if there is one, and wants `--user <email>` otherwise.

## Repairing older data

```bash
pnpm repair
```

Lists what earlier versions of this code left behind: figures without the day
they became known, figures read from a proxy statement, ratios over a negative denominator, filings read by an older
extractor, valuations over replaced figures, theses from before the fixes. It
changes nothing until `--apply`, which makes the three repairs that need no
judgement and no download. Back the database up first.

## Evals

```bash
pnpm eval
```

Two labelled datasets and a scorer. `evals/datasets/verification-v1.json` gives
the verification rules cases whose right answer is known; `extraction-v1.json`
gives the XBRL concept map synthetic companyfacts and the figures it should
read back. Both report accuracy, precision and recall per rule.

Roughly half of every rule's cases are clean. A rule measured only on cases it
should fail proves nothing about false positives, and a rule that fires on
everything is as useless as one that never fires. Precision says how often a
reported failure is real; recall says how much of what is wrong it finds.

This is the gate. Each dataset carries the accuracy its target has to reach and
a run below it exits non-zero, so a change to a verification rule or to the
concept map cannot land while it makes either worse. CI runs it with no database
and no model key, which is what lets it run on every pull request. Scores are
stored in `research.evaluation_runs` when `DATABASE_URL` happens to be set.

It earned itself on the first run: the contradiction rule emitted a check only
when it fired, so a clean run and a run where the rule never executed looked
identical in the stored checks. It now records a verdict for every claim.

## Schema check

```bash
docker compose -f infra/docker/docker-compose.yml up -d
```

```bash
for f in packages/db/migrations/*.sql; do sed -n '/-- migrate:up/,/-- migrate:down/p' "$f" | sed '$d'; done | docker exec -i mineral-pg psql -U postgres -v ON_ERROR_STOP=1
```

```bash
docker exec -i mineral-pg psql -U postgres -v ON_ERROR_STOP=1 < packages/db/tests/schema_v1_1.test.sql
```

Expected last line: `ALL SCHEMA TESTS PASSED`.

Without Docker, local PostgreSQL 16 binaries work the same way against a throwaway cluster (verified on Windows, PostgreSQL 16.12):

```bash
"C:/Program Files/PostgreSQL/16/bin/initdb.exe" -D /tmp/mineral-pgdata -U postgres -A trust -E UTF8 --locale=C && "C:/Program Files/PostgreSQL/16/bin/pg_ctl.exe" -D /tmp/mineral-pgdata -o "-p 55432" -w start && "C:/Program Files/PostgreSQL/16/bin/psql.exe" -h localhost -p 55432 -U postgres -c "create database mineral"
```

Then run the migration and test with `psql -h localhost -p 55432 -U postgres -d mineral -v ON_ERROR_STOP=1` in place of `docker exec -i mineral-pg psql -U postgres -v ON_ERROR_STOP=1`.

## Implementation sequence

See `docs/architecture/00-architecture-understanding.md` §J. Phases 0 to 12 are done, which is the end of the sequence the report lays out.
