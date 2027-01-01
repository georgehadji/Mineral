import type { MaterialView } from '@mineral/db';
import type { Lang } from './lang';
import { countryName } from './plain';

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
const ABOUT: Record<string, { title: string; text: string; picture: string }> = {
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

const ABOUT_GREEK: Record<string, { title: string; text: string }> = {
  rare_earth_ore: {
    title: 'Το μετάλλευμα είναι πέτρα που κρατάει ακόμα μέσα της τα μέταλλα των μαγνητών',
    text: 'Η πέτρα όπως βγαίνει από το ορυχείο. Μαζί με τα δύο μέταλλα που χρειάζεται περισσότερο ένας μαγνήτης βγαίνουν λανθάνιο και δημήτριο.',
  },
  rare_earth_concentrate: {
    title: 'Το συμπύκνωμα είναι μετάλλευμα χωρίς την πολλή πέτρα',
    text: 'Το μετάλλευμα, σπασμένο και διαλεγμένο ώσπου να φύγει η πολλή άχρηστη πέτρα. Όλες οι σπάνιες γαίες είναι ακόμα ανακατεμένες.',
  },
  ndpr_oxide: {
    title: 'Το οξείδιο NdPr είναι δύο μέταλλα που πουλιούνται σαν μία σκόνη',
    text: 'Ένα εργοστάσιο διαχωρισμού βγάζει μαζί από το μείγμα το νεοδύμιο και το πρασεοδύμιο και τα πουλάει ως αυτή τη σκόνη.',
  },
  dysprosium_oxide: {
    title: 'Το οξείδιο του δυσπροσίου κρατάει τον μαγνήτη ισχυρό στη ζέστη',
    text: 'Μια βαρύτερη σπάνια γαία από το ίδιο μείγμα. Δεν περνάει από τα επόμενα βήματα και μπαίνει κατευθείαν στον μαγνήτη.',
  },
  ndpr_metal: {
    title: 'Το μέταλλο NdPr είναι η σκόνη χωρίς το οξυγόνο της',
    text: 'Η σκόνη χωρίς το οξυγόνο της. Μένει μέταλλο έτοιμο για λιώσιμο.',
  },
  ndfeb_alloy: {
    title: 'Το κράμα NdFeB είναι μέταλλο NdPr λιωμένο με σίδηρο και βόριο',
    text: 'Το μέταλλο, λιωμένο με σίδηρο και βόριο και συνήθως χυμένο σε λεπτές λωρίδες.',
  },
  ndfeb_magnet: {
    title: 'Για τους μαγνήτες NdFeB υπάρχει όλη η αλυσίδα',
    text: 'Το κράμα έγινε συμπαγής μαγνήτης, που τραβάει χωρίς καθόλου ρεύμα.',
  },
  traction_motor: {
    title: 'Οι κινητήρες έλξης κάνουν την έλξη του μαγνήτη κίνηση',
    text: 'Εδώ πιάνουν δουλειά οι μαγνήτες. Σπρώχνουν χάλκινα πηνία και ο κινητήρας γυρίζει.',
  },
  magnet_scrap: {
    title: 'Οι παλιοί μαγνήτες ξαναγίνονται μέταλλο',
    text: 'Φθαρμένοι μαγνήτες, και τα ρινίσματα που μένουν όταν κόβονται καινούργιοι.',
  },
};

export const aboutMaterial = (code: string, lang: Lang) => {
  const words = Object.hasOwn(ABOUT, code) ? ABOUT[code] : undefined;
  return words && { ...words, ...(lang === 'el' ? ABOUT_GREEK[code] : undefined) };
};

const LIST = {
  en: new Intl.ListFormat('en', { type: 'conjunction' }),
  el: new Intl.ListFormat('el', { type: 'conjunction' }),
};
/** "a, b, and c" */
export const list = (words: readonly string[], lang: Lang): string => LIST[lang].format(words);

/** "the United States", but "Australia" */
export const inThe = (country: string): string => `${/^United|lands$/.test(country) ? 'the ' : ''}${country}`;

/** " in the United States". Greek would have to bend the name, so it follows a comma there. */
export const inCountry = (code: string | null, lang: Lang): string => {
  const country = countryName(code, lang);
  if (!country) return '';
  return lang === 'el' ? `, ${country}` : ` in ${inThe(country)}`;
};
