import data from './pictures.json' with { type: 'json' };

/** Photographs and logos kept with the app, so no page calls another site for them. */
export type Picture = (typeof data.pictures)[number];
export type Logo = (typeof data.logos)[number];

/** What is in each photograph, in a few words. It names the real thing where
 *  that is not quite what the step is about. */
const CAPTIONS: Record<string, string> = {
  mining: 'The Mountain Pass mine in California',
  concentration: 'Froth tanks that float the ore off the rock. This plant may treat another ore',
  metal: 'A block of europium, one of the rare-earth metals',
  alloy: 'Mischmetal, a mix of rare-earth metals. Magnet alloy also has iron and boron',
  magnet: 'Small neodymium magnets holding together as a cube',
  motor: 'A scooter motor: copper coils inside a ring of magnets',
  recycling: 'Magnets taken out of old computer drives',
  'rare-earth-oxides': 'Rare earths as powders, called oxides',
  neodymium: 'Neodymium',
  praseodymium: 'Praseodymium',
  dysprosium: 'Dysprosium',
  terbium: 'Terbium',
  'neodymium-magnet': 'A finished neodymium magnet',
};

const nameOf = (picture: Picture) => picture.file.replace(/^.*\/|\.\w+$/g, '');
const BY_NAME = new Map(data.pictures.map((picture) => [nameOf(picture), picture]));

/** The photographs with these names, in this order. One there is no picture for is left out. */
export const picturesOf = (names: readonly string[]): (Picture & { name: string; caption: string })[] =>
  names.flatMap((name) => {
    const picture = BY_NAME.get(name);
    return picture ? [{ ...picture, name, caption: CAPTIONS[name] ?? picture.alt }] : [];
  });

export const logoOf = (company: string): Logo | undefined => data.logos.find((logo) => logo.company === company);
