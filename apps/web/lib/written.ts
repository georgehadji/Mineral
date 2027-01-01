import { translationsOf } from '@mineral/db';
import { chosenLang } from './chosen-lang';
import { pool } from './pool';

/** What goes on the element that shows a text: the text, and its language when that is not the page's. */
export type Written = (text: string) => { lang?: 'en'; children: string };

/** What the research wrote, in the reader's language where there is a translation. */
export async function written(texts: readonly (string | null | undefined)[]): Promise<Written> {
  if ((await chosenLang()) === 'en') return (text) => ({ children: text });
  const greek = await translationsOf(pool, texts.filter((text) => text != null));
  return (text) => {
    const found = greek.get(text);
    return found === undefined ? { lang: 'en', children: text } : { children: found };
  };
}
