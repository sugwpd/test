import {
  QuestionSearch,
  cleanOcrText,
  DEFAULT_MATCH_THRESHOLD,
  DEFAULT_RESULT_LIMIT,
} from './search.js';
import {
  createOcrAdapter,
  getFriendlyErrorMessage,
  MODEL_CACHE_NAME,
  MODEL_TOTAL_BYTES,
  formatBytesLabel,
} from './ocrAdapter.js';
import {
  APP_VERSION,
  canUseServiceWorker,
  loadThreshold,
  saveThreshold,
} from './config.js';

const $ = (id) => document.getElementById(id);
const dom = {
  networkBadge: $('networkBadge'),
  photoInput: $('photoInput'),
  manualToggle: $('manualToggle'),
  modelPreload: $('modelPreload'),
  bankStatus: $('bankStatus'),
  bankMeta: $('bankMeta'),
  modelStatus: $('modelStatus'),
  modelMeta: $('modelMeta'),
  modelPanel: $('modelPanel'),
  modelPanelTitle: $('modelPanelTitle'),
  modelPanelText: $('modelPanelText'),
  modelPanelPercent: $('modelPanelPercent'),
  modelProgressBar: $('modelProgressBar'),
  modelProgressDetail: $('modelProgressDetail'),
  modelRetry: $('modelRetry'),
  previewSection: $('previewSection'),
  previewTitle: $('previewTitle'),
  previewImage: $('previewImage'),
  clearImage: $('clearImage'),
  retryOcr: $('retryOcr'),
  processingPanel: $('processingPanel'),
  processingTitle: $('processingTitle'),
  processingPercent: $('processingPercent'),
  processingBar: $('processingBar'),
  processingDetail: $('processingDetail'),
  errorPanel: $('errorPanel'),
  errorTitle: $('errorTitle'),
  errorMessage: $('errorMessage'),
  errorRetry: $('errorRetry'),
  errorManual: $('errorManual'),
  manualPanel: $('manualPanel'),
  manualClose: $('manualClose'),
  manualForm: $('manualForm'),
  manualInput: $('manualInput'),
  resultSection: $('resultSection'),
  autoResult: $('autoResult'),
  candidatePanel: $('candidatePanel'),
  candidateTitle: $('candidateTitle'),
  candidateBestScore: $('candidateBestScore'),
  candidateHint: $('candidateHint'),
  candidateList: $('candidateList'),
  answerPanel: $('answerPanel'),
  ocrDetails: $('ocrDetails'),
  ocrConfidence: $('ocrConfidence'),
  ocrText: $('ocrText'),
  ocrRuntime: $('ocrRuntime'),
  thresholdRange: $('thresholdRange'),
  thresholdValue: $('thresholdValue'),
  thresholdSummary: $('thresholdSummary'),
  thresholdReset: $('thresholdReset'),
  toast: $('toast'),
  imageDialog: $('imageDialog'),
  imageDialogImg: $('imageDialogImg'),
  imageDialogClose: $('imageDialogClose'),
  installButton: $('installButton'),
};

const state = {
  questions: [],
  search: null,
  threshold: loadThreshold(),
  ocr: null,
  currentFile: null,
  previewUrl: null,
  lastQuery: '',
  querySource: '',
  lastSearch: null,
  lastOcr: null,
  busy: false,
  operation: null,
  modelState: 'idle',
  modelCached: false,
  bankReady: false,
  networkInitialized: false,
  online: navigator.onLine,
  errorAction: null,
  installPrompt: null,
  searchingTimer: null,
  runToken: 0,
};

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

boot();

function boot() {
  initOcr();
  bindEvents();
  updateThresholdUI(state.threshold, { apply: false });
  updateNetworkBadge();

  if (window.location.protocol === 'file:') {
    setBankError('请通过 localhost 或 HTTPS 打开');
    showError('浏览器不允许 file:// 页面加载本地题库和 Service Worker。请在项目目录执行 npm run preview，然后访问显示的 http://localhost 地址。', {
      title: '需要本地服务器',
      manual: false,
    });
  } else {
    loadQuestions();
  }

  checkModelCache();
  registerServiceWorker();
  exposeDebugHandle();
  dom.installButton.addEventListener('click', promptInstall);
}

function initOcr() {
  state.ocr = createOcrAdapter({
    onProgress: handleOcrProgress,
    onStatus: handleOcrStatus,
  });
}

