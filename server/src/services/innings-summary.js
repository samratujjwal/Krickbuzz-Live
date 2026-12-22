import { Ball, InningsSummary, Match } from "../models.js";
import { oversText } from "../engine/scoring.js";
import { hasLlmKey, llmComplete, validateNumbers } from "../ai/gateway.js";
import { summaryView } from "../views.js";
import { buildTemplateHighlightsHi, validateHindiLine } from "../hindi.js";

export const TURNING_POINT_WICKET_RUNS = 10;

const failureLoggedFor = new Set();
const flushInFlight = new Map();

function sortedBalls(balls) {
  return [...(balls || [])].sort((a, b) => (a.seq || 0) - (b.seq || 0));
}

export function computeTopScorer(balls) {
  const byBatter = new Map();
  sortedBalls(balls).forEach((ball, index) => {
    let entry = byBatter.get(ball.batter);
    if (!entry) {
      entry = { name: ball.batter, runs: 0, balls: 0, fours: 0, sixes: 0, firstIndex: index };
      byBatter.set(ball.batter, entry);
    }
    entry.runs += ball.batRuns || 0;
    if (ball.extraType !== "wide") entry.balls += 1;
    if (ball.batRuns === 4) entry.fours += 1;
    if (ball.batRuns === 6) entry.sixes += 1;
  });
  const ranked = [...byBatter.values()].sort((a, b) =>
    b.runs - a.runs ||
    a.balls - b.balls ||
    a.firstIndex - b.firstIndex ||
    a.name.localeCompare(b.name)
  );
  if (!ranked.length) return null;
  const { name, runs, balls: faced, fours, sixes } = ranked[0];
  return { name, runs, balls: faced, fours, sixes };
}

export function computeBestBowler(balls) {
  const byBowler = new Map();
  sortedBalls(balls).forEach((ball, index) => {
    let entry = byBowler.get(ball.bowler);
    if (!entry) {
      entry = { name: ball.bowler, wickets: 0, runsConceded: 0, legalBalls: 0, firstIndex: index };
      byBowler.set(ball.bowler, entry);
    }
    if (ball.wicket) entry.wickets += 1;
    entry.runsConceded += ball.runs || 0;
    if (ball.legal) entry.legalBalls += 1;
  });
  const economy = (entry) => entry.runsConceded / Math.max(entry.legalBalls, 1);
  const ranked = [...byBowler.values()].sort((a, b) =>
    b.wickets - a.wickets ||
    economy(a) - economy(b) ||
    a.runsConceded - b.runsConceded ||
    a.firstIndex - b.firstIndex ||
    a.name.localeCompare(b.name)
  );
  if (!ranked.length) return null;
  const best = ranked[0];
  return {
    name: best.name,
    wickets: best.wickets,
    runsConceded: best.runsConceded,
    legalBalls: best.legalBalls,
    overs: oversText(best.legalBalls)
  };
}

export function computeTurningPointOver(balls) {
  const byOver = new Map();
  for (const ball of sortedBalls(balls)) {
    let entry = byOver.get(ball.over);
    if (!entry) {
      entry = { over: ball.over, runs: 0, wickets: 0, bowler: ball.bowler || null };
      byOver.set(ball.over, entry);
    }
    entry.runs += ball.runs || 0;
    if (ball.wicket) entry.wickets += 1;
  }
  const impact = (entry) => entry.runs + TURNING_POINT_WICKET_RUNS * entry.wickets;
  const ranked = [...byOver.values()].sort((a, b) =>
    impact(b) - impact(a) ||
    b.wickets - a.wickets ||
    b.runs - a.runs ||
    a.over - b.over
  );
  return ranked.length ? ranked[0] : null;
}

export function computeInningsSummaryFacts(balls) {
  return {
    topScorer: computeTopScorer(balls),
    bestBowler: computeBestBowler(balls),
    turningPointOver: computeTurningPointOver(balls)
  };
}

function scoreLine(teamCode, score) {
  return `${teamCode} finished on ${score.runs}/${score.wickets} in ${score.overs} overs.`;
}

export function buildTemplateHighlights({ teamCode, score, topScorer, bestBowler, turningPointOver }) {
  const topScorerText = topScorer
    ? `${topScorer.name} top-scored with ${topScorer.runs} off ${topScorer.balls} balls (${topScorer.fours} ${topScorer.fours === 1 ? "four" : "fours"}, ${topScorer.sixes} ${topScorer.sixes === 1 ? "six" : "sixes"}) for ${teamCode}.`
    : scoreLine(teamCode, score);
  const bestBowlerText = bestBowler
    ? `${bestBowler.name} was the pick of the bowlers with ${bestBowler.wickets} ${bestBowler.wickets === 1 ? "wicket" : "wickets"} for ${bestBowler.runsConceded} ${bestBowler.runsConceded === 1 ? "run" : "runs"} in ${bestBowler.overs} overs.`
    : scoreLine(teamCode, score);
  const turningPointText = turningPointOver
    ? `Over ${turningPointOver.over} swung the innings: ${turningPointOver.runs} ${turningPointOver.runs === 1 ? "run" : "runs"} and ${turningPointOver.wickets} ${turningPointOver.wickets === 1 ? "wicket" : "wickets"}${turningPointOver.bowler ? ` with ${turningPointOver.bowler} bowling` : ""}.`
    : scoreLine(teamCode, score);
  return [
    {
      kind: "top_scorer",
      text: topScorerText,
      facts: { teamCode, topScorer }
    },
    {
      kind: "best_bowler",
      text: bestBowlerText,
      facts: {
        teamCode,
        bestBowler: bestBowler
          ? {
              name: bestBowler.name,
              wickets: bestBowler.wickets,
              runsConceded: bestBowler.runsConceded,
              overs: bestBowler.overs
            }
          : null
      }
    },
    {
      kind: "turning_point",
      text: turningPointText,
      facts: {
        teamCode,
        turningPointOver: turningPointOver
          ? { ...turningPointOver, impact: turningPointOver.runs + TURNING_POINT_WICKET_RUNS * turningPointOver.wickets }
          : null
      }
    }
  ];
}

