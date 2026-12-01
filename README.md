# 离线识题 · 手机端拍照搜答案

纯前端、无后端的手机优先 PWA。用手机拍下屏幕上的题目，浏览器在本地用 **PP-OCRv5 mobile** 识别文字，再用 **MiniSearch** 在本地题库中模糊检索并展示答案。图片不会上传，首次加载模型后可离线使用。

![答案展示](docs/preview-answer.png)

低于阈值时只展示候选，用户点选后才给出答案：

![低于阈值时的候选](docs/preview-candidates.png)

## 功能

- `<input type="file" accept="image/*" capture="environment">` 唤起系统相机/相册，不使用 `getUserMedia`。
- 浏览器本地 OCR：优先 `ffocr`（PP-OCRv5 mobile + ONNX Runtime Web WASM），通过 `src/ocrAdapter.js` 隔离，方便替换。
- 模型缓存：`cacheModels: true` + Service Worker 双重缓存；刷新不重复下载。
- 本地检索：MiniSearch + 中文单字/双字/三字 n-gram 索引，支持少量 OCR 错字。
- 默认阈值 0.50：达到阈值直接展示最佳答案；低于阈值只展示 Top 5 候选，由用户点选确认。
- 完整兜底：重新识别当前图片、重新拍照/选图、手动输入题干检索。
- PWA：manifest、图标、Service Worker 缓存应用壳、题库、题目配图、OCR 模型与 ONNX Runtime WASM。
- 题库来自 `D:\DS工作区-D\目视助航题库_刷题_分类搜索版.html` 内嵌数据，已转换为 **6,346 道题**、**781 道含配图题**、**804 张 JPG 图片**的本地题库。
- 配图支持：题干图、选项图、解析图，候选列表显示缩略图，点击图片可放大查看；配图在后台预缓存，离线可看。

## 目录结构

```text
offline-ocr-quiz/
├─ index.html                     # 单页应用入口
├─ src/
│  ├─ app.js                      # UI、流程编排、PWA 注册
│  ├─ config.js                   # 阈值读取/保存、SW 能力判断
│  ├─ ocrAdapter.js               # ffocr 适配层：加载、进度、错误、缓存
│  ├─ search.js                   # 中文 n-gram 预处理 + MiniSearch + 绝对分数
│  └─ styles.css                  # 手机优先样式
├─ public/
│  ├─ data/questions.json         # 6,346 道本地题库（JSON 数组，约 5.27 MiB）
│  ├─ data/questions.meta.json    # 题库构建信息
│  ├─ images/questions/           # 804 张题目配图（约 7.2 MiB）
│  ├─ models/pp-ocrv5/            # det_mobile.onnx / rec_mobile.onnx / 字典
│  ├─ ort/                        # ONNX Runtime 单线程 WASM 运行时
│  ├─ icons/                      # PWA / iOS 图标
│  ├─ .nojekyll                   # GitHub Pages 禁用 Jekyll
│  ├─ manifest.webmanifest
│  └─ sw.js                       # Service Worker
├─ .github/workflows/deploy.yml   # GitHub Pages 自动构建发布
├─ docs/                          # README 预览截图
├─ examples/
│  ├─ demo-questions.json         # 3 条示例题库
│  ├─ search-demo.mjs             # 3 条模拟 OCR 文本的匹配演示
│  └─ sample-question.png         # 端到端验证用题目截图
├─ scripts/build-questions.mjs    # 从分类搜索版 HTML 生成题库与配图
├─ tests/search.test.mjs          # 检索测试（7 项）
├─ tests/question-bank.test.mjs   # 题库/配图完整性测试（2 项）
├─ vite.config.js
├─ pnpm-workspace.yaml
├─ package.json
└─ pnpm-lock.yaml
```

## 本地运行

要求：Node.js ≥ 20，pnpm ≥ 9。

```bash
pnpm install

# 开发模式（热更新；SW 只在生产构建注册）
pnpm dev
# 打开 http://localhost:5173

# 生产构建 + 本地预览（离线能力请用这个模式验证）
pnpm build
pnpm preview
# 打开 http://localhost:4173
```

