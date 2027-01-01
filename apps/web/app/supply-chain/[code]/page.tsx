import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { supplyChain } from '@mineral/db';
import { pool } from '../../../lib/pool';
import { exact, pct, stamp } from '../../../lib/format';
import { dateLabel } from '../../../lib/plain';
import { picturesOf } from '../../../lib/pictures';
import { Gallery } from '../../pictures';
import { Crumbs, Table } from '../../ui';

export const metadata: Metadata = { title: 'Supply chain' };

/** What each metal does in a magnet. */
const METALS: Record<string, string> = {
  neodymium: 'gives the magnet most of its strength.',
  praseodymium: 'can take the place of some of the neodymium.',
  dysprosium: 'keeps the magnet strong when it gets hot.',
  terbium: 'does the same as dysprosium, and is rarer.',
};

/**
 * The supply-chain page (report J.11). It shows a chain as what it is: an
 * ordered set of stages, a material at each, who has measured output there, and
 * how concentrated that output is.
 *
 * Every index on this page was computed by the analytics engine and stored as a
 * calculation run. Nothing here works one out (invariant C.9), which is why a
 * stage with no ingested quantities shows a gap rather than a plausible number:
 * a bottleneck is easy to assert and hard to support, so the page says nothing
 * until something has been measured.
 */
export default async function SupplyChainPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const chain = await supplyChain(pool, code);
  if (!chain) notFound();

  const focus = chain.materials.find((material) => material.code === chain.focus);
  const names = new Map(chain.materials.map((material) => [material.code, material.name]));
  const measured = chain.materials.filter((material) => material.producers.length > 0);

  return (
    <>
      <Crumbs here="Supply chain" />
      <h1>{focus?.name ?? chain.focus}</h1>
      <h2>What it looks like</h2>
      <Gallery pictures={picturesOf(chain.stages.map((stage) => stage.code))} />

      <h2>The metals inside the magnet</h2>
      <Gallery
        pictures={picturesOf(Object.keys(METALS))}
        notes={METALS}
      />

      <h2>The chain</h2>
      <p className="sub">
        Each row is one material on the way from ore to motor, and which companies work on it.
        Producers counts companies with a measured output on record. Operators are named in a filing as
        having a site there, with no amount given.
      </p>
      <Table label="Materials along the chain" wide>
        <thead>
          <tr>
            <th scope="col">Stage</th>
            <th scope="col">Material</th>
            <th scope="col">Elements</th>
            <th scope="col">Supplies</th>
            <th scope="col">Operators</th>
            <th scope="col" className="num">Producers</th>
          </tr>
        </thead>
        <tbody>
          {chain.materials.map((material) => (
            <tr key={material.materialId}>
              <td>
                {material.stage ? (
                  <>
                    <span className="tag">{material.stage.sequenceNo}</span> {material.stage.name}
                  </>
                ) : (
                  <span className="sub">unstaged</span>
                )}
              </td>
              <td>
                {material.code === chain.focus ? (
                  <strong>{material.name}</strong>
                ) : (
                  <Link href={`/supply-chain/${material.code}`}>{material.name}</Link>
                )}
                <div className="sub">{material.description}</div>
              </td>
              <td className="sub">
                {material.elements.map((element) => element.symbol).join(', ') || '--'}
              </td>
              <td className="sub">
                {material.supplies.length === 0
                  ? 'end of chain'
                  : material.supplies.map((downstream) => (
                      <div key={downstream}>
                        <Link href={`/supply-chain/${downstream}`}>{names.get(downstream) ?? downstream}</Link>
                      </div>
                    ))}
              </td>
              {/*
                Standing here and being measured here are different claims.
                An operator is a named site from a filing and carries no
                quantity, so this column fills in where Producers cannot.
              */}
              <td className="sub">
                {material.operators.length === 0
                  ? '--'
                  : material.operators.map((facility) => (
                      <div key={facility.facilityId}>
                        {facility.commonName ?? facility.legalName}
                        {facility.status ? ` · ${facility.status}` : ''}
                      </div>
                    ))}
              </td>
              <td className="num">{material.producers.length || '--'}</td>
            </tr>
          ))}
        </tbody>
      </Table>

      <h2>Where it narrows</h2>
      {measured.length === 0 ? (
        <p className="sub">
          Nothing on this chain has a measured quantity yet, so no concentration index exists. The
          page shows nothing rather than something, because an unmeasured bottleneck is a gap and
          not a small number.
        </p>
      ) : (
        measured.map((material) => {
          // Shares are the stored run's. Dividing what is listed here would add
          // up figures for different periods, bases and units.
          const shares = new Map(
            material.concentration?.byProducer.map((row) => [row.label, row.share]),
          );
          return (
            <section key={material.materialId}>
              <h3>{material.name}</h3>
              {material.concentration ? (
                <>
                  <p className="sub">
                    {material.concentration.outputs
                      .map((output) => `${output.name} ${exact(output.value)}`)
                      .join(' · ')}
                  </p>
                  <p className="sub">
                    Computed by engine {material.concentration.engineVersion} over{' '}
                    {material.concentration.producerCount} producers from{' '}
                    {material.concentration.factCode.replace(/_/g, ' ')} ·{' '}
                    {stamp(material.concentration.calculatedAt)} · run{' '}
                    <code>{material.concentration.calculationRunId.slice(0, 8)}</code>
                  </p>
                  {material.concentration.basis && (
                    <p className="sub">
                      Compares {material.concentration.basis} output for{' '}
                      {material.concentration.periodStart ? dateLabel(material.concentration.periodStart) : '?'} to{' '}
                      {material.concentration.periodEnd ? dateLabel(material.concentration.periodEnd) : '?'}.
                      {material.concentration.missing.length > 0 &&
                        ` No comparable figure for ${material.concentration.missing.join(', ')}.`}
                    </p>
                  )}
                </>
              ) : (
                <p className="sub">
                  {material.producers.length} producers measured, no index stored yet. Run{' '}
                  <code>pnpm chain {material.code} --measure</code>.
                </p>
              )}
              <Table label="Producers" wide>
                <thead>
                  <tr>
                    <th scope="col">Producer</th>
                    <th scope="col" className="num">Quantity</th>
                    <th scope="col" className="num">Share</th>
                    <th scope="col">Period</th>
                    <th scope="col">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {material.producers.map((producer) => {
                    const share = shares.get(producer.commonName ?? producer.legalName);
                    return (
                      <tr key={producer.factVersionId}>
                        <td>
                          <Link href={`/company/${producer.companyId}`}>
                            {producer.commonName ?? producer.legalName}
                          </Link>
                        </td>
                        <td className="num">
                          {exact(producer.quantity)} {producer.unit ?? ''}
                        </td>
                        <td className="num">{share === undefined ? '--' : pct(share)}</td>
                        <td className="sub">
                          {producer.periodStart && producer.periodEnd
                            ? `${dateLabel(producer.periodStart)} to ${dateLabel(producer.periodEnd)}`
                            : (producer.periodEnd ? dateLabel(producer.periodEnd) : '--')}
                          {producer.basis ? `, ${producer.basis}` : ', basis not recorded'}
                        </td>
                        <td>
                          {producer.sourceDocumentVersionId ? (
                            <Link href={`/document/${producer.sourceDocumentVersionId}`}>
                              the filing it was read from
                            </Link>
                          ) : (
                            <span className="sub">none</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </section>
          );
        })
      )}

      <h2>End markets</h2>
      <p className="sub">
        {chain.endMarkets.map((market) => market.name).join(' · ') || 'none recorded'}
      </p>
    </>
  );
}
