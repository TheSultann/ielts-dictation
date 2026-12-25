import type { WordLimit } from "@/lib/types";
import type { WordLimitCheckResult, WordTokenCounts } from "./types";

const EDGE_PUNCTUATION_RE = /^[.,!?;:"]+|[.,!?;:"]+$/g;
const STANDALONE_PUNCTUATION_RE = /^[.,!?;:"'-]+$/;
const CURRENCY_PREFIX_RE = /^[£$€]/;
const CURRENCY_ONLY_RE = /^[£$€]+$/;
const THOUSANDS_COMMA_RE = /(\d),(?=\d{3}\b)/g;

const IELTS_NUMBER_TOKEN_RE =
  /^(?:[£$€]?(?:\d+(?:[.,:]\d+)*)(?:[a-z]{1,4})?%?|\d+(?:[.,]\d+)?-\d+(?:[.,]\d+)?)$/i;

/**
 * Bidirectional British/American spelling groups mapped to a single canonical key.
 * Explicit curated pairs prevent false positives from naive suffix stripping (e.g. hour/hor).
 */
const UK_US_SPELLING_GROUPS: readonly (readonly string[])[] = [
  ["colour", "color"],
  ["colours", "colors"],
  ["coloured", "colored"],
  ["colouring", "coloring"],
  ["favourite", "favorite"],
  ["favourites", "favorites"],
  ["neighbour", "neighbor"],
  ["neighbours", "neighbors"],
  ["neighbourhood", "neighborhood"],
  ["behaviour", "behavior"],
  ["behaviours", "behaviors"],
  ["flavour", "flavor"],
  ["flavours", "flavors"],
  ["harbour", "harbor"],
  ["harbours", "harbors"],
  ["honour", "honor"],
  ["honours", "honors"],
  ["humour", "humor"],
  ["humours", "humors"],
  ["labour", "labor"],
  ["labours", "labors"],
  ["rumour", "rumor"],
  ["rumours", "rumors"],
  ["valour", "valor"],
  ["vigour", "vigor"],
  ["centre", "center"],
  ["centres", "centers"],
  ["centred", "centered"],
  ["theatre", "theater"],
  ["theatres", "theaters"],
  ["kilometre", "kilometer"],
  ["kilometres", "kilometers"],
  ["metre", "meter"],
  ["metres", "meters"],
  ["centimetre", "centimeter"],
  ["centimetres", "centimeters"],
  ["millimetre", "millimeter"],
  ["millimetres", "millimeters"],
  ["litre", "liter"],
  ["litres", "liters"],
  ["fibre", "fiber"],
  ["fibres", "fibers"],
  ["organise", "organize"],
  ["organises", "organizes"],
  ["organised", "organized"],
  ["organising", "organizing"],
  ["organisation", "organization"],
  ["organisations", "organizations"],
  ["realise", "realize"],
  ["realises", "realizes"],
  ["realised", "realized"],
  ["realising", "realizing"],
  ["realisation", "realization"],
  ["recognise", "recognize"],
  ["recognises", "recognizes"],
  ["recognised", "recognized"],
  ["recognising", "recognizing"],
  ["analyse", "analyze"],
  ["analyses", "analyzes"],
  ["analysed", "analyzed"],
  ["analysing", "analyzing"],
  ["criticise", "criticize"],
  ["criticises", "criticizes"],
  ["criticised", "criticized"],
  ["emphasise", "emphasize"],
  ["emphasises", "emphasizes"],
  ["emphasised", "emphasized"],
  ["summarise", "summarize"],
  ["summarises", "summarizes"],
  ["summarised", "summarized"],
  ["apologise", "apologize"],
  ["apologises", "apologizes"],
  ["apologised", "apologized"],
  ["specialise", "specialize"],
  ["specialises", "specializes"],
  ["specialised", "specialized"],
  ["specialisation", "specialization"],
  ["minimise", "minimize"],
  ["minimises", "minimizes"],
  ["minimised", "minimized"],
  ["maximise", "maximize"],
  ["maximises", "maximizes"],
  ["maximised", "maximized"],
  ["utilise", "utilize"],
  ["utilises", "utilizes"],
  ["utilised", "utilized"],
  ["modernise", "modernize"],
  ["modernises", "modernizes"],
  ["modernised", "modernized"],
  ["prioritise", "prioritize"],
  ["prioritises", "prioritizes"],
  ["prioritised", "prioritized"],
  ["standardise", "standardize"],
  ["standardised", "standardized"],
  ["standardisation", "standardization"],
  ["visualise", "visualize"],
  ["visualised", "visualized"],
  ["memorise", "memorize"],
  ["memorised", "memorized"],
  ["customise", "customize"],
  ["customised", "customized"],
  ["authorise", "authorize"],
  ["authorised", "authorized"],
  ["characterise", "characterize"],
  ["characterised", "characterized"],
  ["globalisation", "globalization"],
  ["urbanisation", "urbanization"],
  ["civilisation", "civilization"],
  ["programme", "program"],
  ["programmes", "programs"],
  ["catalogue", "catalog"],
  ["catalogues", "catalogs"],
  ["dialogue", "dialog"],
  ["dialogues", "dialogs"],
  ["travelling", "traveling"],
  ["travelled", "traveled"],
  ["traveller", "traveler"],
  ["travellers", "travelers"],
  ["cancelling", "canceling"],
  ["cancelled", "canceled"],
  ["counsellor", "counselor"],
  ["counsellors", "counselors"],
  ["modelling", "modeling"],
  ["modelled", "modeled"],
  ["labelling", "labeling"],
  ["labelled", "labeled"],
  ["fuelling", "fueling"],
  ["fuelled", "fueled"],
  ["signalling", "signaling"],
  ["signalled", "signaled"],
  ["jewellery", "jewelry"],
  ["cheque", "check"],
  ["cheques", "checks"],
  ["tyre", "tire"],
  ["tyres", "tires"],
  ["grey", "gray"],
  ["licence", "license"],
  ["licences", "licenses"],
  ["practise", "practice"],
  ["defence", "defense"],
  ["defences", "defenses"],
  ["offence", "offense"],
  ["offences", "offenses"],
  ["pretence", "pretense"],
  ["fulfil", "fulfill"],
  ["fulfils", "fulfills"],
  ["fulfilled", "fulfilled"],
  ["enrol", "enroll"],
  ["enrols", "enrolls"],
  ["enrolled", "enrolled"],
  ["instalment", "installment"],
  ["instalments", "installments"],
  ["skilful", "skillful"],
  ["marvellous", "marvelous"],
  ["woollen", "woolen"],
  ["pyjamas", "pajamas"],
  ["storey", "story"],
  ["storeys", "stories"],
  ["plough", "plow"],
  ["doughnut", "donut"],
  ["doughnuts", "donuts"],
  ["mould", "mold"],
  ["moulds", "molds"],
  ["manoeuvre", "maneuver"],
  ["manoeuvres", "maneuvers"],
  ["aeroplane", "airplane"],
  ["aeroplanes", "airplanes"],
  ["aluminium", "aluminum"],
  ["artefact", "artifact"],
  ["artefacts", "artifacts"],
  ["cosy", "cozy"],
  ["kerb", "curb"],
  ["kerbs", "curbs"],
  ["draught", "draft"],
  ["draughts", "drafts"],
  ["ageing", "aging"],
  ["judgement", "judgment"],
  ["acknowledgement", "acknowledgment"],
  ["sceptical", "skeptical"],
  ["chequered", "checkered"],
  ["paediatric", "pediatric"],
  ["archaeology", "archeology"],
  ["mediaeval", "medieval"],
  ["aesthetic", "esthetic"],
  ["speciality", "specialty"],
  ["specialities", "specialties"],
  ["encyclopaedia", "encyclopedia"],
];

const UK_US_CANONICAL: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const group of UK_US_SPELLING_GROUPS) {
    const canonical = group[0];
    if (canonical === undefined) {
      continue;
    }
    for (const variant of group) {
      map.set(variant, canonical);
    }
  }
  return map;
})();

