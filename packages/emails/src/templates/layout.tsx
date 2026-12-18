import type { ReactNode } from "react";
import { Body, Button, Container, Head, Heading, Html, Preview, Text } from "@react-email/components";

export const ACCENT = "#34d399";
const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** unsubscribeUrl: this user's own link; the jobs add it to every mail people can turn off. */
export type Base = { companyName?: string; companyAddress?: string; unsubscribeUrl?: string };

export function Layout(p: Base & { preview: string; why: string; children: ReactNode }) {
  // Unset = left out. A placeholder must never reach an inbox.
  const sender = [p.companyName || process.env.COMPANY_NAME || "BloxReel", p.companyAddress || process.env.COMPANY_ADDRESS].filter(Boolean).join(", ");
  return (
    <Html lang="en">
      <Head />
      <Preview>{p.preview}</Preview>
      <Body style={{ margin: 0, padding: "24px 12px", backgroundColor: "#f4f4f5", fontFamily: font, color: "#18181b" }}>
        <Container style={{ maxWidth: 560, margin: "0 auto", backgroundColor: "#ffffff", borderRadius: 8, padding: "32px 28px" }}>
          {p.children}
          <Text style={{ fontSize: 12, lineHeight: "18px", color: "#52525b", marginTop: 32, marginBottom: 0 }}>
            {p.why}
            <br />
            {sender}
            {p.unsubscribeUrl && (
              <>
                <br />
                <a href={p.unsubscribeUrl} style={{ color: "#52525b" }}>Unsubscribe from emails like this</a>
              </>
            )}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export const H = ({ children }: { children: ReactNode }) => (
  <Heading as="h1" style={{ fontSize: 22, fontWeight: 700, lineHeight: "28px", margin: "0 0 12px" }}>{children}</Heading>
);
export const P = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <Text style={{ fontSize: 15, lineHeight: "24px", margin: "0 0 16px", color: muted ? "#52525b" : "#18181b" }}>{children}</Text>
);
export const Btn = ({ href, children }: { href: string; children: ReactNode }) => (
  <Button
    href={href}
    style={{ backgroundColor: ACCENT, color: "#052e1b", fontWeight: 700, fontSize: 15, padding: "12px 24px", borderRadius: 6, textDecoration: "none", display: "inline-block" }}
  >
    {children}
  </Button>
);
