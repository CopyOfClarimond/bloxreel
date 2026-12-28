import type { Metadata } from "next";
import { Suspense } from "react";
import AuthCard, { AuthSkeleton } from "@/components/AuthCard";
import SimpleHeader from "@/components/SimpleHeader";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Sign up · ${BRAND}`,
  description: `Create your ${BRAND} account and get 1 free video of your game, then 2 better versions of it.`,
};

export default function SignupPage() {
  return (
    <>
      <SimpleHeader />
      <main
        id="main"
        tabIndex={-1}
        className="flex min-h-[calc(100svh-68px)] items-center justify-center px-6 py-10"
      >
        <Suspense fallback={<AuthSkeleton />}>
          <AuthCard mode="signup" />
        </Suspense>
      </main>
    </>
  );
}
