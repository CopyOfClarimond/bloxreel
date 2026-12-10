export interface Call { url: string; init: RequestInit; }

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** fake fetch: handler returns a Response; every call is recorded. */
export function fakeFetch(handler: (url: string, init: RequestInit, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    return handler(u, init, calls.length - 1);
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

export const sleep = async () => {};
export const hdr = (c: Call, k: string) => (c.init.headers as Record<string, string>)[k];
export const bytes = (n: number) => new Uint8Array(n);
