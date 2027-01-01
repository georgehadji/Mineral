import { cache } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { companyOverview, companyPage, type FindingView, type ThesisNodeView } from '@mineral/db';
import { pool } from '../../../lib/pool';
import { currentViewer } from '../../../lib/session';
import { startRun } from '../../../lib/actions';
import { day, exact, isUuid, measure, pct, ratio, stamp } from '../../../lib/format';
import {
  cash,
  countryName,
  dateLabel,
  exchangeName,
  FINDING_QUESTIONS,
  fourQuestions,
  headline,
  outputWords,
  siteStatusWords,
  stageWords,
  TRUST,
  trustOf,
  verdictWords,
  yearPhrase,
} from '../../../lib/plain';
import { ChartCard, Meter, Parts, Range, Rows, YearColumns, type Series } from '../../charts';
import { picturesOf } from '../../../lib/pictures';
import { Credits, LogoPlate, Photo } from '../../pictures';
import { SubmitButton } from '../../controls';
import { Confirm, Crumbs, Glossary, Refusal, Status, Table, Verdict } from '../../ui';

const GROUPS: [string, string, string][] = [
  ['DRIVER', 'What matters most', 'The things that will decide how well this company does.'],
  ['RISK', 'What could go wrong', 'Reasons it could do worse than hoped.'],
  ['CATALYST', 'What could change things', 'Events that could move the company up or down.'],
  ['UNKNOWN', 'What nobody could tell us', 'Questions its filings leave open.'],
];

const SALES: Series[] = [{ code: 'revenue', label: 'Sales', tone: 'blue' }];
const PROFIT: Series[] = [
  { code: 'net_income', label: 'Profit', tone: 'blue', below: { tone: 'red', label: 'Loss' } },
];
const BUILDING: Series[] = [
  { code: 'operating_cash_flow', label: 'Cash from the business', tone: 'blue' },
  { code: 'capital_expenditure', label: 'Spent on building', tone: 'orange' },
];
const SAVINGS: Series[] = [
  { code: 'cash_and_equivalents', label: 'Cash', tone: 'aqua' },
  { code: 'total_debt', label: 'Debt', tone: 'yellow' },
];

const ICON = { good: '✓', bad: '✕', none: '?' } as const;

/** Where a node's anchor leads. Every node has one; that is what makes it a
 *  thesis rather than an opinion (report G, and the J.8 anchoring check). */
function Anchor({ node }: { node: ThesisNodeView }) {
  const anchor = node.anchor;
  if (!anchor) return <span className="sub">unanchored</span>;
  if (anchor.kind === 'claim') {
    return (
      <Link href={`/claim/${anchor.claimId}`}>
        {anchor.claimKey} <span className="sub">({anchor.status})</span>
      </Link>
    );
  }
  if (anchor.kind === 'assumption') {
    return (
      <a href={`#assumption-${anchor.code}`}>
        {anchor.code} = {exact(anchor.value)}
      </a>
    );
  }
  return <a href="#valuation">the valuation run</a>;
}

/** The same lead, in words for a newcomer. */
function Proof({ node }: { node: ThesisNodeView }) {
  const { anchor } = node;
  if (!anchor) return null;
  if (anchor.kind === 'claim') {
    const trust = trustOf(anchor.status);
    return (
      <Link href={`/claim/${anchor.claimId}`} className="proof">
        <i className={`key ${trust.key}`} />{trust.label}
      </Link>
    );
  }
  return (
    <a href={anchor.kind === 'assumption' ? `#assumption-${anchor.code}` : '#valuation'} className="proof">
      {anchor.kind === 'assumption' ? 'Rests on an assumption' : 'Rests on the value estimate'}
    </a>
  );
}

/** A statement from the research, how far to trust it, and the way to its source. */
function Finding({ finding }: { finding: FindingView }) {
  const trust = trustOf(finding.status);
  return (
    <li>
      {finding.statement}{' '}
      <Link href={`/claim/${finding.claimId}`} className="proof">
        <i className={`key ${trust.key}`} />{trust.label}
      </Link>
    </li>
  );
}