function bindEvents() {
  dom.photoInput.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    // Reset the input so selecting the same file again still fires "change".
    event.target.value = '';
    if (file) handleSelectedFile(file);
  });

  dom.manualToggle.addEventListener('click', () => {
    if (dom.manualPanel.hidden) openManual();
    else closeManual();
  });
  dom.manualClose.addEventListener('click', closeManual);
  dom.modelPreload.addEventListener('click', () => preloadModel());
  dom.modelRetry.addEventListener('click', () => preloadModel());
  dom.clearImage.addEventListener('click', clearImage);
  dom.retryOcr.addEventListener('click', rerunCurrent);
  dom.errorRetry.addEventListener('click', () => {
    const action = state.errorAction;
    dom.errorPanel.hidden = true;
    if (action) action();
  });
  dom.errorManual.addEventListener('click', () => {
    dom.errorPanel.hidden = true;
    openManual(state.lastQuery);
  });
  dom.manualForm.addEventListener('submit', handleManualSubmit);
  dom.thresholdRange.addEventListener('input', () => {
    state.threshold = saveThreshold(dom.thresholdRange.value);
    updateThresholdUI(state.threshold);
    scheduleResearch();
  });
  dom.thresholdRange.addEventListener('change', scheduleResearch);
  dom.thresholdReset.addEventListener('click', () => {
    state.threshold = saveThreshold(DEFAULT_MATCH_THRESHOLD);
    updateThresholdUI(state.threshold);
    scheduleResearch();
    showToast('已恢复默认阈值 0.50');
  });
  dom.imageDialogClose.addEventListener('click', closeLightbox);
  dom.imageDialog.addEventListener('click', (event) => {
    if (event.target === dom.imageDialog) closeLightbox();
  });

  window.addEventListener('online', () => {
    updateNetworkBadge();
    showToast('网络已恢复，本地识别仍优先使用缓存');
  });
  window.addEventListener('offline', () => {
    updateNetworkBadge();
    showToast('已进入离线模式，已缓存的题库和模型仍可使用');
  });
  window.addEventListener('beforeunload', () => {
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  });
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    dom.installButton.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    dom.installButton.hidden = true;
    showToast('已安装到桌面，可从主屏幕离线打开');
  });
}

async function loadQuestions() {
  try {
    state.bankReady = false;
    dom.bankStatus.textContent = '加载中…';
    dom.bankStatus.className = 'status-value is-loading';
    dom.bankMeta.textContent = '正在读取本地 questions.json';
    const response = await fetch(new URL('data/questions.json', document.baseURI), {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data) || data.length === 0) throw new Error('题库格式不正确');
    state.questions = data;
    dom.bankStatus.textContent = '建立索引…';
    dom.bankMeta.textContent = `已读取 ${data.length.toLocaleString('zh-CN')} 道题`;
    // Let the status paint before the CPU-bound MiniSearch indexing.
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
    const search = new QuestionSearch(data, { threshold: state.threshold });
    state.search = search;
    state.bankReady = true;
    dom.bankStatus.textContent = `${data.length.toLocaleString('zh-CN')} 道题`;
    dom.bankStatus.className = 'status-value is-ready';
    dom.bankMeta.textContent = 'MiniSearch 本地索引已就绪';
    const initialQuery = new URLSearchParams(window.location.search).get('q');
    if (initialQuery) {
      state.lastQuery = cleanOcrText(initialQuery);
      state.querySource = 'manual';
      dom.manualInput.value = initialQuery;
      openManual(initialQuery);
      performSearch(state.lastQuery);
    }
    setTimeout(prefetchQuestionImages, 1200);
    // Warm the OCR engine in the background so the first photo does not also
    // pay for ORT session creation and model warmup.
    setTimeout(() => {
      if (state.busy || state.modelState !== 'idle') return;
      if (navigator.connection?.saveData) return;
      if (!navigator.onLine && !state.modelCached) return;
      preloadModel({ quiet: true });
    }, 2200);
  } catch (error) {
    console.error('题库加载失败', error);
    setBankError('加载失败');
    state.bankReady = false;
    state.search = null;
    const offlineHint = navigator.onLine ? '' : ' 当前处于离线状态，题库可能尚未被缓存。';
    showError(`无法加载本地题库。${offlineHint}请检查网络后重试，或确认 public/data/questions.json 已随应用部署。`, {
      title: '题库加载失败',
      retry: loadQuestions,
    });
  }
}

function setBankError(label) {
  dom.bankStatus.textContent = label;
  dom.bankStatus.className = 'status-value is-error';
  dom.bankMeta.textContent = '无法读取本地题库';
}

async function checkModelCache() {
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const [det, rec, runtime] = await Promise.all([
      cache.match(new URL('det_mobile.onnx', state.ocr.baseUrl).href),
      cache.match(new URL('rec_mobile.onnx', state.ocr.baseUrl).href),
      caches.match(new URL('ort/ort-wasm-simd-threaded.wasm', document.baseURI).href, { ignoreVary: true }),
    ]);
    state.modelCached = Boolean(det && rec && runtime);
    if (state.modelCached && state.modelState === 'idle') {
      setModelCard('已缓存', '首次识别时快速初始化', 'is-ready');
      dom.modelPreload.textContent = '模型已缓存';
      dom.modelMeta.textContent = '无需重新下载，可离线识别';
    }
  } catch (error) {
    console.warn('无法检查模型缓存', error);
  }
}