export function buildInningsSummaryPayload({ matchId, matchNumber, innings, teamCode, score, balls }) {
  const normalizedScore = {
    runs: score.runs,
    wickets: score.wickets,
    legalBalls: score.legalBalls,
    overs: score.overs || oversText(score.legalBalls)
  };
  const facts = computeInningsSummaryFacts(balls);
  return {
    matchId,
    matchNumber,
    innings,
    teamCode,
    score: normalizedScore,
    highlights: buildTemplateHighlights({ teamCode, score: normalizedScore, ...facts }),
    highlightsHi: buildTemplateHighlightsHi({ teamCode, score: normalizedScore, ...facts }),
    topScorer: facts.topScorer,
    bestBowler: facts.bestBowler,
    turningPointOver: facts.turningPointOver,
    source: "template"
  };
}

function collectFactNumbers(value, collected = []) {
  if (typeof value === "number" && Number.isFinite(value)) {
    collected.push(value);
  } else if (typeof value === "string") {
    const overs = value.match(/^(\d+)\.(\d)$/);
    if (overs) collected.push(Number(overs[1]), Number(overs[2]));
  } else if (Array.isArray(value)) {
    value.forEach((entry) => collectFactNumbers(entry, collected));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((entry) => collectFactNumbers(entry, collected));
  }
  return collected;
}

function collectFactDecimals(value, collected = new Set()) {
  if (typeof value === "string") {
    if (/^\d+\.\d$/.test(value)) collected.add(value);
  } else if (Array.isArray(value)) {
    value.forEach((entry) => collectFactDecimals(entry, collected));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((entry) => collectFactDecimals(entry, collected));
  }
  return collected;
}

const NUMBER_WORD_VALUES = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  dozen: 12
};

const ORDINAL_WORD_VALUES = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  thirtieth: 30,
  fortieth: 40,
  fiftieth: 50,
  sixtieth: 60,
  seventieth: 70,
  eightieth: 80,
  ninetieth: 90,
  hundredth: 100,
  thousandth: 1000
};

const SCALE_WORD_VALUES = {
  hundred: 100,
  thousand: 1000,
  million: 1000000,
  billion: 1000000000
};

