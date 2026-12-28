// Real dependencies of the intro template job.
import type { Deps } from "./deps";
import { editorAssets } from "./deps.real";
import type { IntroDeps } from "./logic/intro";
import { joinIntro, makeTitle } from "./stitch";

export const introDeps = (d: Deps): IntroDeps => ({
  d,
  media: {
    joinIntro: ({ trackId, ...a }) => {
      const { sfxDir, musicPath } = editorAssets(trackId);
      return joinIntro({ ...a, sfxDir, musicPath });
    },
    makeTitle: (a) => makeTitle({ ...a, fontPath: editorAssets("").fontPath }),
  },
});
