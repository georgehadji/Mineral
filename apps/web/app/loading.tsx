'use client';

import { useSay } from './language';

/** The shape of a page while its rows are read. It waits a moment before it shows. */
export default function Loading() {
  const t = useSay();
  return (
    <div className="loading" aria-busy="true">
      <p role="status">{t('Loading…', 'Φόρτωση…')}</p>
      <div />
      <div />
      <div />
    </div>
  );
}
