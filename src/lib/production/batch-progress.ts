/** True while the history lists a batch that has neither completed nor failed. */
export function hasBatchInProgress(files: ReadonlyArray<{ status?: string }>): boolean {

  return files.some((file) => file.status !== 'COMPLETED' && file.status !== 'FAILED');
}
