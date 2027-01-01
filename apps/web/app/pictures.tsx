import type { ReactNode } from 'react';
import Image from 'next/image';
import { chosenSay } from '../lib/chosen-lang';
import { logoOf, picturesOf } from '../lib/pictures';

type Shown = ReturnType<typeof picturesOf>[number];

/** Cut to one shape so that a row lines up. The place is kept before it loads. */
export function Photo({ picture, sizes }: { picture: Shown; sizes: string }) {
  return (
    <Image
      className="photo"
      src={picture.file}
      alt={picture.alt}
      width={picture.width}
      height={picture.height}
      sizes={sizes}
    />
  );
}

/** How a page opens: what it is about in one sentence, and the thing itself. */
export function Opening({
  title,
  crumbs,
  picture,
  caption,
  marks,
  beside,
  children,
}: {
  title: string;
  crumbs?: ReactNode;
  picture?: Shown;
  caption?: string;
  /** Set on top of the photograph. */
  marks?: ReactNode;
  /** What stands where the photograph would. */
  beside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`opening${picture ? ' pictured' : ''}`}>
      <div className="title">
        {crumbs}
        <h1>{title}</h1>
      </div>
      <div className="intro">{children}</div>
      {beside && <div>{beside}</div>}
      {picture && (
        <figure className="picture">
          <div>
            <Image
              src={picture.file}
              alt={picture.alt}
              width={picture.width}
              height={picture.height}
              sizes="(max-width: 860px) 100vw, 68vw"
              preload
            />
            {marks}
          </div>
          <figcaption>{caption ?? picture.caption}</figcaption>
        </figure>
      )}
    </section>
  );
}

/** Who took the photographs on this page. The licences ask for exactly this. */
export async function Credits({ pictures }: { pictures: readonly Shown[] }) {
  if (pictures.length === 0) return null;
  const t = await chosenSay();
  return (
    <details className="credits">
      <summary>{t('Photo credits', 'Ποιος τράβηξε τις φωτογραφίες')}</summary>
      <p>
        {t(
          'The photographs are resized, and some are cropped.',
          'Οι φωτογραφίες έχουν αλλάξει μέγεθος και μερικές είναι κομμένες.',
        )}
      </p>
      <ul>
        {pictures.map((picture) => (
          <li key={picture.name}>
            <a href={picture.source}>{picture.caption}</a>, {t('by', 'από')} {picture.author} (
            <a href={picture.licenseUrl}>{picture.license}</a>)
          </li>
        ))}
      </ul>
    </details>
  );
}

/** A company's logo on the background it was drawn for. The name always stands
 *  beside it as text, so a screen reader is not told it twice. Without a logo,
 *  its ticker holds the place. */
export function LogoPlate({ company, ticker }: { company: string; ticker?: string }) {
  const logo = logoOf(company);
  if (!logo && !ticker) return null;
  return (
    <span className={`plate${logo ? (logo.onDark ? ' ink' : ' paper') : ''}`} aria-hidden="true">
      {logo ? <Image src={logo.file} alt="" width={logo.width} height={logo.height} sizes="180px" /> : ticker}
    </span>
  );
}
