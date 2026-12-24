/** Stamps an export file name with Philippine time, the time the screens show. */
export function formatFileTimestamp(date: Date): string {

  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila', dateStyle: 'short', timeStyle: 'medium' })
    .format(date)
    .replace(' ', 'T')
    .replaceAll(':', '-');
}
