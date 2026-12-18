// Redacts personal data from a Sentry event before it leaves the app.
const PATTERNS: [RegExp, string][] = [
  [/https?:\/\/[^\s"'\\]*(?:X-Amz-Signature|token=)[^\s"'\\]*/gi, "[signed-url]"],
  [/Bearer\s+[\w.~+/=-]+/g, "Bearer [token]"],
  [/(code\D{0,5})\d{6}/gi, "$1[code]"],
  [/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g, "[email]"],
];

export function scrubString(s: string): string {
  return PATTERNS.reduce((out, [re, to]) => out.replace(re, to), s);
}

export function scrubEvent<T extends { request?: { cookies?: unknown; headers?: unknown } }>(event: T): T {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.headers;
  }
  return JSON.parse(scrubString(JSON.stringify(event)));
}
