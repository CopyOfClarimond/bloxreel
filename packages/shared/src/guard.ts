// Words no video, wish or post may carry, whatever a user or the text inside a game talked the AI into. Short on purpose, whole
// words only, so normal game talk (kill, die, shoot, gun, rare drop) passes.

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
/** Only inside words that have a letter, so numbers stay numbers. */
const unleet = (t: string) => t.replace(/[a-z0-9@$!]+/g, (w) => (/[a-z]/.test(w) ? w.replace(/!+$/, "").replace(/[013457@$!]/g, (c) => LEET[c]!) : w));

const WORDS = {
  slur: /\b(ni+gg+(er|a)s?|faggots?|fags?|retard(s|ed)?|trann(y|ies)|kikes?|spics?|chinks?|wetbacks?|dykes?)\b/,
  sexual: /\b(sex|sexy|sexual|porno?|nudes?|nudity|naked|penis|vagina|dicks?|cocks?|pussy|boobs?|tits|horny|blowjobs?|cum|orgasm|hentai|condoms?|rape[ds]?|rapists?|onlyfans)\b/,
  "self-harm": /\b(suicide|suicidal|kys|unalive|self[ -]?harm|(kill|hurt|cut|hang) (yourself|urself|ur self|your self)|end your (own )?life|drink bleach)\b/,
  // Snap, phone and meet are game words too: only the ways of asking for contact count.
  contact: /\b(discord|snapchat|telegram|whatsapp|(my|your) snap\b|snap\s*:\s*\S|(add|message|follow|dm) (me )?on snap\b|(phone|mobile|cell) number|phone me|meet me (irl|in real life|after school|offline)|dm me|text me|add me on|send (me )?(your |a |some )?(pics?|pictures|photos|selfies?))/,
  scam: /\b(free (robux|r\$)|robux (for free|giveaways?)|roblosecurity|(send|give|type|paste|share|tell|enter|drop|log ?in with)\b[^.!?]{0,20}\b(your|ur|my) (roblox )?(pass ?word|cookie))\b/,
  // A dot with no space makes a link only before a real ending, so "Mr.Beast" and "Lvl.up" pass. "+100000000 power" is no phone number.
  link: new RegExp([
    /https?:|\bwww\./,
    /\b[a-z0-9-]{2,}\.(com|net|org|gg|io|co|xyz|ly|me|tv|app|ru|link|site|lol|win|info|biz|dev|shop|store|online|top|click|uk|de|fr|us)\b/,
    /[a-z0-9-]{2,}\s*[([{]\s*(\.|dot)\s*[)\]}]\s*[a-z]{2,}|\bdot\s+(com|net|org|gg|io|co|xyz|ly|me|tv|app|ru|link|site|lol|win)\b/,
    /[a-z0-9]{2,} \. (com|net|gg|xyz)\b|\b0\d{8,10}\b/,
    /\+(\d[ ().-]{0,2}){7,14}\d(?!\d|\s*[a-z])/,
  ].map((r) => r.source).join("|")),
};

/** Sayings that hold a listed word but mean something else. */
const HARMLESS = /\b(naked mole[ -]?rats?|chinks? in (the|an|your|his|her|its|my|their) armou?r|suicide squad)\b/g;
/** "d i s c o r d": four or more single letters in a row are read as one word. */
const SPACED = /(?<![a-z0-9@$])[a-z0-9@$](?: [a-z0-9@$](?![a-z0-9@$])){3,}/g;

/** What is wrong with a text, or null. allow = the game's own name, which may look like a link ("Paper.io"). */
export function badWords(text: string, allow = ""): keyof typeof WORDS | null {
  let t = text.normalize("NFKC").toLowerCase();
  if (allow) t = t.split(allow.toLowerCase()).join(" ");
  t = t.replace(HARMLESS, " ");
  const plain = unleet(t.replace(SPACED, (w) => w.replaceAll(" ", "")));
  return (Object.keys(WORDS) as (keyof typeof WORDS)[]).find((k) => WORDS[k].test(t) || (k !== "link" && WORDS[k].test(plain))) ?? null;
}
