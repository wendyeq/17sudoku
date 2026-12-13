# 17 Sudoku · 纯逻辑数独

离线优先的纯逻辑数独 Web 应用与 Chrome MV3 侧边栏（Side Panel）扩展，内置 4,000 道精选与 17 提示经典题库，支持逐步逻辑推导提示与每日挑战。

- **在线试玩（GitHub Pages）**：https://wendyeq.github.io/17sudoku/
- **隐私政策**：https://wendyeq.github.io/17sudoku/privacy.html

![Chrome 侧边栏界面](store-assets/01-sidepanel-hero.png)

## 核心特性

- **4,000 道离线题库**：覆盖「入门」「进阶」「困难」与经典的「17 提示」四个难度档位，全部离线内置，断网可玩。
- **每日挑战与统计**：每天一道固定题目，自动记录打卡日期、当前连胜、历史最佳连胜及各难度通关与用时统计。
- **双输入模式与快捷键**：支持「先选格再填数」与「先锁数再连点」一键切换，支持方向键、数字键 `1–9`、笔记模式（`N`）与无限步撤销/重做。
- **智能候选数笔记**：支持手动记笔记、一键补全全部合法候选数，填数时自动清理同行、同列、同宫冲突候选。
- **逐步逻辑提示**：支持「提示一步（`H`）」与「直达落子（`Shift+H`）」，高亮关键区域并演示推理步骤（唯一余数、区块排除、数对、三数组、X-Wing 等），而非直接剧透答案。
- **多主题与数据备份**：默认跟随系统在「护眼」「暗黑」间切换（也可手动选择「护眼 / 暗黑 / 亮色」），支持「仅标冲突 / 即时判错」切换及 JSON 进度导出与无损合并导入。
- **纯离线与最小权限**：Chrome 扩展仅申请 `sidePanel` 与 `storage` 权限，不申请 `host_permissions`，不注入内容脚本，无广告与任何第三方统计。

![逐步逻辑提示](store-assets/02-logical-hints.png)

## 本地开发

环境要求：`Node.js >= 22.18.0`

```bash
npm install

# 启动 Web 版开发服务器
npm run dev

# 构建 Web 生产版本（输出到 dist/）
npm run build
```

## Chrome 扩展构建与加载

```bash
# 生成扩展图标并构建 Chrome MV3 扩展（输出到 dist-ext/）
npm run build:ext

# 校验扩展产物（Manifest、图标尺寸、CSP、题库 SHA-256、体积等）
npm run verify:ext

# 打包发布用 ZIP（输出到 17sudoku-ext-v<version>.zip）
npm run zip:ext
```

本地加载测试：
1. 在 Chrome 中打开 `chrome://extensions/` 并开启右上角「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择本项目生成的 `dist-ext/` 目录。
3. 点击浏览器工具栏的「17」图标打开侧边栏即可体验。

> 注：网页版试玩与 Chrome 扩展的数据存储相互独立，不会自动同步；如需迁移进度，可在设置中使用 JSON 导出与无损合并导入。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Web 本地开发服务 |
| `npm run build` | 构建 Web 生产产物（`dist/`） |
| `npm run build:ext` | 生成扩展图标并构建 Chrome 扩展（`dist-ext/`） |
| `npm run verify:ext` | 校验 `dist-ext/` 扩展构建与题库完整性 |
| `npm run zip:ext` | 打包 Chrome Web Store 上传用 ZIP |
| `npm run typecheck` | 运行 Web / Extension / Node 三套 TypeScript 类型检查 |
| `npm test` | 运行 Vitest 单元测试 |
| `npm run pipeline` | 运行离线题库处理管线 |

## 目录结构

```text
src/
├── core/        # 数独核心引擎、求解器、逻辑提示与状态逻辑
├── web/         # Web 应用界面与交互（共享给扩展侧边栏）
├── extension/   # Chrome MV3 扩展入口、Service Worker 与存储适配
└── pipeline/    # 离线题库筛选、分级与校验管线
public/          # Web 静态资源、离线题库包（public/packs/）与隐私政策页
public-ext/      # Chrome 扩展图标资源
scripts/         # 扩展图标生成、商店素材生成、校验与打包脚本
store-assets/    # Chrome Web Store 截图与宣传图素材
tests/           # 单元测试
```

## 相关文档

- Chrome Web Store 上架文案、权限说明与发布检查清单：[CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- 隐私政策源码：[public/privacy.html](public/privacy.html)
