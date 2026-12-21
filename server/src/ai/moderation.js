const LEET = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  "$": "s",
  "!": "i",
  "+": "t"
};

const BLOCKED_TERMS = [
  "fuck",
  "fucker",
  "fucking",
  "motherfucker",
  "shit",
  "bullshit",
  "bitch",
  "bastard",
  "asshole",
  "dickhead",
  "pussy",
  "cunt",
  "whore",
  "slut",
  "faggot",
  "nigger",
  "nigga",
  "retard",
  "chutiya",
  "chutiye",
  "madarchod",
  "maderchod",
  "bhenchod",
  "behnchod",
  "bhosdi",
  "bhosdike",
  "bhosdika",
  "gandu",
  "gaandu",
  "harami",
  "randi",
  "lauda",
  "lund",
  "choot",
  "gaand",
  "jhaant",
  "kutta",
  "kamine",
  "kamina"
];

const BLOCKED_PHRASES = [
  "kill yourself",
  "kys",
  "go die",
  "maa chod",
  "behan chod"
];

function collapseRepeats(word) {
  return word.replace(/(.)\1+/g, "$1");
}

export function normalizeText(text) {
  const lowered = String(text || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[013457@$!+]/g, (char) => LEET[char] || char)
    .replace(/([a-z])[._\-*~]+(?=[a-z])/g, "$1")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return lowered;
}

const blockedCollapsed = new Set(BLOCKED_TERMS.map((term) => collapseRepeats(term)));
const blockedPhrasesCollapsed = BLOCKED_PHRASES.map((phrase) =>
  phrase.split(" ").map(collapseRepeats).join(" ")
);

function spacedLetterRuns(tokens) {
  const runs = [];
  let current = "";
  for (const token of tokens) {
    if (token.length === 1) {
      current += token;
    } else {
      if (current.length >= 3) runs.push(current);
      current = "";
    }
  }
  if (current.length >= 3) runs.push(current);
  return runs;
}

export function moderate(text) {
  const normalized = normalizeText(text);
  if (!normalized) {
    return { allowed: false, reason: "Message is empty." };
  }
  const tokens = normalized.split(" ");
  const collapsedTokens = tokens.map(collapseRepeats);
  const collapsedText = collapsedTokens.join(" ");

  for (const phrase of blockedPhrasesCollapsed) {
    if (collapsedText === phrase || collapsedText.includes(` ${phrase} `) ||
        collapsedText.startsWith(`${phrase} `) || collapsedText.endsWith(` ${phrase}`)) {
      return { allowed: false, reason: "Abusive language is not allowed in fan chat." };
    }
  }

  for (const token of collapsedTokens) {
    if (blockedCollapsed.has(token)) {
      return { allowed: false, reason: "Abusive language is not allowed in fan chat." };
    }
  }

  for (const run of spacedLetterRuns(tokens)) {
    if (blockedCollapsed.has(collapseRepeats(run))) {
      return { allowed: false, reason: "Abusive language is not allowed in fan chat." };
    }
  }

  return { allowed: true, reason: null };
}
