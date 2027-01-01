import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import data from './pictures.json' with { type: 'json' };
import { logoOf, picturesOf } from './pictures';

const stored = (file: string) => existsSync(fileURLToPath(new URL(`../public${file}`, import.meta.url)));

describe('pictures', () => {
  it('has every file it names, and a credit for every photograph', () => {
    for (const { file } of [...data.pictures, ...data.logos]) expect(stored(file), file).toBe(true);
    for (const picture of data.pictures) {
      expect(picture.alt && picture.author && picture.license, picture.file).toBeTruthy();
      expect(picture.licenseUrl).toMatch(/^https:/);
      expect(picture.source).toMatch(/^https:/);
    }
  });
  it('leaves out what it has no picture of', () => {
    expect(picturesOf(['mining', 'refining', 'magnet']).map(({ name }) => name)).toEqual(['mining', 'magnet']);
    expect(logoOf('MP Materials')).toBeUndefined();
  });
});