> 不要直接双击 `index.html` 以 `file://` 打开。浏览器禁止 `file://` 页面 fetch 本地题库、注册 Service Worker，应用会给出明确提示。请使用 `pnpm dev`、`pnpm preview` 或任意 HTTP(S) 静态托管。

## 使用流程

1. 首次打开：应用加载 5.27 MiB 题库并建立 MiniSearch 索引，状态卡显示题数；随后后台缓存 804 张配图，状态显示“配图缓存 x/804”，完成后显示“可离线”。
2. 点「拍照 / 从相册选择」，选择题目图片。
3. 首次识别会显示模型下载进度；文案例子：
   - “首次使用需下载识别模型，之后离线可用”
   - “模型 21 MB + 运行时 15 MB · 仅首次下载”
4. OCR 完成后自动清洗文本并检索：
   - 最高分 ≥ 阈值：直接展示题干、配图、正确答案、全部选项（正确项高亮）、解析。
   - 最高分 < 阈值：只展示 Top 5 候选和分数，候选带配图缩略图，点选后才显示答案。
5. 点击题干图 / 选项图 / 解析图可放大查看，点击遮罩或按 Esc 关闭。
6. 可展开「查看 OCR 识别文本」核对识别结果。
7. 失败时可用「重新识别当前图片」或「手动输入题干」。

## 题库

### 当前题库

`public/data/questions.json` 由源文件中的 `<script id="data">` JSON 生成，字段示例：

```json
{
  "id": "239",
  "question": "如图所示立式灯具为（ ）。",
  "answer": "D. 滑行道边灯",
  "answerLabel": "D",
  "answerIndexes": [3],
  "options": ["跑道边灯", "跑道末端灯", "跑道入口灯", "滑行道边灯"],
  "optionLabels": ["A", "B", "C", "D"],
  "tags": ["岗位基础知识", "单选题", "初级"],
  "type": "single",
  "typeLabel": "单选题",
  "rule": "岗位基础知识",
  "difficulty": "初级",
  "explanation": "正确答案为D。机场滑行道边灯的颜色是蓝色。",
  "hasImage": true,
  "imageCount": 1,
  "stemImages": ["images/questions/0.jpg"],
  "optionImages": [[], [], [], []],
  "explanationImages": []
}
```

必需字段只有 `id`、`question`、`answer`；`options`、`tags`、`explanation`、`answerIndexes` 为可选增强字段。没有 `answerIndexes` 时答案仍可展示，只是不会高亮选项。

配图字段：

- `stemImages`：题干配图，数组；
- `optionImages`：与 `options` 等长的二维数组，每项是该选项的配图列表；
- `explanationImages`：解析配图，数组；
- `hasImage` / `imageCount`：是否含图、图片数量。

图片路径相对于应用根目录。当前题库从源 HTML 的 `imgs` base64 数据中解出，写入 `public/images/questions/`。

### 重新生成题库（含配图）

```bash
# 使用默认源路径 D:\DS工作区-D\目视助航题库_刷题_分类搜索版.html
pnpm questions

# 或显式指定源文件和输出文件
pnpm questions -- "D:\path\目视助航题库_刷题_分类搜索版.html" "D:\path\questions.json"
```

脚本会：

- 解析源文件内嵌的 `cats`、`diffs`、`types`、`q`、`imgs`；
- 把 804 张 base64 图片还原到 `public/images/questions/`（约 7.2 MiB）；
- 把图片引用归类为题干图、选项图、解析图；
- 统计题量、跳过缺字段/重复 ID/答案越界的题目；
- 写入 `public/data/questions.json` 和 `public/data/questions.meta.json`（源文件 SHA-256、题量、图片数量与字节数）。

### 手动替换题库

直接覆盖 `public/data/questions.json`，确保：

- 是 JSON 数组，UTF-8 编码；
- 每题至少包含 `id`、`question`、`answer`；
- `options` 存在时与 `answerIndexes`（从 0 开始）对应；
- 含图题的 `stemImages` / `optionImages` / `explanationImages` 路径在 `public/` 下真实存在；
- 重新执行 `pnpm build`；
- 如果部署后要立即更新已安装的 PWA，把 `public/sw.js` 顶部的 `VERSION` 加一。

## 匹配阈值

