import type { BalanceView, FigureCode, FiscalYearView, ValueCheckView } from '@mineral/db';
import { sayIn, type Lang, type Say } from './lang';

/**
 * Plain language for a reader who has never opened an annual report.
 *
 * Like lib/format.ts, nothing here makes a number. Two stored figures may be
 * compared ("up from", "more than"), and that is as far as it goes: a growth
 * rate or a ratio belongs to the analytics engine.
 */

const SHORT = {
  en: new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 }),
  el: new Intl.NumberFormat('el-GR', { notation: 'compact', maximumSignificantDigits: 3 }),
};

/** "$224M", or "224 εκ. $". The sign is dropped where the sentence already says "lost". */
export function cash(value: number, currency: string | null, lang: Lang): string {
  const amount = SHORT[lang].format(Math.abs(value));
  const sign = value < 0 ? '-' : '';
  if (currency === 'USD') return lang === 'el' ? `${sign}${amount}\u00a0$` : `${sign}$${amount}`;
  return `${sign}${amount}${currency ? ` ${currency}` : ''}`;
}

const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  el: ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ'],
};

/** "2025", or "Jun 2025" when the financial year is not the calendar year. */
export function yearLabel(periodEnd: string, lang: Lang): string {
  const [year, month] = periodEnd.split('-');
  return month === '12' ? year! : `${MONTHS[lang][Number(month) - 1]} ${year}`;
}

/** The same year inside a sentence. In Greek it brings its article, and needs no "in" before it. */
export function yearPhrase(periodEnd: string, lang: Lang): string {
  const label = yearLabel(periodEnd, lang);
  const calendar = !label.includes(' ');
  if (lang === 'el') return calendar ? `το ${label}` : `το έτος έως ${label}`;
  return calendar ? label : `the year to ${label}`;
}

/** "in 2025" */
const inYear = (periodEnd: string, lang: Lang) => `${lang === 'el' ? '' : 'in '}${yearPhrase(periodEnd, lang)}`;
const opening = (sentence: string) => sentence.charAt(0).toUpperCase() + sentence.slice(1);

export function dateLabel(date: string, lang: Lang): string {
  const [year, month, day] = date.split('-');
  return `${Number(day)} ${MONTHS[lang][Number(month) - 1]} ${year}`;
}

// --- the four questions -----------------------------------------------------

export type Tone = 'good' | 'bad' | 'none';
export interface Answer {
  question: string;
  tone: Tone;
  answer: string;
  detail: string;
}

const last = (years: readonly FiscalYearView[], code: FigureCode, lang: Lang) => {
  const at = years.findLastIndex((year) => year.figures[code]);
  const year = years[at];
  if (!year) return null;
  const now = year.figures[code]!;
  // The list can skip a year nobody has on record, and then it is not "the year before".
  const earlier = years[at - 1];
  const next = earlier && Date.parse(year.periodStart) - Date.parse(earlier.periodEnd) < 31 * 86_400_000;
  const before = next ? earlier : undefined;
  return { ...now, when: inYear(year.periodEnd, lang), before: before?.figures[code] ?? null };
};

const silent = (question: string, what: string, t: Say): Answer => ({
  question,
  tone: 'none',
  answer: t('Not on record', 'Δεν έχουμε στοιχείο'),
  detail: t(`We have no ${what} from its filings.`, `Από τις εκθέσεις της δεν έχουμε ${what}.`),
});

function sales(years: readonly FiscalYearView[], lang: Lang): Answer {
  const t = sayIn(lang);
  const question = t('Does it sell anything?', 'Πουλάει κάτι;');
  const found = last(years, 'revenue', lang);
  if (!found) return silent(question, t('yearly sales figure', 'ετήσιο ποσό πωλήσεων'), t);
  const { value, currency, when, before } = found;
  if (value <= 0) {
    return {
      question,
      tone: 'bad',
      answer: t('Not yet', 'Όχι ακόμα'),
      detail: t(`It reported no sales ${when}.`, `Δεν ανέφερε πωλήσεις ${when}.`),
    };
  }
  const prior = before && cash(before.value, before.currency, lang);
  const change = !before
    ? ''
    : value === before.value
      ? t(', the same as the year before', ', όσα και την προηγούμενη χρονιά')
      : t(
          `, ${value > before.value ? 'up' : 'down'} from ${prior} the year before`,
          `, ${value > before.value ? 'περισσότερα' : 'λιγότερα'} από την προηγούμενη χρονιά (${prior})`,
        );
  const sold = cash(value, currency, lang);
  return {
    question,
    tone: 'good',
    answer: t('Yes', 'Ναι'),
    detail: t(
      `It sold ${sold} of goods and services ${when}${change}.`,
      `Πούλησε αγαθά και υπηρεσίες αξίας ${sold} ${when}${change}.`,
    ),
  };
}

