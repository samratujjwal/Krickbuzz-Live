export const TEAM_MILESTONES = [50, 100, 150, 200, 250];

export function milestoneCrossed(beforeRuns, afterRuns) {
  const mark = TEAM_MILESTONES.find((value) => beforeRuns < value && afterRuns >= value);
  return mark === undefined ? null : mark;
}

export function hindiCommentaryFor(outcome, batter, bowler, state) {
  let line;
  if (outcome.wicket) {
    line = `${bowler} ने विकेट लिया। ${batter} आउट, बल्लेबाज़ी टीम का ${state.wickets}वाँ विकेट गिरा।`;
  } else if (outcome.extraType === "wide") {
    line = `${bowler} की गेंद लेग साइड से बाहर। वाइड, एक अतिरिक्त रन जुड़ा।`;
  } else if (outcome.extraType === "noball") {
    line = `${bowler} ने ओवरस्टेप किया। नो-बॉल${outcome.batRuns ? `, और ${batter} ने ${outcome.batRuns} रन और लिए` : ""}।`;
  } else if (outcome.batRuns === 6) {
    line = `${batter} ने ${bowler} को सीमा रेखा के पार भेजा। छक्का, छह रन।`;
  } else if (outcome.batRuns === 4) {
    line = `${batter} ने ${bowler} की गेंद को गैप में खेला। चौका, चार रन।`;
  } else if (outcome.batRuns === 0) {
    line = `${bowler} ने ${batter} को छकाया। डॉट बॉल, दबाव बढ़ रहा है।`;
  } else if (outcome.batRuns === 1) {
    line = `${batter} ने ${bowler} की गेंद पर एक रन लिया।`;
  } else {
    line = `${batter} ने ${bowler} की गेंद को गैप में खेलकर ${outcome.batRuns} रन पूरे किए।`;
  }
  const runs = (outcome.batRuns || 0) + (outcome.extraRuns || 0);
  const mark = milestoneCrossed(state.runs - runs, state.runs);
  if (mark !== null) line += ` टीम का स्कोर ${mark} के पार पहुँचा।`;
  return line;
}

function hindiScoreLine(teamCode, score) {
  return `${teamCode} की पारी ${score.overs} ओवर में ${score.runs}/${score.wickets} पर खत्म हुई।`;
}

export function buildTemplateHighlightsHi({ teamCode, score, topScorer, bestBowler, turningPointOver }) {
  const topScorerText = topScorer
    ? `${topScorer.name} ${teamCode} के लिए सबसे ज़्यादा रन बनाने वाले बल्लेबाज़ रहे: ${topScorer.runs} रन, ${topScorer.balls} गेंदें (${topScorer.fours} चौके, ${topScorer.sixes} छक्के)।`
    : hindiScoreLine(teamCode, score);
  const bestBowlerText = bestBowler
    ? `${bestBowler.name} गेंदबाज़ों में सबसे अच्छे रहे: ${bestBowler.overs} ओवर में ${bestBowler.wickets} विकेट, ${bestBowler.runsConceded} रन दिए।`
    : hindiScoreLine(teamCode, score);
  const turningPointText = turningPointOver
    ? `ओवर ${turningPointOver.over} ने पारी का रुख़ बदल दिया: ${turningPointOver.runs} रन और ${turningPointOver.wickets} विकेट${turningPointOver.bowler ? `, गेंदबाज़ी ${turningPointOver.bowler} की थी` : ""}।`
    : hindiScoreLine(teamCode, score);
  return [
    { kind: "top_scorer", text: topScorerText },
    { kind: "best_bowler", text: bestBowlerText },
    { kind: "turning_point", text: turningPointText }
  ];
}