/**
 * Cache all question figures in the background so the image-bearing question
 * bank also works offline. The Service Worker performs the actual caching;
 * this loop only schedules fetches with a small concurrency limit.
 */
async function prefetchQuestionImages() {
  if (!state.online || !('caches' in window) || navigator.connection?.saveData) {
    if (navigator.connection?.saveData) dom.bankMeta.textContent = '本地索引就绪 · 省流量模式，配图按需加载';
    return;
  }
  if (!canUseServiceWorker()) return;
  if (!navigator.serviceWorker.controller) {
    await Promise.race([
      new Promise((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      }),
      new Promise((resolve) => setTimeout(resolve, 15_000)),
    ]);
  }
  if (!navigator.serviceWorker.controller) return;

  const urls = [...new Set(state.questions.flatMap((question) => [
    ...(question.stemImages ?? []),
    ...(question.optionImages ?? []).flat(),
    ...(question.explanationImages ?? []),
  ]))].map(imageSrc);
  if (!urls.length) return;

  let cursor = 0;
  let done = 0;
  let cached = 0;

  const updateLabel = () => {
    if (!state.bankReady) return;
    dom.bankMeta.textContent = done >= urls.length
      ? `本地索引就绪 · ${cached} 张配图可离线`
      : `本地索引就绪 · 配图缓存 ${done}/${urls.length}`;
  };

  const worker = async () => {
    while (cursor < urls.length && state.online) {
      if (state.busy || state.modelState === 'loading') {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      const url = urls[cursor];
      cursor += 1;
      try {
        const hit = await caches.match(url, { ignoreVary: true });
        if (hit) {
          cached += 1;
        } else {
          const response = await fetch(url);
          if (response.ok) {
            cached += 1;
            await response.blob();
          }
        }
      } catch {
        // A failed image should never block the app or the OCR flow.
      }
      done += 1;
      if (done % 20 === 0 || done >= urls.length) updateLabel();
    }
  };

  await Promise.all(Array.from({ length: 4 }, worker));
  updateLabel();
  if (done >= urls.length && cached === urls.length) {
    try {
      if (!sessionStorage.getItem('offline-quiz.imageCacheNotified')) {
        sessionStorage.setItem('offline-quiz.imageCacheNotified', '1');
        showToast(`${urls.length} 张题目配图已缓存，可离线查看`);
      }
    } catch {
      // Ignore storage restrictions.
    }
  }
}

async function preloadModel({ quiet = false } = {}) {
  if (state.busy) {
    showToast('请等待当前识别完成');
    return;
  }
  if (state.modelState === 'ready') {
    showToast('识别模型已就绪，可以离线识别');
    return;
  }
  if (state.modelState === 'loading') return;
  state.operation = 'preload';
  state.modelState = 'loading';
  dom.modelPanel.hidden = false;
  dom.modelPanel.className = 'panel model-panel';
  dom.modelRetry.hidden = true;
  dom.modelPreload.disabled = true;
  setModelCard('下载中…', '首次约 35 MB', 'is-loading');
  updateModelProgress({
    percent: 0,
    text: '正在准备本地识别引擎',
    detail: '首次使用需下载模型与运行时，之后离线可用',
  });

  try {
    await state.ocr.ensureReady();
    await requestPersistentStorage();
    if (!quiet) showToast('识别模型已缓存，之后可离线识别');
  } catch (error) {
    console.error('模型加载失败', error);
    showModelError(error);
    if (!quiet) showToast(getFriendlyErrorMessage(error));
  } finally {
    if (state.operation === 'preload') state.operation = null;
    dom.modelPreload.disabled = state.modelState === 'ready';
  }
}

function handleSelectedFile(file) {
  if (state.busy) {
    showToast('识别仍在进行，请稍候');
    return;
  }
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i.test(file.name)) {
    showError('请选择图片文件（JPG、PNG、HEIC 等）。', { title: '文件格式不支持', manual: false });
    return;
  }
  if (file.size > 30 * 1024 * 1024) {
    showError('图片超过 30 MB。请用手机截图，或选择尺寸更小的图片。', { title: '图片过大', manual: false });
    return;
  }
  if (!state.bankReady) {
    showError('题库仍在加载，请稍候几秒后再选择图片。', { title: '题库尚未就绪', manual: false });
    return;
  }

  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.currentFile = file;
  state.previewUrl = URL.createObjectURL(file);
  state.lastOcr = null;
  state.lastQuery = '';
  state.lastSearch = null;
  dom.previewImage.src = state.previewUrl;
  dom.previewTitle.textContent = '待识别';
  dom.previewSection.hidden = false;
  dom.ocrDetails.hidden = true;
  dom.errorPanel.hidden = true;
  dom.resultSection.hidden = true;
  dom.candidatePanel.hidden = true;
  dom.answerPanel.hidden = true;
  dom.autoResult.hidden = true;
  runOcr(file);
}

