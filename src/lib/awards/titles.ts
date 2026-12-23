/** Two awards that look the same on a card or on stage count as duplicates. */
export function hasDuplicateTitles(titles: string[]): boolean {

  const normalized = titles.map((title) => title.trim().replace(/\s+/g, ' ').toLowerCase());

  return new Set(normalized).size !== normalized.length;
}
