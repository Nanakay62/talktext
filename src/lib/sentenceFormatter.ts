/**
 * Lightweight English caption formatter for Web Speech API output.
 * Normalizes spacing, capitalizes sentence starts and standalone "I" pronouns,
 * and appends "?" for questions or "." for statements when terminal punctuation
 * is missing.
 */

const QUESTION_TAG_END_RE =
  /(?:,\s*(?:right|okay|ok|no|eh)|(?:\s+|,\s*)(?:abi|shey|innit|isn't it|aren't you|aren't we|aren't they|wasn't it|weren't they|don't you|doesn't it|didn't you|didn't it|won't you|won't it|can't you|couldn't you|shouldn't you|wouldn't you|haven't you|hasn't it|is it|was it|did you|do you|will you|can you))\s*$/i;

const WH_START_RE =
  /^(?:who|what|where|when|why|which|whose|whom|how)(?:'s|'re|'d|'ll|'ve)?\b/i;

const WH_EXCLAMATION_RE =
  /^(?:what\s+(?:a|an)\b|how\s+(?:nice|lovely|good|great|wonderful|amazing|sad|bad|funny|weird|interesting|cool|sweet|kind|awful|terrible|strange|beautiful|cute)(?:\s+(?:of|to|for)\b|\s*$))/i;

const IMPERATIVE_RE =
  /^(?:be\b|do\s+(?:your|the|this|that|it|some|good|well|not)\b|don'?t\s+(?!you\b|we\b|they\b|he\b|she\b|it\b|there\b|i\b|anyone\b|everyone\b|someone\b)|have\s+(?:a\b|an\b|fun\b|some\b|faith\b|patience\b|mercy\b|hope\b|good\b))/i;

const AUX_INVERSION_RE =
  /^(?:is|are|am|was|were|does|did|can|could|will|would|shall|should|have|has|had|must|may|might|isn't|aren't|wasn't|weren't|don't|doesn't|didn't|can't|couldn't|won't|wouldn't|shouldn't|haven't|hasn't|hadn't)\s+(?:i|you|he|she|it|we|they|there|this|that|these|those|anyone|anybody|someone|somebody|everyone|everybody|the|a|an|my|your|his|her|our|their)\b/i;

const DO_QUESTION_RE =
  /^do\s+(?:i|you|we|they|there|people|anyone|anybody|someone|somebody|the|my|your|his|her|our|their)\b/i;

const PROPER_AUX_QUESTION_RE =
  /^(?:is|are|was|were|did|does|has|have|can|will|would)\s+[a-z]+\s+(?:here|there|ready|coming|going|working|open|closed|available|okay|ok|calling|listening|talking|speaking)\b/i;

const ELLIPTICAL_QUESTION_RE =
  /^(?:really|seriously|pardon|what else|anything else|who else|how come)\s*$/i;

function isLikelyQuestion(clause: string): boolean {
  const clean = clause.trim().replace(/[.?!]+$/, '');
  if (!clean) return false;

  if (QUESTION_TAG_END_RE.test(clean)) {
    return true;
  }

  if (WH_EXCLAMATION_RE.test(clean) || IMPERATIVE_RE.test(clean)) {
    return false;
  }

  if (WH_START_RE.test(clean)) {
    return true;
  }

  if (AUX_INVERSION_RE.test(clean) || DO_QUESTION_RE.test(clean)) {
    return true;
  }

  if (PROPER_AUX_QUESTION_RE.test(clean)) {
    return true;
  }

  if (ELLIPTICAL_QUESTION_RE.test(clean)) {
    return true;
  }

  return false;
}

function formatSingleClause(clause: string, existingEndPunctuation: string): string {
  const normalized = clause.trim().replace(/\s+/g, ' ');
  if (!normalized) return '';

  // Capitalize standalone "i" and common contractions ("i'm", "i'll", "i've", "i'd").
  const withCapitalI = normalized.replace(
    /\b(i)('m|'ll|'ve|'d)?\b/gi,
    (_match, _i: string, suffix: string | undefined) =>
      `I${suffix ? suffix.toLowerCase() : ''}`,
  );

  // Capitalize the first alphabetic character in the clause.
  const capitalized = withCapitalI.replace(
    /^([^a-zA-Z]*)([a-z])/,
    (_match, prefix: string, firstLetter: string) =>
      `${prefix}${firstLetter.toUpperCase()}`,
  );

  if (existingEndPunctuation) {
    return `${capitalized}${existingEndPunctuation}`;
  }

  return `${capitalized}${isLikelyQuestion(capitalized) ? '?' : '.'}`;
}

export function formatCaptionSentence(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';

  const parts: string[] = [];
  const clauseRegex = /([^.?!]+)([.?!]*)/g;
  let match: RegExpExecArray | null;

  while ((match = clauseRegex.exec(collapsed)) !== null) {
    const body = match[1]?.trim() ?? '';
    const punct = match[2] ?? '';
    if (!body) continue;
    const formatted = formatSingleClause(body, punct);
    if (formatted) {
      parts.push(formatted);
    }
  }

  return parts.join(' ');
}