function profit(years: readonly FiscalYearView[], lang: Lang): Answer {
  const t = sayIn(lang);
  const question = t('Does it make a profit?', 'Έχει κέρδος;');
  const found = last(years, 'net_income', lang);
  if (!found) return silent(question, t('yearly profit figure', 'ετήσιο ποσό κέρδους ή ζημιάς'), t);
  const { value, currency, when, before } = found;
  const amount = cash(Math.abs(value), currency, lang);
  const earlier = before && cash(Math.abs(before.value), before.currency, lang);
  const prior = before
    ? t(
        ` The year before it ${before.value < 0 ? 'lost' : 'made'} ${earlier}.`,
        ` Την προηγούμενη χρονιά είχε ${before.value < 0 ? 'ζημιά' : 'κέρδος'} ${earlier}.`,
      )
    : '';
  return value > 0
    ? {
        question,
        tone: 'good',
        answer: t('Yes', 'Ναι'),
        detail: t(
          `It made ${amount} after all costs ${when}.`,
          `Είχε κέρδος ${amount} μετά από όλα τα έξοδα ${when}.`,
        ) + prior,
      }
    : {
        question,
        tone: 'bad',
        answer: t('No', 'Όχι'),
        detail: t(
          `It lost ${amount} after all costs ${when}.`,
          `Είχε ζημιά ${amount} μετά από όλα τα έξοδα ${when}.`,
        ) + prior,
      };
}

function cashFlow(years: readonly FiscalYearView[], lang: Lang): Answer {
  const t = sayIn(lang);
  const question = t('Does the business bring in cash?', 'Φέρνει μετρητά η δραστηριότητά της;');
  const found = last(years, 'operating_cash_flow', lang);
  if (!found) return silent(question, t('yearly cash flow figure', 'ετήσιο ποσό ταμειακών ροών'), t);
  const { value, currency, when } = found;
  const amount = cash(Math.abs(value), currency, lang);
  return value > 0
    ? {
        question,
        tone: 'good',
        answer: t('Yes', 'Ναι'),
        detail: t(
          `Day-to-day business brought in ${amount} of cash ${when}.`,
          `Η καθημερινή της δραστηριότητα έφερε ${amount} σε μετρητά ${when}.`,
        ),
      }
    : {
        question,
        tone: 'bad',
        answer: t('No', 'Όχι'),
        detail: t(
          `Day-to-day business used up ${amount} of cash ${when}. That money has to come from savings, loans or new shares.`,
          `Η καθημερινή της δραστηριότητα ξόδεψε ${amount} σε μετρητά ${when}. Αυτά τα χρήματα πρέπει να βρεθούν από αποταμιεύσεις, δάνεια ή νέες μετοχές.`,
        ),
      };
}

function debt(balance: BalanceView | null, lang: Lang): Answer {
  const t = sayIn(lang);
  const question = t(
    'Could its savings pay off its debt?',
    'Φτάνουν οι αποταμιεύσεις της για να ξοφλήσει το χρέος της;',
  );
  const held = balance?.figures.cash_and_equivalents;
  const owed = balance?.figures.total_debt;
  if (!balance || !held) return silent(question, t('recent cash figure', 'πρόσφατο ποσό μετρητών'), t);
  const when = dateLabel(balance.asOfDate, lang);
  const inHand = cash(held.value, held.currency, lang);
  if (!owed) {
    return {
      question,
      tone: 'none',
      answer: t('Debt not on record', 'Δεν έχουμε στοιχείο για το χρέος'),
      detail: t(
        `It held ${inHand} in cash on ${when}. We have no total debt figure for that day, which does not prove there is none.`,
        `Είχε ${inHand} σε μετρητά στις ${when}. Δεν έχουμε συνολικό χρέος για εκείνη την ημέρα, κάτι που δεν σημαίνει ότι δεν υπήρχε.`,
      ),
    };
  }
  const invested = balance.figures.short_term_investments;
  const cashCovers = held.value >= owed.value;
  const covers = cashCovers || (invested !== undefined && held.value + invested.value >= owed.value);
  const parked = invested && cash(invested.value, invested.currency, lang);
  const has = invested
    ? t(
      `${inHand} in cash and ${parked} in short-term investments`,
      `${inHand} σε μετρητά και ${parked} σε βραχυπρόθεσμες επενδύσεις`,
    )
    : t(`${inHand} in cash`, `${inHand} σε μετρητά`);
  const due = cash(owed.value, owed.currency, lang);
  return {
    question,
    // Cash alone falling short proves nothing while the investments are not on record.
    tone: covers ? 'good' : invested ? 'bad' : 'none',
    answer: cashCovers
      ? t('Yes', 'Ναι')
      : covers
        ? t('Yes, with its investments', 'Ναι, μαζί με τις επενδύσεις της')
        : invested
          ? t('Not in full', 'Όχι για όλο')
          : t('Not from cash alone', 'Όχι μόνο με τα μετρητά'),
    detail:
      t(`On ${when} it held ${has}, against ${due} of debt.`, `Στις ${when} είχε ${has}, απέναντι σε χρέος ${due}.`) +
      (cashCovers || invested
        ? ''
        : t(
            ' It may also hold investments it could sell quickly. These charts have no figure for those.',
            ' Ίσως έχει και επενδύσεις που μπορεί να πουλήσει γρήγορα. Τα διαγράμματα εδώ δεν έχουν στοιχεία για αυτές.',
          )),
  };
}

