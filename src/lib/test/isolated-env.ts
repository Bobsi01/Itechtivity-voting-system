import { config as loadEnvFiles } from 'dotenv';
import appwriteManifest from '../../../appwrite.config.json';

// Import this first in any suite that writes to TablesDB. It loads .env.local before .env, as
// Next.js does, so local QA settings win; variables already set in the shell win over both.
loadEnvFiles({ path: ['.env.local', '.env'], quiet: true });

function assertIsolatedProject(): void {

  const projectId = process.env.APPWRITE_PROJECT_ID?.trim();

  // An unset ID counts as live because getTablesDB falls back to the live project
  if (projectId && projectId !== appwriteManifest.projectId) {
    return;
  }

  console.error(
    `[REFUSED] This suite writes and deletes rows, and APPWRITE_PROJECT_ID is ${projectId ? `the live project "${projectId}"` : 'not set'}. ` +
    'Point it at local Appwrite (.env.local) or an isolated copy, then run it again.'
  );
  process.exit(1);
}

assertIsolatedProject();
