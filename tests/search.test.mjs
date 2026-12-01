import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  QuestionSearch,
  cleanOcrText,
  normalizeForMatch,
  tokenizeForSearch,
  DEFAULT_MATCH_THRESHOLD,
} from '../src/search.js';

const questions = JSON.parse(
  readFileSync(fileURLToPath(new URL('../examples/demo-questions.json', import.meta.url)), 'utf8'),
);

test('cleanOcrText normalizes punctuation, whitespace and line breaks', () => {
  const raw = '  全天开放的机场, 目视助航设施\r\n\r\n\r\n的每日全面巡视检查应在( )前完成  ';
  const cleaned = cleanOcrText(raw);
  assert.equal(cleaned, '全天开放的机场，目视助航设施的每日全面巡视检查应在（）前完成');
  assert.equal(normalizeForMatch('PAPI 灯，是否 正常？'), 'papi 灯 是否 正常');
});

test('tokenizer creates Chinese unigrams/bigrams/trigrams and Latin words', () => {
  const tokens = tokenizeForSearch('PAPI灯正常');
  assert.ok(tokens.includes('papi'));
  assert.ok(tokens.includes('灯'));
  assert.ok(tokens.includes('灯正'));
  assert.ok(tokens.includes('灯正常'));
});

test('exact stem returns the right question above the default threshold', () => {
  const search = new QuestionSearch(questions);
  const result = search.search('机场管理机构应当至少每（）年开展一次针对目视助航设施的管理工作评估。');
  assert.equal(result.best.id, 'demo-001');
  assert.ok(result.best.score > 0.9);
  assert.equal(result.shouldAutoAnswer, true);
  assert.equal(result.threshold, DEFAULT_MATCH_THRESHOLD);
});

test('one wrong OCR character still ranks the right question first', () => {
  const search = new QuestionSearch(questions);
  const result = search.search('全天开放的机场，目视助航设施的每日全面巡枧检查应在（）前完成首次巡视检查。');
  assert.equal(result.best.id, 'demo-002');
  assert.ok(result.best.score >= DEFAULT_MATCH_THRESHOLD);
});

test('unrelated text is below threshold and never auto-answers', () => {
  const search = new QuestionSearch(questions);
  const result = search.search('今天天气怎么样？附近有什么好吃的餐厅？');
  assert.equal(result.shouldAutoAnswer, false);
  assert.ok(!result.best || result.best.score < DEFAULT_MATCH_THRESHOLD);
});

test('returns at most Top 5 sorted by descending score', () => {
  const search = new QuestionSearch(questions);
  const result = search.search('民用机场分为运输机场和通用机场', { limit: 5 });
  assert.ok(result.results.length <= 5);
  result.results.forEach((item, index) => {
    assert.ok(item.score >= 0 && item.score <= 1);
    if (index > 0) assert.ok(result.results[index - 1].score >= item.score);
  });
});

test('threshold can be configured and clamps to a safe range', () => {
  const search = new QuestionSearch(questions, { threshold: 0.72 });
  assert.equal(search.threshold, 0.72);
  assert.equal(search.setThreshold(2), 0.95);
  assert.equal(search.setThreshold(-1), 0.1);
  assert.equal(search.setThreshold('bad'), DEFAULT_MATCH_THRESHOLD);
});
