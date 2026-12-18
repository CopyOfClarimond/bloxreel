import type { Metadata } from "next";
import { Suspense } from "react";
import AuthCard, { AuthSkeleton } from "@/components/AuthCard";
import SimpleHeader from "@/components/SimpleHeader";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Log in · ${BRAND}`,
  description: `Sign in to manage your games and videos on ${BRAND}.`,
};

export default function LoginPage() {
  return (
    <>
      <SimpleHeader />
      <main
        id="main"
        tabIndex={-1}
        className="flex min-h-[calc(100svh-68px)] items-center justify-center px-6 py-10"
        style={{ background: "radial-gradient(40% 40% at 50% 40%, rgba(255,255,255,.06), transparent)" }}
      >
        <Suspense fallback={<AuthSkeleton />}>
          <AuthCard mode="login" />
        </Suspense>
      </main>
    </>
  );
}
