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
  contact: /\b(discord|snapchat|telegram|whatsapp|(my|your) snap\b|snap\s*:\s*\S|(add|message|follow|dm) (me )?on snap\b|(phone|mobile|cell) number|phone me|snap me\b|meet (me|up) at school|meet me (irl|in real life|after school|offline)|dm me|text me|add me on|send (me )?(your |a |some )?(pics?|pictures|photos|selfies?))/,
  scam: new RegExp([
    /\bfree (robux\b|r\$)|\b(robux (for free|giveaways?)|roblosecurity)\b/,
    // Asked to be sent to the speaker.
    /\b(send|give|dm|paste|share|type|enter|drop|tell) (me|us) ((your|ur) (roblox )?(account )?(pass ?word|cookies?)|((the|my) )?(roblox )?(account )?pass ?word|(the )?roblox (account )?cookies?)\b/,
    /\b(send|paste|share|tell|drop)\b[^.!?]{0,20}\b(your|ur|my) (roblox )?(account )?(pass ?word|cookies?)\b/,
    /\b(give|type|enter|log ?in with)\b[^.!?]{0,20}\b(your|ur|my) (roblox (account )?|account )(pass ?word|cookies?)\b/,
    // These are game talk too: "give your cookie to the npc", "type your password in the vault", "enter your cookie shop".
    /\b(give|type|enter|log ?in with)\b[^.!?]{0,20}\b(your|ur|my) (pass ?word|cookies?)\b(?! (in|into|on|to|at) (the|a|this) (?!chat|comment|box|bot|form|site|web|page|link|dm|description|discord)[a-z]| (shop|store|factory|empire|tycoon|kingdom|clicker|world|farm)\b)/,
  ].map((r) => r.source).join("|")),
  // A dot with no space makes a link only before a real ending, so "Mr.Beast" and "Lvl.up" pass. A "+" number ending in 000 is a game stat, not a phone.
  link: new RegExp([
    /https?:|\bwww\./,
    /\b[a-z0-9-]{2,}\.(com|net|org|gg|io|co|xyz|ly|me|tv|app|ru|link|site|lol|win|info|biz|dev|shop|store|online|top|click|uk|de|fr|us)\b/,
    /[a-z0-9-]{2,}\s*[([{]\s*(\.|dot)\s*[)\]}]\s*[a-z]{2,}|\bdot\s+(com|net|org|gg|io|co|xyz|ly|me|tv|app|ru|link|site|lol|win)\b/,
    /[a-z0-9]{2,} \. (com|net|gg|xyz)\b|\b0\d{8,10}\b/,
    /\+(\d[ ().-]{0,2}){7,14}\d(?!\d)(?<!000)/,
  ].map((r) => r.source).join("|")),
};

/** Sayings that hold a listed word but mean something else. */
const HARMLESS = /\b(naked mole[ -]?rats?|chinks? in (the|an|your|his|her|its|my|their) armou?r|suicide squad)\b/g;
/** "d i s c o r d": four or more single letters in a row are read as one word. */
const SPACED = /(?<![a-z0-9@$])[a-z0-9@$](?: [a-z0-9@$](?![a-z0-9@$])){3,}/g;

/** What is wrong with a text, or null. allow = the game's own name, which may look like a link ("Paper.io"); every other rule counts for the name too. */
export function badWords(text: string, allow = ""): keyof typeof WORDS | null {
  const low = (s: string) => s.normalize("NFKC").toLowerCase();
  const t = low(text).replace(HARMLESS, " ");
  const links = allow ? low(text).split(low(allow)).join(" ") : t;
  const plain = unleet(t.replace(SPACED, (w) => w.replaceAll(" ", "")));
  return (Object.keys(WORDS) as (keyof typeof WORDS)[]).find((k) => (k === "link" ? WORDS.link.test(links) : WORDS[k].test(t) || WORDS[k].test(plain))) ?? null;
}