async function runOcr(file) {
  if (state.busy) return;
  if (!state.search) {
    showError('题库还未准备好，暂时无法检索。请稍后再试。', { title: '题库尚未就绪', manual: false });
    return;
  }
  const token = ++state.runToken;
  state.busy = true;
  state.operation = 'ocr';
  state.modelState = state.modelState === 'ready' ? 'ready' : 'idle';
  dom.errorPanel.hidden = true;
  dom.resultSection.hidden = true;
  dom.answerPanel.hidden = true;
  dom.candidatePanel.hidden = true;
  dom.autoResult.hidden = true;
  dom.processingPanel.hidden = false;
  dom.processingTitle.textContent = state.modelCached ? '正在从本机加载模型' : '正在准备识别模型';
  dom.processingPercent.textContent = '0%';
  dom.processingBar.style.width = '0%';
  dom.processingDetail.textContent = '首次使用需下载识别模型，之后离线可用';
  dom.processingPanel.querySelector('.progress-track')?.setAttribute('aria-valuenow', '0');
  dom.previewTitle.textContent = '识别中…';
  dom.retryOcr.disabled = true;

  try {
    const result = await state.ocr.recognize(file);
    if (token !== state.runToken) return;
    const text = cleanOcrText(result.text);
    if (!text) throw new Error('empty OCR text');
    state.lastOcr = result;
    updateOcrDetails(text, result);
    state.lastQuery = text;
    state.querySource = 'ocr';
    performSearch(text);
    dom.previewTitle.textContent = '已识别';
    dom.processingPanel.hidden = true;
    await requestPersistentStorage();
  } catch (error) {
    if (token !== state.runToken) return;
    console.error('识别失败', error);
    dom.processingPanel.hidden = true;
    dom.previewTitle.textContent = '识别失败';
    showError(getFriendlyErrorMessage(error), {
      title: '识别没有完成',
      retry: () => runOcr(file),
    });
  } finally {
    if (token === state.runToken) {
      state.busy = false;
      state.operation = null;
      dom.retryOcr.disabled = false;
    }
  }
}

function handleManualSubmit(event) {
  event.preventDefault();
  if (!state.search) {
    showToast('题库仍在加载，请稍候');
    return;
  }
  const cleaned = cleanOcrText(dom.manualInput.value);
  if (cleaned.replace(/\s/g, '').length < 2) {
    showToast('请至少输入 2 个字');
    dom.manualInput.focus();
    return;
  }
  state.lastQuery = cleaned;
  state.querySource = 'manual';
  dom.errorPanel.hidden = true;
  dom.previewTitle.textContent = state.currentFile ? '已选择图片' : '';
  updateManualOcrDetails(cleaned);
  performSearch(cleaned);
  closeManual();
}

function performSearch(query, { scroll = true } = {}) {
  if (!state.search) return;
  const result = state.search.search(query, {
    threshold: state.threshold,
    limit: DEFAULT_RESULT_LIMIT,
  });
  state.lastSearch = result;
  renderSearchResult(result, { scroll });
}

function scheduleResearch() {
  if (!state.lastQuery || !state.search) return;
  clearTimeout(state.searchingTimer);
  state.searchingTimer = setTimeout(() => {
    performSearch(state.lastQuery, { scroll: false });
  }, 180);
}