默认 `0.50`，有三种配置方式：

1. 页面「匹配设置」滑杆（0.10–0.95），选择会写入 `localStorage`。
2. URL 参数：`http://localhost:4173/?threshold=0.65`。
3. 代码中 `new QuestionSearch(questions, { threshold: 0.6 })`。

分数是 0–1 的绝对分，由 MiniSearch 召回候选后，用中文字符 n-gram 覆盖率与 Dice 相似度重新打分：

```text
score = coverage × 0.84 + dice × 0.16
```

- 想更积极给答案：降到 `0.40–0.45`。
- 想更保守，只给候选：升到 `0.65–0.75`。

分数低于阈值时，应用**不会**自动展示最佳答案，这是硬逻辑，不是样式隐藏。

## OCR 适配层

`src/ocrAdapter.js` 只暴露：

```js
await ocr.ensureReady();       // 下载/初始化/预热，带进度与错误分类
await ocr.recognize(file);     // 返回 { text, lines, image, runtime }
ocr.reset();                   // 释放会话
```

内部使用 `createPaddleOcr` + 自定义 manifest（仍是 PP-OCRv5 mobile）：

```js
const manifest = createPPOcrV5BrowserManifest({
  baseUrl: '…/models/pp-ocrv5/',
  dictionaryUrl: '…/ppocrv5_dict.txt',
  modelVariant: 'mobile',
});
manifest.detectionLimitSideLen = 640;

createPaddleOcr({
  manifest,
  cacheModels: true,
  providerPreference: 'wasm',
  warmup: true,
  ort: { wasmPaths: '…/ort/', wasmThreads: 1 },
});
```

错误分类包括：模型下载失败、模型初始化失败、浏览器不支持、图片为空、未识别到文字、识别失败。每类都会转换为中文可读提示，并提供重试/手动检索入口。

如需换用 `@siva-sub/client-ocr-app` 或自研本地 OCR，只需在适配器中替换 `buildEngine()` 和 `recognize()` 的实现，UI 不必改动。

## 识别速度优化

当前版本做了以下低风险优化：

- **检测分辨率 960 → 640**：手机截图上的题目字号足够大，检测张量面积减少约 55%；识别准确率在示例题和图片题库上验证通过。
- **大图预缩放**：超过 1600px 的照片先缩放到 1600px 长边，再送入 OCR；避免手机 12MP 原图在检测和裁剪阶段做无用功。小图不缩放。
- **后台预热模型**：页面加载约 2.2 秒后自动初始化 OCR 模型并预热（`navigator.connection.saveData` 开启时跳过）。用户选图时通常已初始化完成，首图不再同时等待模型会话创建。
- **配图预取让路**：OCR 进行中会暂停 804 张配图的后台预取，避免网络和 CPU 竞争。
- **识别批次 8**：保持较低内存占用，适配手机浏览器。
- **耗时显示**：“查看 OCR 识别文本”中会显示本次识别耗时，方便判断是网络、初始化还是推理慢。

在本地 Edge Headless 上对比（同一张 1170×980 题目截图，模型已缓存）：

```text
优化前：首次识别约 2.7s，其中初始化 1.5s + 推理 1.2s
优化后：后台预热后首次识别约 1.0s，仅推理
稳定推理中位数：约 2.1s → 约 1.5s
```

手机实际速度取决于芯片、浏览器版本和图片大小；检测分辨率与大图预缩放通常能带来约 25%–40% 的提速。当前使用单线程 WASM，兼容性优先；未启用 WebGPU 或多线程 WASM，因为 GitHub Pages 无法直接设置跨源隔离响应头。

## PWA / 离线缓存

`public/sw.js` 的策略：

| 资源 | 策略 |
| --- | --- |
| 导航请求（HTML） | 网络优先，失败回退缓存的 `index.html` |
| `assets/app.js`、`assets/app.css` | 网络优先，失败回退缓存（保证在线时能更新） |
| `data/questions.json` | stale-while-revalidate（先秒开，再后台更新） |
| `images/questions/*` | 缓存优先；题库加载后后台并发预取全部 804 张配图 |
| PP-OCRv5 模型、字典、`/ort/` WASM | 缓存优先，首次请求后写入模型缓存 |
| 图标、manifest | 缓存优先 |