export function fourQuestions(years: readonly FiscalYearView[], balance: BalanceView | null, lang: Lang): Answer[] {
  return [sales(years, lang), profit(years, lang), cashFlow(years, lang), debt(balance, lang)];
}

// --- chart headlines --------------------------------------------------------

/** What a chart shows, as the sentence above it. Null when there is nothing to draw. */
export function headline(
  chart: 'sales' | 'profit' | 'building' | 'cash',
  years: readonly FiscalYearView[],
  lang: Lang,
): string | null {
  const t = sayIn(lang);
  const having = (code: FigureCode) => years.filter((year) => year.figures[code]);
  if (chart === 'sales' || chart === 'cash') {
    const code = chart === 'sales' ? 'revenue' : 'cash_and_equivalents';
    const shown = having(code);
    const [first, final] = [shown[0], shown.at(-1)];
    if (!first || !final) return null;
    const noun = chart === 'sales' ? t('Sales', 'Πωλήσεις') : t('Cash on hand', 'Διαθέσιμα μετρητά');
    const [from, to] = [first.figures[code]!, final.figures[code]!];
    // Sales happen over a year; cash is counted on its last day.
    const at = (end: string) =>
      chart === 'sales' ? inYear(end, lang) : t(
        `at the end of ${yearLabel(end, lang)}`,
        `στις ${dateLabel(end, lang)}`,
      );
    const ended = `${cash(to.value, to.currency, lang)} ${at(final.periodEnd)}`;
    if (first === final) return `${noun}: ${ended}`;
    const verb =
      to.value > from.value
        ? t('went up', 'ανέβηκαν')
        : to.value < from.value
          ? t('went down', 'έπεσαν')
          : t('ended level', 'έμειναν ίδια στο τέλος');
    const subject = chart === 'sales' ? t('Sales', 'Οι πωλήσεις') : t('Cash on hand', 'Τα διαθέσιμα μετρητά');
    return `${subject} ${verb}: ${cash(from.value, from.currency, lang)} ${at(first.periodEnd)}, ${ended}`;
  }
  if (chart === 'profit') {
    const shown = having('net_income');
    if (shown.length === 0) return null;
    const won = shown.filter((year) => year.figures.net_income!.value > 0).length;
    const [made, lost] = [t('It made a profit', 'Είχε κέρδος'), t('It lost money', 'Είχε ζημιά')];
    if (shown.length === 1) return won ? made : lost;
    const every =
      shown.length === 2 ? t('in both years', 'και τις δύο χρονιές') : t(
        `in all ${shown.length} years`,
        `και τις ${shown.length} χρονιές`,
      );
    if (won === shown.length) return `${made} ${every}`;
    if (won === 0) return `${lost} ${every}`;
    return `${made} ${t(`in ${won} of ${shown.length} years`, `σε ${won} από τις ${shown.length} χρονιές`)}`;
  }
  const final = years.findLast((year) => year.figures.operating_cash_flow && year.figures.capital_expenditure);
  if (!final) {
    const only = having('operating_cash_flow').at(-1);
    if (!only) return null;
    const { value, currency } = only.figures.operating_cash_flow!;
    const when = opening(inYear(only.periodEnd, lang));
    const amount = cash(Math.abs(value), currency, lang);
    return t(
      `${when} the business ${value < 0 ? 'used up' : 'brought in'} ${amount} of cash`,
      `${when} η δραστηριότητά της ${value < 0 ? 'ξόδεψε' : 'έφερε'} ${amount} σε μετρητά`,
    );
  }
  const [came, spent] = [final.figures.operating_cash_flow!.value, final.figures.capital_expenditure!.value];
  const when = opening(inYear(final.periodEnd, lang));
  // Building too small to see beside the rest is not half of the story.
  if (came < 0 && spent < -came / 20) {
    const used = cash(-came, final.figures.operating_cash_flow!.currency, lang);
    return t(
      `${when} the business used up ${used} of cash, with almost no building costs reported`,
      `${when} η δραστηριότητά της ξόδεψε ${used} σε μετρητά, σχεδόν χωρίς έξοδα για έργα`,
    );
  }
  if (came < 0) {
    return t(
      `${when} the business and its building work both used up cash`,
      `${when} ξόδεψαν μετρητά και η δραστηριότητά της και τα έργα της`,
    );
  }
  return came >= spent
    ? t(`${when} the business paid for its own building work`, `${when} η δραστηριότητά της πλήρωσε τα έργα της`)
    : t(
        `${when} building work cost more than the business brought in`,
        `${when} τα έργα κόστισαν περισσότερα από όσα έφερε η δραστηριότητά της`,
      );
}