export const HINDI_NUMBER_WORDS = {
  "शून्य": 0,
  "एक": 1,
  "दो": 2,
  "तीन": 3,
  "चार": 4,
  "पाँच": 5,
  "छह": 6,
  "सात": 7,
  "आठ": 8,
  "नौ": 9,
  "दस": 10,
  "ग्यारह": 11,
  "बारह": 12,
  "तेरह": 13,
  "चौदह": 14,
  "पंद्रह": 15,
  "सोलह": 16,
  "सत्रह": 17,
  "अठारह": 18,
  "उन्नीस": 19,
  "बीस": 20,
  "तीस": 30,
  "चालीस": 40,
  "पचास": 50,
  "साठ": 60,
  "सत्तर": 70,
  "अस्सी": 80,
  "नब्बे": 90,
  "सौ": 100,
  "हज़ार": 1000,
  "दर्जन": 12,
  "अर्धशतक": 50,
  "शतक": 100,
  "चौका": 4,
  "चौके": 4,
  "छक्का": 6,
  "छक्के": 6,
  "पहला": 1,
  "पहली": 1,
  "दूसरा": 2,
  "दूसरी": 2,
  "तीसरा": 3,
  "तीसरी": 3,
  "चौथा": 4,
  "चौथी": 4,
  "पाँचवाँ": 5,
  "पाँचवीं": 5,
  "छठा": 6,
  "छठी": 6,
  "सातवाँ": 7,
  "सातवीं": 7,
  "आठवाँ": 8,
  "आठवीं": 8,
  "नौवाँ": 9,
  "नौवीं": 9,
  "दसवाँ": 10,
  "दसवीं": 10
};

const BOUNDARY_UNIT_WORDS = new Set(["चौका", "चौके", "छक्का", "छक्के"]);

export const HINDI_VOCABULARY = new Set([
  "अच्छा", "अच्छी", "अच्छे", "अतिरिक्त", "अब", "अभी", "असर", "आसान",
  "आउट", "आया", "आयी", "आये", "और", "ऊपर", "कम", "काफ़ी",
  "काम", "किया", "किए", "कीं", "कुल", "के", "को", "कोशिश",
  "क्रिकेट", "खत्म", "खराब", "ख़ास", "ख़तरा", "खतरा", "ख़िलाफ़", "खिलाफ",
  "खिलाड़ी", "खिलाड़ियों", "खेल", "खेला", "खेली", "खेलकर", "खेलते", "गई",
  "गए", "गया", "गिरा", "गिरे", "गेंद", "गेंदें", "गेंदबाज़", "गेंदबाज़ी",
  "गेंदबाज़ों", "गैप", "चमक", "चला", "चली", "चले", "चाल", "छकाया",
  "छोर", "ज़बरदस्त", "ज़्यादा", "ज़ोर", "जुड़ा", "जुड़े", "झटका", "झलक",
  "टीम", "ठीक", "ठहरा", "ठहरी", "ठहरे", "डॉट", "तक", "तेज़",
  "था", "थी", "थे", "दबाव", "दबदबा", "दर्शक", "दिया", "दिए",
  "दी", "देखा", "देखी", "देखे", "धमाका", "धैर्य", "नहीं", "नतीजा",
  "नया", "नयी", "नये", "नज़र", "नाम", "नो", "पकड़", "पकड़ा",
  "पकड़ी", "पकड़े", "पड़ा", "पड़ी", "पड़े", "पर", "पहुँचा", "पहुँची",
  "पहुँचे", "पार", "पारी", "पिच", "पीछे", "पूरे", "पूरा", "पूरी",
  "प्रदर्शन", "फ़ायदा", "फायदा", "फ़ैसला", "फैसला", "फिर", "बचाया", "बचाई",
  "बचाए", "बढ़", "बढ़ा", "बढ़ी", "बढ़े", "बढ़त", "बड़ा", "बड़ी",
  "बड़े", "बन", "बनाए", "बनाया", "बनाने", "बनी", "बने", "बल्ला",
  "बल्लेबाज़", "बल्लेबाज़ी", "बल्लेबाज़ों", "बाहर", "बारी", "बिना", "बीच", "बेहतरीन",
  "बॉल", "भी", "मज़बूत", "मज़ा", "मज़ेदार", "मारा", "मारी", "मारकर",
  "माहौल", "मैच", "मैदान", "मोड़", "मौका", "यह", "रखा", "रखी",
  "रखे", "रहा", "रही", "रहे", "रफ़्तार", "रुख़", "रुका", "रुकी",
  "रुके", "रेखा", "रोका", "रोकी", "रोके", "रन", "लगाया", "लगाई",
  "लगाए", "लड़ाई", "लय", "लेकर", "लेग", "लेता", "लेती", "लेते",
  "लिए", "लिया", "ली", "वाँ", "वाले", "वाली", "वाला", "वापसी",
  "विकेट", "वाइड", "वह", "शानदार", "शुरू", "शॉट", "सबसे", "समय",
  "साइड", "साथ", "सीमा", "स्कोर", "सफल", "सफलता", "स्थिति", "हुआ",
  "हुई", "हुए", "है", "हैं", "हो", "होगा", "होगी", "होंगे",
  "ओवर", "ओवरस्टेप", "का", "की", "ने", "से", "में", "या",
  "लेकिन", "अगर", "जब", "तब", "यहाँ", "वहाँ", "कहाँ", "कैसे",
  "क्यों", "क्या", "कौन", "किस", "किसे", "किसका", "किसकी", "किसके",
  "अपना", "अपनी", "अपने", "उसका", "उसकी", "उसके", "उनका", "उनकी",
  "उनके", "मेरा", "मेरी", "मेरे", "हमारा", "हमारी", "हमारे", "तुम्हारा",
  "तुम्हारी", "तुम्हारे", "आपका", "आपकी", "आपके", "यही", "वही", "कोई",
  "कुछ", "सब", "हर", "किसी", "किसीको", "भेजा", "भेजी", "भेजे", "बदल",
  "बदला", "बदली", "बदले"
]);

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

