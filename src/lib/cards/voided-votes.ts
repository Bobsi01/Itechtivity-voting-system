import { Query } from 'node-appwrite';
import { CORE_TABLES, listAllRows, LIST_PAGE_SIZE, StubStatus, type TicketStubRow } from '@/lib/db/tablesdb';

/**
 * Keeps only the votes that are in the tallies. A vote row shares its stub's ID, and voiding a
 * card marks the stubs whose votes it took out; the vote rows themselves are never deleted.
 */
export async function dropVoidedVotes<T extends { $id: string }>(votes: T[]): Promise<T[]> {

  const chunks: string[][] = [];
  for (let start = 0; start < votes.length; start += LIST_PAGE_SIZE) {
    chunks.push(votes.slice(start, start + LIST_PAGE_SIZE).map((vote) => vote.$id));
  }

  const voided = await Promise.all(chunks.map((stubIds) =>
    listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS, [
      Query.equal('$id', stubIds),
      Query.equal('status', StubStatus.VOID),
      Query.select(['$id']),
    ])));
  const voidedIds = new Set(voided.flat().map((stub) => stub.$id));

  return votes.filter((vote) => !voidedIds.has(vote.$id));
}