// --- price against value ----------------------------------------------------

const TIMES = {
  en: new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 }),
  el: new Intl.NumberFormat('el-GR', { maximumSignificantDigits: 2 }),
};
const percent = (share: number) => `${Math.round(share * 100)}%`;

/** How the price sits against the estimates. Null when there is nothing to compare. */
export function priceAgainstValue(
  market: NonNullable<ValueCheckView['market']>,
  lang: Lang,
): { tone: Tone; answer: string; detail: string } | null {
  const t = sayIn(lang);
  const { toLow, toMiddle, toHigh, marginOfSafety } = market;
  if (toLow !== null && toHigh !== null && toMiddle !== null) {
    if (toLow < 1 && marginOfSafety !== null) {
      const under = percent(marginOfSafety);
      return {
        tone: 'good',
        answer: t('Below every estimate', 'Κάτω από κάθε εκτίμηση'),
        detail: t(
          `The price is ${under} under even the lowest estimate. That gap is the margin of safety: room for the estimate to be wrong.`,
          `Η τιμή είναι ${under} κάτω ακόμα και από τη χαμηλότερη εκτίμηση. Αυτή η διαφορά είναι το περιθώριο ασφαλείας: ο χώρος που έχει η εκτίμηση για να πέσει έξω.`,
        ),
      };
    }
    if (toHigh > 1) {
      const times = TIMES[lang].format(toHigh);
      return {
        tone: 'bad',
        answer: t('Above every estimate', 'Πάνω από κάθε εκτίμηση'),
        detail: t(
          `The price is ${times} times the highest estimate, so there is no margin of safety. Either buyers expect far more growth than this research does, or the estimate is too careful.`,
          `Η τιμή είναι ${times} φορές η υψηλότερη εκτίμηση, άρα δεν υπάρχει περιθώριο ασφαλείας. Ή οι αγοραστές περιμένουν πολύ μεγαλύτερη ανάπτυξη από αυτή την έρευνα, ή η εκτίμηση είναι υπερβολικά συγκρατημένη.`,
        ),
      };
    }
    return {
      tone: 'none',
      answer:
        toMiddle > 1
          ? t('In the upper part of the range', 'Στο πάνω μέρος του εύρους')
          : t('In the lower part of the range', 'Στο κάτω μέρος του εύρους'),
      detail: t(
        'The price lies between the lowest and the highest estimate. If the lowest one is right, a buyer pays too much, so there is no margin of safety.',
        'Η τιμή βρίσκεται ανάμεσα στη χαμηλότερη και την υψηλότερη εκτίμηση. Αν ισχύει η χαμηλότερη, ο αγοραστής πληρώνει παραπάνω, άρα δεν υπάρχει περιθώριο ασφαλείας.',
      ),
    };
  }
  if (toMiddle === null) return null;
  const times = TIMES[lang].format(toMiddle);
  return {
    tone: 'none',
    answer:
      toMiddle > 1
        ? t('Above the estimate', 'Πάνω από την εκτίμηση')
        : t('At or below the estimate', 'Στην εκτίμηση ή πιο κάτω'),
    detail: t(
      `The price is ${times} times the estimate. There is no lowest case to measure a margin of safety from.`,
      `Η τιμή είναι ${times} φορές η εκτίμηση. Δεν υπάρχει χαμηλότερο σενάριο για να μετρηθεί περιθώριο ασφαλείας.`,
    ),
  };
}