function renderSearchResult(result, { scroll = true } = {}) {
  dom.resultSection.hidden = false;
  dom.answerPanel.hidden = true;
  dom.autoResult.hidden = true;
  renderCandidateList(result);

  if (result.shouldAutoAnswer && result.best) {
    dom.candidatePanel.hidden = true;
    dom.autoResult.innerHTML = `
      <div class="auto-result-head">已自动匹配 · 分数 ${formatScore(result.best.score)} / 阈值 ${result.threshold.toFixed(2)}</div>
    `;
    dom.autoResult.hidden = false;
    renderAnswer(result.best, { auto: true });
    if (scroll) dom.resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }

  dom.candidatePanel.hidden = false;
  if (scroll) dom.resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderCandidateList(result) {
  dom.candidateBestScore.textContent = result.best ? formatScore(result.best.score) : '0.00';
  if (!result.results.length) {
    dom.candidateTitle.textContent = '没有找到候选题目';
    dom.candidateHint.textContent = 'OCR 文本与题库中的题干重合度过低。请尝试让题目占满画面，或使用「手动输入题干」。';
    dom.candidateList.innerHTML = `
      <div class="candidate-empty">
        <p>可以检查图片是否清晰、是否拍到完整题干，也可以直接手动输入。</p>
      </div>
    `;
    return;
  }

  dom.candidateTitle.textContent = result.shouldAutoAnswer
    ? '其他相近题目'
    : `匹配度不足，请从 Top ${result.results.length} 中确认`;
  dom.candidateHint.textContent = result.shouldAutoAnswer
    ? `已按阈值 ${result.threshold.toFixed(2)} 自动展示最佳答案；以下为其他相近题目，可手动改选。`
    : `最高分 ${formatScore(result.best.score)}，低于阈值 ${result.threshold.toFixed(2)}。为避免误导，不会直接给出答案。`;
  dom.candidateList.innerHTML = result.results.map((question, index) => {
    const thumbnail = firstImageOf(question);
    const tags = [
      ...(question.tags ?? []),
      question.hasImage ? `含图${question.imageCount ? ` ${question.imageCount}` : ''}` : null,
    ].filter(Boolean);
    return `
      <button class="candidate-item" type="button" data-question-id="${escapeAttr(question.id)}">
        <span class="candidate-top">
          <span class="candidate-rank">${index + 1}</span>
          <span class="candidate-score">匹配 <strong>${formatScore(question.score)}</strong></span>
        </span>
        <span class="candidate-question">${escapeHtml(question.question)}</span>
        ${thumbnail ? `<span class="candidate-thumb"><img src="${escapeAttr(imageSrc(thumbnail))}" alt="题目配图" loading="lazy" decoding="async"></span>` : ''}
        <span class="candidate-tags">${escapeHtml(tags.join(' · '))}</span>
      </button>
    `;
  }).join('');
  dom.candidateList.querySelectorAll('[data-question-id]').forEach((button) => {
    button.addEventListener('click', () => {
      const question = result.results.find((item) => String(item.id) === button.dataset.questionId);
      if (question) renderAnswer(question, { auto: false, fromCandidate: true });
    });
  });
}

function renderAnswer(question, { auto = false, fromCandidate = false } = {}) {
  const answerIndexes = new Set((question.answerIndexes ?? []).map(Number));
  const optionLabels = question.optionLabels ?? [];
  const options = Array.isArray(question.options) && question.options.length
    ? question.options.map((option, index) => {
      const correct = answerIndexes.has(index);
      const optionImages = question.optionImages?.[index] ?? [];
      return `
        <div class="option-row${correct ? ' is-correct' : ''}">
          <span class="option-letter">${escapeHtml(optionLabels[index] ?? LETTERS[index] ?? String(index + 1))}</span>
          <span class="option-content">
            <span>${escapeHtml(option)}</span>
            ${optionImages.length ? `<span class="option-images">${renderImageStrip(optionImages, '选项配图', 'option-image')}</span>` : ''}
          </span>
        </div>
      `;
    }).join('')
    : '';

  const stemImages = question.stemImages?.length
    ? `<div class="answer-images stem-images">${renderImageStrip(question.stemImages, '题目配图')}</div>`
    : '';
  const explanationImages = question.explanationImages?.length
    ? `<div class="answer-images explanation-images">${renderImageStrip(question.explanationImages, '解析配图')}</div>`
    : '';
  const explanation = (question.explanation || explanationImages)
    ? `
      <div class="explanation-block">
        <h3>解析 / 依据</h3>
        ${question.explanation ? `<p>${escapeHtml(question.explanation)}</p>` : ''}
        ${explanationImages}
      </div>
    `
    : '';
  const tags = [
    ...(question.tags ?? []),
    question.hasImage ? `含配图${question.imageCount ? ` ${question.imageCount} 张` : ''}` : null,
  ].filter(Boolean).map((tag, index) => `
    <span class="tag${index >= (question.tags?.length ?? 0) ? ' is-figure' : ''}">${escapeHtml(tag)}</span>
  `).join('');

  dom.answerPanel.innerHTML = `
    <div class="answer-top">
      <div class="answer-kicker">
        <span>${auto ? '最佳匹配' : '已选题目'}</span>
        <span class="match-score">匹配分 ${formatScore(question.score)}</span>
      </div>
      <p class="question-text">${escapeHtml(question.question)}</p>
      ${stemImages}
      <div class="answer-main">
        <span class="answer-main-label">正确答案</span>
        <strong>${escapeHtml(question.answer)}</strong>
      </div>
    </div>
    <div class="answer-body">
      ${options ? `<div class="options-list">${options}</div>` : ''}
      ${explanation}
      <div class="answer-tags">${tags}</div>
      <div class="answer-footer">
        <button class="secondary-button" type="button" data-answer-action="candidates">${auto ? '查看其他候选' : '返回候选'}</button>
        <button class="secondary-button secondary-button--ghost" type="button" data-answer-action="manual">手动检索</button>
        <button class="primary-button" type="button" data-answer-action="retry">重新识别</button>
      </div>
    </div>
  `;
  dom.answerPanel.hidden = false;
  dom.candidatePanel.hidden = true;
  dom.autoResult.hidden = !auto;
  bindLightbox(dom.answerPanel);
  dom.answerPanel.querySelector('[data-answer-action="candidates"]')?.addEventListener('click', () => {
    dom.answerPanel.hidden = true;
    dom.autoResult.hidden = true;
    dom.candidatePanel.hidden = false;
    if (state.lastSearch) {
      dom.candidateBestScore.textContent = state.lastSearch.best ? formatScore(state.lastSearch.best.score) : '0.00';
    }
    dom.candidatePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  dom.answerPanel.querySelector('[data-answer-action="manual"]')?.addEventListener('click', () => openManual(state.lastQuery));
  dom.answerPanel.querySelector('[data-answer-action="retry"]')?.addEventListener('click', rerunCurrent);
  if (fromCandidate) {
    dom.answerPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function rerunCurrent() {
  if (state.busy) {
    showToast('识别仍在进行，请稍候');
    return;
  }
  if (state.currentFile) {
    dom.resultSection.hidden = true;
    runOcr(state.currentFile);
  } else if (state.lastQuery) {
    openManual(state.lastQuery);
  } else {
    dom.photoInput.click();
  }
}

function clearImage() {
  if (state.busy) {
    showToast('识别仍在进行，请稍候');
    return;
  }
  state.runToken += 1;
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = null;
  state.currentFile = null;
  state.lastOcr = null;
  state.lastQuery = '';
  state.lastSearch = null;
  dom.previewImage.removeAttribute('src');
  dom.previewSection.hidden = true;
  dom.resultSection.hidden = true;
  dom.answerPanel.hidden = true;
  dom.candidatePanel.hidden = true;
  dom.autoResult.hidden = true;
  dom.ocrDetails.hidden = true;
  dom.errorPanel.hidden = true;
  dom.processingPanel.hidden = true;
  dom.photoInput.focus?.();
}

function openManual(prefill = '') {
  dom.manualPanel.hidden = false;
  dom.errorPanel.hidden = true;
  if (prefill) dom.manualInput.value = prefill;
  dom.manualPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => dom.manualInput.focus({ preventScroll: true }), 250);
}

function closeManual() {
  dom.manualPanel.hidden = true;
}

function updateOcrDetails(text, result) {
  const scores = (result.lines ?? []).map((line) => line.score).filter((score) => Number.isFinite(score));
  const average = scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;
  dom.ocrConfidence.textContent = average == null ? `${result.lines?.length ?? 0} 行` : `平均置信度 ${(average * 100).toFixed(0)}%`;
  dom.ocrText.textContent = text;
  const provider = result.runtime?.provider ? result.runtime.provider.toUpperCase() : 'WASM';
  const timing = result.timings?.inferenceMs != null
    ? ` · 识别耗时 ${(result.timings.inferenceMs / 1000).toFixed(1)}s`
    : '';
  dom.ocrRuntime.textContent = `PP-OCRv5 mobile · ONNX Runtime ${provider}${timing} · ${result.lines?.length ?? 0} 行文字 · 全程本地推理，图片未上传`;
  dom.ocrDetails.open = false;
  dom.ocrDetails.hidden = false;
}

function updateManualOcrDetails(text) {
  dom.ocrConfidence.textContent = '手动输入';
  dom.ocrText.textContent = text;
  dom.ocrRuntime.textContent = '手动输入 · 使用 MiniSearch 在本地题库中检索';
  dom.ocrDetails.open = false;
  dom.ocrDetails.hidden = false;
}

function handleOcrProgress(progress) {
  if (progress.phase.startsWith('loading_') || progress.phase === 'warmup') {
    if (state.operation === 'ocr') dom.processingPanel.hidden = true;
    updateModelProgress(progress);
  }
  if (['preprocessing', 'detecting', 'recognizing'].includes(progress.phase) && state.operation === 'ocr') {
    dom.modelPanel.hidden = true;
    dom.processingPanel.hidden = false;
    updateProcessingProgress(progress);
  }
}

function handleOcrStatus(status) {
  if (status.state === 'loading-model') {
    state.modelState = 'loading';
    state.operation ||= 'preload';
    dom.modelPanel.hidden = false;
    dom.modelPanel.className = 'panel model-panel';
    dom.modelRetry.hidden = true;
    setModelCard(state.modelCached ? '缓存加载中…' : '下载中…', state.modelCached ? '正在从本机缓存加载' : '首次约 35 MB', 'is-loading');
    if (status.progress) updateModelProgress(status.progress);
  } else if (status.state === 'ready') {
    state.modelState = 'ready';
    state.modelCached = true;
    setModelCard('已缓存', '已就绪 · 可离线识别', 'is-ready');
    dom.modelPanel.hidden = false;
    dom.modelPanel.className = 'panel model-panel is-done';
    dom.modelPanelTitle.textContent = '识别模型已就绪';
    dom.modelPanelText.textContent = '模型已保存在本机，之后断网也能继续识别。';
    dom.modelPanelPercent.textContent = '100%';
    dom.modelProgressBar.style.width = '100%';
    dom.modelProgressDetail.textContent = '模型与运行时已缓存';
    dom.modelPanel.querySelector('.progress-track')?.setAttribute('aria-valuenow', '100');
    dom.modelRetry.hidden = true;
    dom.modelPreload.textContent = '模型已缓存';
    dom.modelPreload.disabled = true;
    if (state.operation === 'preload') {
      setTimeout(() => {
        if (state.modelState === 'ready' && !state.busy) dom.modelPanel.hidden = true;
      }, 2200);
    }
  } else if (status.state === 'recognizing') {
    state.operation = 'ocr';
    if (status.progress) {
      dom.processingPanel.hidden = false;
      updateProcessingProgress(status.progress);
    }
  } else if (status.state === 'error') {
    state.modelState = 'error';
    showModelError(status.error);
  } else if (status.state === 'idle') {
    state.modelState = 'idle';
  }
}

function updateModelProgress(progress) {
  const titleByPhase = {
    loading_dictionary: '正在加载中文字典',
    loading_detection_model: '正在下载文字检测模型',
    loading_recognition_model: '正在下载文字识别模型',
    warmup: '正在初始化识别引擎',
  };
  dom.modelPanel.hidden = false;
  const title = titleByPhase[progress.phase] ?? '正在准备识别模型';
  const cachedPrefix = state.modelCached ? '从本机缓存加载：' : '';
  dom.modelPanelTitle.textContent = `${cachedPrefix}${title}`;
  dom.modelPanelText.textContent = state.modelCached
    ? '正在从本机缓存初始化模型，无需联网。'
    : '首次使用需下载识别模型，之后离线可用。模型会保存在本机，请保持页面打开。';
  const percent = Math.max(0, Math.min(100, progress.percent ?? 0));
  dom.modelPanelPercent.textContent = `${percent}%`;
  dom.modelProgressBar.style.width = `${percent}%`;
  dom.modelProgressDetail.textContent = progress.detail || '模型 21 MB + 运行时 15 MB · 仅首次下载';
  dom.modelPanel.querySelector('.progress-track')?.setAttribute('aria-valuenow', String(percent));
  setModelCard(
    state.modelCached ? '缓存加载中…' : `${percent}%`,
    state.modelCached ? '无需重新下载' : '首次约 35 MB',
    'is-loading',
  );
}

function updateProcessingProgress(progress) {
  const percent = Math.max(0, Math.min(100, progress.percent ?? 0));
  dom.processingTitle.textContent = progress.text || '正在本地识别';
  dom.processingPercent.textContent = `${percent}%`;
  dom.processingBar.style.width = `${percent}%`;
  dom.processingDetail.textContent = progress.detail || '图片不会上传到任何服务器';
  dom.processingPanel.querySelector('.progress-track')?.setAttribute('aria-valuenow', String(percent));
}

function showModelError(error) {
  const message = getFriendlyErrorMessage(error);
  dom.modelPanel.hidden = false;
  dom.modelPanel.className = 'panel model-panel is-error';
  dom.modelPanelTitle.textContent = '识别模型准备失败';
  dom.modelPanelText.textContent = message;
  dom.modelPanelPercent.textContent = '—';
  dom.modelProgressBar.style.width = '0%';
  dom.modelProgressDetail.textContent = '请检查网络后重试';
  dom.modelRetry.hidden = false;
  dom.modelPreload.disabled = false;
  dom.modelPreload.textContent = '重试下载模型';
  setModelCard('加载失败', '可重试或手动检索', 'is-error');
}

function setModelCard(value, meta, className) {
  dom.modelStatus.textContent = value;
  dom.modelStatus.className = `status-value ${className}`;
  dom.modelMeta.textContent = meta;
}

function showError(message, { title = '出了点问题', retry = null, manual = true } = {}) {
  dom.errorTitle.textContent = title;
  dom.errorMessage.textContent = message;
  dom.errorPanel.hidden = false;
  dom.errorRetry.hidden = !retry;
  dom.errorManual.hidden = !manual;
  state.errorAction = retry;
  dom.processingPanel.hidden = true;
  dom.errorPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function updateThresholdUI(value, { apply = true } = {}) {
  const clamped = Math.max(0.1, Math.min(0.95, Number(value) || DEFAULT_MATCH_THRESHOLD));
  state.threshold = clamped;
  dom.thresholdRange.value = String(clamped);
  dom.thresholdValue.textContent = clamped.toFixed(2);
  dom.thresholdSummary.textContent = `阈值 ${clamped.toFixed(2)}`;
  const rangePercent = ((clamped - 0.1) / 0.85) * 100;
  dom.thresholdRange.style.background = `linear-gradient(90deg, var(--blue) 0 ${Math.max(0, Math.min(100, rangePercent))}%, #dce5f1 ${Math.max(0, Math.min(100, rangePercent))}% 100%)`;
  if (apply && state.search) state.search.setThreshold(clamped);
}

function updateNetworkBadge() {
  state.online = navigator.onLine;
  dom.networkBadge.classList.remove('is-checking', 'is-online', 'is-offline');
  if (state.online) {
    dom.networkBadge.classList.add('is-online');
    dom.networkBadge.textContent = '在线';
  } else {
    dom.networkBadge.classList.add('is-offline');
    dom.networkBadge.textContent = '离线可用';
  }
  if (state.networkInitialized && !state.online && !state.modelCached) {
    // Only warn when there is actually nothing cached to work with.
    showToast('当前离线，识别模型尚未缓存；题库仍可浏览');
  }
  state.networkInitialized = true;
}

let toastTimer = null;
function showToast(message) {
  clearTimeout(toastTimer);
  dom.toast.textContent = message;
  dom.toast.classList.add('is-visible');
  toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 3600);
}

async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    // Best-effort only; private modes often reject persistence requests.
  }
}

async function registerServiceWorker() {
  if (!canUseServiceWorker()) return;
  try {
    const registration = await navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: './' });
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showToast('新版本已准备好，重新打开页面即可更新');
        }
      });
    });
  } catch (error) {
    console.warn('Service Worker 注册失败', error);
  }
}

