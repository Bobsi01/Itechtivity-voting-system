/**
 * `fetch` for staff pages with nothing typed that must survive: an ended session opens sign-in and
 * comes back here afterwards. The registration desk and booth scanner use plain `fetch` instead.
 */
export async function staffFetch(input: string, init?: RequestInit): Promise<Response> {

  const response = await fetch(input, init);

  if (response.status === 401) {
    const signInUrl = new URL('/login', window.location.origin);
    signInUrl.searchParams.set('error', 'SESSION_ENDED');
    signInUrl.searchParams.set('redirect', `${window.location.pathname}${window.location.search}`);
    // A document navigation also drops data the ended session had loaded
    window.location.assign(signInUrl);
  }

  return response;
}
