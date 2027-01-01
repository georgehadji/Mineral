import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { supplyChain, type FacilityView, type MaterialView } from '@mineral/db';
import { ABOUT, drawChain, inCountry, list } from '../../../lib/chain';
import { pool } from '../../../lib/pool';
import { exact, pct, stamp } from '../../../lib/format';
import { dateLabel } from '../../../lib/plain';
import { picturesOf } from '../../../lib/pictures';
import { Crumbs, Table } from '../../ui';
import css from './chain.module.css';

export const metadata: Metadata = { title: 'Supply chain' };
export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#e9e4f1' },
    { media: '(prefers-color-scheme: dark)', color: '#211b2e' },
  ],
};

const display = localFont({ src: '../../fonts/hepta-slab.woff2', weight: '100 900', variable: '--slab', display: 'swap' });
const text = localFont({ src: '../../fonts/anek-latin.woff2', weight: '100 800', variable: '--sans', display: 'swap' });

/** What each metal does in a magnet. */
const METALS = [
  { symbol: 'Nd', picture: 'neodymium', does: 'gives the magnet most of its strength.' },
  { symbol: 'Pr', picture: 'praseodymium', does: 'can take the place of some of the neodymium.' },
  { symbol: 'Dy', picture: 'dysprosium', does: 'keeps the magnet strong when it gets hot.' },
  { symbol: 'Tb', picture: 'terbium', does: 'does the same as dysprosium, and is rarer.' },
];

const STATUS: Record<string, string> = { operating: 'Operating', planned: 'Planned' };

/** A named site from a filing. It carries no quantity, and a status the filing
 *  does not give is said to be missing rather than left out. */
function Site({ site }: { site: FacilityView }) {
  return (
    <li>
      <Link href={`/company/${site.companyId}`}>{site.commonName ?? site.legalName}</Link>
      <span>
        {site.name}
        {inCountry(site.countryCode)}.{' '}
        {site.status && STATUS[site.status] ? `${STATUS[site.status]}.` : 'Status not on record.'}
        {!site.materialCode && site.facilityType && ` It is on record as ${site.facilityType}, so it may make something else.`}
      </span>
    </li>
  );
}