/** Whether the year an estimate starts from was like the ones before it. */
export function startingYear(
  { years, start, average }: NonNullable<ValueCheckView['pastYears']>,
  currency: string | null,
  lang: Lang,
): { title: string; detail: string } {
  const t = sayIn(lang);
  const title =
    start > average
      ? t('The starting year was above average', 'Η χρονιά αυτή ήταν πάνω από τον μέσο όρο')
      : start < average
        ? t('The starting year was below average', 'Η χρονιά αυτή ήταν κάτω από τον μέσο όρο')
        : t('The starting year was an average one', 'Η χρονιά αυτή ήταν στον μέσο όρο');
  const amount = cash(Math.abs(average), currency, lang);
  const over = t(
    `Over these ${years.length} years it ${average < 0 ? 'fell short by' : 'had'} ${amount} a year${average < 0 ? '' : ' left over'} on average.`,
    `Σε αυτές τις ${years.length} χρονιές ${average < 0 ? 'της έλειπαν' : 'της περίσσευαν'} κατά μέσο όρο ${amount} τον χρόνο.`,
  );
  const so =
    average <= 0
      ? t(
          ' Starting from that average, there would be no estimate at all.',
          ' Αν ξεκινούσε από αυτόν τον μέσο όρο, δεν θα υπήρχε καθόλου εκτίμηση.',
        )
      : start > average
        ? t(
            ' Starting from that average, the estimate would be lower.',
            ' Αν ξεκινούσε από αυτόν τον μέσο όρο, η εκτίμηση θα ήταν χαμηλότερη.',
          )
        : start < average
          ? t(
              ' Starting from that average, the estimate would be higher.',
              ' Αν ξεκινούσε από αυτόν τον μέσο όρο, η εκτίμηση θα ήταν υψηλότερη.',
            )
          : '';
  const few =
    years.length < 5
      ? t(
          ` With only ${years.length} years on record, that says little about a normal year.`,
          ` Με μόνο ${years.length} χρονιές στα στοιχεία μας, αυτό λέει λίγα για μια συνηθισμένη χρονιά.`,
        )
      : '';
  return { title, detail: over + so + few };
}

/** Whether the newest year with both figures spent more on building than the business brought in. */
export function livesOnOutsideMoney(years: readonly FiscalYearView[], lang: Lang): string | null {
  const final = years.findLast((year) => year.figures.operating_cash_flow && year.figures.capital_expenditure);
  if (!final) return null;
  const { operating_cash_flow: came, capital_expenditure: spent } = final.figures;
  return came!.value < spent!.value ? yearPhrase(final.periodEnd, lang) : null;
}

// --- vocabulary -------------------------------------------------------------

type Both = Record<Lang, string>;
const both = (en: string, el: string): Both => ({ en, el });
const wording = (map: Record<string, Both>, code: string, lang: Lang, other: string): string =>
  Object.hasOwn(map, code) ? map[code]![lang] : other;

/** `says` follows the company's name; `title` stands alone. */
const VERDICTS: Record<string, { title: Both; says: Both; meaning: Both }> = {
  bullish: {
    title: both('Looks promising', 'Πολλά υποσχόμενη'),
    says: both('looks promising', 'φαίνεται πολλά υποσχόμενη'),
    meaning: both(
      'The research found more going for this company than against it. Investors call this "bullish".',
      'Η έρευνα βρήκε περισσότερα υπέρ της εταιρείας παρά εναντίον της. Οι επενδυτές το λένε «bullish».',
    ),
  },
  bearish: {
    title: both('Looks weak', 'Φαίνεται αδύναμη'),
    says: both('looks weak', 'φαίνεται αδύναμη'),
    meaning: both(
      'The research found more going against this company than for it. Investors call this "bearish".',
      'Η έρευνα βρήκε περισσότερα εναντίον της εταιρείας παρά υπέρ της. Οι επενδυτές το λένε «bearish».',
    ),
  },
  neutral: {
    title: both('Could go either way', 'Μπορεί να πάει καλά ή άσχημα'),
    says: both('could go either way', 'μπορεί να πάει καλά ή άσχημα'),
    meaning: both(
      'The good and the bad roughly balance out. Investors call this "neutral".',
      'Τα καλά και τα κακά σχεδόν ισορροπούν. Οι επενδυτές το λένε «neutral».',
    ),
  },
  insufficient_evidence: {
    title: both('Not enough evidence', 'Δεν φτάνουν τα στοιχεία'),
    says: both('does not show enough to judge', 'δεν δίνει αρκετά στοιχεία για να κριθεί'),
    meaning: both(
      'The filings on record do not say enough to reach a view.',
      'Οι εκθέσεις που έχουμε δεν λένε αρκετά για να βγει συμπέρασμα.',
    ),
  },
};
export const verdictWords = (verdict: string, lang: Lang) => {
  const known = Object.hasOwn(VERDICTS, verdict) ? VERDICTS[verdict] : undefined;
  const raw = verdict.replace(/_/g, ' ');
  return known
    ? { title: known.title[lang], says: known.says[lang], meaning: known.meaning[lang] }
    : { title: raw, says: `${lang === 'el' ? 'έχει αξιολόγηση' : 'is rated'} ${raw}`, meaning: '' };
};

