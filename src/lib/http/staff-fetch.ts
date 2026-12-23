/**
 * `fetch` for staff pages with nothing typed that must survive: an ended session opens sign-in and
 * comes back here afterwards. The registration desk and booth scanner use plain `fetch` instead.
 */
export async function staffFetch(input: string, init?: RequestInit): Promise<Response> {

  const response = await fetch(input, init);

  if (response.status === 401) {
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/login?error=SESSION_ENDED&redirect=${encodeURIComponent(returnTo)}`);
  }

  return response;
}
