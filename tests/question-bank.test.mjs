import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const questions = JSON.parse(readFileSync(resolve(root, 'public/data/questions.json'), 'utf8'));

test('generated bank has 6,346 questions and the expected image coverage', () => {
  assert.equal(questions.length, 6346);
  assert.equal(questions.filter((question) => question.hasImage).length, 781);
  const imageCount = questions.reduce((sum, question) => sum + (question.imageCount ?? 0), 0);
  assert.equal(imageCount, 1595);
  const sample = questions.find((question) => question.id === '239');
  assert.ok(sample);
  assert.equal(sample.answer, 'D. 滑行道边灯');
  assert.deepEqual(sample.stemImages, ['images/questions/0.jpg']);
});

test('every referenced question image exists and option image arrays align', () => {
  const imagePaths = new Set();
  for (const question of questions) {
    assert.ok(Array.isArray(question.stemImages));
    assert.ok(Array.isArray(question.optionImages));
    assert.ok(Array.isArray(question.explanationImages));
    assert.equal(question.optionImages.length, question.options.length);
    for (const image of [
      ...question.stemImages,
      ...question.optionImages.flat(),
      ...question.explanationImages,
    ]) {
      imagePaths.add(image);
    }
  }
  assert.equal(imagePaths.size, 804);
  for (const image of imagePaths) {
    const absolute = resolve(root, 'public', image);
    assert.ok(existsSync(absolute), `missing image: ${image}`);
    assert.ok(statSync(absolute).size > 0, `empty image: ${image}`);
  }
});
