import localFont from 'next/font/local';

/** Headlines. The files are kept with the app, so no page calls another site for them. */
const slab = localFont({ src: './fonts/hepta-slab.woff2', weight: '100 900', variable: '--font-slab', display: 'swap' });
/** Everything that is read. */
const sans = localFont({ src: './fonts/anek-latin.woff2', weight: '100 800', variable: '--font-sans', display: 'swap' });

/* Neither of the two has Greek letters. These hold only those, and a browser fetches
   them only for a page that has some. No fallback of their own: they stand first in the
   list, and a fallback there would take the Latin letters too. */
const slabGreek = localFont({
  src: './fonts/roboto-slab-greek.woff2',
  weight: '100 900',
  variable: '--font-slab-greek',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0370-03FF' }],
});
const sansGreek = localFont({
  src: './fonts/commissioner-greek.woff2',
  weight: '100 900',
  variable: '--font-sans-greek',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0370-03FF' }],
});

export const fonts = `${slab.variable} ${sans.variable} ${slabGreek.variable} ${sansGreek.variable}`;
