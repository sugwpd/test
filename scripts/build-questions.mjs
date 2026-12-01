#!/usr/bin/env node
/**
 * Build the app's local question bank and question images.
 *
 * Supported sources:
 *   1. 目视助航题库_刷题_分类搜索版.html (preferred, includes embedded images)
 *      The payload is { title, cats, diffs, types, q: [...], imgs: { "0": "data:image/..." } }.
 *   2. The older 刷题.html payload { rules, qs: [...] } (text only).
 *
 * Usage:
 *   npm run questions -- "D:\path\to\目视助航题库_刷题_分类搜索版.html"
 *   QUESTION_SOURCE="D:\path\to\bank.html" npm run questions
 */
import { createHash } from 'node:crypto';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUTPUT = resolve(ROOT, 'public/data/questions.json');
const META_OUTPUT = resolve(ROOT, 'public/data/questions.meta.json');
const IMAGE_DIR = resolve(ROOT, 'public/images/questions');
const DEFAULT_SOURCE = 'D:\\DS工作区-D\\目视助航题库_刷题_分类搜索版.html';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const TYPE_LABELS = ['单选题', '多选题', '判断题'];
const TYPE_KEYS = ['single', 'multiple', 'judge'];

const sourcePath = resolve(process.argv[2] || process.env.QUESTION_SOURCE || DEFAULT_SOURCE);
const outputPath = process.argv[3] ? resolve(process.argv[3]) : DEFAULT_OUTPUT;

const sourceBytes = readFileSync(sourcePath);
const sourceText = sourceBytes.toString('utf8');
const marker = '<script id="data" type="application/json">';
const markerIndex = sourceText.indexOf(marker);
if (markerIndex < 0) throw new Error('未在源 HTML 中找到 <script id="data" type="application/json">');
const endIndex = sourceText.indexOf('</script>', markerIndex + marker.length);
if (endIndex < 0) throw new Error('题库 JSON 脚本没有结束标签');
const payload = JSON.parse(sourceText.slice(markerIndex + marker.length, endIndex));

const cleanInline = (value) => {
  if (typeof value !== 'string') return '';
  return value
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/ *\n+ */g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
};

const cleanBlock = (value) => {
  if (typeof value !== 'string') return '';
  return value
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const formatAnswer = (optionLabels, options, indexes) => {
  const labels = indexes.map((index) => optionLabels[index]).filter(Boolean);
  const answerLabel = labels.join('、');
  if (indexes.length === 1) {
    return {
      answer: options[indexes[0]] ? `${answerLabel}. ${options[indexes[0]]}` : answerLabel,
      answerLabel,
    };
  }
  const detail = indexes
    .map((index) => `${optionLabels[index]}. ${options[index]}`)
    .join('；');
  return { answer: `${answerLabel}（${detail}）`, answerLabel };
};

const imageExtFromMime = (mime) => {
  const map = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
  };
  return map[mime.toLowerCase()] ?? 'jpg';
};

function extractImages(imagesPayload) {
  rmSync(IMAGE_DIR, { recursive: true, force: true });
  mkdirSync(IMAGE_DIR, { recursive: true });
  const pathByKey = new Map();
  let bytes = 0;
  for (const [key, dataUri] of Object.entries(imagesPayload ?? {})) {
    if (typeof dataUri !== 'string') continue;
    const comma = dataUri.indexOf(',');
    if (comma < 0 || !dataUri.startsWith('data:image/')) continue;
    const header = dataUri.slice(0, comma);
    const mimeMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64$/.exec(header);
    if (!mimeMatch) continue;
    const buffer = Buffer.from(dataUri.slice(comma + 1), 'base64');
    const ext = imageExtFromMime(mimeMatch[1]);
    const safeKey = String(key).replace(/[^a-zA-Z0-9_-]/g, '_');
    const file = `${safeKey}.${ext}`;
    writeFileSync(resolve(IMAGE_DIR, file), buffer);
    pathByKey.set(String(key), `images/questions/${file}`);
    bytes += buffer.byteLength;
  }
  return { pathByKey, bytes, count: pathByKey.size };
}

