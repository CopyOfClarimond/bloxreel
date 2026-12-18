import { BRAND } from "./site";

// Server components only: these vars are not NEXT_PUBLIC_. Unset = the pages leave the detail out, never a placeholder.
const env = (v: string | undefined) => v?.trim() || null;

export const company = {
  name: env(process.env.COMPANY_NAME),
  address: env(process.env.COMPANY_ADDRESS),
  email: env(process.env.SUPPORT_EMAIL),
};

/** "BloxReel", or "BloxReel, run by Acme Ltd, 1 Main St". */
export const whoWeAre = BRAND + (company.name ? `, run by ${company.name}${company.address ? `, ${company.address}` : ""}` : "");
