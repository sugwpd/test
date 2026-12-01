import { createPaddleOcr, createPPOcrV5BrowserManifest } from 'ffocr';

export const MODEL_CACHE_NAME = 'ffocr-models';
export const MODEL_TOTAL_BYTES = 4_819_576 + 16_557_276 + 74_012 + 14_848_852 + 24_738;

const DETECTION_BYTES = 4_819_576;
const RECOGNITION_BYTES = 16_557_276;
const DETECTION_LIMIT_SIDE_LEN = 640;
const MAX_INPUT_SIDE = 1600;
const RECOGNITION_BATCH_SIZE = 8;

const PHASE_TEXT = {
  loading_dictionary: '正在加载中文字典',
  loading_detection_model: '正在下载检测模型',
  loading_recognition_model: '正在下载识别模型',
  warmup: '正在初始化识别引擎',
  preprocessing: '正在处理图片',
  detecting: '正在定位题目文字',
  recognizing: '正在识别文字',
};

export class OcrError extends Error {
  constructor(code, userMessage, cause) {
    super(userMessage, { cause });
    this.name = 'OcrError';
    this.code = code;
    this.userMessage = userMessage;
  }
}

export function getFriendlyErrorMessage(error) {
  if (error instanceof OcrError) return error.userMessage;
  if (!navigator.onLine) {
    return '当前离线，且识别模型尚未缓存。请联网后首次完成模型下载，之后即可离线识别。';
  }
  return '识别服务出现异常，请刷新页面后重试；也可先使用「手动输入题干」。';
}

function browserSupportsOcr() {
  return typeof window !== 'undefined'
    && typeof WebAssembly === 'object'
    && typeof fetch === 'function'
    && typeof caches === 'object';
}

