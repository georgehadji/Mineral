import { describe, expect, it } from 'vitest';
import { chunkText, htmlToText, sha256 } from './content.ts';

describe('sha256', () => {
  it('is stable and changes with the bytes', () => {
    expect(sha256('abc')).toBe(sha256('abc'));
    expect(sha256('abc')).not.toBe(sha256('abd'));
    expect(sha256('abc')).toHaveLength(64);
  });
});

describe('htmlToText', () => {
  it('drops script and style content instead of storing it as prose', () => {
    const text = htmlToText('<p>Revenue</p><script>var x = "hidden";</script><style>p{}</style>');
    expect(text).toBe('Revenue');
  });

  it('decodes named and numeric entities', () => {
    expect(htmlToText('<p>R&amp;D rose 5&#37; in Q1&#x2019;s quarter</p>')).toBe(
      "R&D rose 5% in Q1’s quarter",
    );
  });

  it('drops the page furniture SEC leaves at every page break', () => {
    // Once the tags are gone, the page number and the running link land in the
    // middle of whatever sentence spanned the break.
    const paged =
      '<p>the latest technical reports, the</p><p>6</p><p>Table of Contents</p>' +
      '<p>mine contains both light and heavy elements</p>';
    expect(htmlToText(paged)).toBe(
      'the latest technical reports, the\nmine contains both light and heavy elements',
    );
  });

  it("keeps the filing's own contents heading, which is real content", () => {
    expect(htmlToText('<p>TABLE OF CONTENTS</p><p>Item 1.</p>')).toBe('TABLE OF CONTENTS\nItem 1.');
  });

  it('keeps a lone number that is not sitting on a page break', () => {
    expect(htmlToText('<p>Revenue</p><p>2024</p><p>Total</p>')).toBe('Revenue\n2024\nTotal');
  });

  it('drops zero-width characters that would break a quote invisibly', () => {
    expect(htmlToText('<p>rare​earth</p>')).toBe('rareearth');
  });

  it('leaves out what a reader never sees', () => {
    const html =
      '<html><head><title>mp-20241231</title></head><body><div style="display:none"><ix:header>' +
      '<ix:hidden><div>0001801368</div></ix:hidden><ix:resources/></ix:header></div>' +
      '<p>Item 1.</p><p style="color:red; display: none">draft</p><p>Business</p></body></html>';
    expect(htmlToText(html)).toBe('Item 1.\nBusiness');
  });

  it('keeps a word or a figure whole across inline tags', () => {
    expect(
      htmlToText('<p><span>Re</span><span>venue</span> was $<ix:nonfraction>1,2</ix:nonfraction><b>34</b></p>'),
    ).toBe('Revenue was $1,234');
  });

  it('puts a table row on one line and its cells apart', () => {
    expect(
      htmlToText(
        '<table><tr><td><div>Revenue</div></td><td></td><td><p>$</p></td><td>1,234</td></tr>' +
          '<tr><td>Cost</td><td>5</td></tr></table><p>Note</p>',
      ),
    ).toBe('Revenue $ 1,234\nCost 5\nNote');
  });

  it('reads a bare less-than as text', () => {
    expect(htmlToText('<p>if a < 5 then loss of 10 million and b > 3 rest</p>')).toBe(
      'if a < 5 then loss of 10 million and b > 3 rest',
    );
  });

  it('decodes typographic and Windows-1252 entities', () => {
    expect(htmlToText('<p>MP&rsquo;s &#146;s 5&mdash;6 &sect; &reg;</p>')).toBe('MP’s ’s 5—6 § ®');
  });

  it('replaces code points that do not exist instead of failing', () => {
    expect(htmlToText('<p>x &#x110000; &#99999999; &#0; \u0000 y</p>')).toBe('x \ufffd \ufffd \ufffd \ufffd y');
  });

  it('breaks lines at tags, not where the source happens to wrap', () => {
    expect(htmlToText('<p>rare\nearth</p><pre>a\nb</pre>')).toBe('rare earth\na\nb');
    expect(htmlToText('plain\ntext filing')).toBe('plain\ntext filing');
  });

  it('turns block boundaries into line breaks and collapses the rest', () => {
    expect(htmlToText('<div>Item 1.</div><div>Business</div>')).toBe('Item 1.\nBusiness');
    expect(htmlToText('<p>a   b</p>')).toBe('a b');
  });
});

describe('chunkText', () => {
  const text = ['alpha', 'beta', 'gamma'].join('\n\n');

  it('packs paragraphs up to the target and keeps them whole', () => {
    expect(chunkText(text, { targetChars: 12 })).toEqual(['alpha\nbeta', 'gamma']);
  });

  it('is deterministic, which is what makes re-ingest a no-op', () => {
    expect(chunkText(text, { targetChars: 12 })).toEqual(chunkText(text, { targetChars: 12 }));
  });

  it('hard-splits a paragraph longer than the target', () => {
    expect(chunkText('abcdefg', { targetChars: 3 })).toEqual(['abc', 'def', 'g']);
  });

  it('never exceeds the target and loses no content', () => {
    const long = Array.from({ length: 50 }, (_, i) => `paragraph number ${i}`).join('\n');
    const chunks = chunkText(long, { targetChars: 40 });
    expect(Math.max(...chunks.map((c) => c.length))).toBeLessThanOrEqual(40);
    expect(chunks.join('\n')).toBe(long);
  });

  it('returns nothing for empty text', () => {
    expect(chunkText('   \n\n  ')).toEqual([]);
  });
});