export function normalizeHindiDigits(text) {
  return String(text).replace(/[०-९]/g, (digit) => String(DEVANAGARI_DIGITS.indexOf(digit)));
}

const TOKEN_PATTERN = /[0-9०-९]+(?:\.[0-9०-९]+)?|[\u0900-\u0963\u0970-\u097F]+|[A-Za-z]+|[.,।!?;:()\/\-–—'"‘’“”]/g;

export function hindiTokens(text) {
  return String(text).match(TOKEN_PATTERN) || [];
}

export function validateHindiLine(text, { factNumbers = [], factNames = [], factDecimals = null } = {}) {
  if (typeof text !== "string") return false;
  const line = text.trim();
  if (!line || line.includes("\n") || line.length > 280) return false;
  const tokens = hindiTokens(line);
  if (tokens.join("").replace(/\s/g, "") !== line.replace(/\s/g, "")) return false;
  const allowedNumbers = new Set([...factNumbers].map((value) => String(Number(value))));
  const allowedNames = new Set();
  for (const name of factNames) {
    for (const token of String(name).match(/[A-Za-z]+/g) || []) {
      allowedNames.add(token.toLowerCase());
    }
  }
  let devanagariWords = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (/^[0-9०-९]/.test(token)) {
      const normalized = normalizeHindiDigits(token);
      if (normalized.includes(".")) {
        if (factDecimals) {
          if (!factDecimals.has(normalized)) return false;
        } else {
          const [whole, fraction] = normalized.split(".");
          if (!allowedNumbers.has(String(Number(whole))) || !allowedNumbers.has(String(Number(fraction)))) return false;
        }
      } else if (!allowedNumbers.has(String(Number(normalized)))) {
        return false;
      }
      continue;
    }
    if (/^[A-Za-z]+$/.test(token)) {
      if (!allowedNames.has(token.toLowerCase())) return false;
      continue;
    }
    if (/^[\u0900-\u0963\u0970-\u097F]+$/.test(token)) {
      devanagariWords += 1;
      if (Object.prototype.hasOwnProperty.call(HINDI_NUMBER_WORDS, token)) {
        const previous = index > 0 ? tokens[index - 1] : "";
        if (BOUNDARY_UNIT_WORDS.has(token) && /^[0-9०-९]/.test(previous)) continue;
        if (!allowedNumbers.has(String(HINDI_NUMBER_WORDS[token]))) return false;
        continue;
      }
      if (!HINDI_VOCABULARY.has(token)) return false;
      continue;
    }
  }
  return devanagariWords > 0;
}
