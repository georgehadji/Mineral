'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Say } from '../lib/lang';
import { useSay } from './language';

const places = (t: Say): [string, string, RegExp][] => [
  // Claims, filings and runs are all reached through a company.
  ['/', t('Companies', 'Εταιρείες'), /^\/($|company|claim|document|run)/],
  ['/supply-chain/ndpr_oxide', t('Supply chain', 'Αλυσίδα'), /^\/supply-chain/],
  ['/help', t('Help', 'Βοήθεια'), /^\/help/],
];

export function Nav() {
  const path = usePathname();
  const t = useSay();
  return (
    <nav aria-label={t('Main', 'Κύριο μενού')}>
      {places(t).map(([href, label, within]) => (
        <Link
          key={href}
          href={href}
          aria-current={path === href ? 'page' : within.test(path) ? 'true' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
