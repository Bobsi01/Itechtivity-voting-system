/** The registrations route ignores a one-character search and returns the latest sales instead. */
export function isSearchTooShort(query: string): boolean {

  return query.trim().length === 1;
}
