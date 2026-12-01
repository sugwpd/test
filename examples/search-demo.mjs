/**
 * Standalone MiniSearch demo with 3 fixture questions and 3 simulated OCR
 * texts. Run with: npm run demo
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { QuestionSearch, cleanOcrText, DEFAULT_MATCH_THRESHOLD } from '../src/search.js';

const questions = JSON.parse(
  readFileSync(fileURLToPath(new URL('./demo-questions.json', import.meta.url)), 'utf8'),
);
const search = new QuestionSearch(questions, { threshold: DEFAULT_MATCH_THRESHOLD });

const simulatedOcr = [
  {
    label: '1. 标点/换行差异',
    text: '机场管理机构应当至少每( )年\n开展一次针对目视助航设施的管理工作评估',
  },
  {
    label: '2. 少量 OCR 错字（巡枧）',
    text: '全天开放的机场, 目视助航设施的每日全面巡枧检查应在( )前完成首次巡视检查。',
  },
  {
    label: '3. 无关题干（应低于阈值）',
    text: '今天天气怎么样？附近有什么好吃的餐厅？',
  },
];

for (const sample of simulatedOcr) {
  const cleaned = cleanOcrText(sample.text);
  const result = search.search(cleaned);
  console.log(`\n=== ${sample.label} ===`);
  console.log(`OCR: ${cleaned.replace(/\n/g, ' / ')}`);
  console.log(`阈值: ${result.threshold}  自动给答案: ${result.shouldAutoAnswer ? '是' : '否（展示候选）'}`);
  result.results.forEach((item, index) => {
    console.log(`  ${index + 1}. [${item.score.toFixed(3)}] ${item.id}  ${item.question}`);
  });
  if (!result.results.length) console.log('  （无候选）');
}

console.log('\n提示：题库文件位于 public/data/questions.json；测试使用 examples/demo-questions.json。');
