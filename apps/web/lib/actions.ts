'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { CORE_RECIPE, DEFAULT_RUN_LIMITS } from '@mineral/research';
import { decide, runResearch, RunRefusedError, verifyRun } from '@mineral/db';
import { auth } from './auth';
import { pool } from './pool';
import { currentViewer } from './session';

/**
 * Start the pipeline for one company: research, then verification, then the
 * decision. Returns as soon as the run row exists so the caller can show a
 * status page; the rest continues in this process.
 *
 * ponytail: in-process background work. It survives `next start` because that
 * is one long-lived node process, and it does not survive a serverless deploy
 * or a restart mid-run -- move it behind the `Step` seam (Inngest, or any
 * queue) when the app is deployed somewhere that recycles.
 */
export async function startRun(formData: FormData): Promise<void> {
  const viewer = await currentViewer();
  if (!viewer) redirect('/sign-in?next=run');

  const companyId = String(formData.get('companyId') ?? '');
  if (!companyId) throw new Error('startRun: no company');

  const runId = await new Promise<string>((resolve, reject) => {
    const pipeline = runResearch(pool, {
      companyId,
      recipe: CORE_RECIPE,
      userId: viewer.userId,
      limits: DEFAULT_RUN_LIMITS,
      onStart: resolve,
    }).then(async (result) => {
      if (result.status !== 'completed') return;
      await verifyRun(pool, result.runId);
      await decide(pool, { runId: result.runId });
    });
    // Attached so a failure before the run row exists reaches the operator
    // rather than becoming an unhandled rejection.
    pipeline.then(
      () => {},
      (error: unknown) => {
        if (!(error instanceof RunRefusedError)) console.error('run pipeline failed', error);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  }).catch((error: unknown) => {
    if (error instanceof RunRefusedError) return { refusal: error.refusal };
    throw error;
  });

  if (typeof runId !== 'string') redirect(`/company/${companyId}?refused=${runId.refusal}#runs`);
  redirect(`/run/${runId}`);
}

export async function signOut(): Promise<void> {
  await auth.api.signOut({ headers: await headers() });
  redirect('/');
}
