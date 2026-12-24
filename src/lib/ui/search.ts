/** True when `text` contains the typed query, ignoring case and the spaces typed or pasted around it. */
export function matchesSearch(text: string, query: string): boolean {

  return text.toLowerCase().includes(query.trim().toLowerCase());
}
