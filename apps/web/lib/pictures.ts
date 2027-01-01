import type { Lang } from './lang';
import data from './pictures.json' with { type: 'json' };

/** Photographs and logos kept with the app, so no page calls another site for them. */
export type Picture = (typeof data.pictures)[number];
export type Logo = (typeof data.logos)[number];

/** What is in each photograph, in a few words. It names the real thing where
 *  that is not quite what the step is about. Greek brings its description too. */
const CAPTIONS: Record<string, { en: string; el: string; alt: string }> = {
  mining: {
    en: 'The Mountain Pass mine in California',
    el: 'Το ορυχείο Mountain Pass στην Καλιφόρνια',
    alt: 'Το ανοιχτό ορυχείο σπάνιων γαιών Mountain Pass στην Καλιφόρνια και το εργοστάσιό του, από ψηλά',
  },
  concentration: {
    en: 'Froth tanks that float the ore off the rock. This plant may treat another ore',
    el: 'Δεξαμενές αφρού που ξεχωρίζουν το μετάλλευμα από την πέτρα. Το εργοστάσιο αυτό ίσως επεξεργάζεται άλλο μετάλλευμα',
    alt: 'Σειρά από μηχανές επίπλευσης σε εργοστάσιο εμπλουτισμού, με αφρό γεμάτο ορυκτό στην επιφάνεια. Η πηγή δεν λέει ποιο μετάλλευμα είναι',
  },
  metal: {
    en: 'A block of europium, one of the rare-earth metals',
    el: 'Ένα κομμάτι ευρώπιο, ένα από τα μέταλλα των σπάνιων γαιών',
    alt: 'Ράβδος καθαρού ευρωπίου, μετάλλου των σπάνιων γαιών, σε διάφανο δοχείο που κρατούν χέρια με γάντια',
  },
  alloy: {
    en: 'Mischmetal, a mix of rare-earth metals. Magnet alloy also has iron and boron',
    el: 'Mischmetal, ένα μείγμα μετάλλων σπάνιων γαιών. Το κράμα των μαγνητών έχει και σίδηρο και βόριο',
    alt: 'Κομμένα κομμάτια από mischmetal, κράμα μετάλλων σπάνιων γαιών',
  },
  magnet: {
    en: 'Small neodymium magnets holding together as a cube',
    el: 'Μικροί μαγνήτες νεοδυμίου που κρατιούνται μεταξύ τους σε κύβο',
    alt: 'Κύβος φτιαγμένος από μικρούς σφαιρικούς μαγνήτες νεοδυμίου',
  },
  motor: {
    en: 'A scooter motor: copper coils inside a ring of magnets',
    el: 'Κινητήρας πατινιού: χάλκινα πηνία μέσα σε δαχτυλίδι από μαγνήτες',
    alt: 'Ο κινητήρας στον τροχό ενός ηλεκτρικού πατινιού χωρίς το πλαϊνό καπάκι: χάλκινα πηνία μέσα σε δαχτυλίδι από μαγνήτες νεοδυμίου',
  },
  recycling: {
    en: 'Magnets taken out of old computer drives',
    el: 'Μαγνήτες που βγήκαν από παλιούς σκληρούς δίσκους',
    alt: 'Μαγνήτες από χρησιμοποιημένους σκληρούς δίσκους, δίπλα σε ανοιγμένους δίσκους και σε εξάρτημα κινητήρα που τους ξαναχρησιμοποιεί',
  },
  'rare-earth-oxides': {
    en: 'Rare earths as powders, called oxides',
    el: 'Σπάνιες γαίες σε σκόνη: τα οξείδιά τους',
    alt: 'Έξι σωροί σκόνης από οξείδια σπάνιων γαιών: πρασεοδύμιο, δημήτριο, λανθάνιο, νεοδύμιο, σαμάριο και γαδολίνιο',
  },
  neodymium: { en: 'Neodymium', el: 'Νεοδύμιο', alt: 'Κομμάτια μεταλλικού νεοδυμίου σε γυάλινο σωλήνα' },
  praseodymium: {
    en: 'Praseodymium',
    el: 'Πρασεοδύμιο',
    alt: 'Κομμάτια μεταλλικού πρασεοδυμίου σφραγισμένα με αργό σε γυάλινο σωλήνα',
  },
  dysprosium: { en: 'Dysprosium', el: 'Δυσπρόσιο', alt: 'Κομμάτι καθαρού δυσπροσίου με κρυστάλλους σαν κλαδιά' },
  terbium: { en: 'Terbium', el: 'Τέρβιο', alt: 'Κομμάτι καθαρού τερβίου, τρία γραμμάρια' },
  'neodymium-magnet': {
    en: 'A finished neodymium magnet',
    el: 'Ένας έτοιμος μαγνήτης νεοδυμίου',
    alt: 'Μεγάλος επινικελωμένος μαγνήτης νεοδυμίου πάνω σε ανοιχτή παλάμη',
  },
};

const nameOf = (picture: Picture) => picture.file.replace(/^.*\/|\.\w+$/g, '');
const BY_NAME = new Map(data.pictures.map((picture) => [nameOf(picture), picture]));

/** The photographs with these names, in this order. One there is no picture for is left out. */
export const picturesOf = (names: readonly string[], lang: Lang): (Picture & { name: string; caption: string })[] =>
  names.flatMap((name) => {
    const picture = BY_NAME.get(name);
    if (!picture) return [];
    const words = CAPTIONS[name];
    const alt = lang === 'el' && words ? words.alt : picture.alt;
    return [{ ...picture, name, alt, caption: words?.[lang] ?? alt }];
  });

export const logoOf = (company: string): Logo | undefined => data.logos.find((logo) => logo.company === company);
