import { ASSUMPTION_BANDS } from './decision.ts';
import { MODULES_BY_CODE } from './modules.ts';
import { RecipeSchema, type Recipe } from './recipe.ts';
import {
  FACILITY_STATUSES,
  SUPPLY_CHAIN_STAGES,
  validateOutput,
  type Ask,
  type ContextChunk,
  type ContextFact,
  type EvidenceRef,
  type ModuleImpl,
  type ModuleOutput,
  type ResearchContext,
} from './runtime.ts';
import { CHINESE_RULES, hanIn } from './chinese.ts';
import { selectChunks } from './selection.ts';
import { quoteIsContained } from './verification.ts';

/**
 * The three modules of report J.6, plus the deterministic resolution step they
 * all depend on. Each one is a prompt and a shape; the runtime does the rest.
 *
 * Every prompt says the same three things in its own words: cite by id, quote
 * by copying, answer UNKNOWN rather than filling a gap. Those are the rules
 * that keep the validator from having to reject work later.
 */

const CITATION_RULES = [
  // No bracketed example here on purpose: one read like a forty-first chunk.
  'Cite every claim by the handle in the bracketed label above the text you are using. A chunk labelled "chunk 12" is chunk_id 12; a figure labelled "figure 3" is fact_version_id 3. Give the number on its own, and never cite a handle that is not in the lists below.',
  'A quote must be a span copied character for character out of the chunk you cite. Do not tidy, shorten across gaps, or paraphrase it.',
  'Check the handle against the text you are quoting before you write it down. A quote under the wrong handle is thrown away exactly like an invented one.',
  'Cite a fact by fact_version_id with no quote. Figures are already verified; quoting them adds nothing.',
  'If the evidence does not answer something, emit the claim with status UNKNOWN and no evidence. That is a real answer here.',
  // "Not in the evidence" used to be read as the whole snapshot, and a claim
  // stated a figure that was in the lists but not in its own citations: the
  // validator checks each claim against what it cites, and refused it.
  "Every number in a statement must appear in that same claim's evidence: in one of its quotes, or in a figure it cites. A number that is elsewhere in the lists does not count until this claim cites it. Stating three years of cash flow means citing three figures; if you cannot cite a number, leave it out of the sentence.",
  // Scoped to statements: valuation_assumptions must still propose a value it
  // judged, and that value lives in the assumption, not in the claim text.
  'In a statement, copy numbers; do not make them. No totals, differences, growth rates or shares you worked out yourself, and no "100%" for a share the text does not state. Arithmetic belongs to the analytics engine, not to you.',
].join('\n');

/** Keeps a prompt bounded without a retrieval index. */
const MAX_CHUNK_CHARS = 4000;

/**
 * The part of a run's context one module reads. The runner narrows before it
 * calls the module and records what came out, so a citation handle is simply a
 * position in the context the module was given: nothing downstream selects
 * again, and nothing can select differently.
 */
export function narrow(impl: ModuleImpl, context: ResearchContext): ResearchContext {
  return { ...context, chunks: selectChunks(context.chunks, impl.topics ?? []) };
}

function renderChunks(context: ResearchContext): string {
  const { chunks } = context;
  if (chunks.length === 0) return 'No document text in this snapshot.';
  return chunks
    .map(
      (chunk, index) =>
        `[chunk ${index + 1}] ${chunk.documentTitle}` +
        `${chunk.publishedAt ? ` (${chunk.publishedAt})` : ''} tier ${chunk.sourceTier}\n` +
        chunk.text.slice(0, MAX_CHUNK_CHARS),
    )
    .join('\n\n');
}

/** Days in an average month, to name a length a filer's 52-week year has too. */
const MONTH = 30.4375;

/**
 * What a figure covers, as dates and a length. Never a fiscal-year label: a
 * year and its last quarter end on the same day, and "2025" says neither which
 * of them this is nor whose year it was (docs/domain/time.md).
 */
