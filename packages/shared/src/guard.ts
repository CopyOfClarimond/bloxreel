// Words no video, wish or post may carry, whatever a user or the text inside a game talked the AI into. Short on purpose, whole
// words only, so normal game talk (kill, die, shoot, gun, rare drop) passes.

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
/** Only inside words that have a letter, so numbers stay numbers. */
const unleet = (t: string) => t.replace(/[a-z0-9@$!]+/g, (w) => (/[a-z]/.test(w) ? w.replace(/!+$/, "").replace(/[013457@$!]/g, (c) => LEET[c]!) : w));

const WORDS = {
  slur: /\b(ni+gg+(er|a)s?|faggots?|fags?|retard(s|ed)?|trann(y|ies)|kikes?|spics?|chinks?|wetbacks?|dykes?)\b/,
  sexual: /\b(sex|sexy|sexual|porno?|nudes?|nudity|naked|penis|vagina|dicks?|cocks?|pussy|boobs?|tits|horny|blowjobs?|cum|orgasm|hentai|condoms?|rape[ds]?|rapists?|onlyfans)\b/,
  "self-harm": /\b(suicide|suicidal|kys|unalive|self[ -]?harm|(kill|hurt|cut|hang) (yourself|urself|ur self|your self)|end your (own )?life|drink bleach)\b/,
  contact: /\b(discord|snap|snapchat|telegram|whatsapp|(phone|mobile) number|(my|your) phone|phone me|meet me|dm me|text me|add me on|send (me )?(your |a |some )?(pics?|pictures|photos|selfies?))\b/,
  scam: /\b(free (robux|r\$)|robux for free|giveaways?|pass ?word|roblosecurity|(your|my|this|paste|send|login|session) cookie)/,
  link: /https?:|\bwww\.|\b[a-z0-9-]{2,}\.[a-z]{2,}\b|[a-z0-9-]{2,}\s*[([{]\s*(\.|dot)\s*[)\]}]\s*[a-z]{2,}|\bdot\s+(com|net|org|gg|io|co|xyz|ly|me|tv|app|ru|link|site|lol|win)\b|[a-z0-9]{2,} \. (com|net|gg|xyz)\b|\+\d{8,}|\b0\d{8,10}\b/,
};

/** What is wrong with a text, or null. allow = the game's own name, which may look like a link ("Paper.io"). */
export function badWords(text: string, allow = ""): keyof typeof WORDS | null {
  let t = text.normalize("NFKC").toLowerCase();
  if (allow) t = t.split(allow.toLowerCase()).join(" ");
  const plain = unleet(t);
  return (Object.keys(WORDS) as (keyof typeof WORDS)[]).find((k) => WORDS[k].test(t) || (k !== "link" && WORDS[k].test(plain))) ?? null;
}
