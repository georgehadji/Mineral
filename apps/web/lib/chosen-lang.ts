import { cache } from 'react';
import { cookies } from 'next/headers';
import { LANG_COOKIE, readLang, sayIn } from './lang';

/** The language the reader picked, on the server. */
export const chosenLang = cache(async () => readLang((await cookies()).get(LANG_COOKIE)?.value));
export const chosenSay = async () => sayIn(await chosenLang());

/** For text that exists only in English: on a Greek page a screen reader must be told. */
export const chosenOriginal = async () => ((await chosenLang()) === 'en' ? undefined : 'en');
