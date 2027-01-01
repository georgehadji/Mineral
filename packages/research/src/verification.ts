import type { UUID } from '@mineral/domain';
import { closeUp } from './chinese.ts';
import { factQuantities, fold, isDistinctive, quotedQuantities, statedQuantities, supports, type Quantity } from './quantity.ts';

/**
 * Deterministic verification (report J.7). Every rule here is a function of
 * stored rows: no model, no judgement, and the same input always produces the
 * same verdict. That is what lets a check be evidence in its own right.
 *
 * The rules run against what was written, not against what a module returned.
 * The runtime already refuses a bad citation at write time; this pass exists
 * because a check that only runs on the way in cannot catch a row that arrived
 * some other way, and cannot be re-run against a claim years later.
 */

export type CheckType =
  | 'quote_containment'
  | 'number_vs_fact'
  | 'unit_consistency'
  | 'date_consistency'
  | 'source_tier'
  | 'contradiction'
  | 'schema'
  | 'model_review'
  | 'other';

export type CheckStatus = 'passed' | 'failed' | 'skipped';
export type CheckSeverity = 'info' | 'warning' | 'error' | 'critical';

export interface VerifiableEvidence {
  chunkId: UUID | null;
  factVersionId: UUID | null;
  quote: string | null;
  /** Text of the cited chunk as stored, null when the citation is a fact. */
  chunkText: string | null;
  /** Tier of the source the cited chunk came from. */
  sourceTier: number | null;
  /** Value of the cited fact version, as stored. */
  factValue: string | null;
  /** The unit and currency stored with it, where they are known. */
  factUnit?: string | null;
  factCurrency?: string | null;
  /**
   * When the cited evidence is about: the end of a cited fact's period, or the
   * publication date of the cited document. A quote rarely repeats the year of
   * the statement it supports, and the row it came from usually knows it.
   */
  periodEnd: string | null;
  /** What the cited fact measures. */
  factName?: string | null;
  /** supports, contradicts or context; supports when absent. */
  role?: string;
}

export interface VerifiableClaim {
  claimId: UUID;
  claimKey: string;
  claimType: string;
  statement: string;
  status: string;
  /** What its author called it, when a verification has changed `status` since. */
  authoredStatus?: string;
  evidence: VerifiableEvidence[];
}

export interface CheckResult {
  type: CheckType;
  status: CheckStatus;
  severity: CheckSeverity;
  claimId: UUID;
  message: string;
  evidence: Record<string, unknown>;
}

/**
 * A claim type is free text, and a module that writes `Metric` or
 * `financial_metric` means what `metric` means. Any of these words makes a
 * claim financial, and a financial claim may not rest on weak sources.
 */
const FINANCIAL_WORDS = new Set(
  ('metric financial valuation revenue income earnings profit profitability margin cash debt ' +
    'liquidity leverage ebitda capex cost').split(' '),
);
const NARRATIVE_WORDS = new Set(
  ('business fact risk catalyst market industry strategy competitive supply commodity ' +
    'management geographic regulatory project driver').split(' '),
);

/** An unfamiliar type is judged by whether its statement is about money. */
function isFinancial(claim: VerifiableClaim): boolean {
  const words = claim.claimType.toLowerCase().split(/[^a-z]+/);
  const names = (known: ReadonlySet<string>) =>
    words.some((word) => known.has(word) || known.has(word.replace(/s$/, '')));
  if (names(FINANCIAL_WORDS)) return true;
  if (names(NARRATIVE_WORDS)) return false;
  return statedQuantities(claim.statement).some((quantity) => quantity.kind === 'money');
}

/** Tier 4 and 5 are commentary and aggregators (docs/domain). */
const WEAK_TIER = 4;

/** Filings wrap lines; a quote copied across a wrap is still the same quote. */
const squeeze = (text: string): string => closeUp(fold(text)).replace(/\s+/g, ' ').trim();

export function quoteIsContained(quote: string, chunkText: string): boolean {
  const wanted = squeeze(quote);
  // Spaces and invisible characters are in every text and quote nothing.
  return /[\p{L}\p{N}]/u.test(wanted) && squeeze(chunkText).includes(wanted);
}

function pass(type: CheckType, claimId: UUID, message: string): CheckResult {
  return { type, status: 'passed', severity: 'info', claimId, message, evidence: {} };
}

/**
 * Whether a figure is the total of others the statement gives next to each
 * other: "four customers took 94%: 33%, 24%, 20% and 17%". Any two dozen
 * percentages hold some subset that adds up to anything, so only neighbours
 * count, and only ones the evidence has. A figure of another kind between them,
 * the 2 in "Customer 2 at 24%", does not part them.
 */
