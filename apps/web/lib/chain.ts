import type { MaterialView } from '@mineral/db';

type Link = Pick<MaterialView, 'code' | 'supplies' | 'stage'>;

/** A line beside the main one, between two rows. Rows count from 1. */
export interface Branch {
  code: string;
  from: number;
  at: number;
  to: number;
}
export interface Loop {
  code: string;
  from: number;
  to: number;
}

const order = (material: Link) => material.stage?.sequenceNo ?? Number.MAX_SAFE_INTEGER;

/**
 * Where each material sits when the chain is drawn as one line from ore to
 * motor. The line is the longest run of materials that each supply the next.
 * Anything off it is a branch, and a supply that goes back up is a loop.
 */
export function drawChain<T extends Link>(materials: readonly T[]) {
  const byCode = new Map(materials.map((material) => [material.code, material]));
  const onward = (material: T) =>
    material.supplies.flatMap((code) => {
      const next = byCode.get(code);
      return next && order(next) > order(material) ? [next] : [];
    });

  // Every onward step raises the stage, so working backwards meets each one once.
  const longest = new Map<string, T[]>();
  for (const material of [...materials].sort((a, b) => order(b) - order(a))) {
    const rest = onward(material)
      .map((next) => longest.get(next.code) ?? [])
      .reduce<T[]>((best, path) => (path.length > best.length ? path : best), []);
    longest.set(material.code, [material, ...rest]);
  }
  const line = [...longest.values()].reduce<T[]>((best, path) => (path.length > best.length ? path : best), []);
  const main = new Set(line.map(({ code }) => code));

  const rows = [...materials].sort(
    (a, b) => order(a) - order(b) || Number(main.has(b.code)) - Number(main.has(a.code)),
  );
  const rowOf = new Map(rows.map(({ code }, index) => [code, index + 1]));

  const branches: Branch[] = rows
    .filter(({ code }) => !main.has(code))
    .map((material) => {
      const at = rowOf.get(material.code)!;
      const before = line.filter((one) => onward(one).includes(material)).map(({ code }) => rowOf.get(code)!);
      const after = onward(material).filter(({ code }) => main.has(code)).map(({ code }) => rowOf.get(code)!);
      return { code: material.code, from: Math.max(0, ...before) || at, at, to: after.length ? Math.min(...after) : at };
    });
  const loops: Loop[] = rows.flatMap((material) =>
    material.supplies.flatMap((code) => {
      const to = rowOf.get(code);
      const from = rowOf.get(material.code)!;
      return to !== undefined && to < from && order(byCode.get(code)!) < order(material) ? [{ code: material.code, from, to }] : [];
    }),
  );
  return { rows, main, branches, loops, start: rowOf.get(line[0]?.code ?? '') ?? 1, end: rowOf.get(line.at(-1)?.code ?? '') ?? 1 };
}

/** What the page says about a material to someone new to it. The stored
 *  description is written for a specialist, and stands in where none is here. */
export const ABOUT: Record<string, { title: string; text: string; picture: string }> = {
  rare_earth_ore: {
    title: 'Rare earth ore is rock with the magnet metals still in it',
    text: 'Rock as it leaves the mine. Lanthanum and cerium come up with the two metals a magnet needs most.',
    picture: 'mining',
  },
  rare_earth_concentrate: {
    title: 'Rare earth concentrate is ore with much of the rock taken out',
    text: 'The ore, crushed and sorted until much of the plain rock is gone. All the rare earths are still mixed together.',
    picture: 'concentration',
  },
  ndpr_oxide: {
    title: 'NdPr oxide is two metals sold as one powder',
    text: 'A separation plant takes neodymium and praseodymium out of the mix together and sells them as this powder.',
    picture: 'rare-earth-oxides',
  },
  dysprosium_oxide: {
    title: 'Dysprosium oxide keeps a magnet strong in the heat',
    text: 'A heavier rare earth, separated from the same mix. It skips the next steps and joins at the magnet.',
    picture: 'dysprosium',
  },
  ndpr_metal: {
    title: 'NdPr metal is the powder with its oxygen taken out',
    text: 'The powder with its oxygen taken out, which leaves metal ready for melting.',
    picture: 'neodymium',
  },
  ndfeb_alloy: {
    title: 'NdFeB alloy is NdPr metal melted with iron and boron',
    text: 'The metal, melted with iron and boron and usually cast into thin strips.',
    picture: 'alloy',
  },
  ndfeb_magnet: {
    title: 'NdFeB magnets are what the whole chain is for',
    text: 'The alloy, made into a solid magnet that keeps its pull without any power.',
    picture: 'neodymium-magnet',
  },
  traction_motor: {
    title: 'Traction motors turn a magnet’s pull into motion',
    text: 'Where the magnets go to work. They push against copper coils, and the motor turns.',
    picture: 'motor',
  },
  magnet_scrap: {
    title: 'Magnet scrap goes back in as new metal',
    text: 'Worn-out magnets, and the shavings left from cutting new ones.',
    picture: 'recycling',
  },
};

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });
/** "a, b, and c" */
export const list = (words: readonly string[]): string => LIST.format(words);

const COUNTRIES = new Intl.DisplayNames(['en'], { type: 'region' });
/** "the United States", but "Australia" */
export const inThe = (country: string): string => `${/^United|lands$/.test(country) ? 'the ' : ''}${country}`;

/** " in the United States" */
export const inCountry = (code: string | null): string =>
  code ? ` in ${inThe(COUNTRIES.of(code) ?? code)}` : '';
