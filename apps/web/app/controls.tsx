'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useFormStatus } from 'react-dom';

/** A submit button that says it is working and cannot be pressed twice. */
export function SubmitButton({
  children,
  pending: wait,
  className,
}: {
  children: string;
  pending: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? wait : children}
    </button>
  );
}

/** Fetches the page's rows again while a run is going, in place: the scroll
 *  position, the focus and what is open all stay. */
export function KeepFresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
