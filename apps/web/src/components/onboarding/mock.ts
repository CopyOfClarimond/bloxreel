export const DEMO_EMAIL = "you@studio.com";
export const DEMO_DEVICE_NAME = "Alex's PC";
// Placeholder: the signed installer is published here in the desktop step.
export const DOWNLOAD_URL = "/download/BloxReel-Setup.exe";

export type Device = { id: string; name: string; os: string; lastSeen: string };
export const MOCK_DEVICES: Device[] = [{ id: "d1", name: "Alex's PC", os: "Windows 11", lastSeen: "2 min ago" }];

export type Platform = "youtube" | "tiktok" | "instagram";
export type SocialStatus = "connected" | "reconnect" | "none";
export type Social = { platform: Platform; label: string; handle: string | null; status: SocialStatus; note?: string; uses: string[] };

const USES = ["Post videos you approve", "Read post stats (views, likes)", "Never your DMs or your followers list"];

export const MOCK_SOCIALS: Social[] = [
  { platform: "youtube", label: "YouTube", handle: "@alexsgames", status: "connected", uses: USES },
  { platform: "tiktok", label: "TikTok", handle: "@alex.plays", status: "reconnect", uses: USES },
  {
    platform: "instagram",
    label: "Instagram",
    handle: null,
    status: "none",
    note: "Needs an Instagram Business or Creator account.",
    uses: USES,
  },
];