export function renderPeriod(
  fact: Pick<ContextFact, 'periodStart' | 'periodEnd' | 'asOfDate'>,
): string {
  if (fact.periodStart && fact.periodEnd) {
    const days = (Date.parse(fact.periodEnd) - Date.parse(fact.periodStart)) / 86_400_000 + 1;
    const months = Math.round(days / MONTH);
    const length = months >= 1 ? `${months} month${months === 1 ? '' : 's'}` : `${days} days`;
    return `${fact.periodStart} to ${fact.periodEnd} (${length})`;
  }
  if (fact.asOfDate) return `as of ${fact.asOfDate}`;
  return fact.periodEnd ? `period ending ${fact.periodEnd}, length not recorded` : 'undated';
}

function renderFacts(context: ResearchContext): string {
  const { facts } = context;
  if (facts.length === 0) return 'No promoted figures in this snapshot.';
  return facts
    .map(
      (fact, index) =>
        `[figure ${index + 1}] ${fact.label} (${fact.code}) = ${fact.value}` +
        `${fact.unit ? ` ${fact.unit}` : ''}, ${renderPeriod(fact)}` +
        Object.entries(fact.qualifiers)
          .map(([name, value]) => `, ${name.replaceAll('_', ' ')}: ${value}`)
          .join(''),
    )
    .join('\n');
}

/**
 * Turns the handles a module cited back into real ids.
 *
 * Modules used to be shown a 36-character uuid per chunk and asked to copy the
 * right one out of forty. They did not: against a real 10-K every rejected
 * citation quoted text that was in the snapshot verbatim, under a different
 * chunk's id. A wrong uuid is indistinguishable from a fabricated one by the
 * time it reaches the gate, so the run died on a clerical error.
 *
 * A handle is the position shown in brackets, which a model can carry across a
 * long prompt. A real id is still accepted: re-running an older stored output
 * through this must not turn a correct citation into a broken one.
 */
/**
 * Points a citation at the chunk its quote is actually in.
 *
 * Even with handles a model goes one off: against a real 10-K it cited chunk 38
 * for a sentence sitting under chunk 39. The quote itself was copied perfectly.
 * Rejecting that is the gate punishing a clerical slip rather than the thing it
 * exists to catch, and it costs the whole run.
 *
 * This is not leniency. The quote still has to appear, character for character
 * after the usual folding, in the evidence the module was shown, and in exactly
 * one chunk of it. One chunk means there is nothing to choose between, so the
 * source is a fact rather than a guess. A quote in no chunk stays wrong and a
 * quote in several stays where the module put it, so both still fail.
 */
function repoint(chunks: readonly ContextChunk[], ref: EvidenceRef): EvidenceRef {
  const quote = ref.quote?.trim();
  if (!ref.chunk_id || !quote) return ref;

  const cited = chunks.find((chunk) => chunk.chunkId === ref.chunk_id);
  if (cited && quoteIsContained(quote, cited.text)) return ref;

  const holders = chunks.filter((chunk) => quoteIsContained(quote, chunk.text));
  return holders.length === 1 ? { ...ref, chunk_id: holders[0]!.chunkId } : ref;
}

function resolveHandles(context: ResearchContext, output: ModuleOutput): ModuleOutput {
  const { chunks, facts } = context;
  const chunkIds = new Set(chunks.map((chunk) => chunk.chunkId));
  const factIds = new Set(facts.map((fact) => fact.factVersionId));

  const at = <T>(list: readonly T[], raw: string): T | undefined => {
    if (!/^\d+$/.test(raw.trim())) return undefined;
    const position = Number(raw.trim());
    return position >= 1 && position <= list.length ? list[position - 1] : undefined;
  };

  return {
    ...output,
    claims: output.claims.map((claim) => ({
      ...claim,
      evidence: claim.evidence.map((ref) => {
        const resolved = { ...ref };
        if (ref.chunk_id && !chunkIds.has(ref.chunk_id)) {
          resolved.chunk_id = at(chunks, ref.chunk_id)?.chunkId ?? ref.chunk_id;
        }
        if (ref.fact_version_id && !factIds.has(ref.fact_version_id)) {
          resolved.fact_version_id = at(facts, ref.fact_version_id)?.factVersionId ?? ref.fact_version_id;
        }
        return repoint(chunks, resolved);
      }),
    })),
  };
}

