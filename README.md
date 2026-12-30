<p align="center"><img src="extension/icons/128.png" width="88" alt="拾页图标"></p>
<h1 align="center">拾页 · Shiye</h1>
<p align="center">把 ChatGPT 对话存到自己的电脑，断网也能继续阅读。</p>

[安装和使用](docs/INSTALL.md) · [隐私说明](docs/PRIVACY.md) · [采集细节](scripts/PAGE-CAPTURE.md) · [后续计划](docs/ROADMAP.md)

**0.13.0 · 桌面 Chrome 和 Edge · Brave 支持手动归档**　使用已登录的标签页采集，在扩展内按项目阅读、搜索和导出。无需本机服务或 AI API。

![拾页浅色界面，使用虚构的读书会示例](docs/images/preview.png)

## 点击工具栏图标会发生什么？

| 当前页面 | 点击拾页 |
| --- | --- |
| 已打开的 ChatGPT 普通对话或项目对话（路径以 `/c/会话ID` 结尾） | 刷新当前页并采集这条会话。已有进度时优先增量更新。 |
| ChatGPT 首页、项目列表或其他普通网页 | 打开离线查看器，已打开时切回该标签页。 |

仅浏览对话不会启动采集。在对话页只想阅读归档时，可从扩展详情进入「扩展程序选项」。旧版本机查看器的迁移行为见[隐私说明](docs/PRIVACY.md)。

## 浏览器支持

各浏览器共用一个 `-chrome.zip` 安装包。最低 Chromium 版本要求为 116，建议使用最新版。

| 桌面浏览器 | 扩展管理页 | 归档方式 |
| --- | --- | --- |
| Google Chrome | `chrome://extensions` | 选择目录，自动保存和增量合并 |
| Microsoft Edge | `edge://extensions` | 选择目录，自动保存和增量合并 |
| Brave | `brave://extensions` | 测试环境未提供目录选择接口，使用手动导出和导入 |

不同浏览器的会话库、选态与授权各自独立。迁移步骤及验证范围见[安装说明](docs/INSTALL.md)。其他 Chromium 浏览器暂未验证。

## 快速开始

