'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const PLACES: [string, string, RegExp][] = [
  // Claims, filings and runs are all reached through a company.
  ['/', 'Companies', /^\/($|company|claim|document|run)/],
  ['/supply-chain/ndpr_oxide', 'Supply chain', /^\/supply-chain/],
  ['/help', 'Help', /^\/help/],
];

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      {PLACES.map(([href, label, within]) => (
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
