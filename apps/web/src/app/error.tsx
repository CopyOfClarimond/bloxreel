"use client";

import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useEffect } from "react";
import { ErrorState } from "@/components/dash/ui";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <main id="main" tabIndex={-1} className="mx-auto flex min-h-[60svh] max-w-lg flex-col justify-center gap-4 px-6 py-10">
      <ErrorState onRetry={retry} />
      <Link href="/" className="text-center text-sm text-muted underline">Back to home</Link>
    </main>
  );
}