缓存分层：

- `offline-quiz-shell-<VERSION>`：应用壳 + 题库 + 图标。
- `ffocr-models`：ffocr 自己通过 Cache API 持久化的模型。
- `offline-quiz-models-<VERSION>`：SW 额外缓存的模型/字典/WASM。
- `offline-quiz-images-<VERSION>`：题目配图，按需 + 后台预取。

题库加载完成约 1.2 秒后，应用会在后台以 4 个并发请求预取 804 张配图（约 7.2 MB），状态卡显示“配图缓存 x/804”，完成后显示“804 张配图可离线”。页面加载约 2.2 秒后还会自动预热 OCR 模型（省流量模式除外）；OCR 期间配图预取自动暂停。模型与运行时累计约 **35 MB**（模型约 21 MB + ONNX Runtime WASM 约 15 MB）；应用还会请求持久化存储权限，降低系统清理缓存的概率。

### 更新版本

修改应用壳或题库后：

1. 执行 `pnpm build`；
2. 将 `public/sw.js` 的 `VERSION` 从 `1.3.0` 递增；
3. 重新部署 `dist/`；
4. 用户再次打开时新 SW 安装，旧缓存自动清理。

## 手机端使用

### 最省事：部署到 HTTPS 静态托管

手机端要使用 PWA、Service Worker、Cache API 和离线识别，页面必须运行在 **HTTPS**（或手机上的 `localhost`）环境。仅用局域网 `http://电脑IP:4173` 打开时，相机选图通常可用，但浏览器不会启用 Service Worker/Cache API，模型无法缓存，离线能力也不可用。

1. 电脑上构建：

   ```bash
   cd offline-ocr-quiz
   pnpm install
   pnpm build
   ```

2. 把整个 `dist/` 目录上传到支持 HTTPS 的静态托管，例如 Cloudflare Pages、Netlify、Vercel、GitHub Pages 或自己的 Nginx。
3. 手机浏览器打开部署后的 HTTPS 地址。
4. 首次使用：
   - 点「拍照 / 从相册选择」；
   - 允许浏览器使用相机/照片；
   - 等待约 35 MB 的模型与运行时下载，页面会显示进度；
   - 识别完成后即可看到答案。
5. 安装到主屏幕：
   - Android Chrome/Edge：页面底部点「安装到桌面」，或浏览器菜单 →「安装应用 / 添加到主屏幕」；
   - iPhone Safari：分享按钮 →「添加到主屏幕」。
6. 首次识别成功后，模型、题库、配图和应用壳都已在缓存中。开启飞行模式，再从主屏幕打开，仍可继续识题。

### 不部署，临时真机测试

局域网 HTTP 只能做界面/相机预览，不能完整验证离线 OCR。想临时用 HTTPS 访问电脑上的 `preview`，可以用隧道工具：

```bash
# 终端 1
pnpm build
pnpm preview --host 127.0.0.1

# 终端 2（任选其一，需要本机已安装对应工具）
cloudflared tunnel --url http://127.0.0.1:4173
# 或
ngrok http 4173
```

把隧道工具输出的 `https://...` 地址发到手机打开。该方式仅用于测试；长期使用请部署到自己的静态站点。

### 拍照识题技巧

- **手机屏幕上的题目**：直接截屏，再点「从相册选择」选截图，通常比用另一台手机拍屏幕更清晰。
- **纸质题/电脑屏幕**：让题干和选项占满画面，避免反光、倾斜和手指遮挡。
- 保持对焦，字太小可以先放大再拍。
- 一次只拍一道题；识别出多余页眉、页码不影响检索。
- 最高分低于 0.50 时不会直接给答案，从 Top 5 候选中点选；候选列表会显示题目配图缩略图，也可以展开「手动输入题干」。
- 题干图、选项图、解析图都可点击放大；首次加载后配图会进入离线缓存。

## 部署为 PWA