/**
 * The supply-chain page (report J.11). It draws the chain as what it is: a line
 * of materials that forks and loops back, with who has a site at each, and how
 * concentrated the measured output is.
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

  const { rows, main, branches, loops, start, end } = drawChain(chain.materials);
  const focus = rows.find((material) => material.code === chain.focus);
  const about = ABOUT[chain.focus];
  const names = new Map(rows.map((material) => [material.code, material.name]));
  const measured = rows.filter((material) => material.producers.length > 0);

  const pair = chain.focus === 'ndpr_oxide';
  const hero = picturesOf([about?.picture ?? focus?.stage?.code ?? ''])[0];
  // The material in the title has its photograph at the top of the page, and
  // the metals have theirs further down.
  const photoOf = (material: MaterialView) =>
    material.code === chain.focus || material.stage?.code === 'metal'
      ? undefined
      : picturesOf([material.stage?.code ?? ''])[0];

  const inFocus = new Set(focus?.elements.map((element) => element.symbol));
  const metals = METALS.flatMap((metal) => {
    const picture = picturesOf([metal.picture])[0];
    return picture ? [{ ...metal, picture, here: inFocus.has(metal.symbol) }] : [];
  });
  const shown = [
    ...new Map(
      [hero, ...rows.map(photoOf), ...metals.map((metal) => metal.picture)].flatMap((picture) =>
        picture ? [[picture.name, picture] as const] : [],
      ),
    ).values(),
  ];

  /** Said in words only where the line does more than run to the next row. */
  const onward = (material: MaterialView, row: number) => {
    const next = rows.slice(row).find((one) => main.has(one.code));
    const ahead = material.supplies.filter((one) => names.has(one));
    if (ahead.length === 0 || (main.has(material.code) && ahead.length === 1 && ahead[0] === next?.code)) return null;
    return (
      <p className={css.onward}>
        Goes into{' '}
        {ahead.map((one, index) => (
          <span key={one}>
            {index > 0 && (index === ahead.length - 1 ? ' and ' : ', ')}
            <Link href={`/supply-chain/${one}`}>{names.get(one)}</Link>
          </span>
        ))}
        .
      </p>
    );
  };

  return (
    <div className={`${css.page} ${display.variable} ${text.variable}`}>
      <section className={css.hero}>
        <div className={css.title}>
          <Crumbs here="Supply chain" />
          <h1>{about?.title ?? focus?.name ?? chain.focus}</h1>
        </div>
        <div className={css.intro}>
          {pair ? (
            <>
              <p>
                <strong>Nd</strong> is neodymium. It gives a magnet most of its strength.
              </p>
              <p>
                <strong>Pr</strong> is praseodymium. It can stand in for some of the neodymium.
              </p>
              <p>
                The two are so alike that pulling them apart often costs more than a magnet gains from
                it. Plants sell them mixed, and magnet makers use them that way.
              </p>
            </>
          ) : (
            <p>{about?.text ?? focus?.description}</p>
          )}
        </div>
        {hero && (
          <figure className={css.picture}>
            <div>
              <Image
                src={hero.file}
                alt={hero.alt}
                width={hero.width}
                height={hero.height}
                sizes="(max-width: 860px) 100vw, 68vw"
                preload
              />
              {pair && (
                <>
                  <span className={css.pr} aria-hidden="true">Pr</span>
                  <span className={css.nd} aria-hidden="true">Nd</span>
                </>
              )}
            </div>
            <figcaption>
              {pair
                ? 'The two powders before mixing. The four unmarked piles are other rare earths.'
                : hero.caption}
            </figcaption>
          </figure>
        )}
      </section>

      <section className={css.section}>
        <h2>From rock to motor, and back again</h2>
        <p className={css.lead}>
          Follow the line down. At each stop one material becomes the next. The companies beside it have
          named a site there in a filing.
        </p>
        <div className={css.chain} style={{ gridTemplateRows: `repeat(${rows.length}, auto)` }}>
          <div className={css.line} style={{ gridRow: `${start} / ${end}` }} aria-hidden="true">
            <div />
          </div>
          {branches
            .filter(({ from, to }) => to > from)
            .map((branch) => (
              <div key={branch.code} className={css.branch} style={{ gridRow: `${branch.from} / ${branch.to}` }} aria-hidden="true" />
            ))}
          {loops.map((loop) => (
            <div key={loop.code} className={css.loop} style={{ gridRow: `${loop.to} / ${loop.from}` }} aria-hidden="true" />
          ))}
          <ol>
            {rows.map((material, index) => {
              const here = material.code === chain.focus;
              const photo = photoOf(material);
              return (
                <li
                  key={material.materialId}
                  className={`${here ? css.here : ''} ${main.has(material.code) ? '' : css.aside}`}
                  aria-current={here ? 'true' : undefined}
                >
                  <span className={css.stage}>{material.stage?.name ?? 'No stage on record'}</span>
                  <span className={css.stop} aria-hidden="true" />
                  <div className={css.material}>
                    <h3>
                      {here ? material.name : <Link href={`/supply-chain/${material.code}`}>{material.name}</Link>}
                    </h3>
                    <p>{ABOUT[material.code]?.text ?? material.description}</p>
                    {material.code === 'traction_motor' && chain.endMarkets.length > 0 && (
                      <p>
                        These markets buy them:{' '}
                        {list(chain.endMarkets.map((market) => market.name.toLowerCase()))}.
                      </p>
                    )}
                    {onward(material, index + 1)}
                  </div>
                  {/*
                    Standing here and being measured here are different claims.
                    An operator is a named site from a filing and carries no
                    quantity, so this fills in where the tonnages below cannot.
                  */}
                  <div className={css.sites}>
                    {material.operators.length === 0 ? (
                      <p>No company on record here.</p>
                    ) : (
                      <ul>
                        {material.operators.map((site) => (
                          <Site key={site.facilityId} site={site} />
                        ))}
                      </ul>
                    )}
                  </div>
                  {photo && (
                    <figure className={css.photo}>
                      <Image src={photo.file} alt={photo.alt} width={photo.width} height={photo.height} sizes="(max-width: 860px) 80vw, 240px" />
                      <figcaption>{photo.caption}</figcaption>
                    </figure>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <section className={css.section}>
        <h2>Four metals make the magnet work</h2>
        <p className={css.lead}>
          {metals.every((metal) => metal.here)
            ? `All four can be in ${focus?.name}.`
            : metals.some((metal) => metal.here)
              ? `The larger ${metals.filter((metal) => metal.here).length === 1 ? 'photograph shows the one' : 'photographs show the ones'} in ${focus?.name}. The others reach the magnet another way.`
              : 'This is what they look like as metals.'}
        </p>
        <ul className={css.metals}>
          {[...metals].sort((a, b) => Number(b.here) - Number(a.here)).map(({ symbol, picture, does, here }) => (
            <li key={symbol} className={here ? css.large : ''}>
              <Image src={picture.file} alt={picture.alt} width={picture.width} height={picture.height} sizes="(max-width: 860px) 100vw, 400px" />
              <p>
                <strong>{picture.caption}</strong> {does}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className={css.section}>
        <h2>Who makes how much</h2>
        {measured.length === 0 ? (
          <div className={css.lead}>
            <p>
              No tonnage is on record for any stop on this chain, so this page can’t say which company
              makes the most or where the supply depends on only a few.
            </p>
            <p>
              To add the first one, <Link href="/">open a company’s filing</Link>, find a sentence that
              gives tonnes produced, and record it with <code>pnpm production:record</code>.
            </p>
          </div>
        ) : (
          measured.map((material) => <Output key={material.materialId} material={material} />)
        )}
      </section>

      <details className={css.credits}>
        <summary>Photo credits</summary>
        <p>The photographs are resized, and some are cropped.</p>
        <ul>
          {shown.map((picture) => (
            <li key={picture.name}>
              <a href={picture.source}>{picture.caption}</a>, by {picture.author} (
              <a href={picture.licenseUrl}>{picture.license}</a>)
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function Output({ material }: { material: MaterialView }) {
  const index = material.concentration;
  // Shares are the stored run's. Dividing what is listed here would add
  // up figures for different periods, bases and units.
  const shares = new Map(index?.byProducer.map((row) => [row.label, row.share]));
  return (
    <section className={css.output}>
      <h3>{material.name}</h3>
      {index ? (
        <>
          {index.basis && (
            <p>
              The shares compare {index.basis} output for{' '}
              {index.periodStart ? dateLabel(index.periodStart) : 'an unknown start'} to{' '}
              {index.periodEnd ? dateLabel(index.periodEnd) : 'an unknown end'}.
              {index.missing.length > 0 && ` There is no comparable figure for ${list(index.missing)}.`}
            </p>
          )}
          <dl className={css.indexes}>
            {index.outputs.map((output) => (
              <div key={output.code}>
                <dt>{output.name}</dt>
                <dd>{exact(output.value)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p>
          The shares are not worked out yet. Run <code>pnpm chain {material.code} --measure</code> to add
          them.
        </p>
      )}
      <Table label={`Who makes ${material.name}`} wide>
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col" className="num">Output</th>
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
                  <Link href={`/company/${producer.companyId}`}>{producer.commonName ?? producer.legalName}</Link>
                </td>
                <td className="num">
                  {exact(producer.quantity)} {producer.unit ?? ''}
                </td>
                <td className="num">{share === undefined ? 'Not compared' : pct(share)}</td>
                <td>
                  {producer.periodStart && producer.periodEnd
                    ? `${dateLabel(producer.periodStart)} to ${dateLabel(producer.periodEnd)}`
                    : producer.periodEnd
                      ? dateLabel(producer.periodEnd)
                      : 'Not recorded'}
                  {producer.basis ? `, ${producer.basis}` : ', basis not recorded'}
                </td>
                <td>
                  {producer.sourceDocumentVersionId ? (
                    <Link href={`/document/${producer.sourceDocumentVersionId}`}>Read the filing</Link>
                  ) : (
                    'None'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {index && (
        <p className={css.run}>
          Worked out by engine {index.engineVersion} from {index.factCode.replace(/_/g, ' ')} at{' '}
          {index.producerCount} {index.producerCount === 1 ? 'company' : 'companies'} on {stamp(index.calculatedAt)}, in run{' '}
          <code>{index.calculationRunId.slice(0, 8)}</code>.
        </p>
      )}
    </section>
  );
}