async function promptInstall() {
  if (!state.installPrompt) return;
  const prompt = state.installPrompt;
  state.installPrompt = null;
  await prompt.prompt();
  const choice = await prompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
  dom.installButton.hidden = true;
  if (choice.outcome === 'accepted') showToast('正在安装…');
}

function formatScore(score) {
  return Number(score || 0).toFixed(3);
}

function imageSrc(path) {
  try {
    return new URL(path, document.baseURI).href;
  } catch {
    return path;
  }
}

function renderImageStrip(paths, alt, className = 'answer-image') {
  if (!Array.isArray(paths) || !paths.length) return '';
  return paths.map((path, index) => `
    <img class="${className}" src="${escapeAttr(imageSrc(path))}" alt="${escapeAttr(`${alt}${paths.length > 1 ? ` ${index + 1}` : ''}`)}" loading="lazy" decoding="async" data-lightbox="1" tabindex="0" role="button">
  `).join('');
}

function firstImageOf(question) {
  if (question.stemImages?.length) return question.stemImages[0];
  const optionImage = (question.optionImages ?? []).flat().find(Boolean);
  if (optionImage) return optionImage;
  return question.explanationImages?.[0] ?? null;
}

function bindLightbox(root) {
  root.querySelectorAll('img[data-lightbox]').forEach((image) => {
    image.addEventListener('click', (event) => {
      event.stopPropagation();
      openLightbox(image.src, image.alt);
    });
    image.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openLightbox(image.src, image.alt);
      }
    });
  });
}

