"use client";

import { Download } from "lucide-react";
import { toast } from "sonner";
import { getPreviewUrlAction } from "@/lib/data/server";
import type { Video } from "@/lib/data/types";
import { isDemo } from "@/lib/env";
import { useBusy } from "./ui";

/** Saves the file the owner may watch: with the watermark for a free video, the finished one for a paid video. */
export default function DownloadButton({ video }: { video: Pick<Video, "id" | "hookText"> }) {
  const [busy, run] = useBusy();
  const save = () => run(async () => {
    if (isDemo) return void toast("Demo mode: there is no file to download.");
    const r = await getPreviewUrlAction(video.id, true).catch(() => null);
    // The link answers with "attachment", so the page stays where it is.
    if (r?.ok) location.assign(r.url);
    else toast.error("Couldn't download the video. Try again.");
  });
  return (
    <button type="button" className="btn btn-quiet" aria-label={`Download: ${video.hookText}`} disabled={busy} onClick={() => void save()}>
      <Download size={16} aria-hidden /> {busy ? "One moment…" : "Download"}
    </button>
  );
}
