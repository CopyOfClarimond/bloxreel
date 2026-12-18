import Link from "next/link";
import SimpleHeader from "@/components/SimpleHeader";

export default function NotFound() {
  return (
    <>
      <SimpleHeader />
      <main id="main" tabIndex={-1} className="flex min-h-[60svh] flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="font-display text-3xl font-black">This page doesn&apos;t exist</h1>
        <p className="text-muted">The link may be old or mistyped.</p>
        <Link href="/app" className="btn btn-quiet mt-3">Go to the dashboard</Link>
      </main>
    </>
  );
}