function openLightbox(src, alt = '题目配图') {
  dom.imageDialogImg.src = src;
  dom.imageDialogImg.alt = alt;
  if (typeof dom.imageDialog.showModal === 'function') {
    if (!dom.imageDialog.open) dom.imageDialog.showModal();
  } else {
    window.open(src, '_blank', 'noopener');
  }
}

function closeLightbox() {
  if (dom.imageDialog.open) dom.imageDialog.close();
  dom.imageDialogImg.removeAttribute('src');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('`', '&#96;');
}

function exposeDebugHandle() {
  window.__offlineQuiz = {
    version: APP_VERSION,
    isBankReady: () => Boolean(state.search),
    getBankSize: () => state.questions.length,
    getState: () => ({
      bankReady: state.bankReady,
      modelState: state.modelState,
      modelCached: state.modelCached,
      threshold: state.threshold,
      busy: state.busy,
      runToken: state.runToken,
      lastQuery: state.lastQuery,
      lastSearch: state.lastSearch,
      lastTimings: state.lastOcr?.timings ?? null,
      source: state.querySource,
    }),
    getModelBaseUrl: () => state.ocr.baseUrl,
    modelTotalBytes: MODEL_TOTAL_BYTES,
    modelSizeLabel: formatBytesLabel(MODEL_TOTAL_BYTES),
  };
}
