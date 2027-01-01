import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { supplyChain, type FacilityView, type MaterialView } from '@mineral/db';
import { chosenLang, chosenSay } from '../../../lib/chosen-lang';
import { sayIn, type Say } from '../../../lib/lang';
import { named } from '../../../lib/vocabulary';
import { aboutMaterial, drawChain, inCountry, list } from '../../../lib/chain';
import { pool } from '../../../lib/pool';
import { exact, pct, stamp } from '../../../lib/format';
import { dateLabel } from '../../../lib/plain';
import { picturesOf } from '../../../lib/pictures';
import { Credits, Opening } from '../../pictures';
import { Crumbs, Table } from '../../ui';
import css from './chain.module.css';

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await chosenSay())('Supply chain', 'Εφοδιαστική αλυσίδα'),
});

/** What each metal does in a magnet. */
const metalsIn = (t: Say) => [
  { symbol: 'Nd', picture: 'neodymium', does: t(
    'gives the magnet most of its strength.',
    'δίνει στον μαγνήτη την περισσότερη δύναμή του.',
  ) },
  { symbol: 'Pr', picture: 'praseodymium', does: t(
    'can take the place of some of the neodymium.',
    'μπορεί να πάρει τη θέση ενός μέρους του νεοδυμίου.',
  ) },
  { symbol: 'Dy', picture: 'dysprosium', does: t(
    'keeps the magnet strong when it gets hot.',
    'κρατάει τον μαγνήτη ισχυρό όταν ζεσταίνεται.',
  ) },
  { symbol: 'Tb', picture: 'terbium', does: t(
    'does the same as dysprosium, and is rarer.',
    'κάνει το ίδιο με το δυσπρόσιο και είναι πιο σπάνιο.',
  ) },
];

const statuses = (t: Say): Record<string, string> => ({
  operating: t('Operating', 'Λειτουργεί'),
  planned: t('Planned', 'Σχεδιάζεται'),
});

/** A named site from a filing. It carries no quantity, and a status the filing
 *  does not give is said to be missing rather than left out. */