function renderUpstream(context: ResearchContext): string {
  const parts: string[] = [];
  for (const [code, claims] of Object.entries(context.upstream)) {
    if (claims.length === 0) continue;
    parts.push(
      `From ${code}:\n` +
        claims.map((claim) => `- [claim_key: ${claim.claimKey}] (${claim.status}) ${claim.statement}`).join('\n'),
    );
  }
  return parts.length === 0 ? 'No upstream findings.' : parts.join('\n\n');
}

function subjectLine(context: ResearchContext): string {
  const { legalName, commonName, cik } = context.subject;
  return `${legalName}${commonName && commonName !== legalName ? ` (${commonName})` : ''}` +
    `${cik ? `, SEC CIK ${cik}` : ''}, as of ${context.asOfDate}`;
}

async function askFor(
  code: string,
  context: ResearchContext,
  ask: Ask,
  task: 'extraction' | 'synthesis',
  system: string,
  user: string,
): Promise<ModuleOutput> {
  const usable = (raw: ModuleOutput) => validateOutput(code, resolveHandles(context, raw));
  // A name or two in characters does not make a passage Chinese.
  const chinese = context.chunks.some((chunk) => hanIn(chunk.text) > 100);
  const rules = chinese ? `${system}\n\n${CHINESE_RULES}` : system;
  const output = await ask({ task, system: rules, user, accept: usable });
  // Handles become real ids before anything is validated, so every check
  // downstream -- here, and the snapshot check in packages/db -- sees the same
  // ids the rest of the system uses.
  return usable(output);
}

/**
 * Deterministic. The subject is already resolved by the time a run exists, so
 * this asserts nothing and emits nothing; it is the DAG root that guarantees
 * every downstream module has a resolved company in its context.
 */
const entityResolution: ModuleImpl = {
  code: 'entity_resolution',
  async run(context) {
    if (!context.subject.companyId) {
      throw new Error('entity_resolution: the run has no resolved subject');
    }
    return { claims: [], assumptions: [], facilities: [] };
  },
};

