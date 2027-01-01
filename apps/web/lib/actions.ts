'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { CORE_RECIPE, DEFAULT_RUN_LIMITS } from '@mineral/research';
import {
  retryPipeline,
  RunRefusedError,
  runPipeline,
  type PipelineInput,
  type StageOutcome,
} from '@mineral/db';
import { auth } from './auth';
import { isUuid } from './format';
import { LANG_COOKIE, readLang } from './lang';
import { pool } from './pool';
import { currentViewer } from './session';

type Limited = Pick<PipelineInput, 'userId' | 'limits' | 'onStart'>;

/**
 * Starts a pipeline and returns as soon as its run row exists, so the caller
 * can show a status page; the rest continues in this process.
 *
 * ponytail: in-process background work. It survives `next start` because that
 * is one long-lived node process. A restart mid-run leaves a run whose lease
 * expires, which the run page offers to retry. Move it behind the `Step` seam
 * (Inngest, or any queue) when the app is deployed somewhere that recycles.
 */
async function begin(
  pipeline: (input: Limited) => Promise<{ stages: StageOutcome[] }>,
): Promise<{ runId: string } | { refusal: string }> {
  const viewer = await currentViewer();
  if (!viewer) redirect('/sign-in?next=run');

  try {
    const runId = await new Promise<string>((resolve, reject) => {
      pipeline({ userId: viewer.userId, limits: DEFAULT_RUN_LIMITS, onStart: resolve }).then(
        ({ stages }) => {
          for (const { stage, cause } of stages) if (cause) console.error(`${stage} failed`, cause);
        },
        (error: unknown) => {
          if (!(error instanceof RunRefusedError)) console.error('run pipeline failed', error);
          // Does nothing once the run row exists; before that it is the answer.
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
    return { runId };
  } catch (error) {
    if (error instanceof RunRefusedError) return { refusal: error.refusal };
    throw error;
  }
}

export async function startRun(formData: FormData): Promise<void> {
  const companyId = String(formData.get('companyId') ?? '');
  if (!isUuid(companyId)) throw new Error('startRun: no company');

  const started = await begin((input) =>
    runPipeline(pool, { ...input, companyId, recipe: CORE_RECIPE }),
  );
  redirect('refusal' in started ? `/company/${companyId}?refused=${started.refusal}#runs` : `/run/${started.runId}`);
}

export async function retryRun(formData: FormData): Promise<void> {
  const runId = String(formData.get('runId') ?? '');
  if (!isUuid(runId)) throw new Error('retryRun: no run');

  const started = await begin((input) => retryPipeline(pool, runId, input));
  redirect('refusal' in started ? `/run/${runId}?refused=${started.refusal}` : `/run/${started.runId}`);
}

export async function signOut(): Promise<void> {
  await auth.api.signOut({ headers: await headers() });
  redirect('/');
}

/** Setting the cookie makes Next draw the page again, in the new language and in place. */
export async function setLanguage(formData: FormData): Promise<void> {
  (await cookies()).set(LANG_COOKIE, readLang(String(formData.get('lang'))), {
    path: '/',
    sameSite: 'lax',
    maxAge: 31_536_000,
  });
}
