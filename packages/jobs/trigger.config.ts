import { defineConfig } from "@trigger.dev/sdk";
import { additionalFiles, ffmpeg } from "@trigger.dev/build/extensions/core";

export default defineConfig({
  // Placeholder: set TRIGGER_PROJECT_REF (proj_...) in the environment.
  project: process.env.TRIGGER_PROJECT_REF ?? "proj_placeholder",
  dirs: ["./src/trigger"],
  maxDuration: 900,
  build: {
    // ffmpeg (Debian build, has drawtext) + editor font/music/sfx for server trial renders.
    // verify: where "../../assets" lands in the image on the first deploy; set EDITOR_ASSETS_DIR if not found.
    extensions: [ffmpeg(), additionalFiles({ files: ["../../assets/fonts/**", "../../assets/music/**", "../../assets/sfx/**", "../../assets/emoji/**", "../../assets/bubble/**", "../../assets/talk/**"] })],
  },
  retries: {
    enabledInDev: false,
    default: { maxAttempts: 3, factor: 2, minTimeoutInMs: 1_000, maxTimeoutInMs: 60_000, randomize: true },
  },
});
