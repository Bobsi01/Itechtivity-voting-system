import { config as loadEnvFiles } from 'dotenv';

interface WriteTarget {
  projectId: string | undefined;
  liveProjectId: string;
  allowLive: boolean;
}

/** Throws unless the target is a separate project or the caller asked for the live one. */
export function assertWriteTarget({ projectId, liveProjectId, allowLive }: WriteTarget): void {

  const target = projectId?.trim();

  // An unset ID counts as live because the Appwrite clients fall back to the live project
  if (allowLive || (target && target !== liveProjectId)) {
    return;
  }

  throw new Error(
    `[REFUSED] This would change the live project "${liveProjectId}". ` +
    'Use local Appwrite, or add -- --live if you mean it.'
  );
}

/** Loads local settings first, as Next.js does; --live reads .env only. Shell variables always win. */
export function loadScriptEnv(allowLive: boolean): void {

  loadEnvFiles({ path: allowLive ? ['.env'] : ['.env.local', '.env'], quiet: true });
}
