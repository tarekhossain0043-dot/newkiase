const BENGALI_ROMAN: Record<string, string> = {
  "অ":"o","আ":"a","ই":"i","ঈ":"i","উ":"u","ঊ":"u","ঋ":"ri","এ":"e","ঐ":"oi","ও":"o","ঔ":"ou",
  "া":"a","ি":"i","ী":"i","ু":"u","ূ":"u","ৃ":"ri","ে":"e","ৈ":"oi","ো":"o","ৌ":"ou",
  "ক":"k","খ":"kh","গ":"g","ঘ":"gh","ঙ":"ng","চ":"ch","ছ":"chh","জ":"j","ঝ":"jh","ঞ":"ny",
  "ট":"t","ঠ":"th","ড":"d","ঢ":"dh","ণ":"n","ত":"t","থ":"th","দ":"d","ধ":"dh","ন":"n",
  "প":"p","ফ":"ph","ব":"b","ভ":"bh","ম":"m","য":"j","র":"r","ল":"l","শ":"sh","ষ":"sh","স":"s","হ":"h",
  "ড়":"r","ঢ়":"rh","য়":"y","ং":"ng","ঃ":"h","ঁ":"n","ৎ":"t","্":"",
};

const SYNONYM_GROUPS = [
  ["shoe","shoes","footwear","sneaker","sneakers","জুতা","জুতো","জুতা জোড়া","juta","juto","joota","joota"],
  ["cosmetic","cosmetics","makeup","beauty","প্রসাধনী","কসমেটিকস","মেকআপ","সৌন্দর্য"],
  ["bag","ব্যাগ","ব্যাগপ্যাক","backpack","handbag"],
  ["shirt","শার্ট","jama","জামা","জামা কাপড়"],
  ["pant","pants","trousers","প্যান্ট","পায়জামা"],
  ["sock","socks","মোজা","moja"],
  ["shampoo","শ্যাম্পু","চুলের শ্যাম্পু"],
  ["glycerine","glycerin","গ্লিসারিন","glisarin","gliserin"],
  ["body spray","deodorant","পারফিউম","বডি স্প্রে","ডিওডোরেন্ট"],
  ["polish","shoe polish","জুতার পালিশ","পালিশ"],
  ["watch","ঘড়ি","ঘড়ি","ghori"],
  ["wallet","মানিব্যাগ","ওয়ালেট","ওয়ালেট"],
  ["belt","বেল্ট","belt"],
  ["cream","ক্রিম","ক্রীম"],
  ["oil","তেল","tel"],
  ["soap","সাবান","saban"],
];

function normalizeText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[০-৯]/g, digit => String("০১২৩৪৫৬৭৮৯".indexOf(digit)))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function romanizeBangla(value: string): string {
  const chars = Array.from(value);
  let output = "";
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i];
    const mapped = BENGALI_ROMAN[char];
    if (mapped !== undefined) {
      output += mapped;
      const isConsonant = /^[ক-হড়ঢ়য়]$/u.test(char);
      const next = chars[i + 1];
      if (isConsonant && next !== "্" && !(next && /^[ািীুূৃেৈোৌ]$/u.test(next))) output += "a";
    } else {
      output += char;
    }
  }
  return normalizeText(output);
}

function expandSearchTerm(value: string): string[] {
  const normalized = normalizeText(value);
  const romanized = romanizeBangla(normalized);
  const terms = new Set([normalized, romanized].filter(Boolean));
  const tokens = normalized.split(" ").filter(Boolean);
  for (const group of SYNONYM_GROUPS) {
    const normalizedGroup = group.map(normalizeText);
    if (normalizedGroup.some(alias => alias === normalized || tokens.includes(alias))) {
      for (const alias of normalizedGroup) {
        terms.add(alias);
        terms.add(romanizeBangla(alias));
      }
    }
  }
  return [...terms].filter(Boolean);
}

/** Matches Bengali text, English text, Bengali written phonetically in Latin letters, and common bilingual product synonyms. */
export function matchesBilingualSearch(fields: unknown[], query: string): boolean {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return true;

  const searchableFields = fields
    .filter(value => value !== null && value !== undefined)
    .map(value => {
      const normalized = normalizeText(value);
      return [normalized, romanizeBangla(normalized)].filter(Boolean).join(" ");
    });
  const searchableText = searchableFields.join(" ");
  const phraseTerms = expandSearchTerm(normalizedQuery);
  if (phraseTerms.some(term => searchableText.includes(term))) return true;

  const queryTokens = normalizedQuery.split(" ").filter(Boolean);
  return queryTokens.every(token => {
    const variants = expandSearchTerm(token);
    return variants.some(term => searchableText.includes(term));
  });
}