1. `pnpm build` 生成 `dist/`。
2. 将 `dist/` 整个目录上传到任意静态托管（Nginx、GitHub Pages、Cloudflare Pages、Vercel、对象存储等）。
3. **必须使用 HTTPS**（`localhost` 除外），否则 Service Worker 不会注册。
4. 确认以下文件可直接访问且 MIME 正确：
   - `/sw.js` → `text/javascript`
   - `/manifest.webmanifest` → `application/manifest+json` 或 `application/json`
   - `/models/pp-ocrv5/*.onnx` → 二进制下载，不要重命名
   - `/ort/*.wasm` → `application/wasm`
   - `/images/questions/*.jpg` → `image/jpeg`
5. 建议缓存头：
   - `sw.js`、`index.html`：`Cache-Control: no-cache`
   - `data/questions.json`：短缓存或协商缓存
   - `models/`、`ort/`、`icons/`、`images/questions/`：长缓存（文件名稳定）
6. 单线程 WASM 不需要 `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` 响应头。

iOS Safari 不支持 `beforeinstallprompt`，可在分享菜单选择「添加到主屏幕」；Android Chrome/Edge 会显示页脚的「安装到桌面」入口。

Vite 的 `base` 已设为 `./`，可部署到子路径（如 `https://example.com/quiz/`）。部署后请从 **根路径或带尾斜杠的子路径** 打开，避免相对 URL 解析偏移。

## 部署到 GitHub Pages

### 推荐方式：GitHub Actions 自动构建（不要提交 dist）

项目已包含 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)，推送源码后 GitHub 会自动安装依赖、跑测试、构建并把 `dist/` 发布到 Pages。`dist/` 已被 `.gitignore` 忽略，不需要提交。

#### 1. 创建仓库并推送源码

在项目目录执行（把 `你的用户名/仓库名` 换成实际值）：

```bash
cd D:\DS工作区-D\offline-ocr-quiz

git init
git add .
git commit -m "feat: offline photo quiz PWA"
git branch -M main
git remote add origin https://github.com/你的用户名/仓库名.git
git push -u origin main
```

推送前确认模型文件不会超过 GitHub 单文件限制：

```powershell
# 应无输出；GitHub 单文件硬限制 100 MB
Get-ChildItem public -Recurse -File | Where-Object { $_.Length -gt 95MB } | Select-Object FullName,Length
```

本项目最大文件是 `rec_mobile.onnx`（约 16.6 MB）和 WASM（约 14.8 MB），都低于限制，不需要 Git LFS。

#### 2. 打开 Pages 的 Actions 来源

在 GitHub 仓库页面：

1. **Settings** → **Pages**
2. **Build and deployment** → **Source** 选择 **GitHub Actions**
3. 返回 **Actions** 标签，等待 `Deploy offline quiz PWA to GitHub Pages` 工作流完成

首次部署通常需要 1–3 分钟。完成后地址形如：

```text
https://你的用户名.github.io/仓库名/
```

工作流做了什么：

- `pnpm install --frozen-lockfile`
- `pnpm test`
- `pnpm build`
- 把 `dist/sw.js` 的缓存版本替换成当前 commit SHA 前 12 位，保证每次发布 Service Worker 都会更新
- 添加 `.nojekyll`，避免 GitHub Pages 的 Jekyll 处理干扰静态文件
- 上传 `dist/` 并用官方 `deploy-pages` Action 发布

> 如果 Actions 报 `Resource not accessible by integration`：检查 Settings → Actions → General → Workflow permissions 是否允许 Actions 读取仓库内容，并确认 Pages Source 已选择 GitHub Actions。

#### 3. 手机打开并安装

打开 `https://你的用户名.github.io/仓库名/`，首次识别完成后即可离线使用。安装方式见上面的「手机端使用」。

#### 4. 以后更新

```bash
git add .
git commit -m "update"
git push
```

推送后 Actions 自动重新构建；`sw.js` 的版本会随 commit SHA 变化，旧缓存会在新 Service Worker 激活时清理。手机上建议关闭再打开一次应用，或在浏览器中刷新两次。

### 手动方式：把 dist 上传到 gh-pages 分支

如果你不想用 Actions，也可以每次手动发布。注意这种方式要求每次改动后重新上传整个 `dist/`，且模型文件会让仓库多出约 36 MB。

1. 本地构建：

   ```bash
   pnpm build
   ```