async function Site({ site }: { site: FacilityView }) {
  const lang = await chosenLang();
  const t = sayIn(lang);
  const status = site.status && statuses(t)[site.status];
  return (
    <li>
      <Link href={`/company/${site.companyId}`}>{site.commonName ?? site.legalName}</Link>
      <span>
        {site.name}
        {inCountry(site.countryCode, lang)}.{' '}
        {status ? `${status}.` : t('Status not on record.', 'Η κατάστασή του δεν είναι γνωστή.')}
        {!site.materialCode && site.facilityType && t(
            ` It is on record as ${site.facilityType}, so it may make something else.`,
            ` Είναι καταχωρημένο ως «${site.facilityType}», άρα ίσως παράγει κάτι άλλο.`,
          )}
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
  const lang = await chosenLang();
  const t = sayIn(lang);

  const { rows, main, branches, loops, start, end } = drawChain(chain.materials);
  const focus = rows.find((material) => material.code === chain.focus);
  const about = aboutMaterial(chain.focus, lang);
  const names = new Map(rows.map((material) => [material.code, named(material, lang)]));
  const measured = rows.filter((material) => material.producers.length > 0);

  const focusName = focus ? named(focus, lang) : chain.focus;
  const pair = chain.focus === 'ndpr_oxide';
  const hero = picturesOf([about?.picture ?? focus?.stage?.code ?? ''], lang)[0];
  // The material in the title has its photograph at the top of the page, and
  // the metals have theirs further down.
  const photoOf = (material: MaterialView) =>
    material.code === chain.focus || material.stage?.code === 'metal'
      ? undefined
      : picturesOf([material.stage?.code ?? ''], lang)[0];

  const inFocus = new Set(focus?.elements.map((element) => element.symbol));
  const metals = metalsIn(t).flatMap((metal) => {
    const picture = picturesOf([metal.picture], lang)[0];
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
        {t('Goes into', 'Πηγαίνει σε:')}{' '}
        {ahead.map((one, index) => (
          <span key={one}>
            {index > 0 && (index === ahead.length - 1 ? t(' and ', ' και ') : ', ')}
            <Link href={`/supply-chain/${one}`}>{names.get(one)}</Link>
          </span>
        ))}
        .
      </p>
    );
  };

  return (
    <>
      <Opening
        title={about?.title ?? (focus && named(focus, lang)) ?? chain.focus}
        crumbs={<Crumbs here={t('Supply chain', 'Εφοδιαστική αλυσίδα')} />}
        picture={hero}
        caption={pair ? t(
          'The two powders before mixing. The four unmarked piles are other rare earths.',
          'Οι δύο σκόνες πριν ανακατευτούν. Οι τέσσερις σωροί χωρίς σύμβολο είναι άλλες σπάνιες γαίες.',
        ) : undefined}
        marks={
          pair && (
            <>
              <span className={css.pr} aria-hidden="true">Pr</span>
              <span className={css.nd} aria-hidden="true">Nd</span>
            </>
          )
        }
      >
        {pair ? (
          <>
            <p>
              <strong className={css.symbol}>Nd</strong>{' '}
              {t(
                'is neodymium. It gives a magnet most of its strength.',
                'είναι το νεοδύμιο. Δίνει στον μαγνήτη την περισσότερη δύναμή του.',
              )}
            </p>
            <p>
              <strong className={css.symbol}>Pr</strong>{' '}
              {t(
                'is praseodymium. It can stand in for some of the neodymium.',
                'είναι το πρασεοδύμιο. Μπορεί να πάρει τη θέση ενός μέρους του νεοδυμίου.',
              )}
            </p>
            <p>
              {t(
                'The two are so alike that pulling them apart often costs more than a magnet gains from it. Plants sell them mixed, and magnet makers use them that way.',
                'Τα δύο μοιάζουν τόσο, που το να τα χωρίσεις συχνά κοστίζει περισσότερο από όσο κερδίζει ένας μαγνήτης. Τα εργοστάσια τα πουλούν μαζί και οι κατασκευαστές μαγνητών τα χρησιμοποιούν έτσι.',
              )}
            </p>
          </>
        ) : (
          <p>{about?.text ?? focus?.description}</p>
        )}
      </Opening>

      <section>
        <h2>{t('From rock to motor, and back again', 'Από την πέτρα στον κινητήρα, και πάλι πίσω')}</h2>
        <p className="lead">
          {t(
            'Follow the line down. At each stop one material becomes the next. The companies beside it have named a site there in a filing.',
            'Ακολούθησε τη γραμμή προς τα κάτω. Σε κάθε στάση ένα υλικό γίνεται το επόμενο. Οι εταιρείες δίπλα έχουν δηλώσει εκεί εγκατάσταση σε έκθεσή τους.',
          )}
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
                  <span className={css.stage}>{material.stage ? named(material.stage, lang) : t('No stage on record', 'Άγνωστο βήμα')}</span>
                  <span className={css.stop} aria-hidden="true" />
                  <div className={css.material}>
                    <h3>
                      {here ? (
                        named(material, lang)
                      ) : (
                        <Link href={`/supply-chain/${material.code}`}>{named(material, lang)}</Link>
                      )}
                    </h3>
                    <p>{aboutMaterial(material.code, lang)?.text ?? material.description}</p>
                    {material.code === 'traction_motor' && chain.endMarkets.length > 0 && (
                      <p>
                        {t('These markets buy them:', 'Τους αγοράζουν αυτές οι αγορές:')}{' '}
                        {list(chain.endMarkets.map((market) => named(market, lang).toLowerCase()), lang)}.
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
                      <p>{t('No company on record here.', 'Δεν έχουμε εταιρεία εδώ.')}</p>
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

      <section>
        <h2>{t('Four metals make the magnet work', 'Τέσσερα μέταλλα κάνουν τον μαγνήτη να δουλεύει')}</h2>
        <p className="lead">
          {metals.every((metal) => metal.here)
            ? t(`All four can be in ${focusName}.`, `Και τα τέσσερα μπορεί να υπάρχουν εδώ: ${focusName}.`)
            : metals.some((metal) => metal.here)
              ? t(
                  `The larger ${metals.filter((metal) => metal.here).length === 1 ? 'photograph shows the one' : 'photographs show the ones'} in ${focusName}. The others reach the magnet another way.`,
                  `Οι μεγαλύτερες φωτογραφίες δείχνουν όσα υπάρχουν εδώ: ${focusName}. Τα άλλα φτάνουν στον μαγνήτη από άλλο δρόμο.`,
                )
              : t('This is what they look like as metals.', 'Έτσι μοιάζουν ως μέταλλα.')}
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

      <section>
        <h2>{t('Who makes how much', 'Ποιος παράγει πόσο')}</h2>
        {measured.length === 0 ? (
          <div className="lead">
            <p>
              {t(
                'No tonnage is on record for any stop on this chain, so this page can’t say which company makes the most or where the supply depends on only a few.',
                'Δεν έχουμε τόνους παραγωγής για καμία στάση αυτής της αλυσίδας, οπότε η σελίδα δεν μπορεί να πει ποια εταιρεία παράγει τα περισσότερα ή πού η προσφορά εξαρτάται από λίγους.',
              )}
            </p>
            <p>
              {t('To add the first one,', 'Για να προσθέσεις την πρώτη,')}{' '}
              <Link href="/">{t('open a company’s filing', 'άνοιξε την έκθεση μιας εταιρείας')}</Link>
              {t(
                ', find a sentence that gives tonnes produced, and record it with',
                ', βρες μια πρόταση που δίνει τόνους παραγωγής και κατέγραψέ τη με',
              )}{' '}
              <code>pnpm production:record</code>.
            </p>
          </div>
        ) : (
          measured.map((material) => <Output key={material.materialId} material={material} />)
        )}
      </section>

      <Credits pictures={shown} />
    </>
  );
}

async function Output({ material }: { material: MaterialView }) {
  const lang = await chosenLang();
  const t = sayIn(lang);
  const index = material.concentration;
  // Shares are the stored run's. Dividing what is listed here would add
  // up figures for different periods, bases and units.
  const shares = new Map(index?.byProducer.map((row) => [row.label, row.share]));
  return (
    <section className={css.output}>
      <h3>{named(material, lang)}</h3>
      {index ? (
        <>
          {index.basis && (
            <p>
              {t(
                `The shares compare ${index.basis} output for ${index.periodStart ? dateLabel(index.periodStart, lang) : 'an unknown start'} to ${index.periodEnd ? dateLabel(index.periodEnd, lang) : 'an unknown end'}.`,
                `Τα μερίδια συγκρίνουν παραγωγή (${index.basis}) από ${index.periodStart ? dateLabel(index.periodStart, lang) : 'άγνωστη αρχή'} έως ${index.periodEnd ? dateLabel(index.periodEnd, lang) : 'άγνωστο τέλος'}.`,
              )}
              {index.missing.length > 0 &&
                t(
                  ` There is no comparable figure for ${list(index.missing, lang)}.`,
                  ` Δεν υπάρχει συγκρίσιμο ποσό για: ${list(index.missing, lang)}.`,
                )}
            </p>
          )}
          <dl className={css.indexes}>
            {index.outputs.map((output) => (
              <div key={output.code}>
                <dt>{named(output, lang)}</dt>
                <dd>{exact(output.value, lang)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p>
          {t(
            'The shares are not worked out yet. To add them, run',
            'Τα μερίδια δεν έχουν υπολογιστεί ακόμα. Για να προστεθούν, τρέξε',
          )}{' '}
          <code>pnpm chain {material.code} --measure</code>.
        </p>
      )}
      <Table label={`${t('Who makes', 'Ποιος παράγει:')} ${named(material, lang)}`} wide>
        <thead>
          <tr>
            <th scope="col">{t('Company', 'Εταιρεία')}</th>
            <th scope="col" className="num">{t('Output', 'Παραγωγή')}</th>
            <th scope="col" className="num">{t('Share', 'Μερίδιο')}</th>
            <th scope="col">{t('Period', 'Περίοδος')}</th>
            <th scope="col">{t('Source', 'Πηγή')}</th>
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
                  {exact(producer.quantity, lang)} {producer.unit ?? ''}
                </td>
                <td className="num">{share === undefined ? t('Not compared', 'Δεν συγκρίθηκε') : pct(share)}</td>
                <td>
                  {producer.periodStart && producer.periodEnd
                    ? `${dateLabel(producer.periodStart, lang)} ${t('to', 'έως')} ${dateLabel(producer.periodEnd, lang)}`
                    : producer.periodEnd
                      ? dateLabel(producer.periodEnd, lang)
                      : t('Not recorded', 'Δεν καταγράφηκε')}
                  {producer.basis ? `, ${producer.basis}` : t(', basis not recorded', ', χωρίς καταγεγραμμένη βάση')}
                </td>
                <td>
                  {producer.sourceDocumentVersionId ? (
                    <Link href={`/document/${producer.sourceDocumentVersionId}`}>{t('Read the filing', 'Διάβασε την έκθεση')}</Link>
                  ) : (
                    t('None', 'Καμία')
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {index && (
        <p className="sub">
          {t(
            `Worked out by engine ${index.engineVersion} from ${index.factCode.replace(/_/g, ' ')} at ${index.producerCount} ${index.producerCount === 1 ? 'company' : 'companies'} on ${stamp(index.calculatedAt, lang)}, in run`,
            `Υπολογίστηκε από τη μηχανή ${index.engineVersion} με βάση «${index.factCode.replace(/_/g, ' ')}» σε ${index.producerCount} ${index.producerCount === 1 ? 'εταιρεία' : 'εταιρείες'}, ${stamp(index.calculatedAt, lang)}, στον υπολογισμό`,
          )}{' '}
          <code>{index.calculationRunId.slice(0, 8)}</code>.
        </p>
      )}
    </section>
  );
}
