# 我的阅读室

[阅读室](https://yus3nable.github.io/) 收录书籍、课程和文章。Python 把本站 Markdown 生成静态网页。独立站保留自己的正文和链接，阅读室提供统一的目录、搜索、续读和批注。网页使用原生 HTML、CSS、JavaScript 和系统字体，无需常驻服务、数据库或账号。

## 阅读与记录

- 首页显示最近在读的三项。书架上的每项资料都能继续上次的章节和段落。百分比表示当前页的进度。按目录、脚注或书内搜索跳转后，可用“回到刚才”返回原处。
- 按 `/` 或 `⌘ K`、`Ctrl K` 打开搜索。首页能限定书名、课程或类型，也可输入“OSTEP 锁”。书内可以切换全书和本章。点击结果定位到正文，在页内切换上一处和下一处。长词先查候选分片，短词或常用词可能需要读取整份索引。小节标题和正文陆续显示，加载失败可重试。
- 选中文字即可划线或写笔记。轻点已划线的文字，或重新选中其中几个字，点“取消划线”。同一处的笔记、摘录和标签会保留。书签记住当前阅读位置，可以追加说明。首页“书签和笔记”能按资料、类型、标签或关键词筛选。选“导出 Markdown”会导出当前筛选结果，包含出处、原文和笔记。
- 点 `Aa` 或手机底部“设置”调整字体、字号、行距、正文宽度和主题。专注阅读时可从底栏打开目录和设置。点图片看原图，点代码块右上方复制代码或折行。标题旁的复制按钮会包含下级小节和引用的脚注，可在设置中附上出处。
- 有原片时间的课件会显示回看链接。时间无法确定时，使用对应小节的起点。视频在原平台播放。
- 三个独立站的正文在打开相应页面时读取。原站不可用或版式变化时，可以重试或打开原站。禁用脚本仍可用首页静态链接、本站正文、目录和翻页。

**阅读记录仅存在当前浏览器的当前站点。** 本机预览和线上网址使用各自的存储，换端口也会分开。清理浏览器数据或换设备前，请从“书签和笔记”选择“备份全部”。在新环境选择“导入备份”，导入同一份 JSON 会去重，同一笔记的不同版本都保留，进度取较新记录。Markdown 用于阅读和归档，恢复记录请使用 JSON。浏览器拒绝保存时，本页临时记录在离开后会丢失。

GitHub Pages 上的正文、图片、源码和搜索索引均属于公开内容。不要将私人笔记、备份文件、未审校草稿、原始 PDF 或视频放进仓库。阅读数据不会由阅读室自动上传或跨设备同步。浏览器同一来源下的其他页面也可能访问本站存储。

## 本机预览

在仓库根目录启动本地 HTTP 服务，打开 [本机阅读室](http://127.0.0.1:8793/)。直接打开 HTML 文件会影响模块与索引加载。

```sh
python3 -m http.server 8793 --bind 127.0.0.1 --directory docs
```

## 构建和检查

构建使用 Python 3.12、[固定版本的 Python 依赖](requirements.txt) 和系统 `curl`。完整检查还需 Node.js 22 或更高版本。浏览器端没有需要 npm 安装的运行依赖。

```sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements.txt
python3 scripts/check.py
```

- `python3 scripts/check.py` 先跑 Python 测试，在临时目录完成构建、链接、锚点、索引和 Node 测试，成功后才更新 `docs/`。首次构建会获取缺少的独立站索引，之后默认复用本机快照。
- `python3 scripts/check.py --sync-search` 用于更新独立站内容和发布前检查。会刷新全部原站索引，记录来源、成功获取时间、摘要和条数。下载、解析、验收或替换失败会保留上一版。代码检查和本机构建不会发布网站。
- `python3 scripts/build.py` 只生成并检查网站结构。`npm test` 对当前生成结果运行 JavaScript 测试。

需要浏览器验收时，在上述虚拟环境安装 Playwright。下面的命令使用已安装的 Chrome，另外安装 WebKit 和 Firefox 测试浏览器。也可以只传一种 `--browser`。使用 Playwright 自带的 Chromium 时，先安装 `chromium` 并把 `chrome` 换成 `chromium`。

```sh
python3 -m pip install playwright==1.58.0
python3 -m playwright install webkit firefox
python3 scripts/check.py --sync-search --browser chrome --browser webkit --browser firefox
```

[浏览器测试](tests/browser_check.py) 使用临时端口和独立的浏览器配置。测试会拦截剪贴板写入，用样例模拟独立站的失败恢复。手动检查真实独立站时，可打开《操作系统导论》28.1 节、《程序员的自我修养》11.4.1 节和南京大学操作系统第一课，确认正文、图片和原视频链接。

## 内容与代码

| 位置 | 维护方式 |
| --- | --- |
| [data/library.json](data/library.json) | 书架顺序、资料 ID、简称、类型、别名、封面样式和规范地址。类型为课程、书籍、文章。单独的视频整理稿和访谈归入文章 |
| `content/<id>/` | 本站已审校稿件。`reading.json` 管页面顺序和稳定的页面 ID，`content/` 存正文，`assets/` 存公开配图。保留既有 ID，改标题时可用 Markdown 的 `{#id}` 明确原锚点 |
| [data/legacy-fragments.json](data/legacy-fragments.json) | 旧版中文小节序号与稳定 ID 的对应关系。只为已发布的历史链接保留，增删标题时不要按新顺序重排 |
| [src/](src/) | 首页和阅读器模板、共享样式、偏好与浏览器交互。`section-copy.js` 和 `section-copy.css` 是独立书站仍在引用的入口 |
| [scripts/](scripts/) | 构建、Markdown 小节与复制数据、图片预览、独立站阅读页、检索和校验。大图预览另存，原图供放大和复制使用 |
| [maintenance/build.json](maintenance/build.json) | 最近一次构建的资料覆盖、索引快照和结构检查。`checks.json` 和 `design.md` 为历史版本记录 |
| `docs/` | GitHub Pages 使用 `main` 分支的此目录。生成文件和源码一同维护，避免手改输出。构建遇到未登记或人工改动的文件会停止并列出路径 |

新增资料时先核对来源和公开范围，再登记目录并运行完整检查。构建会从空目录重新生成当前清单内的内容，撤下的页面和配图不会残留在新产物中。发布前核对变更清单，发布后另行检查真实网址。