1. 从[发布页](https://github.com/waltonR1/Shiye/releases/latest)下载对应版本的 `-chrome.zip` 并解压到固定位置。打开上表中的扩展管理页，开启开发者模式，加载包含 `manifest.json` 的目录。
2. 在普通网页点击拾页，选择单独的本地归档目录，允许读写。若显示「手动导入」，跳过目录授权。
3. 打开自己的 ChatGPT 对话，保存草稿，等回复结束后点击拾页。页面会重新加载并滚动。采集结束后检查保存和资源状态。手动模式请点击「导出当前结果」，保留 JSON 文件，在查看器中选择「导入会话」。
4. 自动模式再次采集同一对话时，拾页会检查新增内容。离线阅读可从扩展的「扩展程序选项」进入。

> 原始包和个人设置需分别备份。请勿公开包含对话、图片、附件或本地修改的目录。

## 阅读和搜索

- 查看器只读取当前阅读位置附近的消息。滚动到两端时自动补入前后消息，并释放远离视口的消息。初次升级将旧版记录逐会话转换，完成前请勿关闭。若有旧标签阻止升级，请关闭旧标签。
- Ctrl+F 搜索当前会话，Ctrl+K 搜索全部可见会话。也可以点击搜索按钮选择项目。搜索索引包含可见消息文字、选项及附件名，不含附件正文与本地备注。结果按消息列出，点击定位，或用 ↑ ↓ 选择、Enter 打开、Esc 关闭。浏览器默认的页面查找只能访问已挂载内容。
- 在会话设置中查看消息、图片、图标、附件及最近采集时间。隐藏不删除数据。从本地库移除会删除此会话的浏览器记录、索引和采集位置，保留个人修改与原始包。仅手动导入而未留原始包的会话移除后无法从目录恢复。
- 正文图片支持放大、缩小与方向键浏览当前已加载的图片。可在顶栏选择深色、浅色或跟随系统。
- 支持的交互卡可以在本机展开、切换或输入。原始选态来自采集记录，证据不足时保留未知。本地修改不会回写 ChatGPT。部分动态组件只能显示已有文字或快照。

## 导出 Markdown

选择会话右侧「…」中的「导出 Markdown」。导出包含当前库中全量和已合并增量的可见消息，按原顺序保留消息 ID、可用时间、用户原文和助手页面文字，包括问答选项和推荐理由。本地试选和备注不进入对话。确认历史决定时请以实际用户消息为准。

旧库会优先尝试从已授权目录读取校验通过且消息匹配的快照。缺少快照时按已有组件文字转换并标记。文字版不包含图片或附件本体，也不保证还原隐藏分支、未展开的组件或原本中断的消息。

项目右侧「…」→「导出项目 Markdown · ZIP」生成单个 ZIP。每个可见会话一份 Markdown，按显示顺序编号以免同名覆盖，不包含隐藏会话。阅读窗口大小不会影响导出范围。

## 归档文件与恢复

首次采集通常生成一个 capture-摘要.json。以后有新增时每次生成一个 delta-摘要.json，无新增时不写包。重新全量采集会额外生成一个完整包。图片和可下载附件包含在包中。补扫、失败或部分完成的包可能单独保留，请勿仅保留最后一个增量。目录下可选的 projects.json 是项目名称映射，不会每次生成。

自动合并校验消息顺序、控件、版本和增量基点。原页不可用的图片或受保护的附件会标记为资源缺项，不阻止完整消息入库。新版本不会用缺失附件覆盖已有有效附件。已授权时启动会核对库中已有会话的磁盘增量。点击「检查并恢复会话」可检查完整包和增量链。损坏文件单独报告，其他会话继续处理。应定期另存原始包与本地修改。

## 数据与隐私

- 原始包按会话分目录保存。完整包和相应增量包需一起保留。目录权限失效后请在查看器重新授权。扩展本地库与浏览器配置关联。
- 「本地数据」可另行备份和恢复项目设置、阅读位置、选态和备注。恢复前请备份当前修改。只导入可信来源的文件。
- 采集包、导出文件、截图和备份可能含私人内容。请勿提交到公开仓库，分享前自行检查。导出仅生成本地文件，不会自动发送给 GPT。

## 目录与发布文件

| 位置 | 内容 |
| --- | --- |
| `extension/` | Chromium 扩展入口、采集与本地同步、图标和验证脚本 |
| `viewer/` | Vue 查看器、组件渲染、搜索、归档合并和导出 |
| `scripts/`、`docs/` | 构建、核对、打包工具及使用文档 |
| `output/capture-extension/` | 构建后可直接加载的扩展 |
| `output/releases/` | 扩展安装包 `Shiye-<版本号>-chrome.zip` 和 `SHA256SUMS.txt` |

普通用户只需下载 扩展安装包和校验清单。`SHA256SUMS.txt` 仅校验同版本的 扩展安装包。开发者可在对应 Release 的 Assets 下选择 GitHub 自动生成的 `Source code (zip)` 或 `Source code (tar.gz)`，解压后按下方步骤构建。

## 从源码构建

使用 Node.js 24，在源码根目录运行以下命令。

```sh
npm ci
npm test
npm run release
```

构建完成后可直接加载 `output/capture-extension`。`npm run release` 仅在本地生成安装包和校验清单。发布前核对标签对应的 Git 文件清单和安装包内容，排除私人数据。只将当前版本的 `Shiye-<版本号>-chrome.zip` 和 `SHA256SUMS.txt` 上传到 Release，源码由 GitHub 根据标签提供。

前端使用 Vue 3、TypeScript 和 Vite。已有图标可直接构建。重新生成图标与浏览器测试需先安装 Playwright 对应的 Chromium。

```sh
npx playwright-core install chromium
npm run icons
node viewer/verify-package.mjs output/capture-extension
```

## 测试

在已安装对应桌面浏览器的电脑上，可对同一构建目录分别执行以下命令。Brave 需先将环境变量 `BRAVE_PATH` 指向浏览器可执行文件。

```sh
node viewer/verify-package.mjs output/capture-extension --browser=chrome
node viewer/verify-package.mjs output/capture-extension --browser=msedge
node viewer/verify-package.mjs output/capture-extension --browser=brave
```

测试使用新的临时配置和合成数据。测试工具通过 CDP 加载解压包，需要浏览器支持 `Extensions.loadUnpacked`。

运行 `npm test` 验证导出逻辑。构建后也可在具备 Playwright Chromium 的环境中用自己的文件运行以下断网测试。

```sh
node viewer/verify-markdown.mjs <full.json> [delta1.json ...]
node viewer/verify-capture.mjs <full.json> --embedded
```

项目为独立工具，与 OpenAI 无隶属关系。网页变化可能影响采集结果。