import { describe, expect, it } from 'vitest';
import { drawChain, inCountry, list } from './chain';

const at = (code: string, sequenceNo: number, ...supplies: string[]) => ({
  code,
  supplies,
  stage: { code: String(sequenceNo), name: '', sequenceNo } as never,
});
const CHAIN = [
  at('ore', 1, 'concentrate'),
  at('concentrate', 2, 'dy', 'ndpr'),
  at('dy', 3, 'magnet'),
  at('ndpr', 3, 'metal'),
  at('metal', 5, 'alloy'),
  at('alloy', 6, 'magnet'),
  at('magnet', 7, 'scrap'),
  at('scrap', 9, 'metal'),
];

describe('drawChain', () => {
  const drawn = drawChain(CHAIN);
  it('puts the longest run on the main line, ahead of a branch at the same stage', () => {
    expect(drawn.rows.map(({ code }) => code)).toEqual(['ore', 'concentrate', 'ndpr', 'dy', 'metal', 'alloy', 'magnet', 'scrap']);
    expect(drawn.main.has('dy')).toBe(false);
    expect([drawn.start, drawn.end]).toEqual([1, 8]);
  });
  it('joins a branch where it leaves and where it comes back', () =>
    expect(drawn.branches).toEqual([{ code: 'dy', from: 2, at: 4, to: 7 }]));
  it('draws a supply that goes back up as a loop', () =>
    expect(drawn.loops).toEqual([{ code: 'scrap', from: 8, to: 5 }]));
  it('keeps a material nothing connects to', () => {
    const alone = drawChain([at('ore', 1, 'concentrate'), at('concentrate', 2), { code: 'x', supplies: ['gone'], stage: null }]);
    expect(alone.branches).toEqual([{ code: 'x', from: 3, at: 3, to: 3 }]);
  });
});

it('writes lists and countries as words', () => {
  expect(list(['iron', 'boron'], 'en')).toBe('iron and boron');
  expect(inCountry('US', 'en')).toBe(' in the United States');
  expect(inCountry('AU', 'en')).toBe(' in Australia');
  expect(inCountry(null, 'en')).toBe('');
  expect(list(['σίδηρος', 'βόριο'], 'el')).toBe('σίδηρος και βόριο');
  expect(inCountry('AU', 'el')).toBe(', Αυστραλία');
});