function buildFromNewPayload(data, imageInfo) {
  const cats = Array.isArray(data.cats) ? data.cats : [];
  const diffs = Array.isArray(data.diffs) ? data.diffs : [];
  const types = Array.isArray(data.types) ? data.types : TYPE_LABELS;
  const questions = [];
  const seen = new Set();
  let skipped = 0;

  for (const raw of data.q ?? []) {
    const id = String(raw[0] ?? '').trim();
    const question = cleanInline(raw[4]);
    const options = (raw[5] ?? []).map((option) => cleanInline(option?.[1]));
    const optionLabels = (raw[5] ?? []).map((option) => String(option?.[0] ?? ''));
    const answerLetters = String(raw[6] ?? '').toUpperCase().replace(/[^A-Z]/g, '');
    const answerIndexes = [...answerLetters]
      .map((letter) => optionLabels.indexOf(letter))
      .filter((index) => index >= 0);
    const typeIndex = Number(raw[3] ?? 0);
    const typeLabel = types[typeIndex] ?? TYPE_LABELS[typeIndex] ?? '试题';
    const categoryIndex = Number(raw[1] ?? -1);
    const rule = cats[categoryIndex] ?? '未分类';
    const difficulty = diffs[Number(raw[2] ?? -1)] ?? '未分级';
    const stemImages = [];
    const explanationImages = [];
    const optionImages = options.map(() => []);

    for (const ref of raw[8] ?? []) {
      const category = Number(ref?.[0]);
      const key = String(ref?.[1] ?? '');
      const imagePath = imageInfo.pathByKey.get(key);
      if (!imagePath) continue;
      if (category === 10) {
        stemImages.push(imagePath);
      } else if (category >= 11 && category <= 15) {
        const index = category - 11;
        if (optionImages[index]) optionImages[index].push(imagePath);
      } else if (category === 16 || category >= 17) {
        explanationImages.push(imagePath);
      }
    }

    if (!id || seen.has(id) || !question || !options.length || !answerIndexes.length) {
      skipped += 1;
      continue;
    }
    seen.add(id);
    const { answer, answerLabel } = formatAnswer(optionLabels, options, answerIndexes);
    const imageCount = stemImages.length
      + explanationImages.length
      + optionImages.reduce((sum, list) => sum + list.length, 0);
    questions.push({
      id,
      question,
      answer,
      answerLabel,
      answerIndexes,
      options,
      optionLabels,
      tags: [rule, typeLabel, difficulty],
      type: TYPE_KEYS[typeIndex] ?? 'single',
      typeLabel,
      rule,
      difficulty,
      explanation: cleanBlock(raw[7]),
      hasImage: imageCount > 0,
      imageCount,
      stemImages,
      optionImages,
      explanationImages,
    });
  }
  return { questions, skipped };
}

function buildFromOldPayload(data) {
  const rules = Array.isArray(data.rules) ? data.rules : [];
  const questions = [];
  const seen = new Set();
  let skipped = 0;
  for (const raw of data.qs ?? []) {
    const id = String(raw.k ?? '').trim();
    const question = cleanInline(raw.q);
    const options = (raw.o ?? []).map(cleanInline);
    const optionLabels = options.map((_, index) => LETTERS[index]);
    const indexes = [...new Set((raw.a ?? []).filter(Number.isInteger))].sort((a, b) => a - b);
    const typeId = Number(raw.t ?? 1);
    const ruleIndex = Number(raw.r ?? -1);
    const rule = ruleIndex >= 0 && ruleIndex < rules.length ? rules[ruleIndex] : '未分类';
    const typeLabel = TYPE_LABELS[typeId - 1] ?? '试题';
    if (!id || seen.has(id) || !question || !options.length || !indexes.length) {
      skipped += 1;
      continue;
    }
    seen.add(id);
    const { answer, answerLabel } = formatAnswer(optionLabels, options, indexes);
    questions.push({
      id,
      question,
      answer,
      answerLabel,
      answerIndexes: indexes,
      options,
      optionLabels,
      tags: [rule, typeLabel],
      type: TYPE_KEYS[typeId - 1] ?? 'single',
      typeLabel,
      rule,
      difficulty: raw.d === 2 ? '中级' : raw.d === 3 ? '高级' : '初级',
      explanation: cleanBlock(raw.e),
      hasImage: false,
      imageCount: 0,
      stemImages: [],
      optionImages: options.map(() => []),
      explanationImages: [],
    });
  }
  return { questions, skipped };
}

const isNewSchema = Array.isArray(payload.q) && payload.imgs && typeof payload.imgs === 'object';
const imageInfo = isNewSchema
  ? extractImages(payload.imgs)
  : { pathByKey: new Map(), bytes: 0, count: 0 };
const { questions, skipped } = isNewSchema
  ? buildFromNewPayload(payload, imageInfo)
  : buildFromOldPayload(payload);

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify(questions), 'utf8');
const meta = {
  title: payload.title ?? '本地题库',
  count: questions.length,
  skipped,
  source: sourcePath,
  sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'),
  generatedAt: new Date().toISOString(),
  schema: isNewSchema ? 'new' : 'legacy',
  types: Object.fromEntries(TYPE_LABELS.map((label) => [
    label,
    questions.filter((question) => question.typeLabel === label).length,
  ])),
  withImages: questions.filter((question) => question.hasImage).length,
  imageFiles: imageInfo.count,
  imageBytes: imageInfo.bytes,
};
writeFileSync(META_OUTPUT, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
console.log(`Wrote ${questions.length} questions to ${outputPath} (${(statSync(outputPath).size / 1024 / 1024).toFixed(2)} MiB)`);
console.log(`Skipped ${skipped}; types ${JSON.stringify(meta.types)}; images ${meta.withImages} questions / ${meta.imageFiles} files (${(meta.imageBytes / 1024 / 1024).toFixed(2)} MiB)`);
