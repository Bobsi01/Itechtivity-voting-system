/** Lets a list ignore a slow response that arrives after a newer request was made. */
export function createLatestOnly(): { begin(): number; isLatest(ticket: number): boolean } {

  let current = 0;

  return {
    begin: () => {

      current += 1;
      return current;
    },
    isLatest: (ticket) => ticket === current,
  };
}
