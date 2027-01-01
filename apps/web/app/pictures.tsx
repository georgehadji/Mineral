import Image from 'next/image';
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

/** Who took the photographs on this page. The licences ask for exactly this. */
export function Credits({ pictures }: { pictures: readonly Shown[] }) {
  return (
    <p className="sub credits">
      Photos, resized and cropped:{' '}
      {pictures.map(({ name, author, license, licenseUrl, source }, index) => (
        <span key={name}>
          {index > 0 && ' · '}
          <a href={source}>{name.replace(/-/g, ' ')}</a> by {author}{' '}
          <span className="whole">
            (<a href={licenseUrl}>{license}</a>)
          </span>
        </span>
      ))}
    </p>
  );
}

/** Photographs side by side, each with what it shows. */
export function Gallery({ pictures, notes }: { pictures: readonly Shown[]; notes?: Record<string, string> }) {
  return (
    <>
      <div className="gallery">
        {pictures.map((picture) => (
          <figure key={picture.name}>
            <Photo picture={picture} sizes="(max-width: 720px) 50vw, 240px" />
            <figcaption>
              {notes?.[picture.name] ? (
                <>
                  <strong>{picture.caption}</strong> {notes[picture.name]}
                </>
              ) : (
                picture.caption
              )}
            </figcaption>
          </figure>
        ))}
      </div>
      <Credits pictures={pictures} />
    </>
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
