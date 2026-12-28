import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Licenses · ${BRAND}`,
  description: `Open-source software, fonts and music used in ${BRAND}.`,
};

export default function LicensesPage() {
  return (
    <LegalPage title="Licenses" updated="December 16, 2026">
      <p className="mt-8">{BRAND} is built with work that other people share. Thank you.</p>

      <h2>Software</h2>
      <p>
        The website and the desktop app use open-source packages. Their names, licenses and copyright notices are in the{" "}
        <a href="/third-party-notices.txt">third-party notices file</a>.
      </p>

      <h2>FFmpeg</h2>
      <p>
        The desktop app comes with FFmpeg, a separate program that cuts the video. FFmpeg is free software under the GNU General Public License,
        version 3 or later, and the build includes x264. The license is installed with the app as FFMPEG-LICENSE.txt. Source code:{" "}
        <a href="https://ffmpeg.org/download.html" target="_blank" rel="noopener noreferrer">FFmpeg</a>,{" "}
        <a href="https://github.com/BtbN/FFmpeg-Builds" target="_blank" rel="noopener noreferrer">Windows build</a> and{" "}
        <a href="https://code.videolan.org/videolan/x264" target="_blank" rel="noopener noreferrer">x264</a>.
      </p>

      <h2>Fonts</h2>
      <p>Nunito, Montserrat and Inter, all under the SIL Open Font License 1.1.</p>

      <h2>Music and sounds</h2>
      <p>
        The music is from <a href="https://opengameart.org" target="_blank" rel="noopener noreferrer">OpenGameArt.org</a>, from tracks their authors
        released as CC0, which means free for any use. We made the sound effects ourselves.
      </p>

      <h2>Icons and names</h2>
      <p>
        Icons are from Lucide (ISC) and Simple Icons (CC0). Platform logos are trademarks of their owners and only show where videos are
        posted. The Roblox-style character on the home page belongs to Roblox Corporation, which does not sponsor or endorse {BRAND}.
      </p>
    </LegalPage>
  );
}
