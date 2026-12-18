"use client";

import "./globals.css";

// Only when the root layout itself fails, so it brings its own <html>.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong</title>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
          <h1 className="text-2xl font-extrabold">Something went wrong</h1>
          <button type="button" onClick={() => retry()} className="btn btn-quiet">Try again</button>
        </main>
      </body>
    </html>
  );
}
