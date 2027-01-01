import localFont from 'next/font/local';

/** Headlines. The files are kept with the app, so no page calls another site for them. */
const slab = localFont({ src: './fonts/hepta-slab.woff2', weight: '100 900', variable: '--font-slab', display: 'swap' });
/** Everything that is read. */
const sans = localFont({ src: './fonts/anek-latin.woff2', weight: '100 800', variable: '--font-sans', display: 'swap' });

export const fonts = `${slab.variable} ${sans.variable}`;