const CONTRACTION_EXPANSIONS: ReadonlyMap<string, readonly (readonly string[])[]> = new Map([
  ["i'm", [["i", "am"]]],
  ["you're", [["you", "are"]]],
  ["we're", [["we", "are"]]],
  ["they're", [["they", "are"]]],
  [
    "he's",
    [
      ["he", "is"],
      ["he", "has"],
    ],
  ],
  [
    "she's",
    [
      ["she", "is"],
      ["she", "has"],
    ],
  ],
  [
    "it's",
    [
      ["it", "is"],
      ["it", "has"],
    ],
  ],
  [
    "that's",
    [
      ["that", "is"],
      ["that", "has"],
    ],
  ],
  [
    "there's",
    [
      ["there", "is"],
      ["there", "has"],
    ],
  ],
  [
    "here's",
    [
      ["here", "is"],
      ["here", "has"],
    ],
  ],
  [
    "what's",
    [
      ["what", "is"],
      ["what", "has"],
    ],
  ],
  [
    "who's",
    [
      ["who", "is"],
      ["who", "has"],
    ],
  ],
  ["where's", [["where", "is"]]],
  ["when's", [["when", "is"]]],
  ["how's", [["how", "is"]]],
  ["don't", [["do", "not"]]],
  ["doesn't", [["does", "not"]]],
  ["didn't", [["did", "not"]]],
  ["isn't", [["is", "not"]]],
  ["aren't", [["are", "not"]]],
  ["wasn't", [["was", "not"]]],
  ["weren't", [["were", "not"]]],
  ["haven't", [["have", "not"]]],
  ["hasn't", [["has", "not"]]],
  ["hadn't", [["had", "not"]]],
  ["won't", [["will", "not"]]],
  ["wouldn't", [["would", "not"]]],
  ["can't", [["cannot"], ["can", "not"]]],
  ["cannot", [["can't"], ["can", "not"]]],
  ["couldn't", [["could", "not"]]],
  ["shouldn't", [["should", "not"]]],
  ["mustn't", [["must", "not"]]],
  ["needn't", [["need", "not"]]],
  ["mightn't", [["might", "not"]]],
  ["shan't", [["shall", "not"]]],
  ["i've", [["i", "have"]]],
  ["you've", [["you", "have"]]],
  ["we've", [["we", "have"]]],
  ["they've", [["they", "have"]]],
  ["i'll", [["i", "will"]]],
  ["you'll", [["you", "will"]]],
  ["he'll", [["he", "will"]]],
  ["she'll", [["she", "will"]]],
  ["it'll", [["it", "will"]]],
  ["we'll", [["we", "will"]]],
  ["they'll", [["they", "will"]]],
  [
    "i'd",
    [
      ["i", "would"],
      ["i", "had"],
    ],
  ],
  [
    "you'd",
    [
      ["you", "would"],
      ["you", "had"],
    ],
  ],
  [
    "he'd",
    [
      ["he", "would"],
      ["he", "had"],
    ],
  ],
  [
    "she'd",
    [
      ["she", "would"],
      ["she", "had"],
    ],
  ],
  [
    "we'd",
    [
      ["we", "would"],
      ["we", "had"],
    ],
  ],
  [
    "they'd",
    [
      ["they", "would"],
      ["they", "had"],
    ],
  ],
  ["let's", [["let", "us"]]],
]);

