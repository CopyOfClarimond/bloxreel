import { mkdirSync, writeFileSync } from "node:fs";
import { render } from "@react-email/components";
import { TEMPLATES, SAMPLE_PROPS, type TemplateName } from "../src/templates";
import { supabaseOtpTemplate } from "../src/templates/sign_in_code";

const dir = new URL("../.preview/", import.meta.url);
mkdirSync(dir, { recursive: true });
for (const name of Object.keys(TEMPLATES) as TemplateName[]) {
  const t = TEMPLATES[name] as { component: (p: unknown) => React.ReactElement };
  writeFileSync(new URL(`${name}.html`, dir), await render(t.component(SAMPLE_PROPS[name])));
}
writeFileSync(new URL("supabase_otp.html", dir), supabaseOtpTemplate.replaceAll("{{ .Token }}", "482916"));
console.log("wrote previews to", dir.pathname);