const STAGES: Record<string, Both> = {
  mining: both('Dig the ore out of the ground', 'Βγάζουν το μετάλλευμα από τη γη'),
  concentration: both('Crush it and throw away the plain rock', 'Το σπάνε και πετούν την άχρηστη πέτρα'),
  separation: both('Split the mix into single elements', 'Χωρίζουν το μείγμα σε ξεχωριστά στοιχεία'),
  refining: both('Clean each one to high purity', 'Καθαρίζουν το καθένα σε υψηλή καθαρότητα'),
  metal: both('Turn the powder into metal', 'Κάνουν τη σκόνη μέταλλο'),
  alloy: both('Blend it with iron and boron', 'Το λιώνουν μαζί με σίδηρο και βόριο'),
  magnet: both('Press it into strong magnets', 'Το πρεσάρουν σε ισχυρούς μαγνήτες'),
  motor: both('Build magnets into motors', 'Βάζουν τους μαγνήτες σε κινητήρες'),
  recycling: both('Recover magnets from old products', 'Παίρνουν μαγνήτες από παλιά προϊόντα'),
};
export const stageWords = (code: string, lang: Lang) => wording(STAGES, code, lang, '');

const OUTPUTS: Record<string, Both> = {
  dcf_enterprise_value: both('The whole business, before paying off its debt', 'Όλη η επιχείρηση, πριν ξοφλήσει το χρέος της'),
  dcf_equity_value: both('What is left for shareholders after its debt', 'Ό,τι μένει στους μετόχους μετά το χρέος'),
  dcf_value_per_share: both('The same, for one share', 'Το ίδιο, για μία μετοχή'),
};
export const outputWords = (code: string, name: string, lang: Lang) => wording(OUTPUTS, code, lang, name);

const SITE_STATUS: Record<string, Both> = {
  operating: both('running now', 'λειτουργεί τώρα'),
  planned: both('planned, not built', 'σχεδιάζεται, δεν έχει χτιστεί'),
  construction: both('construction', 'χτίζεται'),
  commissioning: both('commissioning', 'ξεκινάει δοκιμαστικά'),
  care_and_maintenance: both('care and maintenance', 'σε παύση, με συντήρηση'),
  closed: both('closed', 'έκλεισε'),
  unknown: both('status not stated', 'δεν αναφέρεται η κατάστασή της'),
};
export const siteStatusWords = (status: string | null, lang: Lang) =>
  wording(SITE_STATUS, status ?? 'unknown', lang, (status ?? '').replace(/_/g, ' '));

/** The order a newcomer would ask in. Modules not listed are shown elsewhere. */
const QUESTIONS: readonly [string, Both][] = [
  ['company_profile', both('What does the company do?', 'Τι κάνει η εταιρεία;')],
  ['business_model', both('How does it make money?', 'Πώς βγάζει χρήματα;')],
  ['commodity_exposure', both('Which materials does it depend on?', 'Από ποια υλικά εξαρτάται;')],
  ['industry_position', both('Where does it stand in its industry?', 'Ποια είναι η θέση της στον κλάδο;')],
  ['competitive_landscape', both('Who does it compete with?', 'Ποιους ανταγωνίζεται;')],
  ['project_pipeline', both('What is it building next?', 'Τι χτίζει στη συνέχεια;')],
  ['management', both('Who runs it?', 'Ποιοι τη διοικούν;')],
  ['financial_quality', both('How healthy are its finances?', 'Πόσο υγιή είναι τα οικονομικά της;')],
  ['capital_structure', both('Where does its money come from?', 'Από πού βρίσκει τα χρήματά της;')],
];
export const findingQuestions = (lang: Lang) => QUESTIONS.map(([code, question]) => [code, question[lang]] as const);

/** The other modules, which only the page of a run names. English reads their code. */
const MODULES_GREEK: Record<string, string> = {
  entity_resolution: 'Ποια ακριβώς είναι η εταιρεία;',
  supply_chain_position: 'Πού βρίσκεται στην αλυσίδα;',
  risks: 'Τι μπορεί να πάει στραβά;',
  catalysts: 'Τι μπορεί να αλλάξει τα πράγματα;',
  valuation_assumptions: 'Ποιες υποθέσεις χρειάζεται η αξία της;',
  assumption_policy: 'Ποιες υποθέσεις εγκρίνονται;',
  valuation_calc: 'Υπολογισμός της αξίας',
  scenario_model: 'Χαμηλότερο και υψηλότερο σενάριο',
  bear_case: 'Τα επιχειρήματα εναντίον της',
  contradiction_check: 'Έλεγχος για αντιφάσεις',
  numerical_check: 'Έλεγχος των αριθμών',
  source_check: 'Έλεγχος των πηγών',
  final_synthesis: 'Το τελικό συμπέρασμα',
};

