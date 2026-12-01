import MiniSearch from 'minisearch';

export const DEFAULT_MATCH_THRESHOLD = 0.5;
export const DEFAULT_RESULT_LIMIT = 5;

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const CJK_RUN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const LATIN_RUN = /[a-z0-9]+(?:[._/-][a-z0-9]+)*/gi;

/**
 * Canonical text for matching. It is intentionally aggressive: punctuation,
 * whitespace and case are removed so OCR layout choices do not affect search.
 */
export function normalizeForMatch(input) {
  if (typeof input !== 'string') return '';
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[，,。．.、；;：:！!？?…—–\-_/\\|·•~`'"“”‘’（）()\[\]【】{}<>《》〈〉「」『』]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Produce character n-grams for CJK text and word tokens for Latin/number
 * runs. Unigrams keep recall high when OCR gets a character wrong; bigrams and
 * trigrams keep precision high enough to rank the right question.
 */
export function tokenizeForSearch(input) {
  const normalized = normalizeForMatch(input);
  if (!normalized) return [];
  const tokens = new Set();

  for (const run of normalized.match(CJK_RUN) ?? []) {
    for (let i = 0; i < run.length; i += 1) {
      tokens.add(run[i]);
      if (i + 1 < run.length) tokens.add(run.slice(i, i + 2));
      if (i + 2 < run.length) tokens.add(run.slice(i, i + 3));
    }
  }
  for (const word of normalized.match(LATIN_RUN) ?? []) {
    tokens.add(word);
  }
  return [...tokens];
}

function weightOf(token) {
  if (!CJK.test(token)) return token.length > 1 ? 2.6 : 1.2;
  if (token.length >= 3) return 4.2;
  if (token.length === 2) return 2.8;
  return 1;
}

function weightedTokens(input) {
  const map = new Map();
  for (const token of tokenizeForSearch(input)) {
    map.set(token, weightOf(token));
  }
  return map;
}

function sumWeights(map) {
  let total = 0;
  for (const weight of map.values()) total += weight;
  return total;
}

function overlapWeight(query, document) {
  let matched = 0;
  for (const [token, weight] of query) {
    if (document.has(token)) matched += weight;
  }
  return matched;
}

/**
 * Text shown to the user after OCR. This is separate from matching
 * normalization: line breaks and readable Chinese punctuation are retained.
 */
export function cleanOcrText(input) {
  if (typeof input !== 'string') return '';
  let text = input
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/ *\n+ */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .replace(/\.{3,}/g, '……')
    .replace(/[—–]{2,}/g, '——')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/,/g, '，')
    .replace(/;/g, '；')
    .replace(/:/g, '：')
    .replace(/!/g, '！')
    .replace(/\?/g, '？')
    .replace(/\(/g, '（')
    .replace(/\)/g, '）')
    .replace(/（\s+/g, '（')
    .replace(/\s+）/g, '）')
    .replace(/\s*([，。；：！？、])\s*/g, '$1')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
    .trim();
  // The CJK-space-CJK rule above only catches non-overlapping pairs.
  text = text.replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2');
  return text;
}

function validateQuestions(questions) {
  if (!Array.isArray(questions)) throw new TypeError('题库必须是数组');
  questions.forEach((question, index) => {
    if (!question || typeof question !== 'object') throw new TypeError(`第 ${index + 1} 题不是对象`);
    if (!question.id || !question.question || !question.answer) {
      throw new TypeError(`第 ${index + 1} 题缺少 id/question/answer 字段`);
    }
  });
}

/**
 * MiniSearch-backed Chinese question search. MiniSearch retrieves candidates
 * using character n-grams; a deterministic weighted n-gram overlap score then
 * produces an absolute 0..1 score so a configured threshold is meaningful.
 */
export class QuestionSearch {
  constructor(questions, options = {}) {
    validateQuestions(questions);
    this.questions = questions;
    this.threshold = clampThreshold(options.threshold ?? DEFAULT_MATCH_THRESHOLD);
    this.byId = new Map(questions.map((question) => [String(question.id), question]));
    this.tokenCache = new Map();

    this.miniSearch = new MiniSearch({
      idField: 'id',
      fields: ['question', 'optionsText', 'tagsText'],
      storeFields: [],
      tokenize: tokenizeForSearch,
      searchOptions: {
        boost: { question: 3, optionsText: 1.2, tagsText: 0.6 },
        combineWith: 'OR',
        prefix: true,
        fuzzy: 0.2,
      },
    });

    this.miniSearch.addAll(questions.map((question) => ({
      id: String(question.id),
      question: question.question,
      optionsText: Array.isArray(question.options) ? question.options.join(' ') : '',
      tagsText: Array.isArray(question.tags) ? question.tags.join(' ') : '',
    })));
  }

  setThreshold(threshold) {
    this.threshold = clampThreshold(threshold);
    return this.threshold;
  }

  getDocumentTokens(question) {
    const id = String(question.id);
    if (this.tokenCache.has(id)) return this.tokenCache.get(id);
    const questionTokens = weightedTokens(question.question);
    const optionTokens = weightedTokens((question.options ?? []).join(' '));
    const tagTokens = weightedTokens((question.tags ?? []).join(' '));
    const document = new Map(questionTokens);
    for (const [token, weight] of optionTokens) {
      document.set(token, Math.max(document.get(token) ?? 0, weight * 0.55));
    }
    for (const [token, weight] of tagTokens) {
      document.set(token, Math.max(document.get(token) ?? 0, weight * 0.2));
    }
    const coreWeight = sumWeights(questionTokens) + sumWeights(optionTokens) * 0.55;
    const entry = { document, coreWeight };
    this.tokenCache.set(id, entry);
    return entry;
  }

  scoreCandidate(queryTokens, queryWeight, question) {
    const { document, coreWeight } = this.getDocumentTokens(question);
    const matched = overlapWeight(queryTokens, document);
    if (matched <= 0) return 0;
    const coverage = matched / queryWeight;
    const dice = (2 * matched) / (queryWeight + Math.max(coreWeight, 1));
    // Coverage dominates so an OCR crop containing only part of the stem can
    // still match; Dice prevents a short query from being overly confident.
    return Math.min(1, coverage * 0.84 + dice * 0.16);
  }

  /**
   * @returns {{query: string, normalizedQuery: string, results: Array, threshold: number, best: object|null, shouldAutoAnswer: boolean}}
   */
  search(rawQuery, options = {}) {
    const limit = Math.max(1, options.limit ?? DEFAULT_RESULT_LIMIT);
    const candidateLimit = Math.max(limit, options.candidateLimit ?? 40);
    const query = typeof rawQuery === 'string' ? rawQuery : '';
    const normalizedQuery = normalizeForMatch(query);
    const threshold = clampThreshold(options.threshold ?? this.threshold);
    if (normalizedQuery.replace(/\s/g, '').length < 2) {
      return { query, normalizedQuery, results: [], threshold, best: null, shouldAutoAnswer: false };
    }

    const queryTokens = weightedTokens(normalizedQuery);
    const queryWeight = sumWeights(queryTokens);
    const miniResults = this.miniSearch.search(normalizedQuery, {
      limit: candidateLimit,
      boost: { question: 3, optionsText: 1.2, tagsText: 0.6 },
      combineWith: 'OR',
      prefix: true,
      fuzzy: 0.2,
    });

    const results = [];
    for (const hit of miniResults) {
      const question = this.byId.get(String(hit.id));
      if (!question) continue;
      const score = this.scoreCandidate(queryTokens, queryWeight, question);
      if (score <= 0) continue;
      results.push({
        ...question,
        score: round(score),
        rawScore: round(hit.score),
      });
    }
    results.sort((a, b) => b.score - a.score || b.rawScore - a.rawScore);
    const top = results.slice(0, limit);
    const best = top[0] ?? null;
    return {
      query,
      normalizedQuery,
      results: top,
      threshold,
      best,
      shouldAutoAnswer: Boolean(best && best.score >= threshold),
    };
  }
}

export function createSearch(questions, options) {
  return new QuestionSearch(questions, options);
}

export function clampThreshold(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_MATCH_THRESHOLD;
  return Math.min(0.95, Math.max(0.1, number));
}

export function round(value, places = 4) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}
