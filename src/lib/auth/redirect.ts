import { z } from 'zod';

export const AccountRoleSchema = z.enum(['ADMIN', 'PRODUCTION', 'REGISTRATION', 'EXHIBITOR']);
export type AccountRole = z.infer<typeof AccountRoleSchema>;

const ROLE_HOME: Record<AccountRole, string> = {
  ADMIN: '/admin',
  PRODUCTION: '/production',
  REGISTRATION: '/registration',
  EXHIBITOR: '/exhibitor',
};

// The presentation screen is a portal of its own that only the administrator may open.
const PORTALS: readonly (readonly [AccountRole, string])[] = [
  ['ADMIN', '/admin'],
  ['ADMIN', '/presentation'],
  ['PRODUCTION', '/production'],
  ['REGISTRATION', '/registration'],
  ['EXHIBITOR', '/exhibitor'],
];

interface RequestedPortal {
  owner: AccountRole;
  path: string;
}

function findRequestedPortal(requested: string | null): RequestedPortal | null {

  // Only permit mapped local portals; never follow an arbitrary login return URL.
  if (!requested?.startsWith('/') || requested.startsWith('//') || requested.includes('\\')) {
    return null;
  }

  const destination = new URL(requested, 'https://local.invalid');
  const { pathname } = destination;
  const portal = PORTALS.find(([, home]) => pathname === home || pathname.startsWith(`${home}/`));

  return portal ? { owner: portal[0], path: `${pathname}${destination.search}${destination.hash}` } : null;
}

export function getLoginDestination(role: AccountRole, requested: string | null): string {

  const portal = findRequestedPortal(requested);

  return portal && (role === 'ADMIN' || role === portal.owner) ? portal.path : ROLE_HOME[role];
}

/** True when a local portal was requested that this role may not open. */
export function isOtherRolePortal(role: AccountRole, requested: string | null): boolean {

  const portal = findRequestedPortal(requested);

  return portal !== null && role !== 'ADMIN' && role !== portal.owner;
}
