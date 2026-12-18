import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { DELETED_LOGIN, isDeleted } from "@/lib/server/deleted";
import { NEXT_COOKIE, safeNext } from "@/lib/safeNext";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = safeNext(searchParams.get("next") ?? request.cookies.get(NEXT_COOKIE)?.value);
  const code = searchParams.get("code");
  const supabase = await createServerSupabase();
  if (!supabase) return NextResponse.redirect(new URL("/app", origin));
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const { data } = await supabase.auth.getUser();
      if (data.user && (await isDeleted(data.user.id))) {
        await supabase.auth.signOut();
        return NextResponse.redirect(new URL(DELETED_LOGIN, origin));
      }
      return NextResponse.redirect(new URL(next, origin));
    }
  }
  return NextResponse.redirect(new URL("/login?error=callback", origin));
}