const load = cache((id: string) => companyPage(pool, id));

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const company = isUuid(id) ? (await load(id))?.company : undefined;
  return { title: company ? (company.commonName ?? company.legalName) : 'Not found' };
}

export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ refused?: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { refused } = await searchParams;
  const page = await load(id);
  if (!page) notFound();

  const viewer = await currentViewer();
  const { company, thesis, nodes, assumptions, valuation, evidence, changed, runs } = page;
  const { years, balance, stages, facilities, findings } = await companyOverview(
    pool,
    id,
    thesis?.researchRunId ?? null,
  );

  const name = company.commonName ?? company.legalName;
  const country = countryName(company.countryCode);
  const ranged = valuation?.outputs.some((output) => output.scenarios > 1) ?? false;
  const reasons = GROUPS.map(([type, label, hint]) => ({
    label,
    hint,
    list: nodes.filter((node) => node.nodeType === type),
  })).filter(({ list }) => list.length > 0);
  const conclusions = nodes.filter((node) => node.nodeType === 'CONCLUSION');
  const leaned = nodes.filter((node) => node.nodeType === 'ASSUMPTION');
  const sound = findings.filter((finding) => trustOf(finding.status).key !== 'failed');
  const answers = FINDING_QUESTIONS.map(([code, question]) => ({
    question,
    list: sound.filter((finding) => finding.moduleCode === code),
  })).filter(({ list }) => list.length > 0);
  const trust = TRUST.map((group) => ({
    ...group,
    count: evidence.claimsByStatus
      .filter((row) => trustOf(row.status).key === group.key)
      .reduce((total, row) => total + row.count, 0),
  }));
  const hasMoney = years.length > 0 || balance !== null;
  const { total_assets: owns, total_liabilities: owes } = balance?.figures ?? {};
  const preferred = balance?.figures.preferred_equity;
  // The total first: it counts the part of subsidiaries others own, as what the company owns does.
  const equity = balance?.figures.total_equity ?? balance?.figures.stockholders_equity;
  const unexplained =
    owns && owes && equity
      ? Math.abs(owns.value - owes.value - equity.value - (preferred?.value ?? 0)) > owns.value / 100
      : false;
  const titles = {
    sales: headline('sales', years),
    profit: headline('profit', years),
    building: headline('building', years),
    cash: headline('cash', years),
  };
  const sections = [
    answers.length > 0 && ['about', 'What it does'],
    ['chain', 'From mine to magnet'],
    hasMoney && ['money', 'Its money'],
    reasons.length > 0 && ['reasons', 'For and against'],
    ['valuation', 'What it is worth'],
    thesis && ['proof', 'How solid is this'],
    ['words', 'Words explained'],
  ].filter((section): section is [string, string] => Array.isArray(section));

  return (
    <>
      <Crumbs here={name} />
      <div className="name">
        <LogoPlate company={name} />
        <h1>{name}</h1>
      </div>
      <p className="sub">
        {[
          country,
          ...company.listings.map((l) => `traded on ${exchangeName(l.mic)} as ${l.ticker}`),
        ]
          .filter(Boolean)
          .join(' · ') || company.legalName}
      </p>

      {thesis ? (
        <section className="panel hero">
          <div>
            <p className="eyebrow">Our research says <span className="tag">written by AI</span></p>
            <p className="verdict">{verdictWords(thesis.verdict).title}</p>
            <p className="sub">{verdictWords(thesis.verdict).meaning}</p>
            <Meter value={thesis.confidence} label="How sure the research is of this:" />
            <p className="sub">
              That is not the chance of the share price going up. Written{' '}
              {dateLabel(day(thesis.createdAt))}. Not investment advice.
            </p>
          </div>
          <div>
            <p className="lead">{thesis.summary}</p>
            {conclusions.map((node) => (
              <p key={node.nodeId}>
                {node.statement} <Proof node={node} />
              </p>
            ))}
          </div>
        </section>
      ) : (
        <div className="panel">
          <p>
            <strong>Not researched yet.</strong>{' '}
            {hasMoney
              ? 'The charts below come straight from its official filings. Nobody has weighed up the good and the bad so far.'
              : evidence.documents > 0
                ? 'Its filings are on record, but they gave us no yearly figures to draw.'
                : 'We have no filings for this company, so there are no figures to show. A company that does not report in the US needs its reports added as PDFs.'}
          </p>
        </div>
      )}

      <nav className="jump" aria-label="On this page">
        {sections.map(([anchor, label]) => (
          <a key={anchor} href={`#${anchor}`}>
            {label}
          </a>
        ))}
      </nav>

      {hasMoney && (
        <section>
          <h2>Four quick questions</h2>
          <div className="tiles">
            {fourQuestions(years, balance).map(({ question, tone, answer, detail }) => (
              <div key={question} className="panel tile">
                <p className="sub">{question}</p>
                <p className="answer">
                  <span className={`badge ${tone}`} aria-hidden="true">
                    {ICON[tone]}
                  </span>{' '}
                  {answer}
                </p>
                <p>{detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {answers.length > 0 && (
        <section>
          <h2 id="about">What it does</h2>
          <p className="sub">Written by AI from the filings. Open a question to read its answer.</p>
          {answers.map(({ question, list }, index) => (
            <details key={question} className="panel ask" open={index < 2}>
              <summary>{question}</summary>
              <ul className="findings">
                {list.map((finding) => (
                  <Finding key={finding.claimId} finding={finding} />
                ))}
              </ul>
            </details>
          ))}
        </section>
      )}

      <section>
        <h2 id="chain">From mine to magnet</h2>
        <p className="sub">
          Rare earths pass through these steps before they end up in a car or a wind turbine.{' '}
          {facilities.length > 0
            ? `The highlighted steps are where ${name} has a site.`
            : `We have no record yet of where ${name} has a site.`}
        </p>
        <ol className="chain">
          {stages.map((stage) => {
            const [photo] = picturesOf([stage.code]);
            const sites = facilities.filter((site) => site.stageCode === stage.code);
            return (
              <li key={stage.code} className={sites.length > 0 ? 'here' : ''}>
                {photo && <Photo picture={photo} sizes="(max-width: 720px) 50vw, 200px" />}
                <h3>{stage.name}</h3>
                <span className="sub">{stageWords(stage.code)}</span>
                {sites.map((site) => (
                  <span key={site.facilityId} className="site">
                    ● {site.name}
                    <span className="sub">
                      {[countryName(site.countryCode), siteStatusWords(site.status)].filter(Boolean).join(', ')}
                    </span>
                  </span>
                ))}
              </li>
            );
          })}
        </ol>
        <p className="sub">
          The metal shown is europium, and the alloy is a mix of rare earths without the iron and boron
          of magnet alloy.
        </p>
        <Credits pictures={picturesOf(stages.map(({ code }) => code))} />
        <p className="sub">
          <Link href="/supply-chain/ndpr_oxide">See every company along this chain</Link>
        </p>
      </section>

      {hasMoney && (
        <section>
          <h2 id="money">Its money</h2>
          <p className="sub">
            Every bar is a figure from the company’s own official reports. Point at a year, or tap it,
            for details.
            {thesis && years.length > 0 &&
              ` The newest full year here is ${yearPhrase(years.at(-1)!.periodEnd)}. The research above may quote newer reports.`}
          </p>
          <div className="charts">
            {titles.sales && (
              <ChartCard title={titles.sales} meaning="Sales are what customers paid, before any costs.">
                <YearColumns years={years} series={SALES} />
              </ChartCard>
            )}
            {titles.profit && (
              <ChartCard title={titles.profit} meaning="What is left of sales after every cost. Bars below the line are losses.">
                <YearColumns years={years} series={PROFIT} />
              </ChartCard>
            )}
            {titles.building && (
              <ChartCard title={titles.building} meaning="Cash that came in from day-to-day business, next to what it spent on mines, plants and machines. Any shortfall comes from savings, loans or new shares.">
                <YearColumns years={years} series={BUILDING} />
              </ChartCard>
            )}
            {titles.cash && (
              <ChartCard title={titles.cash} meaning="Cash it can use at once, next to total debt, on the last day of each financial year. Money in term deposits and other short-term investments is not in these bars.">
                <YearColumns years={years} series={SAVINGS} />
              </ChartCard>
            )}
            {balance && owns && (
              <ChartCard
                title={`It owns ${cash(owns.value, owns.currency)} of things${owes ? ` and owes ${cash(owes.value, owes.currency)}` : ''}`}
                meaning={`Values in its own books on ${dateLabel(balance.asOfDate)}. The stock market may value it very differently.`}
              >
                <Rows
                  rows={[
                    { label: 'Owns', note: 'plants, land, cash, stock', tone: 'blue' as const, figure: owns },
                    ...(owes ? [{ label: 'Owes', note: 'loans, bills, other duties', tone: 'orange' as const, figure: owes }] : []),
                    ...(equity ? [{ label: "Shareholders' part", note: 'the owners’ share in its books', tone: 'aqua' as const, figure: equity }] : []),
                    ...(preferred ? [{ label: 'Preferred shares', note: 'paid before ordinary shares', tone: 'yellow' as const, figure: preferred }] : []),
                  ]}
                />
                {unexplained && (
                  <p className="sub">
                    The parts do not add up to what it owns. The rest is something we have no figure
                    for, such as special shares that are listed apart from both.
                  </p>
                )}
              </ChartCard>
            )}
          </div>
        </section>
      )}

      {reasons.length > 0 && (
        <section>
          <h2 id="reasons">For and against</h2>
          <div className="reasons">
            {reasons.map(({ label, hint, list }) => (
              <div key={label}>
                <h3>{label}</h3>
                <p className="sub">{hint}</p>
                {list.map((node) => (
                  <div key={node.nodeId} className="panel reason">
                    <p>{node.statement}</p>
                    <div className="foot">
                      <Meter value={node.confidence} label="How sure:" />
                      <Proof node={node} />
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      <h2 id="valuation">What it is worth</h2>
      {valuation ? (
        <>
          <p className="sub">
            An estimate, made by adding up the cash the company might bring in over the coming years.
            It depends heavily on the guesses listed under &ldquo;Details for experts&rdquo;. It is not
            today&rsquo;s share price, which Mineral does not track.
          </p>
          <div className="tiles">
            {valuation.outputs.map((output) => {
              const show = (value: number) =>
                output.unit === valuation.currency
                  ? cash(value, valuation.currency)
                  : measure(value, output.unit, valuation.currency);
              return (
                <div key={output.code} className="panel tile">
                  <p className="sub">{outputWords(output.code, output.name)}</p>
                  <p className="answer">{show(output.value)}</p>
                  {output.scenarios > 1 && (
                    <Range low={output.low} value={output.value} high={output.high} format={show} />
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="panel">
          <p>
            <strong>No estimate.</strong>{' '}
            {thesis
              ? 'This research came without one. '
              : 'Mineral has not finished any research on this company yet, and an estimate is part of that. '}
            It gives one only when a company had a year in which the business brought in more cash than
            it spent on building. Without such a year, any number would be a guess dressed up as a fact.
          </p>
        </div>
      )}

      {thesis && (
        <section>
          <h2 id="proof">How solid is this</h2>
          <div className="panel">
            <p>
              The research made {evidence.claims} statements about {name} and backed them with{' '}
              {evidence.citations} references. This is how far each can be trusted.
            </p>
            <Parts parts={trust} />
            <p className="sub">
              Statements that failed a check are left out of &ldquo;What it does&rdquo;. Every label next
              to a statement opens its source.
            </p>
          </div>
        </section>
      )}

      <section>
        <h2 id="words">Words explained</h2>
        <Glossary />
      </section>

      <details className="expert">
        <summary>Details for experts</summary>
      {changed && (
        <>
          <h2>What changed since v{changed.previousVersionNo}</h2>
          <div className="panel">
            {changed.verdictFrom !== changed.verdictTo && (
              <p>
                Verdict <Verdict verdict={changed.verdictFrom} /> to{' '}
                <Verdict verdict={changed.verdictTo} />
              </p>
            )}
            <p className="sub">
              Confidence {pct(changed.confidenceFrom)} to {pct(changed.confidenceTo)}
            </p>
            {changed.assumptions.map((assumption) => (
              <p key={assumption.code} className="sub">
                {assumption.code}: {exact(assumption.from)} to {exact(assumption.to)}
              </p>
            ))}
            {changed.nodes.length === 0 && changed.assumptions.length === 0 && (
              <p className="sub">The thesis restated itself without changing what it rests on.</p>
            )}
            {changed.nodes.map((node) => (
              <p key={`${node.change}-${node.nodeType}-${node.key}-${node.statement}`}>
                <span className={`tag ${node.change === 'removed' ? 'bad' : 'warn'}`}>
                  {node.change}
                </span>{' '}
                {node.nodeType.toLowerCase()} · {node.statement}
                {node.previousStatement && node.change === 'restated' && (
                  <span className="sub"> (was: {node.previousStatement})</span>
                )}
              </p>
            ))}
          </div>
        </>
      )}

      {leaned.length > 0 && (
        <>
          <h2>Assumptions the thesis names</h2>
          <Table label="Assumptions the thesis names" wide>
            <tbody>
              {leaned.map((node) => (
                <tr key={node.nodeId}>
                  <td>{node.statement}</td>
                  <td className="num">{pct(node.confidence)}</td>
                  <td>
                    <Anchor node={node} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}

      {valuation && (
        <>
          <h2>How the value was worked out</h2>
          <p className="sub">
            {valuation.method} · {valuation.engine} {valuation.engineVersion} · scenario{' '}
            {valuation.scenarioName ?? '--'} · {stamp(valuation.calculatedAt)}
          </p>
          <Table label="Value estimate">
            <thead>
              <tr>
                <th scope="col">Output</th>
                <th scope="col">Value</th>
                {ranged && <th scope="col">Range across scenarios</th>}
              </tr>
            </thead>
            <tbody>
              {valuation.outputs.map((output) => (
                <tr key={output.code}>
                  <td>{output.name}</td>
                  <td className="num">{measure(output.value, output.unit, valuation.currency)}</td>
                  {ranged && (
                    <td className="num sub">
                      {measure(output.low, output.unit, valuation.currency)} to{' '}
                      {measure(output.high, output.unit, valuation.currency)}
                      {` (${output.scenarios} scenarios)`}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>

          <h3>What went in</h3>
          <Table label="What went into the value estimate" wide>
            <thead>
              <tr>
                <th scope="col">Input</th>
                <th scope="col">Value</th>
                <th scope="col">Kind</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {valuation.inputs.map((input) => (
                <tr key={`${input.kind}-${input.role ?? input.code}`}>
                  <td>{input.name}</td>
                  <td className="num">
                    {measure(input.value, input.unit, valuation.currency)}
                  </td>
                  <td>
                    <span className="tag">{input.kind}</span>
                  </td>
                  <td>
                    {input.sourceDocumentVersionId ? (
                      <Link href={`/document/${input.sourceDocumentVersionId}`}>
                        the filing it was read from
                      </Link>
                    ) : input.kind === 'assumption' ? (
                      <a href={`#assumption-${input.code}`}>approved assumption</a>
                    ) : (
                      <span className="sub">calculated from the filed figures listed here</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}

      <h2>Assumptions</h2>
      {assumptions.length === 0 ? (
        <p className="sub">No assumptions proposed for this company yet.</p>
      ) : (
        <Table label="Assumptions" wide>
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Value</th>
              <th scope="col">Range</th>
              <th scope="col">Status</th>
              <th scope="col">Basis</th>
            </tr>
          </thead>
          <tbody>
            {assumptions.map((assumption) => (
              <tr key={assumption.assumptionVersionId} id={`assumption-${assumption.code}`}>
                <td>
                  {assumption.code}
                  <div className="sub">
                    v{assumption.versionNo} · proposed by {assumption.proposedBy}
                    {assumption.approvedBy ? ` · approved by ${assumption.approvedBy}` : ''}
                  </div>
                </td>
                <td className="num">{ratio(assumption.value, assumption.unit)}</td>
                <td className="num sub">
                  {assumption.minValue === null && assumption.maxValue === null
                    ? '--'
                    : `${exact(assumption.minValue)} to ${exact(assumption.maxValue)}`}
                </td>
                <td>
                  <Status status={assumption.status} />{' '}
                  {assumption.inScenario && <span className="tag good">in scenario</span>}
                </td>
                <td>
                  {assumption.sourceClaimId ? (
                    <Link href={`/claim/${assumption.sourceClaimId}`}>
                      {assumption.sourceClaimKey}
                    </Link>
                  ) : (
                    <span className="sub">--</span>
                  )}
                  {assumption.rationale && <div className="sub">{assumption.rationale}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <h2>Evidence</h2>
      <div className="panel counts">
        <div>
          <div className="n">{evidence.claims}</div>
          <div className="k">claims in this run</div>
        </div>
        <div>
          <div className="n">{evidence.citations}</div>
          <div className="k">citations</div>
        </div>
        <div>
          <div className="n">{evidence.documents}</div>
          <div className="k">documents</div>
        </div>
        <div>
          <div className="n">{evidence.chunks}</div>
          <div className="k">chunks</div>
        </div>
        <div>
          <div className="n">{evidence.promotedFacts}</div>
          <div className="k">promoted facts</div>
        </div>
      </div>
      {evidence.promotedFacts === 0 && (
        <p className="sub">
          No financial figures on record. They are read from the data a company files with the SEC, or
          from the statements in its annual report once that is added as a PDF.
        </p>
      )}
      {evidence.claimsByStatus.length > 0 && (
        <p className="sub">
          {evidence.claimsByStatus.map((row) => `${row.count} ${row.status}`).join(' · ')}
        </p>
      )}

      </details>

      <h2 id="runs">Research runs</h2>
      <p className="sub">
        A run reads the filings on record and writes the research above from scratch.
      </p>
      <Refusal code={refused} />
      {viewer ? (
        <Confirm
          ask="Start a run"
          why="This pays for AI model calls, takes several minutes and cannot be undone. The result replaces the research at the top of this page. Earlier runs stay listed below."
        >
          <form action={startRun} className="inline">
            <input type="hidden" name="companyId" value={company.companyId} />
            <SubmitButton pending="Starting…">Yes, start it</SubmitButton>
          </form>
        </Confirm>
      ) : (
        <p className="sub">
          <Link href="/sign-in">Sign in</Link> to start a run. Reading needs no account; starting one
          spends money on model calls, so it does.
        </p>
      )}
            <Table label="Research runs" wide>
        <thead>
          <tr>
            <th scope="col">Run</th>
            <th scope="col">As of</th>
            <th scope="col">Status</th>
            <th scope="col">Claims</th>
            <th scope="col">Requested</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.runId}>
              <td>
                <Link href={`/run/${run.runId}`}>{run.runId.slice(0, 8)}</Link>
              </td>
              <td className="num">{dateLabel(run.asOfDate)}</td>
              <td>
                <Status status={run.status} />
              </td>
              <td className="num">{run.claims}</td>
              <td className="num sub">{stamp(run.requestedAt)}</td>
            </tr>
          ))}
          {runs.length === 0 && (
            <tr>
              <td colSpan={5} className="sub">
                No runs yet. {viewer ? 'Start the first one above.' : 'Sign in to start the first one.'}
              </td>
            </tr>
          )}
        </tbody>
      </Table>
    </>
  );
}
