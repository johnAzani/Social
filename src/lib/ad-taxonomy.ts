/**
 * Interest taxonomy (IAB-inspired, trimmed): campaigns target controlled
 * categories instead of free-text keywords; viewers are tagged from their
 * public bio. Political and religious categories are deliberately absent —
 * those are prohibited/sensitive targeting under DSA-style rules.
 */
export interface InterestCategory {
  id: string;
  label: string;
  keywords: string[];
}

export const INTEREST_TAXONOMY: InterestCategory[] = [
  { id: "arts", label: "Arts & Entertainment", keywords: ["art", "artist", "paint", "gallery", "theatre", "theater", "film", "cinema", "photo"] },
  { id: "auto", label: "Automotive", keywords: ["car", "cars", "auto", "motor", "bike", "toyota", "lexus", "mechanic"] },
  { id: "finance", label: "Business & Finance", keywords: ["business", "startup", "entrepreneur", "invest", "finance", "ceo", "founder", "smes"] },
  { id: "careers", label: "Careers & Jobs", keywords: ["career", "job", "hiring", "recruit", "cv", "resume", "internship"] },
  { id: "education", label: "Education", keywords: ["teacher", "student", "school", "university", "lecturer", "tutor", "learn"] },
  { id: "family", label: "Family & Relationships", keywords: ["mother", "father", "parent", "wife", "husband", "family", "wedding"] },
  { id: "food", label: "Food & Drink", keywords: ["food", "foodie", "chef", "restaurant", "catering", "recipe", "cook", "amala", "suya"] },
  { id: "fitness", label: "Health & Fitness", keywords: ["fitness", "gym", "workout", "health", "nurse", "doctor", "wellness", "yoga"] },
  { id: "hobbies", label: "Hobbies & Interests", keywords: ["hobby", "craft", "diy", "collect", "gardening", "reading", "writing"] },
  { id: "home", label: "Home & Garden", keywords: ["home", "decor", "interior", "furniture", "garden", "renovation"] },
  { id: "tech", label: "Technology", keywords: ["tech", "developer", "software", "engineer", "ai", "data", "gadget", "crypto dev", "programming"] },
  { id: "travel", label: "Travel", keywords: ["travel", "traveller", "traveler", "tour", "tourism", "visa", "flight", "wanderlust"] },
  { id: "sports", label: "Sports", keywords: ["sport", "football", "soccer", "basketball", "athlete", "coach", "fitness race", "marathon"] },
  { id: "fashion", label: "Fashion & Style", keywords: ["fashion", "style", "stylist", "clothing", "apparel", "tailor", "ankara", "streetwear"] },
  { id: "beauty", label: "Beauty & Personal Care", keywords: ["beauty", "makeup", "make-up", "skincare", "hair", "braids", "cosmetics", "salon"] },
  { id: "music", label: "Music & Audio", keywords: ["music", "musician", "singer", "producer", "dj", "afrobeats", "band", "sound"] },
  { id: "gaming", label: "Gaming", keywords: ["gaming", "gamer", "esports", "playstation", "xbox", "console", "game dev"] },
  { id: "pets", label: "Pets & Animals", keywords: ["pet", "dog", "cat", "vet", "animal", "puppy", "kitten"] },
  { id: "realestate", label: "Real Estate", keywords: ["real estate", "realtor", "property", "landlord", "rent", "housing", "apartment let"] },
  { id: "shopping", label: "Shopping & Deals", keywords: ["shop", "shopping", "deals", "discount", "retail", "marketplace", "vendor"] },
  { id: "personal_finance", label: "Personal Finance", keywords: ["budget", "savings", "save money", "banking", "side hustle", "money tips"] },
];

const IDS = new Set(INTEREST_TAXONOMY.map((c) => c.id));

export function isTaxonomyId(id: string): boolean {
  return IDS.has(id);
}

/** Filter a raw list down to known category ids (de-duped, capped). */
export function validCategoryIds(raw: string[], cap = 8): string[] {
  const out: string[] = [];
  for (const r of raw) {
    const id = String(r || "").trim().toLowerCase();
    if (id && IDS.has(id) && !out.includes(id)) out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}

/** Tag a piece of text (a bio) with the categories its keywords match. */
export function tagsForText(text: string): string[] {
  const hay = ` ${String(text || "").toLowerCase()} `;
  if (!hay.trim()) return [];
  return INTEREST_TAXONOMY.filter((c) => c.keywords.some((k) => hay.includes(k))).map((c) => c.id);
}

export function labelFor(id: string): string {
  return INTEREST_TAXONOMY.find((c) => c.id === id)?.label || id;
}

/**
 * Interest match supporting both modes: stored value is a comma list that is
 * either taxonomy ids (new campaigns) or legacy free-text keywords.
 */
export function interestMatch(stored: string, viewerTags: string[], haystack: string): { matched: boolean; via: string } {
  const parts = String(stored || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return { matched: true, via: "" };
  if (parts.every((p) => isTaxonomyId(p))) {
    const hit = parts.find((p) => viewerTags.includes(p));
    return hit ? { matched: true, via: labelFor(hit) } : { matched: false, via: "" };
  }
  const hay = haystack.toLowerCase();
  const hit = parts.find((p) => hay.includes(p.toLowerCase()));
  return hit ? { matched: true, via: hit } : { matched: false, via: "" };
}
