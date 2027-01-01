import type { Lang } from './lang';

/** Greek for the names the database keeps in English: stages, materials, markets, figures. */
const GREEK: Record<string, string> = {
  // stages
  mining: 'Εξόρυξη',
  concentration: 'Εμπλουτισμός',
  separation: 'Διαχωρισμός',
  refining: 'Καθαρισμός',
  metal: 'Μέταλλο',
  alloy: 'Κράμα',
  magnet: 'Μαγνήτης',
  motor: 'Κινητήρας',
  recycling: 'Ανακύκλωση',
  // materials
  rare_earth_ore: 'Μετάλλευμα σπάνιων γαιών',
  rare_earth_concentrate: 'Συμπύκνωμα σπάνιων γαιών',
  ndpr_oxide: 'Οξείδιο NdPr',
  dysprosium_oxide: 'Οξείδιο του δυσπροσίου',
  ndpr_metal: 'Μέταλλο NdPr',
  ndfeb_alloy: 'Κράμα NdFeB',
  ndfeb_magnet: 'Μαγνήτης NdFeB',
  traction_motor: 'Κινητήρας έλξης',
  magnet_scrap: 'Παλιοί μαγνήτες και ρινίσματα',
  // markets
  ev: 'Ηλεκτρικά αυτοκίνητα',
  wind: 'Ανεμογεννήτριες',
  robotics: 'Ρομποτική και αυτοματισμοί',
  defense: 'Άμυνα',
  consumer_electronics: 'Ηλεκτρονικές συσκευές',
  // figures, and what the calculations give
  revenue: 'Έσοδα',
  cost_of_revenue: 'Κόστος πωλήσεων',
  operating_income: 'Λειτουργικό αποτέλεσμα',
  net_income: 'Καθαρό αποτέλεσμα',
  operating_cash_flow: 'Λειτουργικές ταμειακές ροές',
  capital_expenditure: 'Κεφαλαιουχικές δαπάνες',
  free_cash_flow: 'Ελεύθερες ταμειακές ροές',
  cash_and_equivalents: 'Μετρητά και ισοδύναμα',
  short_term_investments: 'Βραχυπρόθεσμες επενδύσεις',
  total_debt: 'Συνολικό χρέος',
  net_debt: 'Καθαρό χρέος',
  total_assets: 'Σύνολο ενεργητικού',
  total_liabilities: 'Σύνολο υποχρεώσεων',
  stockholders_equity: 'Ίδια κεφάλαια μετόχων',
  total_equity: 'Σύνολο ιδίων κεφαλαίων',
  preferred_equity: 'Προνομιούχες μετοχές',
  minority_interest: 'Δικαιώματα μειοψηφίας',
  shares_outstanding: 'Μετοχές σε κυκλοφορία',
  growth_rate: 'Ρυθμός ανάπτυξης',
  terminal_growth: 'Μακροχρόνιος ρυθμός ανάπτυξης',
  discount_rate: 'Προεξοφλητικό επιτόκιο',
  projection_years: 'Έτη πρόβλεψης',
  dcf_enterprise_value: 'Αξία επιχείρησης (DCF)',
  dcf_equity_value: 'Αξία ιδίων κεφαλαίων (DCF)',
  dcf_value_per_share: 'Αξία ανά μετοχή (DCF)',
  effective_producers: 'Ισοδύναμος αριθμός παραγωγών',
  cr4: 'Κοινό μερίδιο των 4 μεγαλύτερων',
  hhi: 'Δείκτης Herfindahl-Hirschman',
  top_share: 'Μεγαλύτερο μερίδιο',
};

/** What to call a stored thing. One with no Greek name keeps its stored one. */
export const named = ({ code, name }: { code: string; name: string }, lang: Lang): string =>
  lang === 'el' && Object.hasOwn(GREEK, code) ? GREEK[code]! : name;
