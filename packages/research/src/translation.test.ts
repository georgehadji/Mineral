import { describe, expect, it } from 'vitest';
import { readGreek, readTranslation, renderTranslation, translationBatches } from './translation.ts';

describe('reading a Greek translation', () => {
  it('writes the figures the Greek way once they match', () => {
    expect(
      readGreek(
        'Revenue rose 12.5% to $1,234.5 million on December 31, 2025.',
        'Τα έσοδα αυξήθηκαν 12.5% σε $1,234.5 εκατομμύρια στις 31 Δεκεμβρίου 2025.',
      ),
    ).toEqual({ greek: 'Τα έσοδα αυξήθηκαν 12,5% σε $1.234,5 εκατομμύρια στις 31 Δεκεμβρίου 2025.' });
  });

  it('accepts figures the model already wrote the Greek way', () => {
    expect(readGreek('It made 1,234.5 tonnes.', 'Παρήγαγε 1.234,5 τόνους.')).toEqual({ greek: 'Παρήγαγε 1.234,5 τόνους.' });
  });

  it('allows a number word inside a name', () => {
    expect(readGreek('Phase One is done.', 'Η Phase One ολοκληρώθηκε.')).toEqual({ greek: 'Η Phase One ολοκληρώθηκε.' });
  });

  it('leaves the number of an exhibit as the filing prints it', () => {
    expect(readGreek('Exhibit 96.1 gives 2.5 years.', 'Το Exhibit 96.1 δίνει 2.5 έτη.')).toEqual({
      greek: 'Το Exhibit 96.1 δίνει 2,5 έτη.',
    });
  });

  it.each([
    ['a lost figure', 'It lost $45.2 million in 2025.', 'Έχασε $45.2 εκατομμύρια.', /missing: 2025/],
    ['a changed figure', 'It lost 45.2%.', 'Έχασε 42.5%.', /missing: 45\.2/],
    ['an added figure', 'It lost money.', 'Έχασε χρήματα το 2025.', /not in the English: 2025/],
    ['a wrong scale', 'It owes $3 billion.', 'Χρωστάει $3 εκατομμύρια.', /word for billion/],
    ['a scale too large', 'It owes $3 million.', 'Χρωστάει $3 δισεκατομμύρια.', /word for million/],
    ['a percentage read as millions', 'It owes 3 million, 4 percent.', 'Χρωστάει 3, 4 τοις εκατό.', /word for million/],
    ['a number word left in English', 'In the first nine months it lost money.', 'Τους πρώτους nine μήνες έχασε χρήματα.', /"nine" is still in English/],
    ['English', 'It lost money.', 'It lost money.', /not in Greek/],
  ])('refuses %s', (_name, source, greek, problem) => {
    expect(readGreek(source, greek)).toEqual({ problem: expect.stringMatching(problem) });
  });

  it('keeps the good ones of a batch and names the rest', () => {
    const asks = [{ text: 'It mines.' }, { text: 'It lost 3.' }, { text: 'It sells.' }];
    const { done, refused } = readTranslation(asks, {
      translations: [
        { text: '1', greek: 'Εξορύσσει.' },
        { text: '[text 2]', greek: 'Έχασε 4.' },
      ],
    });
    expect(done).toEqual([{ text: 'It mines.', greek: 'Εξορύσσει.' }]);
    expect(refused.map(({ text }) => text)).toEqual(['It lost 3.', 'It sells.']);
    expect(renderTranslation('X', refused)).toContain('[text 1] (your last translation was refused: these numbers are missing: 3)');
  });
});

it('keeps a batch small and gives a long text one of its own', () => {
  const long = 'x'.repeat(7_000);
  expect(translationBatches(['a', long, 'b', 'c'])).toEqual([['a'], [long], ['b', 'c']]);
  expect(translationBatches([])).toEqual([]);
});