export function progressFromEvent(event) {
  const phase = event?.phase ?? 'loading_dictionary';
  const base = PHASE_TEXT[phase] ?? '正在准备识别';
  let percent = 0;

  if (phase === 'loading_dictionary') {
    percent = 1;
  } else if (phase === 'loading_detection_model') {
    const ratio = event.totalBytes ? event.loaded / event.totalBytes : event.loaded ? event.loaded / DETECTION_BYTES : 0;
    percent = 2 + Math.min(1, Math.max(0, ratio)) * 23;
  } else if (phase === 'loading_recognition_model') {
    const ratio = event.totalBytes ? event.loaded / event.totalBytes : event.loaded ? event.loaded / RECOGNITION_BYTES : 0;
    percent = 25 + Math.min(1, Math.max(0, ratio)) * 65;
  } else if (phase === 'warmup') {
    percent = 91;
  } else if (phase === 'preprocessing') {
    percent = 94;
  } else if (phase === 'detecting') {
    percent = 96;
  } else if (phase === 'recognizing') {
    const current = Number.isFinite(event.current) ? event.current : 0;
    const ratio = event.total ? current / event.total : 0;
    percent = 97 + Math.min(1, Math.max(0, ratio)) * 2;
  }

  let detail = '';
  if (phase === 'loading_detection_model' || phase === 'loading_recognition_model') {
    if (event.loaded != null) {
      if (event.totalBytes) {
        detail = `${formatBytes(event.loaded)} / ${formatBytes(event.totalBytes)}`;
      } else {
        detail = `已下载 ${formatBytes(event.loaded)}`;
      }
    }
  } else if (phase === 'recognizing' && event.total) {
    detail = `${event.current}/${event.total} 批文字`;
  }

  return {
    phase,
    percent: Math.round(percent),
    text: base,
    detail,
    loaded: event.loaded,
    totalBytes: event.totalBytes,
  };
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Large camera photos are downscaled before detection. The detector itself
 * works at 640px, so decoding and cropping a 12MP photo at full resolution is
 * wasted work and noticeably slower on phones.
 */
async function prepareImageSource(blob) {
  if (typeof createImageBitmap !== 'function') {
    return { source: blob, downscaled: false, width: null, height: null };
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    try {
      bitmap = await createImageBitmap(blob);
    } catch {
      return { source: blob, downscaled: false, width: null, height: null };
    }
  }

  const width = bitmap.width;
  const height = bitmap.height;
  const longest = Math.max(width, height);
  if (longest <= MAX_INPUT_SIDE) {
    bitmap.close?.();
    return { source: blob, downscaled: false, width, height };
  }

  const scale = MAX_INPUT_SIDE / longest;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    bitmap.close?.();
    return { source: blob, downscaled: false, width, height };
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
  bitmap.close?.();
  return {
    source: canvas,
    downscaled: true,
    width: targetWidth,
    height: targetHeight,
    originalWidth: width,
    originalHeight: height,
  };
}

function wrapLoadError(error) {
  if (error instanceof OcrError) return error;
  const message = String(error?.message ?? error ?? '');
  if (!navigator.onLine || /fetch|network|Failed to fetch|dictionary/i.test(message)) {
    return new OcrError(
      'OCR_MODEL_DOWNLOAD_FAILED',
      '识别模型下载失败。首次使用需联网下载约 35 MB 模型与运行时；请检查网络后重试。',
      error,
    );
  }
  return new OcrError(
    'OCR_MODEL_INIT_FAILED',
    '识别模型初始化失败。请更新浏览器后重试，或先使用「手动输入题干」。',
    error,
  );
}

/**
 * Thin, replaceable wrapper around ffocr (PP-OCRv5 mobile, ONNX Runtime WASM).
 * The app only calls ensureReady() / recognize() / reset(), so another local
 * OCR engine can be dropped in without touching the UI code.
 */
export class OcrAdapter {
  constructor(options = {}) {
    this.onProgress = options.onProgress ?? (() => {});
    this.onStatus = options.onStatus ?? (() => {});
    this.engine = null;
    this.initPromise = null;
    this.modelReady = false;
    this.lastError = null;
    this.runtime = null;
    this.baseUrl = new URL('models/pp-ocrv5/', document.baseURI).href;
    this.wasmPaths = new URL('ort/', document.baseURI).href;
    this.dictionaryUrl = new URL('ppocrv5_dict.txt', this.baseUrl).href;
  }

  getStatus() {
    return {
      ready: this.modelReady,
      loading: Boolean(this.initPromise) && !this.modelReady,
      error: this.lastError,
      runtime: this.runtime,
    };
  }

  buildEngine() {
    const manifest = createPPOcrV5BrowserManifest({
      baseUrl: this.baseUrl,
      dictionaryUrl: this.dictionaryUrl,
      modelVariant: 'mobile',
    });
    // 960 is the upstream default, but 640 is plenty for phone screenshots
    // and cuts the detection tensor area by more than half.
    manifest.detectionLimitSideLen = DETECTION_LIMIT_SIDE_LEN;
    return createPaddleOcr({
      manifest,
      // ffocr persists downloaded models through the Cache API.
      cacheModels: true,
      // The app ships the WASM-only ORT bundle, so never let ffocr select
      // WebGPU/WebGL accidentally. This is the safest path for mobile Safari.
      providerPreference: 'wasm',
      warmup: true,
      ort: {
        wasmPaths: this.wasmPaths,
        wasmThreads: 1,
      },
    });
  }

  _handleProgress(event) {
    if (this._phaseTimes && !this._phaseTimes[event.phase]) {
      this._phaseTimes[event.phase] = performance.now();
    }
    const progress = progressFromEvent(event);
    if (event.phase?.startsWith('loading_') || event.phase === 'warmup') {
      this.onStatus({ state: 'loading-model', progress });
    } else {
      this.onStatus({ state: 'recognizing', progress });
    }
    this.onProgress(progress);
  }

  async ensureReady() {
    if (this.modelReady && this.engine) return this.engine;
    if (this.initPromise) return this.initPromise;
    if (!browserSupportsOcr()) {
      throw new OcrError(
        'OCR_UNSUPPORTED',
        '当前浏览器不支持本地识别所需的 WebAssembly / Cache API，请使用最新版 Chrome、Edge 或 Safari。',
      );
    }

    this.lastError = null;
    this.onStatus({ state: 'loading-model', progress: { percent: 0, text: '正在准备本地识别引擎', detail: '' } });
    this.initPromise = (async () => {
      try {
        const engine = this.buildEngine();
        this.engine = engine;
        await engine.init((event) => this._handleProgress(event));
        this.modelReady = true;
        this.runtime = engine.getRuntimeSelection?.() ?? null;
        this.onStatus({ state: 'ready', runtime: this.runtime });
        return engine;
      } catch (error) {
        const wrapped = wrapLoadError(error);
        this.lastError = wrapped;
        try {
          this.engine?.dispose?.();
        } catch {
          // Ignore cleanup failures.
        }
        this.engine = null;
        this.modelReady = false;
        this.initPromise = null;
        this.onStatus({ state: 'error', error: wrapped });
        throw wrapped;
      }
    })();
    return this.initPromise;
  }

  async recognize(fileOrBlob) {
    if (!(fileOrBlob instanceof Blob)) {
      throw new OcrError('OCR_BAD_IMAGE', '没有读取到图片，请重新拍照或选择图片。');
    }
    if (fileOrBlob.size === 0) {
      throw new OcrError('OCR_BAD_IMAGE', '图片文件为空，请重新拍照或选择图片。');
    }
    const totalStartedAt = performance.now();
    const engine = await this.ensureReady();
    const initMs = performance.now() - totalStartedAt;
    this.onStatus({ state: 'recognizing', progress: { percent: 94, text: '正在处理图片', detail: '' } });
    try {
      const prepared = await prepareImageSource(fileOrBlob);
      this._phaseTimes = {};
      const inferenceStartedAt = performance.now();
      const result = await engine.ocr(prepared.source, {
        onProgress: (event) => this._handleProgress(event),
        maxRecognitionBatchSize: RECOGNITION_BATCH_SIZE,
      });
      const inferenceFinishedAt = performance.now();
      const detectionStartedAt = this._phaseTimes.detecting ?? inferenceStartedAt;
      const recognitionStartedAt = this._phaseTimes.recognizing ?? inferenceFinishedAt;
      result.timings = {
        initMs: Math.round(initMs),
        inferenceMs: Math.round(inferenceFinishedAt - inferenceStartedAt),
        detectionMs: Math.round(recognitionStartedAt - detectionStartedAt),
        recognitionMs: Math.round(inferenceFinishedAt - recognitionStartedAt),
        totalMs: Math.round(inferenceFinishedAt - totalStartedAt),
        imageBytes: fileOrBlob.size,
        imageWidth: prepared.width,
        imageHeight: prepared.height,
        downscaled: prepared.downscaled,
      };
      this._phaseTimes = null;
      if (!result.text.trim()) {
        throw new OcrError(
          'OCR_EMPTY_TEXT',
          '没有识别到文字。请让题目占满画面、保持对焦，并避免屏幕反光后重试。',
        );
      }
      return result;
    } catch (error) {
      if (error instanceof OcrError) throw error;
      const wrapped = new OcrError(
        'OCR_RECOGNIZE_FAILED',
        '图片识别失败。请换一张更清晰、正对屏幕的图片重试，或使用「手动输入题干」。',
        error,
      );
      this.lastError = wrapped;
      this.onStatus({ state: 'error', error: wrapped });
      throw wrapped;
    }
  }

  reset() {
    this.engine?.dispose?.();
    this.engine = null;
    this.initPromise = null;
    this.modelReady = false;
    this.lastError = null;
    this.runtime = null;
    this.onStatus({ state: 'idle' });
  }
}

export function createOcrAdapter(options) {
  return new OcrAdapter(options);
}

export function formatBytesLabel(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