function isTotal(quantity: Quantity, stated: readonly Quantity[], isCited: (part: Quantity) => boolean): boolean {
  if (quantity.kind === 'unknown' || quantity.kind === 'multiple') return false;
  const parts = stated.filter(
    (other) => other !== quantity && other.kind === quantity.kind && other.unit === quantity.unit,
  );
  const adds = (part: Quantity) => part.direction !== 'negative' && isCited(part);
  return parts.some((_, from) => {
    let sum = 0;
    for (let at = from; at < parts.length && adds(parts[at]!); at += 1) {
      sum += parts[at]!.value;
      if (at > from && Math.abs(sum - quantity.value) <= quantity.tolerance) return true;
    }
    return false;
  });
}

/**
 * Every number in a statement has to come from somewhere the claim cites. A
 * number the evidence does not contain was produced by the model, and a
 * produced number is the failure this whole system exists to prevent.
 *
 * Two verdicts, because there are two questions. Is the figure in the evidence
 * at all is an error when the answer is no. Does the evidence show the unit it
 * was stated in is a warning: a quote clipped out of a table rarely does.
 *
 * A figure the quote leaves out but its own passage has was not invented: the
 * quote was cut too short. That is a warning. A figure found only in a passage
 * the claim does not cite is still an error, and the message says where the
 * fault lies, because a wrong citation and a made-up number need different work.
 *
 * A short figure, a 15 or a 66%, can be in its own passage by accident. Whether
 * it is there for this claim takes reading, which the model review does for
 * every claim, so here it only has to be there in full: the same kind of
 * quantity, or the same digits down to the decimals. A total of figures the
 * statement itself lists and cites was worked out, not invented, and is a
 * warning as well.
 */
function checkNumbers(claim: VerifiableClaim, elsewhere: () => Quantity[]): CheckResult[] {
  const { claimId } = claim;
  const cited: Quantity[] = claim.evidence.flatMap((ref) => [
    ...quotedQuantities(ref.quote ?? ''),
    ...(ref.factValue === null
      ? []
      : factQuantities(ref.factValue, ref.factUnit ?? null, ref.factCurrency ?? null)),
  ]);

  const missing: string[] = [];
  const clipped: string[] = [];
  const totals: string[] = [];
  const uncited: string[] = [];
  let passages: Quantity[] | undefined;
  const unshown: string[] = [];
  const stated = statedQuantities(claim.statement);
  for (const quantity of stated) {
    const best = cited.map((evidence) => supports(quantity, evidence));
    if (best.includes('supported')) continue;
    const figure = quantity.raw.replace(/,/g, '');
    if (best.includes('unit_unshown')) {
      unshown.push(figure);
      continue;
    }
    const within = (found: Quantity[]) =>
      isDistinctive(quantity) && found.some((other) => supports(quantity, other) !== 'no');
    passages ??= claim.evidence.flatMap((ref) => (ref.chunkText === null ? [] : quotedQuantities(ref.chunkText)));
    const inFull = (found: Quantity) =>
      supports(quantity, found) === 'supported' ||
      (quantity.raw.includes('.') && found.raw === quantity.raw && supports(quantity, found) !== 'no');
    if (within(passages) || passages.some(inFull)) {
      clipped.push(figure);
      continue;
    }
    if (isTotal(quantity, stated, (part) => cited.some((evidence) => supports(part, evidence) !== 'no'))) {
      totals.push(figure);
      continue;
    }
    missing.push(figure);
    if (within(elsewhere())) uncited.push(figure);
  }

  const units: CheckResult =
    unshown.length > 0
      ? {
          type: 'unit_consistency',
          status: 'failed',
          severity: 'warning',
          claimId,
          message: `the cited evidence has ${unshown.join(', ')} without the unit or scale the statement gives`,
          evidence: { unshown },
        }
      : stated.length === missing.length + clipped.length + totals.length
        ? { type: 'unit_consistency', status: 'skipped', severity: 'info', claimId,
            message: 'no figure to compare units for', evidence: {} }
        : pass('unit_consistency', claimId, 'the units stated do not conflict with the evidence');

  if (missing.length === 0 && clipped.length + totals.length > 0) {
    return [
      {
        type: 'number_vs_fact',
        status: 'failed',
        severity: 'warning',
        claimId,
        message: [
          clipped.length > 0 && `the quote leaves out ${clipped.join(', ')}, which the passage it was taken from has`,
          totals.length > 0 && `${totals.join(', ')} is not in the evidence but is the total of figures that are`,
        ]
          .filter(Boolean)
          .join('; '),
        evidence: { clipped, totals },
      },
      units,
    ];
  }
  if (missing.length === 0) {
    return [pass('number_vs_fact', claimId, 'every number in the statement is in the evidence'), units];
  }
  return [
    {
      type: 'number_vs_fact',
      status: 'failed',
      severity: 'error',
      claimId,
      message:
        `statement contains ${missing.join(', ')}, which the cited evidence does not` +
        (uncited.length > 0 ? `; ${uncited.join(', ')} is in a passage this claim does not cite` : ''),
      evidence: { missing, uncited, clipped, totals },
    },
    units,
  ];
}