/** The question a research module answers, or its code in words. */
export const moduleWords = (code: string, lang: Lang) =>
  findingQuestions(lang).find(([module]) => module === code)?.[1] ??
  (lang === 'el' && Object.hasOwn(MODULES_GREEK, code)
    ? MODULES_GREEK[code]!
    : `${code.charAt(0).toUpperCase()}${code.slice(1).replace(/_/g, ' ')}`);

/** How far to trust a statement. Groups the statuses of docs/domain. */
const TRUST = [
  { key: 'checked', label: both('Checked against its source', 'Ελέγχθηκε με την πηγή'), statuses: ['VERIFIED', 'CALCULATED'] },
  { key: 'filing', label: both('Based on a filing', 'Βασίζεται σε έκθεση'), statuses: ['DERIVED'] },
  { key: 'guess', label: both('Educated guess', 'Λογική εικασία'), statuses: ['INFERRED', 'HYPOTHESIS'] },
  { key: 'unknown', label: both('Not known', 'Άγνωστο'), statuses: ['UNKNOWN'] },
  {
    key: 'failed',
    label: both('Failed a check, do not rely on it', 'Δεν πέρασε έλεγχο, μη βασιστείς σε αυτό'),
    statuses: ['CONTRADICTED', 'UNSUPPORTED', 'STALE'],
  },
] as const;
export const trustGroups = (lang: Lang) => TRUST.map(({ key, label }) => ({ key, label: label[lang] }));
export const trustOf = (status: string, lang: Lang) => {
  const { key, label } = TRUST.find((group) => (group.statuses as readonly string[]).includes(status)) ?? TRUST[3];
  return { key, label: label[lang] };
};

const CHECKS: Record<string, Both> = {
  quote_containment: both('The quote is in the filing', 'Το απόσπασμα υπάρχει στην έκθεση'),
  number_vs_fact: both('The numbers match the source', 'Οι αριθμοί συμφωνούν με την πηγή'),
  unit_consistency: both('The units match', 'Οι μονάδες συμφωνούν'),
  date_consistency: both('The dates match', 'Οι ημερομηνίες συμφωνούν'),
  source_tier: both('The source is strong enough', 'Η πηγή είναι αρκετά αξιόπιστη'),
  contradiction: both('Nothing else in the research contradicts it', 'Τίποτα άλλο στην έρευνα δεν το διαψεύδει'),
  model_review: both('A second AI agrees with it', 'Ένα δεύτερο AI συμφωνεί'),
};
export const checkWords = (code: string, lang: Lang) => wording(CHECKS, code, lang, code.replace(/_/g, ' '));

const EXCHANGES: Record<string, Both> = {
  XNYS: both('New York Stock Exchange', 'Χρηματιστήριο της Νέας Υόρκης'),
  XNAS: both('Nasdaq', 'Nasdaq'),
  XASE: both('NYSE American', 'NYSE American'),
  XASX: both('Australian Securities Exchange', 'Χρηματιστήριο της Αυστραλίας'),
  XTSE: both('Toronto Stock Exchange', 'Χρηματιστήριο του Τορόντο'),
  XTSX: both('TSX Venture Exchange', 'TSX Venture Exchange'),
  XSHG: both('Shanghai Stock Exchange', 'Χρηματιστήριο της Σαγκάης'),
  XSHE: both('Shenzhen Stock Exchange', 'Χρηματιστήριο του Σεντζέν'),
  XLON: both('London Stock Exchange', 'Χρηματιστήριο του Λονδίνου'),
};
export const exchangeName = (mic: string, lang: Lang) => wording(EXCHANGES, mic, lang, mic);

const REGIONS = {
  en: new Intl.DisplayNames(['en'], { type: 'region' }),
  el: new Intl.DisplayNames(['el'], { type: 'region' }),
};
export const countryName = (code: string | null, lang: Lang) => (code ? (REGIONS[lang].of(code) ?? code) : null);

