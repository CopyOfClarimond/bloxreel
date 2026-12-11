import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { features, publicEnv } from "@/lib/env";
import { DELETED_LOGIN, isDeleted } from "@/lib/server/deleted";

export async function proxy(request: NextRequest) {
  if (!features.supabase) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL!, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(list) {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getUser() validates the token with Supabase (getSession() would trust the cookie) and refreshes it.
  const { data } = await supabase.auth.getUser();
  const { pathname, search } = request.nextUrl;
  if (!data.user && /^\/(app|admin)(\/|$)/.test(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  // Deleted account: end the session (also catches the client-side code sign-in, which lands on /app).
  if (data.user && /^\/(app|admin)(\/|$)/.test(pathname) && (await isDeleted(data.user.id))) {
    await supabase.auth.signOut();
    const redirect = NextResponse.redirect(new URL(DELETED_LOGIN, request.url));
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|mp4|webm)$).*)"],
};