/** Four digits in a range no metric of this domain occupies. */
function yearsIn(text: string): string[] {
  const found = text.match(/\b(19|20)\d{2}\b/g) ?? [];
  return [...new Set(found)];
}

/**
 * Temporal correctness. A statement that names a year has attributed itself to
 * a period, and the evidence has to be about that period. This is the other
 * half of the number rule, which skips four-digit years precisely because they
 * are usually stated in a sentence without appearing in the quoted span; the
 * years it drops are picked up here, against the dates the cited rows carry as
 * well as their text.
 *
 * Warning rather than error, and that is not timidity. A filing says "the year
 * ended December 31, 2025" where a claim says "in fiscal 2025", and both are
 * right; the rule cannot tell that case from a misattributed one, so it reports
 * rather than demotes. The eval dataset is what measures how often it is right.
 */
function checkDates(claim: VerifiableClaim): CheckResult {
  const stated = yearsIn(claim.statement);
  if (stated.length === 0) {
    return { type: 'date_consistency', status: 'skipped', severity: 'info', claimId: claim.claimId,
      message: 'the statement names no year', evidence: {} };
  }

  const cited = new Set<string>();
  for (const ref of claim.evidence) {
    for (const year of yearsIn(ref.quote ?? '')) cited.add(year);
    for (const year of yearsIn(ref.factValue ?? '')) cited.add(year);
    for (const year of yearsIn(ref.periodEnd ?? '')) cited.add(year);
  }

  const missing = stated.filter((year) => !cited.has(year));
  if (missing.length === 0) {
    return pass('date_consistency', claim.claimId, 'every year in the statement is in the evidence');
  }
  return {
    type: 'date_consistency',
    status: 'failed',
    severity: 'warning',
    claimId: claim.claimId,
    message: `statement is about ${missing.join(', ')}, which the cited evidence is not`,
    evidence: { missing, cited: [...cited] },
  };
}

function checkTier(claim: VerifiableClaim): CheckResult {
  const tiers = claim.evidence.map((ref) => ref.sourceTier).filter((tier): tier is number => tier !== null);
  const facts = claim.evidence.filter((ref) => ref.factVersionId !== null).length;

  if (tiers.length === 0 && facts > 0) {
    return pass('source_tier', claim.claimId, 'rests on promoted facts, which carry their own provenance');
  }
  if (tiers.length === 0) {
    return { type: 'source_tier', status: 'skipped', severity: 'info', claimId: claim.claimId,
      message: 'no cited source has a tier', evidence: {} };
  }

  const best = Math.min(...tiers);
  if (best < WEAK_TIER) {
    return pass('source_tier', claim.claimId, `strongest cited source is tier ${best}`);
  }
  // A financial number resting only on commentary is wrong even when the quote
  // is real: the source is not one that can be held to it (report G).
  const financial = isFinancial(claim);
  return {
    type: 'source_tier',
    status: 'failed',
    severity: financial ? 'error' : 'warning',
    claimId: claim.claimId,
    message: `every cited source is tier ${best}${financial ? ', which may not carry a financial claim' : ''}`,
    evidence: { tiers },
  };
}

function checkQuotes(claim: VerifiableClaim): CheckResult[] {
  const results: CheckResult[] = [];
  for (const ref of claim.evidence) {
    if (ref.chunkId === null) continue;
    if (ref.chunkText === null) {
      results.push({ type: 'quote_containment', status: 'failed', severity: 'critical', claimId: claim.claimId,
        message: `cited chunk ${ref.chunkId} does not exist`, evidence: { chunkId: ref.chunkId } });
      continue;
    }
    if (!ref.quote) {
      results.push({ type: 'quote_containment', status: 'failed', severity: 'error', claimId: claim.claimId,
        message: `cites chunk ${ref.chunkId} with no quote`, evidence: { chunkId: ref.chunkId } });
      continue;
    }
    results.push(
      quoteIsContained(ref.quote, ref.chunkText)
        ? pass('quote_containment', claim.claimId, 'the quote is in the chunk it cites')
        : {
            type: 'quote_containment',
            status: 'failed',
            severity: 'critical',
            claimId: claim.claimId,
            message: `the quote is not in chunk ${ref.chunkId}`,
            evidence: { chunkId: ref.chunkId, quote: ref.quote },
          },
    );
  }
  return results;
}

