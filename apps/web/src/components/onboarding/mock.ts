export const DEMO_EMAIL = "you@studio.com";
export const DEMO_DEVICE_NAME = "Alex's PC";
// Placeholder: the signed installer is published here in the desktop step.
export const DOWNLOAD_URL = "/download/BloxReel-Setup.exe";

export type Device = { id: string; name: string; os: string; lastSeen: string };

export type Platform = "youtube" | "tiktok" | "instagram";
export type SocialStatus = "connected" | "reconnect" | "none";
export type Social = { platform: Platform; set: 1 | 2; id?: string; label: string; handle: string | null; status: SocialStatus; note?: string; uses: string[] };

const USES = ["Post videos you approve", "Read post stats (views, likes)", "Never your DMs or your followers list"];

export const MOCK_SOCIALS: Social[] = [
  { platform: "youtube", set: 1, label: "YouTube", handle: "@alexsgames", status: "connected", uses: USES },
  { platform: "tiktok", set: 1, label: "TikTok", handle: "@alex.plays", status: "reconnect", uses: USES },
  {
    platform: "instagram",
    set: 1,
    label: "Instagram",
    handle: null,
    status: "none",
    note: "Needs an Instagram Business or Creator account.",
    uses: USES,
  },
];