const COMMON_WORDS = new Set([
  "a", "able", "about", "above", "abrupt", "absence", "absent", "absorb", "absorbing", "abundant",
  "accelerate", "accept", "access", "accident", "accompany", "accomplish", "accord", "according",
  "accordingly", "account", "accurate", "achievable", "achieve", "acknowledge", "across", "act",
  "action", "active", "actual", "adamant", "add", "addition", "additional", "address", "adjudge",
  "adjust", "admire", "admit", "advance", "advantage", "adventure", "advice", "advise", "affair",
  "affect", "afford", "afraid", "after", "afterward", "afterwards", "again", "against", "age",
  "aggressive", "ago", "agree", "ahead", "aid", "aim", "air", "alarm", "alert", "alike", "alive",
  "all", "allow", "allrounder", "almost", "alone", "along", "already", "also", "alter", "although",
  "always", "am", "amazing", "amid", "among", "amount", "an", "analyse", "analyze", "anchor", "and",
  "angle", "announce", "another", "answer", "anticipate", "any", "apart", "appeal", "appear",
  "appearance", "apply", "appoint", "appreciate", "approach", "appropriate", "approve",
  "approximately", "are", "area", "argue", "arise", "arm", "around", "arrange", "arrive", "as",
  "aside", "ask", "aspect", "assault", "assess", "assign", "assist", "associate", "assume", "assure",
  "astonishing", "at", "ate", "athletic", "atmosphere", "attach", "attack", "attainable", "attempt",
  "attend", "attention", "attitude", "attract", "audible", "audience", "automatic", "available",
  "average", "avoid", "await", "awake", "award", "aware", "away", "awful", "awkward", "back",
  "background", "backward", "backwards", "bad", "bail", "balance", "ball", "bar", "bare", "barely",
  "barrage", "barrier", "base", "basic", "basis", "bat", "batsman", "batsmen", "batswoman",
  "batswomen", "batter", "battle", "be", "beam", "bear", "beat", "beaten", "beautiful", "became",
  "because", "become", "been", "before", "beforehand", "began", "begin", "begun", "behavior",
  "behaviour", "behind", "being", "belief", "believable", "believe", "belong", "below", "belt",
  "bench", "beneath", "benefit", "beside", "besides", "best", "better", "between", "beyond", "big",
  "bit", "blame", "blast", "blend", "bless", "blew", "blind", "block", "blood", "blow", "blown",
  "board", "body", "bold", "bolt", "bond", "bonus", "book", "boost", "border", "bore", "born",
  "borrow", "boss", "both", "bother", "bottom", "bought", "bounce", "bouncer", "boundary", "bow",
  "bowl", "bowler", "box", "boy", "brain", "brave", "breach", "break", "breakthrough", "breath",
  "breathe", "breathtaking", "breeze", "bridge", "brief", "bright", "brilliant", "bring",
  "broke", "broken", "brother", "brought", "brush", "build", "built", "bulk", "bullet", "bunch",
  "burden", "burn", "burst", "bury", "bush", "business", "busy", "but", "buy", "by", "bye",
  "calculate", "call", "calm", "came", "camp", "campaign", "can", "cancel", "cap", "capable",
  "capital", "capitalise", "capitalize", "captain", "capture", "care", "career", "careful", "carrom",
  "carry", "carve", "case", "cast", "catch", "caught", "cause", "caution", "cautious", "cease", "cede",
  "celebrate", "center", "central", "centre", "century", "certain", "chain", "challenge", "champion",
  "championship", "chance", "change", "channel", "chaos", "character", "charge", "chasable", "chase",
  "cheap", "check", "cheer", "chest", "chief", "choice", "choose", "chose", "chosen", "circumstance",
  "civil", "claim", "class", "classic", "clean", "clear", "client", "climate", "climb", "clinch",
  "clinical", "clobber", "close", "club", "clue", "clung", "coach", "code", "cold", "collapse",
  "collect", "collection", "collide", "collision", "color", "colossal", "colour", "column", "combine",
  "come", "comeback", "comfort", "comfortable", "command", "comment", "commercial", "commit", "common",
  "community", "company", "comparable", "compare", "compete", "competition", "complain", "complete",
  "complex", "component", "compose", "compound", "comprehensive", "comprise", "compromise",
  "concentrate", "concept", "concern", "conclude", "condition", "conduct", "confidence", "confident",
  "confirm", "conflict", "confuse", "congratulate", "connect", "conscious", "consensus", "consent",
  "consequence", "consequently", "consider", "considerable", "consist", "consistent", "consolidate",
  "consolidation", "constant", "construct", "consult", "consume", "contact", "contain", "contemporary",
  "content", "contest", "context", "continue", "contract", "contrast", "contribute", "contribution",
  "control", "controversial", "convenience", "conventional", "conversation", "convert", "convince",
  "convincing", "cool", "cooperate", "cope", "copy", "core", "corner", "correct", "cost", "costly",
  "could", "count", "counter", "counterattack", "country", "couple", "courage", "course", "court",
  "cover", "crack", "craft", "crash", "crazy", "crease", "create", "credible", "credit", "crew",
  "cricket", "crisis", "criteria", "critic", "critical", "cross", "crowd", "crucial", "cruise",
  "crumble", "crush", "cry", "culture", "cup", "curious", "current", "curtail", "curtain", "curve",
  "custom", "cut", "cycle", "daily", "damage", "damp", "dance", "danger", "dangerous", "dare",
  "daring", "dark", "date", "day", "dead", "deal", "dear", "death", "debate", "debt", "decade",
  "decay", "decide", "decision", "deck", "declaration", "declare", "decline", "decrease", "defeat",
  "defence", "defend", "defendable", "defense", "defensible", "define", "definite", "definition",
  "degree", "delay", "delicate", "deliver", "delivery", "demand", "demolish", "demolition",
  "demonstrate", "dense", "deny", "depart", "depend", "dependable", "deposit", "depth", "derive",
  "describe", "deserve", "design", "desirable", "desire", "desperate", "despite", "destroy",
  "destruction", "detail", "detect", "deteriorate", "determine", "develop", "device", "devote", "dew",
  "dialogue", "diamond", "did", "die", "differ", "difference", "different", "difficult", "difficulty",
  "dig", "dimension", "dip", "direct", "direction", "director", "dirt", "dirty", "disappear",
  "disaster", "discipline", "discover", "discuss", "dismantle", "dismiss", "dismissal", "display",
  "distance", "distant", "distinct", "distinguish", "distribute", "disturb", "dive", "diverse",
  "divide", "do", "document", "does", "dog", "domain", "domestic", "dominant", "dominate",
  "domination", "donate", "done", "door", "doosra", "dot", "double", "doubt", "down", "downward",
  "draft", "drag", "drain", "drama", "dramatic", "draw", "drawn", "dream", "dress", "drew", "drift",
  "drill", "drink", "drive", "driven", "drop", "drove", "drum", "dry", "due", "dug", "dull", "dump",
  "durable", "during", "dust", "dustbowl", "duty", "dynamic", "each", "eager", "early", "earn",
  "earth", "ease", "east", "easy", "eat", "economic", "economy", "edge", "edition", "educate",
  "effective", "efficient", "effort", "either", "elbow", "elder", "elect", "elegant", "element",
  "eliminator", "elite", "else", "elsewhere", "embarrass", "emerge", "emergency", "emotion",
  "emphasis", "emphasise", "emphasize", "empire", "employ", "empty", "enable", "encounter",
  "encourage", "end", "enemy", "energise", "energize", "energy", "enforce", "engage",
  "enhance", "enjoy", "enormous", "enough", "ensure", "enter", "entertaining", "entire", "entrance",
  "entry", "environment", "episode", "equal", "equip", "era", "erupt", "escape", "especially",
  "essential", "establish", "estate", "estimate", "evade", "even", "evening", "event", "eventually",
  "ever", "every", "evidence", "exact", "exactly", "example", "exceed", "excel", "excellent", "except",
  "exceptional", "exchange", "excite", "exciting", "excuse", "execute", "exercise", "exhibit", "exist",
  "exit", "expand", "expect", "expense", "expensive", "experience", "experiment", "expert", "explain",
  "explode", "exploit", "explore", "explosion", "expose", "express", "extend", "extension",
  "extensive", "extent", "external", "extra", "extraordinary", "extreme", "eye", "face", "facility",
  "fact", "factor", "fade", "fail", "failure", "faint", "fair", "faithful", "fall", "fallen", "false",
  "familiar", "family", "famous", "fan", "fancy", "fantastic", "far", "fascinating", "fashion", "fast",
  "fat", "fate", "father", "fault", "favor", "favorable", "favorite", "favour", "favourable",
  "favourite", "fear", "fearless", "feasible", "feast", "feature", "fee", "feed", "feel", "fell",
  "fellow", "felt", "fence", "fend", "fetch", "few", "fewer", "field", "fielder", "fierce", "fight",
  "fightback", "figure", "file", "fill", "film", "final", "finally", "finance", "find", "fine",
  "finger", "finish", "fire", "firm", "first", "fit", "fix", "flag", "flame", "flash", "flat",
  "flavor", "flavour", "flawless", "flee", "fleet", "flesh", "flew", "flick", "flight", "fling",
  "flip", "float", "flood", "floodlight", "floor", "flow", "flown", "fluent", "fluid", "fly", "focus",
  "fold", "folk", "follow", "fond", "food", "fool", "foot", "footmark", "for", "force", "forecast",
  "foreign", "forest", "forge", "forget", "forgive", "forgot", "forgotten", "form", "formal", "former",
  "formidable", "formula", "fortune", "forward", "forwards", "fought", "found", "foundation",
  "fragile", "frame", "free", "freeze", "frequency", "frequent", "fresh", "friend", "friendly",
  "frighten", "from", "front", "froze", "frozen", "fruit", "frustrate", "fuel", "full", "fumble",
  "fun", "function", "fundamental", "funny", "furious", "further", "furthermore", "future", "gain",
  "game", "gap", "gas", "gate", "gather", "gave", "gear", "general", "generate",
  "generation", "generous", "genius", "genre", "gentle", "genuine", "gesture", "get", "gettable",
  "ghost", "giant", "gift", "gigantic", "girl", "give", "given", "glad", "glance", "glare", "glass",
  "glimpse", "global", "glorious", "glory", "glove", "glovework", "goal", "gobble", "golden", "golf",
  "gone", "good", "googly", "got", "govern", "government", "grab", "graceful", "grade", "gradual",
  "grain", "grand", "grasp", "grass", "grateful", "gratitude", "grave", "great", "grew", "grip",
  "gripping", "grit", "gritty", "ground", "group", "grow", "grown", "growth", "guarantee", "guard",
  "guess", "guest", "guide", "guilty", "gully", "guy", "habit", "had", "half", "hall", "hammer",
  "hand", "handle", "handsome", "handy", "happen", "harbor", "harbour", "hard", "harm", "harsh",
  "harvest", "has", "hat", "hate", "have", "having", "he", "head", "heal", "health", "healthy", "hear",
  "heard", "heart", "heat", "heave", "heavy", "heel", "height", "held", "helmet", "help", "helpful",
  "hence", "her", "here", "hero", "hers", "herself", "hesitate", "hid", "hidden", "hide", "high",
  "highlight", "highway", "him", "himself", "hint", "hip", "hire", "his", "history", "hit", "hold",
  "hole", "holiday", "hollow", "holy", "home", "honest", "honor", "honour", "hook", "hopeful",
  "hopeless", "horizon", "horrible", "horror", "horse", "host", "hostile", "hot", "hour", "house",
  "how", "however", "huge", "human", "humble", "humor", "humour", "hunger", "hungry", "hurry",
  "hurt", "hush", "i", "ice", "idea", "ideal", "identify", "identity", "ignite", "ignore", "ill",
  "illegal", "illustrate", "image", "imagine", "immediate", "immense", "impact", "implement",
  "implode", "imply", "import", "importance", "important", "impose", "impress", "impression",
  "impressive", "improve", "impulse", "in", "incentive", "incident", "include", "income", "increase",
  "incredible", "indeed", "independence", "independent", "indicate", "individual", "industry",
  "inevitable", "inflict", "influence", "influential", "inform", "ingredient", "inherent", "initial",
  "initially", "initiate", "injury", "inner", "innings", "innocent", "innovation", "innovative",
  "input", "inquiry", "inside", "insight", "insist", "inspire", "inspiring", "install", "instance",
  "instant", "instead", "instinct", "instrument", "instrumental", "integral", "intellectual",
  "intelligence", "intend", "intense", "intensity", "intention", "interact", "intercept", "interest",
  "internal", "international", "interpret", "interrupt", "interval", "intervene", "interview", "into",
  "introduce", "invent", "inventive", "invest", "investigate", "invite", "involve", "iron",
  "irresistible", "is", "island", "issue", "it", "item", "its", "itself", "jab", "jacket", "jail",
  "jealous", "jet", "job", "join", "joint", "joke", "journey", "joyful", "judge", "judgement",
  "judgment", "jump", "junior", "jury", "just", "justify", "keen", "keep", "keeper", "key", "kick",
  "kid", "kill", "kind", "kiss", "knee", "kneel", "knew", "knock", "knot", "know", "knowledge",
  "known", "knuckle", "knuckleball", "label", "labor", "labour", "lack", "ladder", "lady", "laid",
  "land", "landscape", "language", "lap", "large", "largely", "last", "lasting", "late",
  "latter", "laugh", "launch", "launchpad", "law", "lawn", "lay", "layer", "lazy", "lbw", "lead",
  "leading", "leaf", "league", "lean", "learn", "least", "leather", "leave", "led", "left", "leg",
  "legal", "legend", "legspinner", "leisure", "lemon", "lend", "length", "lens", "less", "lesson",
  "let", "level", "liability", "liberal", "liberty", "licence", "license", "lid", "lie", "life",
  "lift", "light", "like", "likely", "limit", "line", "link", "lip", "liquid", "list", "listen",
  "literal", "literature", "little", "live", "lively", "load", "loan", "local", "locate", "lock",
  "loft", "log", "lonely", "look", "loose", "lose", "loss", "lost", "lot", "loud", "love", "lovely",
  "low", "loyal", "luck", "luggage", "lump", "lunch", "luxury", "machine", "mad", "made", "magic",
  "magnificent", "maiden", "main", "mainly", "maintain", "major", "majority", "make", "male",
  "mammoth", "man", "manage", "manner", "many", "map", "margin", "market", "marriage", "marry", "mask",
  "mass", "massive", "masterclass", "masterful", "masterpiece", "match", "mate", "material", "matter",
  "maximum", "maybe", "me", "meal", "mean", "meanwhile", "measure", "mechanism", "medal", "media",
  "medical", "medium", "meet", "member", "memorable", "memory", "men", "mental", "mention", "menu",
  "mere", "merely", "merit", "mesmerise", "mesmerize", "mess", "message", "met", "metal", "method",
  "mid", "middle", "midwicket", "might", "mild", "mile", "milk", "mind", "mine", "minefield",
  "minimum", "minor", "minute", "miracle", "mirror", "miscue", "misfield", "mishit", "miss", "missile",
  "mission", "mistake", "mistime", "mix", "mixture", "mode", "model", "modest", "moment", "momentum",
  "money", "monitor", "monster", "month", "mood", "moral", "more", "moreover", "morning",
  "most", "mostly", "mother", "motion", "motivation", "motor", "mount", "mountain", "mouth", "move",
  "movie", "much", "multiple", "muscle", "music", "must", "mutual", "muzzle", "my", "myself",
  "mystery", "myth", "nail", "naked", "name", "narrow", "nasty", "nation", "national", "native",
  "natural", "naturally", "nature", "near", "nearby", "nearly", "neat", "necessarily", "necessary",
  "neck", "need", "negative", "neglect", "negotiate", "neighbor", "neighbour", "neither", "nerve",
  "nervous", "net", "network", "neutral", "never", "nevertheless", "new", "news", "next", "nice",
  "night", "nip", "no", "noball", "noble", "nobody", "nod", "noise", "none", "nonetheless", "nor",
  "normal", "normally", "north", "nose", "notable", "notch", "note", "nothing", "notice", "noticeable",
  "notion", "notorious", "novel", "now", "number", "numerous", "obey", "object", "objective",
  "obligation", "obscure", "observe", "obstruct", "obtain", "obvious", "obviously", "occasion",
  "occupy", "occur", "odd", "odds", "of", "off", "offence", "offense", "offer", "official",
  "offspinner", "often", "oil", "okay", "old", "on", "once", "ongoing", "only", "onto", "onwards",
  "open", "opener", "opening", "operate", "opinion", "opponent", "opportunity", "oppose", "opposite",
  "opt", "option", "or", "order", "ordinary", "organise", "organize", "origin", "original", "other",
  "otherwise", "ought", "our", "ours", "ourselves", "out", "outcome", "outdoor", "outer", "outfit",
  "outfox", "outline", "output", "outside", "outstanding", "outwit", "over", "overall", "overcome",
  "overlook", "overthrow", "overturn", "owe", "own", "owner", "pace", "paceman", "pacemen", "pack",
  "package", "pad", "paid", "pain", "paint", "pair", "pale", "palm", "panel", "panic", "paper",
  "par", "parade", "parent", "parry", "part", "participant", "participate", "particular",
  "particularly", "partner", "partnership", "party", "pass", "passage", "passion", "past", "patch",
  "path", "patience", "patient", "pattern", "pause", "pay", "peace", "peak", "peg", "penalty",
  "penultimate", "people", "pepper", "per", "perceive", "percentage", "perceptible", "perception",
  "perfect", "perform", "performance", "perhaps", "period", "permanent", "permission", "permit",
  "persist", "person", "personal", "personality", "perspective", "persuade", "phase", "phenomenon",
  "phone", "photo", "phrase", "physical", "pick", "picture", "piece", "pierce", "pile", "pilot", "pin",
  "pioneer", "pipe", "pitch", "pity", "place", "plain", "plan", "plane", "planet", "plant", "plastic",
  "plate", "platform", "plausible", "play", "playoff", "please", "pleasure", "plenty", "plot", "pluck",
  "plus", "pocket", "point", "poison", "policy", "polish", "polite", "political", "poll", "pool",
  "poor", "popular", "population", "port", "portion", "pose", "position", "positive", "possess",
  "possibility", "possible", "possibly", "post", "pot", "potential", "pouch", "pound", "pour",
  "poverty", "powder", "power", "powerful", "powerplay", "practical", "practice", "practise", "praise",
  "pray", "precisely", "predict", "predictable", "prefer", "preferable", "preference", "premise",
  "premium", "prepare", "presence", "present", "press", "pressure", "pressurise", "pressurize",
  "pretend", "pretty", "prevent", "previous", "previously", "pride", "primarily", "primary",
  "prime", "principal", "principle", "print", "prior", "priority", "privacy", "private", "prize",
  "probable", "probably", "problem", "procedure", "proceed", "process", "produce", "product",
  "profession", "profile", "profit", "program", "programme", "progress", "project", "prominent",
  "promise", "promote", "prompt", "pronounced", "proof", "proper", "properly", "property", "proposal",
  "propose", "prospect", "protect", "proud", "prove", "provide", "public", "publish", "pull", "punch",
  "punish", "purchase", "pure", "purity", "purpose", "pursue", "push", "put", "puzzle", "qualifier",
  "qualify", "quality", "quantity", "quarter", "quell", "question", "quick", "quiet", "quit", "quite",
  "quote", "race", "radical", "rage", "raise", "rally", "ramp", "ran", "range", "rank",
  "rapid", "rare", "rate", "rather", "ratio", "raw", "reach", "reachable", "react", "reaction", "read",
  "ready", "real", "realise", "reality", "realize", "realm", "rear", "reason", "reasonable", "recall",
  "receive", "recent", "recently", "reclaim", "recognise", "recognition", "recognize", "recommend",
  "record", "recover", "reduce", "refer", "reflect", "reform", "refuse", "regain", "regard", "region",
  "register", "regret", "regular", "regularly", "regulate", "reinforce", "reject", "relate",
  "relation", "relationship", "relative", "relax", "relay", "release", "relevant", "reliable",
  "relief", "relinquish", "rely", "remain", "remark", "remarkable", "remember", "remind", "remote",
  "remove", "render", "rent", "repair", "repeat", "repeatedly", "replace", "reply", "report",
  "represent", "reputation", "request", "require", "rescue", "research", "resemble", "reservation",
  "resident", "resist", "resistance", "resolution", "resolve", "resort", "resource", "respect",
  "respectable", "respond", "response", "responsibility", "responsible", "rest", "restore", "restrict",
  "result", "resurgence", "resurrect", "retain", "retire", "retrieve", "return", "reveal", "revenue",
  "review", "revive", "revolution", "reward", "rhythm", "rib", "rich", "ricochet", "ride", "rifle",
  "right", "rigid", "ring", "riot", "rip", "rise", "risen", "risk", "rival", "road", "roar",
  "rob", "robust", "rocket", "rode", "role", "roll", "romance", "roof", "rookie", "room", "rope",
  "rough", "round", "rounder", "route", "routine", "row", "royal", "rub", "rude", "ruin", "rule",
  "run", "rural", "rush", "ruthless", "sack", "sad", "safe", "safety", "said", "sail", "sale", "salt",
  "same", "sample", "sanction", "sand", "sank", "sat", "satisfaction", "satisfy", "save", "saw", "say",
  "scale", "scan", "scandal", "scarce", "scared", "scenario", "scene", "schedule", "scheme", "school",
  "science", "scoop", "scope", "score", "scoreboard", "scorer", "scramble", "scrape", "scratch",
  "scream", "screen", "script", "sea", "seal", "search", "season", "seat", "secret", "section",
  "sector", "secure", "see", "seed", "seek", "seem", "seen", "segment", "seize", "select", "selection",
  "self", "sell", "semi", "semifinal", "send", "senior", "sensational", "sense", "sensible",
  "sensitive", "sent", "sentence", "separate", "sequence", "series", "serious", "seriously", "serve",
  "service", "session", "set", "settle", "several", "severe", "shade", "shadow", "shake", "shaken",
  "shall", "shame", "shape", "share", "sharp", "she", "sheet", "shelf", "shell", "shelter", "shift",
  "shine", "ship", "shirt", "shock", "shoe", "shook", "shoot", "shop", "shore", "shot", "should",
  "shoulder", "shout", "show", "shower", "shown", "shut", "shy", "sick", "side", "sigh", "sight",
  "sightscreen", "sign", "signal", "significance", "significant", "signify", "silence", "silent",
  "silk", "silly", "similar", "simple", "simply", "since", "sing", "single", "sink", "sister", "sit",
  "site", "situation", "size", "skill", "skin", "sky", "slam", "slap", "slash", "sleep", "slice",
  "slid", "slide", "slight", "slip", "slog", "slope", "slow", "small", "smart", "smash", "smell",
  "smile", "smoke", "smooth", "smother", "snaffle", "snap", "snatch", "so", "social", "society",
  "soft", "soil", "solar", "sold", "solid", "solution", "solve", "some", "somehow", "someone",
  "something", "sometimes", "somewhat", "somewhere", "son", "song", "soon", "sophisticated", "sorry",
  "sort", "soul", "sound", "source", "south", "space", "spare", "spark", "speak", "spearhead",
  "special", "species", "specific", "specifically", "spectacular", "speech", "speed", "spell", "spend",
  "spent", "sphere", "spill", "spin", "spinner", "spirit", "spite", "splendid", "split", "spoke",
  "spoken", "sponsor", "sport", "sporting", "spot", "spotlight", "spray", "spread", "squander",
  "square", "squeeze", "stabilise", "stability", "stabilize", "stable", "stadium", "staff", "stage",
  "stair", "stake", "stand", "standard", "star", "stare", "start", "state", "statement", "station",
  "status", "stay", "steady", "steal", "steam", "steel", "steep", "steer", "stem", "step", "stick",
  "sticky", "stifle", "still", "stir", "stock", "stole", "stolen", "stomach", "stood", "stop",
  "storage", "store", "story", "straight", "strange", "stranger", "strategic", "strategy", "stream",
  "street", "strength", "strengthen", "stress", "stretch", "strict", "strike", "string", "strip",
  "stroke", "strong", "struck", "structure", "struggle", "stuck", "student", "studio", "study",
  "stuff", "stump", "stunning", "stupid", "style", "subject", "submit", "subsequent", "subsequently",
  "substance", "substantial", "substitute", "succeed", "success", "successful", "such", "sudden",
  "suffer", "sufficient", "suffocate", "suggest", "suggestion", "suit", "suitable", "summary",
  "summit", "sung", "super", "superb", "supply", "support", "suppose", "supreme", "sure", "surely",
  "surface", "surge", "surprise", "surprising", "surrender", "surround", "survey", "survive",
  "suspect", "sustain", "sustainable", "swallow", "swear", "sweat", "sweep", "sweet", "swept", "swim",
  "swing", "switch", "swore", "swung", "symbol", "sympathy", "symptom", "system", "table", "tackle",
  "tail", "take", "taken", "taker", "tale", "talent", "talk", "tall", "tamper", "tangible", "tank",
  "tap", "tape", "target", "task", "taste", "taught", "tax", "teach", "team", "tear", "technical",
  "technique", "technology", "telephone", "tell", "temperature", "temporary", "tend", "tendency",
  "tension", "tent", "term", "terrible", "territory", "terror", "terrorise", "terrorize", "test",
  "text", "than", "thank", "thankful", "that", "the", "theater", "theatre", "their", "theirs", "them",
  "theme", "themselves", "then", "theory", "there", "thereafter", "thereby", "therefore", "these",
  "they", "thick", "thin", "thing", "think", "this", "thorough", "those", "though", "thought",
  "threat", "threaten", "threw", "thrill", "throat", "through", "throughout", "throw", "thrown",
  "thus", "ticket", "tide", "tidy", "tie", "tight", "till", "time", "tin", "tiny", "tip", "tired",
  "title", "to", "today", "toe", "together", "told", "tomorrow", "ton", "tone", "tonight",
  "tonk", "too", "took", "tool", "tooth", "top", "topic", "tore", "torn", "toss", "total", "touch",
  "tough", "tour", "tournament", "toward", "towards", "tower", "town", "toy", "trace", "track",
  "trade", "tradition", "traffic", "tragedy", "trail", "train", "transfer", "transform", "translate",
  "transmit", "transport", "trap", "travel", "treat", "treaty", "tree", "tremendous", "trend", "trial",
  "trick", "trigger", "trip", "triple", "triumph", "troop", "trouble", "truck", "true", "truly",
  "trust", "truth", "try", "tube", "tuck", "tune", "tunnel", "turn", "turning", "twice", "twin",
  "twist", "type", "typical", "ugly", "ultimate", "ultimately", "unable", "unbelievable", "uncertain",
  "uncle", "uncover", "undeniable", "under", "undergo", "underneath", "understand", "understandable",
  "understood", "unexpected", "unforgettable", "unfortunately", "uniform", "union", "unique", "unit",
  "united", "universal", "universe", "unknown", "unless", "unlike", "unlikely", "unstable", "until",
  "unusual", "up", "update", "upheld", "uphold", "upon", "upper", "upset", "upwards", "urban", "urge",
  "urgency", "urgent", "us", "use", "useful", "useless", "user", "usual", "usually", "utilise",
  "utility", "utilize", "utmost", "vacant", "vague", "valid", "valley", "valuable", "value", "van",
  "variable", "variation", "various", "vary", "vast", "vehicle", "venture", "venue", "verdict",
  "version", "versus", "very", "vessel", "veteran", "via", "victim", "victory", "video", "view",
  "vigorous", "village", "violate", "violence", "violent", "virtual", "virtue", "visible", "vision",
  "visit", "visitor", "visual", "vital", "vivid", "vocal", "voice", "void", "volcano", "volley",
  "volume", "volunteer", "vote", "vs", "vulnerable", "wage", "waist", "wait", "wake", "walk", "wall",
  "wander", "want", "war", "warm", "warning", "was", "wash", "waste", "watch", "watchful",
  "water", "wave", "way", "we", "weak", "wealth", "weapon", "wear", "weather", "weave", "web",
  "wedding", "weekend", "weekly", "weigh", "weight", "weird", "welcome", "welfare", "well", "went",
  "were", "west", "wet", "what", "whatever", "wheel", "when", "whenever", "where", "whereas",
  "wherever", "whether", "which", "whichever", "while", "whip", "whisper", "who", "whoever", "whole",
  "whom", "whomever", "whose", "why", "wicketkeeper", "wide", "widely", "widespread", "wife", "wild",
  "win", "wind", "window", "wing", "winnable", "wipe", "wire", "wisdom", "wise", "wish", "with",
  "withdraw", "within", "without", "witness", "wobble", "woke", "woman", "women", "won", "wonder",
  "wonderful", "wooden", "word", "wore", "work", "world", "worn", "worry", "worse", "worship", "worst",
  "worth", "worthy", "would", "wound", "wrap", "wreck", "wrestle", "wrist", "write", "written",
  "wrong", "yard", "year", "yell", "yes", "yesterday", "yet", "yield", "yorker", "you", "your",
  "yours", "yourself", "yourselves", "youth", "not", "nowhere", "decisive", "pivotal", "duck", "seam", "loop", "skid", "concussion", "equation", "slump", "tumble", "haul", "scalp", "bag", "salvo", "onslaught", "carnage", "mayhem", "devastation", "annihilation", "massacre", "slaughter", "bombardment", "blitz", "turnaround", "revival", "recovery", "association", "alliance", "referral", "wicket", "hunting", "parking", "zip", "zone"
]);

