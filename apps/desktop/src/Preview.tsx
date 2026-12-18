import { convertFileSrc } from "@tauri-apps/api/core";

/** Runs in the content-protected window (see open_preview in lib.rs). No download, no context menu. */
export function Preview({ path }: { path: string }) {
  return (
    <div className="preview" onContextMenu={(e) => e.preventDefault()}>
      <video src={path.startsWith("https://") ? path : convertFileSrc(path)} controls autoPlay loop controlsList="nodownload noremoteplayback" disablePictureInPicture />
    </div>
  );
}
