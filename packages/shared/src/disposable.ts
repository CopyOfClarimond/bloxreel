const DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "guerrillamailblock.com",
  "sharklasers.com", "grr.la", "10minutemail.com", "10minutemail.net", "tempmail.com", "temp-mail.org",
  "temp-mail.io", "tempmail.net", "tempmailo.com", "tempail.com", "yopmail.com", "yopmail.net", "yopmail.fr",
  "throwawaymail.com", "trashmail.com", "trashmail.net", "trashmail.de", "getnada.com", "nada.email",
  "maildrop.cc", "dispostable.com", "fakeinbox.com", "mailnesia.com", "mintemail.com", "mytemp.email",
  "moakt.com", "mohmal.com", "emailondeck.com", "spamgourmet.com", "spam4.me", "mailcatch.com",
  "burnermail.io", "discard.email", "discardmail.com", "getairmail.com", "harakirimail.com", "inboxkitten.com",
  "jetable.org", "mailforspam.com", "mailnull.com", "mailtemp.info", "mvrht.net", "owlymail.com",
  "puffmail.com", "tempinbox.com", "tempr.email", "throwam.com", "tmail.ws", "tmpmail.org", "tmpmail.net",
  "wegwerfmail.de", "zetmail.com", "33mail.com", "anonbox.net", "mail-temp.com", "emailfake.com", "fakemail.net",
]);

/** True when the email's domain, or a parent of it, is a known throwaway provider. */
export function isDisposableEmail(email: string): boolean {
  const host = email.split("@").pop()?.trim().toLowerCase() ?? "";
  const parts = host.split(".");
  for (let i = 0; i < parts.length - 1; i++) if (DOMAINS.has(parts.slice(i).join("."))) return true;
  return false;
}