2. 在 GitHub 上新建一个空分支 `gh-pages`（不要勾选自动生成 README）。
3. 打开 `gh-pages` 分支，点 **Add file → Upload files**。
4. 把 `dist/` **里面的内容**（不是 `dist` 文件夹本身）拖进去上传：
   - `index.html`
   - `assets/`
   - `data/`
   - `models/`
   - `ort/`
   - `icons/`
   - `manifest.webmanifest`
   - `sw.js`
   - `.nojekyll`
5. 提交后进入 **Settings → Pages**：
   - Source 选择 **Deploy from a branch**
   - Branch 选择 `gh-pages`，目录选择 `/ (root)`
6. 等待 Pages 发布，打开 `https://你的用户名.github.io/仓库名/`。

如果使用命令行上传 `dist`，也可以使用 `gh-pages` 工具：

```bash
pnpm build
npx gh-pages -d dist -b gh-pages --dotfiles
```

手动方式不会自动把 `sw.js` 版本替换成 commit SHA。每次发布前建议手动把 [public/sw.js](public/sw.js) 顶部的 `VERSION` 加一，然后重新 `pnpm build`。

### 常见问题：上传时提示 “Yowza, that’s a lot of files”

这是 **GitHub 网页上传器** 的限制：一次最多约 100 个文件，不是仓库或 GitHub Pages 的限制。本项目有 804 张配图，不要用网页拖拽上传。

正确做法是用 Git 命令行或 GitHub Desktop 推送：

```bash
cd D:\DS工作区-D\offline-ocr-quiz
git init
git add .
git commit -m "feat: offline photo quiz PWA with question images"
git branch -M main
git remote add origin https://github.com/你的用户名/仓库名.git
git push -u origin main
```

`git push` 没有 100 个文件限制。本项目最大文件约 16.6 MB，低于 GitHub 100 MB 单文件限制。

如果仓库里已经有刚才网页上传的残缺文件，且仓库只用于这个项目，可以在确认没有需要保留的内容后强制覆盖：

```bash
git push -u --force origin main
```

如果不想用命令行：安装 GitHub Desktop → Add Local Repository 选择本项目 → Commit 821 个文件 → Publish repository。效果与 `git push` 相同。

如果坚持手动发布 `dist/`（不使用 Actions），不要用网页上传，改用：

```bash
pnpm build
npx gh-pages -d dist -b gh-pages --dotfiles
```

然后在 Settings → Pages 选择 `gh-pages` 分支的 `/ (root)`。`gh-pages` 工具内部使用 Git 推送，同样不受 100 个文件限制。

### GitHub Pages 的限制与注意事项

- **站点公开**：GitHub Pages 发布后默认公开可访问。题库如果是内部资料、含敏感信息，不要用 GitHub Pages，改用带访问控制的 Nginx、Cloudflare Access 或公司内网静态服务器。
- 私有仓库使用 Pages 可能需要 GitHub Pro/Team/Enterprise 套餐；即使仓库私有，Pages 站点通常仍是公开的（除企业版访问控制能力外）。
- GitHub Pages 单站点建议不超过 1 GB，单文件硬限制 100 MB；本项目构建后约 47 MB，符合要求。
- 免费账户有软性资源限制：发布站点不超过 1 GB、每月约 100 GB 带宽、每小时约 10 次构建；本项目约 47 MB，个人题库使用足够。
- GitHub Pages 不能自定义 `Cache-Control` 等响应头，本项目已用 Service Worker 处理离线缓存，不依赖这些头。
- 本项目没有前端路由，不需要配置 SPA rewrite/404 回退。
- GitHub Pages 会自动提供 HTTPS，不需要自己配证书；自定义域名可在 Pages 设置中配置。

## 测试与验证

### 自动测试

```bash
pnpm test
```

9 项 Node 原生测试全部通过，覆盖：

- OCR 文本清洗（标点、空白、换行）；
- 中文 n-gram 分词；
- 精确题干命中；
- 单字 OCR 错误（“巡视”→“巡枧”）仍命中正确题目；
- 无关文本低于阈值、不自动给答案；
- Top 5 数量与排序；
- 阈值配置与边界收敛；
- 题库 6,346 题、781 道含图题、1,595 个图片引用（对应 804 张唯一配图）；
- 804 张配图全部存在且非空，选项图数组与选项等长。

