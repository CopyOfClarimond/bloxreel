import type { Metadata } from "next";
import { Suspense } from "react";
import AuthCard, { AuthSkeleton } from "@/components/AuthCard";
import SimpleHeader from "@/components/SimpleHeader";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Sign up · ${BRAND}`,
  description: `Create your ${BRAND} account and get 3 videos of your game free.`,
};

export default function SignupPage() {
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
          <AuthCard mode="signup" />
        </Suspense>
      </main>
    </>
  );
}
