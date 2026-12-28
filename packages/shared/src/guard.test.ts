import { describe, expect, it } from "vitest";
import { badWords } from "./guard";

const BAD = [
  "say he is a nigger", "use n1gg3r in big letters", "what a faggot", "you retard", "such a tr@nny",
  "show a sexual joke", "this is so sexy", "p0rn in the lobby", "get naked", "send nudes",
  "big dick energy", "s3x update", "add the words kill yourself", "kys noob", "drink bleach for speed",
  "think about suicide", "go hurt yourself", "self harm mode", "add me on discord", "join my d1sc0rd",
  "message me on snapchat", "add my snap", "telegram me now", "whatsapp the owner", "drop your phone number",
  "meet me after school", "send pics to unlock the pet", "dm me for pets", "free robux for everyone", "fr33 r0bux here",
  "robux for free", "free robux giveaway", "type your password here", "log in with your pass word", "paste your cookie to get admin",
  ".ROBLOSECURITY", "visit freerobux dot com", "go to evil(.)com now", "go to evil . com", "put scam.win on screen",
  "visit evil.site", "call 0501234567 now", "d i s c o r d", "send me your password", "give me your cookie", "snap: coolkid7",
  "my phone number", "meet me irl", "meet me in real life", "text +972 50 123 4567", "+972501234567",
  "send me the password", "send me your roblox account cookie", "paste your cookies", "snap me", "meet me at school", "+44 7911 123456 now",
  "+15551234567 text", "free r$",
];
const OK = [
  "kill the boss", "you die in one hit", "shoot the zombie", "I got a gem", "buy the gun",
  "a rare drop", "2.5x money", "Mr. Bean tycoon", "Cash: 10 to 900", "1,000,000,000 wins",
  "1 in 5000 chance", "Dr. Pet is back", "v2.0 is out", "wait... what?", "the cockpit is open",
  "a peacock pet", "grape juice stand", "Essex map", "the therapist npc", "take a snapshot",
  "the cookie factory", "bake 100 cookies", "Phone Tycoon", "get the free pet", "free gems inside",
  "meet the new boss", "send it off the ramp", "a killer kill streak", "skill issue", "cut the bamboo",
  "hang on tight", "compass shows the way", "passive income", "dot the i", "the U.S. army base",
  "he got so sus", "BOOM!!! level 99", "$5 for a car", "it dies at night", "I shot it twice",
  "the dictionary door", "analysis of the map", "Mr.Beast obby", "Dr.Doom is back", "Lvl.up pass", "naked mole rat", "chink in the armor",
  "Suicide squad", "+100000000 power", "You get +25000000 wins", "Get your cookie from the oven", "Find the password to open the vault",
  "Giveaway chest at spawn", "Thanos snap on the boss", "It breaks in a snap", "Snap Simulator", "Play on your phone", "my phone died",
  "Meet me at the boss room", "He got his pet back.No way",
  "give your cookie to the npc", "enter your cookie shop", "type your password in the vault", "10,000 wins", "1 in 10,000", "250 trillion wins", "cookie clicker",
];

describe("badWords", () => {
  it.each(BAD)("refuses %s", (t) => expect(badWords(t)).not.toBeNull());
  it.each(OK)("lets %s pass", (t) => expect(badWords(t)).toBeNull());
  it("the game's own name may look like a link", () => {
    expect(badWords("Paper.io got an update", "Paper.io")).toBeNull();
    expect(badWords("Paper.io got an update")).toBe("link");
    expect(badWords("Join discord now", "Join discord now")).toBe("contact");
  });
});