export function hasForbiddenBrackets(input: string): boolean {
  return /[()]/.test(input);
}

export function unifyTypographicChars(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201B\u02BC\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-");
}

export function stripDiacritics(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function normalizeBaseText(text: string): string {
  return stripDiacritics(unifyTypographicChars(text))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function stripEdgePunctuation(token: string): string {
  return token.replace(EDGE_PUNCTUATION_RE, "");
}

export function canonicalizeWord(word: string, strictSpelling: boolean): string {
  const normalized = normalizeBaseText(word);
  if (strictSpelling) {
    return normalized;
  }
  return UK_US_CANONICAL.get(normalized) ?? normalized;
}

export function canonicalizePhrase(phrase: string, strictSpelling: boolean): string {
  const base = normalizeBaseText(phrase).replace(/[.,!?;:"]+$/g, "").trim();
  if (!base) {
    return "";
  }
  return base
    .split(" ")
    .map((part) => {
      const cleaned = stripEdgePunctuation(part);
      return canonicalizeWord(cleaned, strictSpelling);
    })
    .filter((part) => part.length > 0)
    .join(" ");
}

export function getContractionExpansions(word: string): readonly (readonly string[])[] {
  return CONTRACTION_EXPANSIONS.get(normalizeBaseText(word)) ?? [];
}

export function tokenizeDictationWords(text: string): string[] {
  const base = normalizeBaseText(text);
  if (!base) {
    return [];
  }
  const result: string[] = [];
  for (const raw of base.split(" ")) {
    const cleaned = stripEdgePunctuation(raw);
    if (cleaned.length > 0 && !STANDALONE_PUNCTUATION_RE.test(cleaned)) {
      result.push(cleaned);
    }
  }
  return result;
}

export function stripThousandsCommas(text: string): string {
  return text.replace(THOUSANDS_COMMA_RE, "$1");
}

export function extractCurrencySymbol(text: string): string | null {
  const match = CURRENCY_PREFIX_RE.exec(text.trim());
  return match?.[0] ?? null;
}

export function stripCurrencyPrefix(text: string): string {
  return text.trim().replace(CURRENCY_PREFIX_RE, "").trim();
}

export function isIeltsNumberToken(token: string): boolean {
  return IELTS_NUMBER_TOKEN_RE.test(token);
}

/**
 * Counts words and numbers using official IELTS rules:
 * - Hyphenated words (`part-time`) count as 1 word.
 * - Numbers, prices, times, percentages, and ordinals (`170`, `4.95`, `£4.95`, `14th`) count as 1 number.
 */
export function countIeltsWords(input: string): WordTokenCounts {
  const base = normalizeBaseText(input);
  if (!base) {
    return { wordCount: 0, numberCount: 0, totalCount: 0 };
  }

  let wordCount = 0;
  let numberCount = 0;

  for (const raw of base.split(" ")) {
    const cleaned = stripEdgePunctuation(raw);
    if (
      cleaned.length === 0 ||
      STANDALONE_PUNCTUATION_RE.test(cleaned) ||
      CURRENCY_ONLY_RE.test(cleaned)
    ) {
      continue;
    }
    if (isIeltsNumberToken(cleaned)) {
      numberCount += 1;
    } else {
      wordCount += 1;
    }
  }

  return {
    wordCount,
    numberCount,
    totalCount: wordCount + numberCount,
  };
}

export function checkWordLimit(input: string, wordLimit: WordLimit): WordLimitCheckResult {
  const counts = countIeltsWords(input);

  if (counts.totalCount === 0) {
    return {
      ...counts,
      valid: false,
      violation: "EMPTY_INPUT",
      message: "Answer cannot be empty.",
    };
  }

  if (!wordLimit.allowNumber && counts.numberCount > 0) {
    return {
      ...counts,
      valid: false,
      violation: "NUMBERS_NOT_ALLOWED",
      message: `Numbers are not allowed (${wordLimit.label}).`,
    };
  }

  if (counts.wordCount > wordLimit.maxWords) {
    return {
      ...counts,
      valid: false,
      violation: "WORD_LIMIT_EXCEEDED",
      message: `Word limit exceeded: ${counts.wordCount} word(s) used, maximum is ${wordLimit.maxWords} (${wordLimit.label}).`,
    };
  }

  if (wordLimit.allowNumber && counts.numberCount > 1) {
    return {
      ...counts,
      valid: false,
      violation: "TOO_MANY_NUMBERS",
      message: `Too many numbers: ${counts.numberCount} numbers entered (${wordLimit.label}).`,
    };
  }

  return {
    ...counts,
    valid: true,
  };
}

/**
 * Compares two short answers with IELTS-safe normalization:
 * case-insensitive, unified quotes/hyphens, diacritic-insensitive,
 * optional UK/US spelling equivalence, thousands-comma equivalence,
 * and optional currency symbol tolerance when only one side includes a currency prefix.
 */
export function answersMatchFlexibly(
  userInput: string,
  targetAnswer: string,
  strictSpelling: boolean
): boolean {
  const normUser = stripThousandsCommas(canonicalizePhrase(userInput, strictSpelling));
  const normTarget = stripThousandsCommas(canonicalizePhrase(targetAnswer, strictSpelling));

  if (!normUser || !normTarget) {
    return false;
  }
  if (normUser === normTarget) {
    return true;
  }

  const userCurrency = extractCurrencySymbol(normUser);
  const targetCurrency = extractCurrencySymbol(normTarget);
  if (
    userCurrency === null ||
    targetCurrency === null ||
    userCurrency === targetCurrency
  ) {
    const bareUser = stripCurrencyPrefix(normUser);
    const bareTarget = stripCurrencyPrefix(normTarget);
    if (bareUser.length > 0 && bareUser === bareTarget) {
      return true;
    }
  }

  return false;
}