const GLOSSARY: readonly [Both, Both][] = [
  [
    both('Sales (revenue)', 'Πωλήσεις (έσοδα)'),
    both(
      'All the money customers paid for its products, before any costs.',
      'Όλα τα χρήματα που πλήρωσαν οι πελάτες για τα προϊόντα της, πριν από κάθε έξοδο.',
    ),
  ],
  [
    both('Profit or loss (net income)', 'Κέρδος ή ζημιά (καθαρό αποτέλεσμα)'),
    both(
      'What is left of sales after every cost. Below zero is a loss.',
      'Ό,τι μένει από τις πωλήσεις μετά από κάθε έξοδο. Κάτω από το μηδέν είναι ζημιά.',
    ),
  ],
  [
    both('Cash from the business (operating cash flow)', 'Μετρητά από τη δραστηριότητα (λειτουργικές ταμειακές ροές)'),
    both(
      'Cash that day-to-day business actually brought in or used up. Unlike profit, it leaves out costs that exist only on paper.',
      'Τα μετρητά που πραγματικά έφερε ή ξόδεψε η καθημερινή δραστηριότητα. Σε αντίθεση με το κέρδος, δεν μετράει έξοδα που υπάρχουν μόνο στα χαρτιά.',
    ),
  ],
  [
    both('Building work (capital expenditure)', 'Έργα (κεφαλαιουχικές δαπάνες)'),
    both(
      'Money spent on mines, plants and machines meant to last for years.',
      'Χρήματα για ορυχεία, εργοστάσια και μηχανήματα που θα κρατήσουν χρόνια.',
    ),
  ],
  [
    both('Short-term investments', 'Βραχυπρόθεσμες επενδύσεις'),
    both(
      'Spare money parked in things like government bonds, which it can turn back into cash quickly.',
      'Χρήματα που περισσεύουν και μπαίνουν, για παράδειγμα, σε κρατικά ομόλογα. Γίνονται γρήγορα ξανά μετρητά.',
    ),
  ],
  [both('Debt', 'Χρέος'), both('Money it borrowed and has to pay back.', 'Χρήματα που δανείστηκε και πρέπει να επιστρέψει.')],
  [
    both("Shareholders' part (equity)", 'Μερίδιο των μετόχων (ίδια κεφάλαια)'),
    both(
      'What would be left for the owners if everything it owns paid off everything it owes, at the values in its books.',
      'Ό,τι θα έμενε στους ιδιοκτήτες αν όσα έχει ξοφλούσαν όσα χρωστάει, με τις αξίες που γράφουν τα βιβλία της.',
    ),
  ],
  [
    both('Preferred shares', 'Προνομιούχες μετοχές'),
    both(
      'A special kind of share that gets paid before ordinary ones. Some companies list them apart from both debt and equity.',
      'Ειδικές μετοχές που πληρώνονται πριν από τις κοινές. Ορισμένες εταιρείες τις γράφουν χωριστά και από το χρέος και από τα ίδια κεφάλαια.',
    ),
  ],
  [
    both('Margin of safety', 'Περιθώριο ασφαλείας'),
    both(
      'How far the price sits below a careful estimate of what the business is worth. The investor Benjamin Graham treated it as the heart of investing, because every estimate can be wrong.',
      'Πόσο πιο κάτω βρίσκεται η τιμή από μια συγκρατημένη εκτίμηση της αξίας της επιχείρησης. Ο επενδυτής Benjamin Graham το θεωρούσε την καρδιά της επένδυσης, γιατί κάθε εκτίμηση μπορεί να πέσει έξω.',
    ),
  ],
  [
    both('Speculation', 'Κερδοσκοπία'),
    both(
      'Buying in the hope of future success, without enough proven earnings to work out a value today.',
      'Αγορά με την ελπίδα μελλοντικής επιτυχίας, χωρίς αρκετά αποδεδειγμένα κέρδη για να υπολογιστεί μια αξία σήμερα.',
    ),
  ],
  [
    both('Rare earths', 'Σπάνιες γαίες'),
    both(
      'A group of metals needed for the strong magnets in electric cars, wind turbines, phones and weapons.',
      'Μια ομάδα μετάλλων που χρειάζονται οι ισχυροί μαγνήτες σε ηλεκτρικά αυτοκίνητα, ανεμογεννήτριες, τηλέφωνα και όπλα.',
    ),
  ],
  [
    both('NdPr', 'NdPr'),
    both(
      'Neodymium and praseodymium, the two rare earths that matter most for magnets.',
      'Νεοδύμιο και πρασεοδύμιο, οι δύο σπάνιες γαίες που μετράνε περισσότερο για τους μαγνήτες.',
    ),
  ],
  [
    both('10-K, 10-Q and 20-F', '10-K, 10-Q και 20-F'),
    both(
      'Official reports to the US stock market regulator: yearly, quarterly, and yearly for foreign companies.',
      'Επίσημες εκθέσεις προς την εποπτική αρχή του αμερικανικού χρηματιστηρίου: ετήσιες, τριμηνιαίες, και ετήσιες για ξένες εταιρείες.',
    ),
  ],
];
export const glossary = (lang: Lang) => GLOSSARY.map(([word, meaning]) => [word[lang], meaning[lang]] as const);