### 匹配演示

```bash
pnpm demo
```

输出 3 条模拟 OCR 文本的 Top 5 与是否自动给答案：

```text
1. 标点/换行差异      最高 0.998 → 自动给答案
2. 少量 OCR 错字      最高 0.911 → 自动给答案
3. 无关题干           最高 0.017 → 低于 0.50，只展示候选
```

### 本次实际端到端验证

使用 Edge Headless + 本地 `vite preview`（`http://127.0.0.1:4173`）完成：

- 题库加载：6,346 道，MiniSearch 索引成功。
- 配图预取：804 张题目图片全部进入 `offline-quiz-images-1.3.0`，状态显示“804 张配图可离线”。
- 图片题验证：检索“如图所示立式灯具为（ ）。”，自动匹配 **0.956**，答案 **D. 滑行道边灯**，题干配图正常加载；点击图片可打开/关闭大图。
- 低阈值候选：将阈值调到 0.95 后检索“图中电工所用的钢丝钳”，最高 **0.930 < 0.95**，显示 5 条候选且 4 条带缩略图；不会直接给答案。
- 离线未见过的图片题：断网刷新后检索“图中电工所用的钢丝钳…”，答案 **B. 500V**，对应图片仍从缓存加载成功。
- OCR 流程：上传 `examples/sample-question.png`，自动匹配 **0.801**，答案 **B. 一**。
- 刷新后模型命中缓存：`modelStatus=已缓存`，模型/ORT 网络请求数为 **0**。
- 浏览器离线、刷新页面：应用壳与题库仍加载，状态显示「离线可用」。
- `Page.getAppManifest` 错误数：**0**；页面 console error：**0**。
- 缓存内容：shell 11 项、ffocr-models 2 项、模型/WASM 缓存 5 项、题目配图 804 项。

### 手动离线验收步骤

1. `pnpm build && pnpm preview`，用手机或 DevTools 移动模拟器打开 `http://localhost:4173`。
2. 首次打开后等待状态卡显示“804 张配图可离线”。
3. 首次选图，等待模型下载完成并自动展示答案。
4. DevTools → Application → Cache Storage，确认 `offline-quiz-shell-*`、`offline-quiz-models-*`、`offline-quiz-images-*` 有内容。
5. Network 面板切到 **Offline**，刷新页面。
6. 确认题库仍显示 6,346 道，手动检索一道之前没看过的图片题（如“图中电工所用的钢丝钳”），确认配图仍能显示。
7. 再次选图，确认离线 OCR 与匹配正常。
8. 在「匹配设置」把阈值调到 0.95，用带错字的题干检索，确认只出现候选、不直接给答案。

## 已知限制

- OCR 只读取图片中的文字；题库里的题干图、选项图、解析图由应用直接展示，不参与 OCR 识别。需要结合图片判断的题目，文字检索只能定位，最终仍需用户看图确认。
- 804 张配图约 7.2 MB，会在后台预取；弱网下可能较慢，状态卡会显示进度，失败可按需重试加载。
- 首次模型下载约 35 MB；弱网下请保持页面打开，失败后可直接重试。
- MiniSearch 索引在低端手机上需要几秒，页面会显示“建立索引…”。
- OCR 对反光、倾斜、字号过小、低对比度敏感；请让题目占满画面、正对屏幕。
- 不包含云端兜底，这是设计目标而非缺陷。

## 依赖与许可

- [`ffocr`](https://www.npmjs.com/package/ffocr) 0.1.13 — MIT，PP-OCRv5 浏览器封装。
- [`minisearch`](https://www.npmjs.com/package/minisearch) 7.2.0 — MIT。
- `onnxruntime-web` 1.31.1（ffocr 依赖）— MIT；`public/ort/` 中的 WASM 运行时来自该版本。
- PP-OCRv5 模型来自 ffocr 官方模型托管地址，模型权属与许可遵循 PaddleOCR（Apache-2.0）。
- 题库与配图内容来自用户提供的 `目视助航题库_刷题_分类搜索版.html`，仅随本项目本地使用。