/**
 * Two claims sharing a claim_key are two answers to the same question. Equal
 * statements are one answer recorded twice; different statements are a
 * disagreement, and the system records disagreements rather than picking.
 */
function checkContradictions(claims: VerifiableClaim[]): CheckResult[] {
  const byKey = new Map<string, VerifiableClaim[]>();
  for (const claim of claims) {
    const group = byKey.get(claim.claimKey) ?? [];
    group.push(claim);
    byKey.set(claim.claimKey, group);
  }

  const results: CheckResult[] = [];
  for (const [key, group] of byKey) {
    const statements = new Set(group.map((claim) => claim.statement.trim()));

    // A verdict for every claim, including the clean ones. Emitting a row only
    // on failure would leave "checked, nothing disagreed" and "this rule never
    // ran" looking identical in research.verification_checks, and a stored
    // check is the evidence that the check happened.
    if (group.length < 2) {
      results.push({ type: 'contradiction', status: 'skipped', severity: 'info',
        claimId: group[0]!.claimId, message: `nothing else answers ${key}`, evidence: { claimKey: key } });
      continue;
    }
    if (statements.size < 2) {
      for (const claim of group) {
        results.push(pass('contradiction', claim.claimId, `${group.length} claims agree on ${key}`));
      }
      continue;
    }

    // Different words are not by themselves a different answer. business_model
    // and risks both said three customers take about 34% of Ramaco's revenue,
    // one at greater length, and failing both as contradicted refused two true
    // claims. Without a model the one positive sign of agreement this rule can
    // read is a figure every answer states; that is recorded as a warning and
    // demotes nothing. Anything else -- different figures, or prose with no
    // figure in common, like "produced 45,455 tons" against "produced nothing"
    // -- stays a disagreement, as before.
    // ponytail: one shared figure vouches for the rest, so "34% of $536.6m"
    // against "34% of $540m" passes as a warning; compare the figures pairwise
    // by meaning if that ever lets a real conflict through.
    const [first, ...rest] = group.map((claim) => statedQuantities(claim.statement));
    const agree = (a: Quantity, b: Quantity) => supports(a, b) !== 'no' || supports(b, a) !== 'no';
    const anchored = first!.some((figure) => rest.every((set) => set.some((other) => agree(figure, other))));
    for (const claim of group) {
      results.push({
        type: 'contradiction',
        status: 'failed',
        severity: anchored ? 'warning' : 'error',
        claimId: claim.claimId,
        message: anchored
          ? `${group.length} claims answer ${key} in different words around the same figures`
          : `${group.length} claims share the key ${key} and do not agree`,
        evidence: { claimKey: key, statements: [...statements] },
      });
    }
  }
  return results;
}

export interface VerificationVerdict {
  checks: CheckResult[];
  /** Claims another claim of the same run disagrees with. */
  contradicted: UUID[];
  /**
   * Claims whose own evidence does not bear them out. Nothing disagrees with
   * them, so calling them contradicted would report a dispute that is not there.
   */
  unsupported: UUID[];
  overall: 'passed' | 'warnings' | 'failed';
}

/**
 * `snapshot` is the text of every passage the run could have cited. It never
 * changes a verdict: it only lets a failed number check say that the figure is
 * real and the citation is not.
 *
 * `reviews` are checks made elsewhere, by a model that read the claims. They
 * count like the rules' own, so they can fail a claim and never excuse one.
 */
export function verifyClaims(
  claims: VerifiableClaim[],
  snapshot: readonly string[] = [],
  reviews: readonly CheckResult[] = [],
): VerificationVerdict {
  const checks: CheckResult[] = [];
  let figures: Quantity[] | undefined;
  const elsewhere = () => (figures ??= snapshot.flatMap(quotedQuantities));
  for (const claim of claims) {
    checks.push(...checkQuotes(claim));
    checks.push(...checkNumbers(claim, elsewhere));
    checks.push(checkDates(claim));
    checks.push(checkTier(claim));
  }
  checks.push(...checkContradictions(claims), ...reviews);

  const failed = checks.filter((check) => check.status === 'failed');
  const serious = failed.filter((check) => check.severity === 'error' || check.severity === 'critical');
  // A claim that fails on its own evidence is unsupported whatever else is said
  // about it: what disagrees with it is then disagreeing with nothing.
  const unsupported = new Set(
    serious.filter((check) => check.type !== 'contradiction').map((check) => check.claimId),
  );
  const disputed = new Set(serious.map((check) => check.claimId).filter((id) => !unsupported.has(id)));

  return {
    checks,
    contradicted: [...disputed],
    unsupported: [...unsupported],
    overall: serious.length > 0 ? 'failed' : failed.length > 0 ? 'warnings' : 'passed',
  };
}
