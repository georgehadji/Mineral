'use client';

import Link from 'next/link';
import { useSay } from './language';

export default function ErrorPage({ retry }: { retry: () => void }) {
  const t = useSay();
  return (
    <div role="alert" className="alone">
      <h1>{t('This page could not be shown', 'Αυτή η σελίδα δεν μπόρεσε να εμφανιστεί')}</h1>
      <p>
        {t(
          'Something went wrong on our side, often because the database is not running. Nothing you did is lost.',
          'Κάτι πήγε στραβά από τη μεριά μας, συνήθως επειδή δεν τρέχει η βάση δεδομένων. Δεν χάθηκε τίποτα από όσα έκανες.',
        )}
      </p>
      <p className="actions">
        <button type="button" onClick={retry}>
          {t('Try again', 'Δοκίμασε ξανά')}
        </button>
      </p>
      <p>
        {t('Still stuck? Go back to ', 'Ακόμα τίποτα; Γύρνα σε ')}<Link href="/">{t('all companies', 'όλες τις εταιρείες')}</Link>.
      </p>
    </div>
  );
}
