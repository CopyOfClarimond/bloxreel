import { Layout, H, P, type Base } from "./layout";

export type SignInCodeProps = Base & { code: string };

export function SignInCode({ code, ...b }: SignInCodeProps) {
  return (
    <Layout {...b} preview={`Your BloxReel code is ${code}`} why="You got this because someone asked to sign in to BloxReel with this address.">
      <H>Your sign-in code</H>
      <P>Type this code in BloxReel. It expires in 10 minutes.</P>
      <P>
        <span style={{ fontSize: 36, fontWeight: 700, letterSpacing: 8, fontVariantNumeric: "tabular-nums", fontFamily: "Menlo, Consolas, monospace" }}>{code}</span>
      </P>
      <P muted>Didn't ask for this? Ignore this email. Nobody can sign in without the code.</P>
    </Layout>
  );
}

/** Paste into Supabase dashboard > Auth > Email templates (Magic Link + Confirm signup). Fill in {{COMPANY_NAME}} and {{COMPANY_ADDRESS}} by hand first. */
export const supabaseOtpTemplate = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b">
<div style="display:none;max-height:0;overflow:hidden">Your BloxReel code is {{ .Token }}</div>
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px 28px">
<p style="font-size:22px;font-weight:700;line-height:28px;margin:0 0 12px">Your sign-in code</p>
<p style="font-size:15px;line-height:24px;margin:0 0 16px">Type this code in BloxReel. It expires in 10 minutes.</p>
<p style="font-size:36px;font-weight:700;letter-spacing:8px;font-variant-numeric:tabular-nums;font-family:Menlo,Consolas,monospace;margin:0 0 16px">{{ .Token }}</p>
<p style="font-size:15px;line-height:24px;margin:0 0 16px;color:#52525b">Didn't ask for this? Ignore this email. Nobody can sign in without the code.</p>
<p style="font-size:12px;line-height:18px;color:#52525b;margin:32px 0 0">You got this because someone asked to sign in to BloxReel with this address.<br>{{COMPANY_NAME}}, {{COMPANY_ADDRESS}}</p>
</div></body></html>`;