function collectFactNames(value, collected = new Set()) {
  if (typeof value === "string") {
    for (const token of value.match(/[A-Za-z]+/g) || []) {
      collected.add(token.toLowerCase());
    }
  } else if (Array.isArray(value)) {
    value.forEach((entry) => collectFactNames(entry, collected));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((entry) => collectFactNames(entry, collected));
  }
  return collected;
}

function wordTokens(text) {
  return String(text).match(/\d+(?:\.\d+)?|[A-Za-z]+(?:['’][A-Za-z]+)?|[.,;:!?()]/g) || [];
}

function bareWord(token) {
  const word = token.toLowerCase();
  if (word.endsWith("n't") || word.endsWith("n’t")) {
    const stem = word.slice(0, -3);
    if (stem === "ca") return "can";
    if (stem === "wo") return "will";
    if (stem === "sha") return "shall";
    if (stem === "ai") return "is";
    return stem;
  }
  return word.replace(/['’](?:s|re|ve|ll|d|m)$/, "").replace(/['’]$/, "");
}

export function spelledNumberValues(text) {
  const tokens = wordTokens(text).map(bareWord);
  const values = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    const previous = index > 0 ? tokens[index - 1] : "";
    const boundaryNoun =
      (token === "four" || token === "six") &&
      (previous === "a" || previous === "an" || previous === "the" ||
        previous === "that" || previous === "this" || previous === "his" ||
        previous === "her" || previous === "their" ||
        /^\d/.test(previous) || previous in NUMBER_WORD_VALUES ||
        previous in ORDINAL_WORD_VALUES);
    if (boundaryNoun) {
      index += 1;
      continue;
    }
    if (token === "half" && tokens[index + 1] === "century") {
      values.push(50);
      index += 2;
      continue;
    }
    if (token === "century") {
      values.push(100);
      index += 1;
      continue;
    }
    const startsNumber =
      token in NUMBER_WORD_VALUES || token in SCALE_WORD_VALUES || token in ORDINAL_WORD_VALUES;
    if (!startsNumber) {
      index += 1;
      continue;
    }
    let total = 0;
    let current = 0;
    let consumed = false;
    while (index < tokens.length) {
      const word = tokens[index];
      if (word === "and" && consumed) {
        const next = tokens[index + 1] || "";
        if (next in NUMBER_WORD_VALUES || next in SCALE_WORD_VALUES || next in ORDINAL_WORD_VALUES) {
          index += 1;
          continue;
        }
        break;
      }
      if (word in NUMBER_WORD_VALUES) {
        if ((word === "four" || word === "six") && total === 0 && current === 1) break;
        current += NUMBER_WORD_VALUES[word];
        consumed = true;
        index += 1;
        continue;
      }
      if (word in ORDINAL_WORD_VALUES) {
        current += ORDINAL_WORD_VALUES[word];
        consumed = true;
        index += 1;
        break;
      }
      if (word in SCALE_WORD_VALUES) {
        const scale = SCALE_WORD_VALUES[word];
        if (scale === 100) {
          current = (current || 1) * scale;
        } else {
          total += (current || 1) * scale;
          current = 0;
        }
        consumed = true;
        index += 1;
        continue;
      }
      break;
    }
    if (consumed) values.push(total + current);
  }
  return values;
}

function commonWordCandidates(word) {
  const candidates = [word];
  const add = (candidate) => {
    if (candidate && candidate.length >= 2 && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  };
  const addStemVariants = (stem) => {
    add(stem);
    add(`${stem}e`);
    if (stem.length >= 3 && stem.at(-1) === stem.at(-2)) add(stem.slice(0, -1));
    if (stem.endsWith("i")) add(`${stem.slice(0, -1)}y`);
  };
  if (word.endsWith("ies")) add(`${word.slice(0, -3)}y`);
  if (word.endsWith("ied")) add(`${word.slice(0, -3)}y`);
  if (word.endsWith("ily")) add(`${word.slice(0, -3)}y`);
  if (word.endsWith("ally")) add(word.slice(0, -4));
  if (word.endsWith("es")) add(word.slice(0, -2));
  if (word.endsWith("s")) add(word.slice(0, -1));
  if (word.endsWith("ing")) addStemVariants(word.slice(0, -3));
  if (word.endsWith("ed")) {
    addStemVariants(word.slice(0, -2));
    add(word.slice(0, -1));
  }
  if (word.endsWith("est")) addStemVariants(word.slice(0, -3));
  else if (word.endsWith("er")) addStemVariants(word.slice(0, -2));
  if (word.endsWith("ly")) add(word.slice(0, -2));
  if (word.endsWith("ness")) addStemVariants(word.slice(0, -4));
  if (word.endsWith("ment")) addStemVariants(word.slice(0, -4));
  return candidates;
}

function isAllowedWord(word, allowedNames) {
  return commonWordCandidates(word).some(
    (candidate) =>
      allowedNames.has(candidate) ||
      COMMON_WORDS.has(candidate) ||
      candidate in NUMBER_WORD_VALUES ||
      candidate in ORDINAL_WORD_VALUES ||
      candidate in SCALE_WORD_VALUES
  );
}

export function validateSummaryHighlight(text, facts) {
  const factNumbers = new Set(collectFactNumbers(facts).map((value) => String(Number(value))));
  if (!validateNumbers(text, [...factNumbers])) return false;
  const factDecimals = collectFactDecimals(facts);
  for (const token of wordTokens(text)) {
    if (/^\d+\.\d+$/.test(token) && !factDecimals.has(token)) return false;
  }
  for (const value of spelledNumberValues(text)) {
    if (!factNumbers.has(String(value))) return false;
  }
  const allowedNames = collectFactNames(facts);
  for (const token of wordTokens(text)) {
    if (!/^[A-Za-z]/.test(token)) continue;
    const word = bareWord(token);
    const parts = word.split(/['’]/).filter(Boolean);
    if (!parts.length) return false;
    if (parts.every((part) => isAllowedWord(part, allowedNames))) continue;
    return false;
  }
  return true;
}

export async function enrichInningsSummaryPayload(payload) {
  try {
    if (!hasLlmKey()) return payload;
    const prompt = [
      "Rewrite these three cricket innings highlights in English and in Hindi (Devanagari script), one line each, maximum 180 characters per line.",
      "Use only the names and numbers in each highlight's facts. Do not invent names, numbers, shots, fielders, or events.",
      "Every number you write must appear in that highlight's facts. Write numbers as digits exactly as they appear in the facts; do not spell numbers out.",
      "Use the team code exactly as given in the facts. Do not use any player or team name that is not in that highlight's facts.",
      "In the Hindi lines, keep player names and the team code exactly as written in the facts, in Latin letters. Write every other word in Devanagari.",
      "Reply with only a JSON object of the form {\"highlights\": [\"...\", \"...\", \"...\"], \"highlightsHi\": [\"...\", \"...\", \"...\"]}, in the same order as the highlights given.",
      `Highlights: ${JSON.stringify(payload.highlights)}`
    ].join("\n");
    const text = await llmComplete(prompt);
    if (!text) return payload;
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return payload;
    }
    const lines = Array.isArray(parsed) ? parsed : parsed && parsed.highlights;
    const hindiLines = Array.isArray(parsed) ? null : parsed && parsed.highlightsHi;
    if (!Array.isArray(lines) || lines.length !== 3) return payload;
    const highlights = [];
    for (let index = 0; index < 3; index += 1) {
      const line = typeof lines[index] === "string" ? lines[index].trim().replace(/^["']|["']$/g, "") : "";
      if (!line || line.includes("\n") || line.length > 180) return payload;
      if (!validateSummaryHighlight(line, payload.highlights[index].facts)) return payload;
      highlights.push({ ...payload.highlights[index], text: line });
    }
    const enriched = { ...payload, highlights, source: "llm" };
    if (Array.isArray(hindiLines) && hindiLines.length === 3) {
      const baseHi = Array.isArray(payload.highlightsHi) && payload.highlightsHi.length === 3
        ? payload.highlightsHi
        : payload.highlights.map((highlight) => ({ kind: highlight.kind, text: "" }));
      const highlightsHi = [];
      let hindiAccepted = true;
      for (let index = 0; index < 3; index += 1) {
        const line = typeof hindiLines[index] === "string" ? hindiLines[index].trim().replace(/^["']|["']$/g, "") : "";
        const facts = payload.highlights[index].facts;
        if (
          !line ||
          line.includes("\n") ||
          line.length > 180 ||
          !validateHindiLine(line, {
            factNumbers: collectFactNumbers(facts),
            factNames: [...collectFactNames(facts)],
            factDecimals: collectFactDecimals(facts)
          })
        ) {
          hindiAccepted = false;
          break;
        }
        highlightsHi.push({ kind: baseHi[index].kind, text: line });
      }
      if (hindiAccepted) enriched.highlightsHi = highlightsHi;
    }
    return enriched;
  } catch {
    return payload;
  }
}

async function recordInningsSummaryWithCreated(payload) {
  let created = false;
  try {
    const result = await InningsSummary.updateOne(
      { matchId: payload.matchId, matchNumber: payload.matchNumber, innings: payload.innings },
      { $setOnInsert: payload },
      { upsert: true }
    );
    created = Boolean(result && result.upsertedCount > 0);
  } catch (error) {
    if (!error || error.code !== 11000) throw error;
  }
  const summary = await InningsSummary.findOne({
    matchId: payload.matchId,
    matchNumber: payload.matchNumber,
    innings: payload.innings
  }).lean();
  return { summary, created };
}

export async function recordInningsSummary(payload) {
  const { summary } = await recordInningsSummaryWithCreated(payload);
  return summary;
}

export async function broadcastInningsSummary(summary) {
  try {
    const { publishMessage } = await import("../realtime/hub.js");
    publishMessage(summary.matchId, {
      type: "innings_summary",
      matchId: summary.matchId,
      summary: summaryView(summary)
    });
  } catch {
  }
}

async function generateAndRecordSummary(matchId, pending) {
  const existing = await InningsSummary.findOne({
    matchId,
    matchNumber: pending.matchNumber,
    innings: pending.innings
  }).lean();
  if (existing) return existing;
  const balls = await Ball.find({
    matchId,
    matchNumber: pending.matchNumber,
    innings: pending.innings
  }).sort({ seq: 1 }).lean();
  const payload = buildInningsSummaryPayload({
    matchId,
    matchNumber: pending.matchNumber,
    innings: pending.innings,
    teamCode: pending.teamCode,
    score: pending.score,
    balls
  });
  const enriched = await enrichInningsSummaryPayload(payload);
  const { summary, created } = await recordInningsSummaryWithCreated(enriched);
  if (created && summary) await broadcastInningsSummary(summary);
  return summary;
}

async function flushPendingForMatchId(matchId, matchDoc, logger) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const match = await Match.findById(matchId).lean();
    const pendingList = match && Array.isArray(match.pendingSummaries) ? match.pendingSummaries : [];
    if (!pendingList.length) return true;
    const pending = pendingList[0];
    const key = `${matchId}:${pending.matchNumber}:${pending.innings}`;
    try {
      await generateAndRecordSummary(matchId, pending);
      await Match.updateOne(
        { _id: matchId },
        { $pull: { pendingSummaries: { matchNumber: pending.matchNumber, innings: pending.innings } } }
      );
      if (matchDoc && Array.isArray(matchDoc.pendingSummaries)) {
        matchDoc.pendingSummaries = matchDoc.pendingSummaries.filter(
          (entry) => !(entry.matchNumber === pending.matchNumber && entry.innings === pending.innings)
        );
      }
      failureLoggedFor.delete(key);
    } catch (error) {
      if (!failureLoggedFor.has(key)) {
        failureLoggedFor.add(key);
        logger.warn(
          `Innings summary generation failed for ${key}, will retry on a later tick: ${
            error && error.message ? error.message : error
          }`
        );
      }
      return false;
    }
  }
  return false;
}

export function flushPendingInningsSummariesForMatch(match, logger = console) {
  const matchId = typeof match === "string" ? match : match && match._id;
  if (!matchId) return Promise.resolve(false);
  const inFlight = flushInFlight.get(matchId);
  if (inFlight) return inFlight;
  const promise = flushPendingForMatchId(matchId, typeof match === "string" ? null : match, logger)
    .catch(() => false)
    .finally(() => {
      if (flushInFlight.get(matchId) === promise) flushInFlight.delete(matchId);
    });
  flushInFlight.set(matchId, promise);
  return promise;
}

export async function flushPendingInningsSummaries(logger = console) {
  let matches;
  try {
    matches = await Match.find({ "pendingSummaries.0": { $exists: true } }).select("_id").lean();
  } catch (error) {
    logger.warn(
      `Pending innings summary check failed, will retry on a later tick: ${
        error && error.message ? error.message : error
      }`
    );
    return 0;
  }
  let flushed = 0;
  for (const match of matches) {
    if (await flushPendingInningsSummariesForMatch(match._id, logger)) flushed += 1;
  }
  return flushed;
}
