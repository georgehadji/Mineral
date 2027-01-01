'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { sayIn, type Lang, type Say } from '../lib/lang';

const Language = createContext<Lang>('en');

/** Hands the language to the parts that run in the browser, which cannot read it on the server. */
export function LanguageProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <Language value={lang}>{children}</Language>;
}

export const useLang = (): Lang => useContext(Language);
export const useSay = (): Say => sayIn(useLang());