const companyProfile: ModuleImpl = {
  code: 'company_profile',
  topics: [
    'overview', 'business', 'headquarter', 'incorporated', 'our operations', 'operate',
    'produce', 'products', 'subsidiar', 'segment', 'mine', 'facility', 'employees',
    'customers',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You read company filings and state what the company is, from the filings alone.\n\n' +
      CITATION_RULES,
  },
  run(context, ask) {
    return askFor(
      'company_profile',
      context,
      ask,
      'extraction',
      companyProfile.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'Describe what this company does: its operations, what it produces or sells, where it ' +
        'operates, and its position in its own words. One claim per distinct finding, six at most.\n\n' +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

/**
 * Not one of the three modules phase J.6 names, but the registry makes it a
 * dependency of commodity_exposure, and the registry is the single source of
 * DAG truth (report I.18). Satisfying the dependency is cheaper and more
 * honest than editing it away.
 */
const businessModel: ModuleImpl = {
  code: 'business_model',
  topics: [
    'revenue', 'customer', 'sales', 'offtake', 'supply agreement', 'contract', 'pricing',
    'price', 'royalt', 'concentration', 'product', 'segment', 'distribut', 'tolling',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You describe how a company actually earns money: what it sells, to whom, on what terms, ' +
      'and what the revenue depends on.\n\n' +
      CITATION_RULES,
  },
  run(context, ask) {
    return askFor(
      'business_model',
      context,
      ask,
      'extraction',
      businessModel.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'How does this company earn revenue? Cover the products or services sold, the customers, ' +
        'contract or pricing structure, and any concentration. Five claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

const commodityExposure: ModuleImpl = {
  code: 'commodity_exposure',
  topics: [
    'commodity', 'price', 'NdPr', 'neodymium', 'rare earth', 'oxide', 'concentrate', 'uranium',
    'coal', 'lithium', 'niobium', 'scandium', 'volatil', 'input cost', 'reagent', 'hedg',
    'market price',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You identify which commodities a company is economically exposed to, and how, from ' +
      'filings alone.\n\n' +
      CITATION_RULES,
  },
  run(context, ask) {
    return askFor(
      'commodity_exposure',
      context,
      ask,
      'extraction',
      commodityExposure.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'Which commodities does this company produce, consume, or price against, and what is the ' +
        'direction of the exposure? Name the commodity in each statement. Six claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

const financialQuality: ModuleImpl = {
  code: 'financial_quality',
  topics: [
    'revenue', 'gross', 'margin', 'cost of sales', 'operating cash flow', 'net loss',
    'net income', 'liquidity', 'capital expenditure', 'impairment', 'inventor', 'receivable',
    'going concern', 'compared to',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You judge the quality of a company\'s reported financials: durability of revenue, margin ' +
      'behaviour, cash conversion, balance-sheet strength.\n\n' +
      CITATION_RULES +
      '\nPrefer the figures list over prose whenever both say the same thing: a figure is a ' +
      'verified value, prose about it is a description of one.',
  },
  run(context, ask) {
    return askFor(
      'financial_quality',
      context,
      ask,
      'synthesis',
      financialQuality.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'Assess financial quality against the figures below. Where a figure is missing, say so ' +
        'with an UNKNOWN claim rather than estimating it. Six claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Figures:\n${renderFacts(context)}\n\nEvidence:\n${renderChunks(context)}`,
    );
  },
};

/**
 * Required by valuation_assumptions in the registry, and genuinely upstream of
 * it: a discount rate that ignores how the company is funded is a number picked
 * out of the air.
 */
const capitalStructure: ModuleImpl = {
  code: 'capital_structure',
  topics: [
    'debt', 'notes', 'convertible', 'matur', 'covenant', 'interest rate', 'credit facility',
    'loan', 'indenture', 'equity', 'offering', 'at-the-market', 'dilut', 'warrant',
    'preferred stock', 'liquidity', 'cash and cash equivalents', 'repurchase',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You describe how a company is funded: debt, equity, maturities, covenants, dilution, and ' +
      'what its cost of capital is driven by.\n\n' +
      CITATION_RULES,
  },
  run(context, ask) {
    return askFor(
      'capital_structure',
      context,
      ask,
      'synthesis',
      capitalStructure.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'How is this company funded? Cover debt outstanding and its terms, cash, equity issuance ' +
        'or dilution, and anything that would move its cost of capital. Five claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Figures:\n${renderFacts(context)}\n\nEvidence:\n${renderChunks(context)}`,
    );
  },
};

/** The codes policy will accept, rendered from the bands themselves so the
 *  prompt cannot drift away from what the gate enforces. */
const ASSUMPTION_MENU = Object.entries(ASSUMPTION_BANDS)
  .map(([code, band]) => `- ${code} (${band.unit}), between ${band.min} and ${band.max}`)
  .join('\n');

/**
 * Report I.22: the model proposes the inputs, it does not value the company.
 * Every number it returns here is a `proposed` assumption that deterministic
 * policy accepts or refuses before any engine sees it.
 */
const valuationAssumptions: ModuleImpl = {
  code: 'valuation_assumptions',
  topics: [
    'growth', 'guidance', 'outlook', 'interest rate', 'discount rate', 'cost of capital',
    'weighted average', 'long-term', 'capacity', 'price', 'inflation', 'capital expenditure',
    'cash flow', 'tax', 'useful life', 'mine life',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You propose the inputs a discounted cash flow model for this company should use. You do ' +
      'not value the company and you do not compute anything: a deterministic engine does that ' +
      'from the inputs you propose, after a policy check accepts them.\n\n' +
      CITATION_RULES +
      '\nEvery assumption names the claim_key of one of your own claims in this output, gives a ' +
      'plausible range around the value, and says why. An assumption you cannot justify from the ' +
      'evidence is one you should not propose.',
  },
  run(context, ask) {
    return askFor(
      'valuation_assumptions',
      context,
      ask,
      'synthesis',
      valuationAssumptions.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'Propose these inputs, all of them, and one claim per input stating what in the evidence ' +
        `drives it:\n${ASSUMPTION_MENU}\n\n` +
        'Terminal growth must stay below the discount rate. Propose nothing outside this list.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Figures:\n${renderFacts(context)}\n\nEvidence:\n${renderChunks(context)}`,
    );
  },
};

/**
 * The modules report J.11 calls breadth. Each one is a prompt and a shape, like
 * the first six: the runtime does the citing, the validating and the writing,
 * so a new module is a new question rather than new machinery.
 *
 * The registry already declared them and their dependencies; what was missing
 * was the question each one asks. The deep recipe turns them on and the core
 * recipe is left alone, because core is the cheap path the web trigger takes
 * and fifteen model calls is not cheap.
 */

const industryPosition: ModuleImpl = {
  code: 'industry_position',
  topics: [
    'industry', 'market', 'global', 'demand', 'supply', 'market share', 'largest', 'only',
    'leading', 'compet', 'China', 'production capacity', 'rare earth', 'critical mineral',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You place a company within its industry: what the industry is, how it is structured, and ' +
      'where in it this company sits.\n\n' +
      CITATION_RULES,
  },
  run(context, ask) {
    return askFor(
      'industry_position',
      context,
      ask,
      'extraction',
      industryPosition.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'What industry does this company operate in, how is that industry structured, and what ' +
        'position does the company hold in it? Give scale, share and standing only where the ' +
        'evidence states them. Five claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

/**
 * The module behind the supply-chain page. It asks for a stage from the named
 * list because a stage the ontology does not know is a sentence rather than a
 * position in a chain.
 */
const supplyChainPosition: ModuleImpl = {
  code: 'supply_chain_position',
  topics: [
    'mine', 'mining', 'concentrat', 'separat', 'refin', 'metal', 'alloy', 'magnet', 'recycl',
    'feedstock', 'supplier', 'offtake', 'facility', 'plant', 'process', 'downstream',
    'upstream',
  ],
  prompt: {
    // 1.1.0 adds the facilities array. The claims it asks for are unchanged.
    version: '1.3.0',
    system:
      'You locate a company in a physical supply chain: which stages it occupies, what it takes ' +
      'in, what it puts out, and who it depends on either side.\n\n' +
      CITATION_RULES +
      `\nName a stage using one of: ${SUPPLY_CHAIN_STAGES.join(', ')}. A company that plainly ` +
      'occupies none of them gets an UNKNOWN claim rather than an invented stage.\n\n' +
      'Where the evidence names a site -- a mine, a plant, a refinery -- also return it in ' +
      '`facilities`, one entry per site per stage, so the same site appears twice when the ' +
      'evidence says it both mines and separates. `name` is the site as the filing names it, not ' +
      'a description of it. `source_claim_key` must be the claim_key of a claim in this same ' +
      `answer. \`status\` is one of: ${FACILITY_STATUSES.join(', ')}, and is "unknown" unless the ` +
      'evidence says which. Leave `material_code` and `country_code` null rather than inferring ' +
      'them. A site you cannot tie to one stage does not belong in `facilities`; say it in a ' +
      'claim instead.',
  },
  run(context, ask) {
    return askFor(
      'supply_chain_position',
      context,
      ask,
      'synthesis',
      supplyChainPosition.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'Which stages of its supply chain does this company occupy, what does each stage consume ' +
        'and produce, and where is it dependent on someone else? Name the stage in every ' +
        'statement. Six claims at most, plus the sites behind them in `facilities`.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

const projectPipeline: ModuleImpl = {
  code: 'project_pipeline',
  topics: [
    'project', 'construction', 'commission', 'expansion', 'capital expenditure', 'feasibility',
    'permit', 'timeline', 'expected to', 'complet', 'ramp', 'capacity', 'schedule', 'facility',
    'budget',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You record what a company is building: projects, facilities, expansions, their stage and ' +
      'their stated timing.\n\n' +
      CITATION_RULES +
      '\nA date the filing does not give is UNKNOWN. Do not turn "in the second half" into a ' +
      'month, and do not read a target as a commitment.',
  },
  run(context, ask) {
    return askFor(
      'project_pipeline',
      context,
      ask,
      'extraction',
      projectPipeline.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'What is this company building or commissioning? For each project or facility give its ' +
        'name, what it will produce, its stage, and the timing the filing states. Six claims at ' +
        'most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

const management: ModuleImpl = {
  code: 'management',
  topics: [
    'chief executive', 'chief financial', 'officer', 'director', 'board', 'compensation',
    'incentive', 'stock award', 'governance', 'insider', 'related party', 'ownership',
    'internal control', 'appointed', 'resign',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You assess management and governance from the record: who runs the company, what they ' +
      'said they would do, and what the filings show they did.\n\n' +
      CITATION_RULES +
      '\nJudge the record, not the person. An opinion about character that the filings do not ' +
      'support is not a claim you may make here.',
  },
  run(context, ask) {
    return askFor(
      'management',
      context,
      ask,
      'synthesis',
      management.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'Who leads this company, how are they incentivised, what have they promised, and what ' +
        'has been delivered against it? Governance arrangements that would matter to an outside ' +
        'shareholder count. Five claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

const competitiveLandscape: ModuleImpl = {
  code: 'competitive_landscape',
  topics: [
    'compet', 'barrier', 'China', 'Chinese', 'producers', 'substitut', 'alternative',
    'market share', 'patent', 'proprietary', 'low-cost', 'advantage', 'new entrants',
    'pricing pressure',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You identify who a company competes with and on what, from filings alone.\n\n' +
      CITATION_RULES +
      '\nName a competitor only where the evidence names it. "Chinese producers" is what the ' +
      'filing says and is a legitimate claim; inventing a company to make it concrete is not.',
  },
  run(context, ask) {
    return askFor(
      'competitive_landscape',
      context,
      ask,
      'synthesis',
      competitiveLandscape.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'Who competes with this company, on what basis, and what protects or exposes it? Cover ' +
        'barriers to entry and substitution where the evidence speaks to them. Six claims at ' +
        'most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

const risksModule: ModuleImpl = {
  code: 'risks',
  topics: [
    'risk', 'adverse', 'could', 'uncertain', 'depend', 'litigation', 'regulat', 'tariff',
    'permit', 'environmental', 'geopolitical', 'volatil', 'fail', 'delay', 'going concern',
    'cybersecurity',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You state what could go wrong for this company, and how you would know it was ' +
      'happening.\n\n' +
      CITATION_RULES +
      '\nA risk the filings disclose is evidenced. A risk you reason to from evidenced facts is ' +
      'INFERRED and must say so. Do not rank risks by a probability the evidence does not give.',
  },
  run(context, ask) {
    return askFor(
      'risks',
      context,
      ask,
      'synthesis',
      risksModule.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'What are the material risks to this company, and what observable event would show each ' +
        'one materialising? Operational, financial, market, regulatory and geopolitical all ' +
        'count. Seven claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

const catalysts: ModuleImpl = {
  code: 'catalysts',
  topics: [
    'expected', 'anticipate', 'by the end of', 'quarter', 'target', 'milestone', 'commission',
    'agreement', 'approval', 'decision', 'offtake', 'expansion', 'subsequent event', 'matur',
    'award', 'deadline',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You identify dated, checkable events that would change what this company is worth.\n\n' +
      CITATION_RULES +
      '\nA catalyst is an event, not a hope: it has something that happens and a time the ' +
      'evidence states. Where the timing is not stated, give the event and mark the timing ' +
      'UNKNOWN rather than guessing a quarter.',
  },
  run(context, ask) {
    return askFor(
      'catalysts',
      context,
      ask,
      'synthesis',
      catalysts.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'What events ahead would change this company materially, when does the evidence say each ' +
        'falls, and which direction would it move the case? Six claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

/**
 * The module report J.11 names by itself. It runs last in the DAG and argues
 * against everything before it, including the numbers the valuation module has
 * just proposed: those are what the valuation is made of, and disputing an
 * input is worth more than disputing the total.
 *
 * It is a module like any other, so the same rules bind it. A bear case that
 * cannot cite is a bear case nobody has to answer.
 */
const bearCase: ModuleImpl = {
  code: 'bear_case',
  topics: [
    'risk', 'adverse', 'decline', 'decrease', 'net loss', 'impairment', 'dilut', 'debt',
    'depend', 'concentration', 'delay', 'compet', 'substitut', 'litigation', 'going concern',
    'price',
  ],
  prompt: {
    version: '1.2.0',
    system:
      'You argue the case against this company. Everything below was written by modules trying ' +
      'to describe it fairly; your job is to find where that description is weakest and say so ' +
      'in the same evidenced form.\n\n' +
      CITATION_RULES +
      '\nAttack the proposed valuation inputs by name where the evidence lets you: a discount ' +
      'rate, a growth rate or a terminal growth rate that the filings do not support is the ' +
      'strongest bear point available and the most checkable.\n' +
      'Do not manufacture a bear case. Where the evidence genuinely does not support one, say so ' +
      'with an UNKNOWN claim. An argument built on nothing is worse than no argument.',
  },
  run(context, ask) {
    return askFor(
      'bear_case',
      context,
      ask,
      'synthesis',
      bearCase.prompt!.system,
      `Subject: ${subjectLine(context)}\n\n` +
        'What is the case against owning this company, and what would have to be true for it to ' +
        'hold? Attack the findings and the proposed valuation inputs below, not a company you ' +
        'imagine. Six claims at most.\n\n' +
        `What earlier modules found:\n${renderUpstream(context)}\n\n` +
        `Evidence:\n${renderChunks(context)}\n\nFigures:\n${renderFacts(context)}`,
    );
  },
};

export const MODULE_IMPLEMENTATIONS: readonly ModuleImpl[] = [
  entityResolution,
  companyProfile,
  businessModel,
  industryPosition,
  commodityExposure,
  supplyChainPosition,
  projectPipeline,
  financialQuality,
  capitalStructure,
  management,
  competitiveLandscape,
  risksModule,
  catalysts,
  valuationAssumptions,
  bearCase,
];

/**
 * The cheap path: what a run needs to reach a valuation, plus what it needs to
 * place the company in the chain.
 *
 * `industry_position` is here because `supply_chain_position` requires it and
 * buildDag refuses a recipe that omits a dependency, not because the core run
 * wanted an industry read of its own. That makes this two model calls dearer
 * per run than the word "cheap" suggests, and the same two dearer for the web
 * trigger and `pnpm research`, which both run this recipe.
 *
 * What it buys is the only thing that fills ontology.facilities.
 * `supply_chain_position` is what proposes a site, and promoteFacilities has
 * nothing to promote without it. Until now that module was in DEEP_RECIPE
 * alone, so the ordinary path could never put a company at a stage.
 */
const CORE_MODULE_CODES = [
  'entity_resolution',
  'company_profile',
  'business_model',
  'industry_position',
  'commodity_exposure',
  'supply_chain_position',
  'financial_quality',
  'capital_structure',
  'valuation_assumptions',
];

/** The version a recipe asks for is the one the registry has: this code's own. */
const atRegisteredVersion = (code: string) => ({ code, version: MODULES_BY_CODE.get(code)!.version });

/**
 * The phase J.6 recipe, extended in J.8 with the two modules that reach the
 * decision layer. Preconditions stop a run on empty evidence (I.23).
 */
export const CORE_RECIPE: Recipe = RecipeSchema.parse({
  id: 'company-core',
  // 1.1.0: modules read passages chosen for their topic, and dated figures.
  // 1.2.0: modules read Chinese reports, and short Chinese quotes count.
  version: '1.2.0',
  subject: 'company',
  depth: 'quick',
  preconditions: ['evidence_ingested'],
  modules: CORE_MODULE_CODES.map(atRegisteredVersion),
});

/**
 * The recipe `docs/spec/company-deep-research.yaml` describes, as far as it can
 * be a recipe here. The spec lists the deterministic stages -- policy, the
 * calculation, the scenario, the three checks, the synthesis -- as modules, and
 * this repository runs every one of them as a step outside the DAG, because
 * each of them persists and a module may not (I.20, recorded at J.8). What is
 * left is fifteen modules: the fourteen that ask a model a question and return
 * claims, plus the deterministic root they all hang off, which is what a recipe
 * is for.
 *
 * `final_synthesis` stays out for the reason J.8 recorded: it writes thesis
 * rows rather than claims. `bear_case` is in, after the registry change above
 * moved it off `valuation_calc`.
 */
export const DEEP_RECIPE: Recipe = RecipeSchema.parse({
  id: 'company-deep-research',
  version: '1.2.0',
  subject: 'company',
  depth: 'standard',
  preconditions: ['evidence_ingested'],
  modules: MODULE_IMPLEMENTATIONS.map((impl) => atRegisteredVersion(impl.code)),
});

export const IMPLEMENTATIONS_BY_CODE: ReadonlyMap<string, ModuleImpl> = new Map(
  MODULE_IMPLEMENTATIONS.map((m) => [m.code, m]),
);
