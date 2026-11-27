# FMEMate · Project Pulse

本地运行的中英文项目进展报表：导入应用日志 Excel，查看使用趋势、高频问题、用户主动输入、失败明细，以及 Line group 人数增长与客户反馈；生成 AI 总结提示词，并按日期归档已核对的中英文汇报。中文和英文页面使用同一份数据。在「成效统计」可用告警表和 Job 表对比全部已归属的有效工单、指定人员组或个人的平均 MTTR，见下文「工单 MTTR」。

## 快速启动

1. 解压完整目录，保留 `dist/`、`server.py`、`ai_service.py`、`alarm_mttr.py`、`mttr_import.py`、`job_mttr_import.py`、`mttr_uploads.py` 和启动脚本的相对位置。
2. 安装 **Python 3.10 或更高版本**。运行服务不需要 Node.js，也不需要安装 pip 依赖。
3. Windows 双击 `start.bat`；macOS / Linux 在目录中执行 `bash start.sh`。也可以执行：

   ```bash
   python server.py
   # macOS / Linux 通常使用：
   python3 server.py
   ```

4. 在浏览器打开 **http://127.0.0.1:8000**。服务运行期间保留终端窗口；按 `Ctrl+C` 退出。

如果 8000 端口被占用：

```bash
python server.py --port 8080
```

然后打开 http://127.0.0.1:8080 。可以使用 `--data-dir` 指定持久化数据目录：

```bash
python server.py --data-dir D:\FMEMateData
```

初次打开时可以浏览明确标注的演示数据。演示数据不写入数据库，也不会混入正式导入结果。导入你的 Excel 后查看正式统计。

## 应用日志 Excel 格式与导入

支持 `.xlsx`、`.xls` 和 `.csv`。建议使用以下列标题；每行为一次调用日志：

| 列 | 内容 | 示例 |
| --- | --- | --- |
| Task Id | 单次调用唯一标识 | task-0001 |
| Client Id | 用户标识，用于去重统计人数 | client-001 |
| Question | 用户问题 | Help me analyze this ticket |
| Time | 日志时间 | 9/22/2026 16:57 |
| Answer | 返回内容，可为空 | Diagnosis completed |
| Scene | 场景 | MML |

- `Task Id`、`Client Id`、`Question` 和有效时间是必要信息。异常行会列出原因，便于修正后再次导入。
- Excel 时间单元格和 `9/22/2026 16:57` 这样的月/日/年格式均可识别。日志时间按表中原始时刻统计，不进行时区换算。
- 多个工作表中的有效数据均可导入。建议统一列标题，避免混入标题说明或汇总行。
- 可以频繁重复上传同一文件或包含交叉日期的文件。服务以 **Task Id 全局去重，保留第一次导入的记录**；同一 Task Id 的后续记录即使内容不同，也记为重复，不会覆盖历史数据。
- 每次导入显示新增、重复、异常行数量，并保留导入历史。建议把长数字形式的 ID 在 Excel 中设置为文本，避免 Excel 自身丢失精度。

## 统计口径

- **使用次数**：按 Task Id 去重后，排除共享标识 `NA` 的调用。
- **使用人数**：当前筛选范围内不同 `Client Id` 的数量，排除共享 ID `NA` 和 `browser`（忽略大小写和首尾空格）。提问人数、自主提问人数、新增/回访人数和历史周期人数均采用相同规则；Top 使用者与用户排行榜也排除这两个 ID。
- **日活（DAU）**：当天可识别活跃账号数，加上当天出现过的 `NA`（按 1 个账号计）。`NA` 可能对应多人。使用次数、问题次数与失败统计排除其调用，导入和备份保留原始日志。
- **browser 日志**：因历史问题将多个用户的 ID 统一记为 `browser`，无法还原真实人数。这些日志完整保留，继续参与使用次数、问题次数、失败次数与失败率统计；其中非 MML 且未匹配预置问题的日志仍计入自主提问次数，原始明细和 Excel 导出的 `browser 日志明细` 中也可查看；人均使用次数只使用其他可识别用户的日志计算。历史数据无需重新导入，更新程序后自动按新规则重算。
- **高频问题**：规范化问题后合并统计，展示排序和使用次数。排名表示文本匹配，不做语义推断。
- **系统预置问题 / 主动输入**：在设置中维护预置问题，一行一个。匹配忽略大小写、空白、Unicode 标点和符号，例如 `Which cell is faulty?` 与 `which cell is faulty` 会匹配同一预置问题。**Scene 为 MML 的记录一律不算自主提问**（场景比较忽略大小写和首尾空格）；其余场景中，不在预置列表内的归为自主提问。MML 仍计入使用次数、活跃用户、高频问题和失败统计；同一问题横跨多个场景时，高频问题分类会显示混合类型，并在 Excel 中分列导出 MML / 预置 / 自主提问次数。自主提问次数、人数、用户排行中的自主提问次数、每日自主提问及导出明细均采用该口径。修改预置列表后，历史记录会按新规则重新计算。
- **失败**：`Answer` 包含 `Sorry` 即计为失败，忽略大小写。失败明细保留 Task Id、Client Id、Question、Time、Answer 和 Scene，可供导出分析。每条失败记录可填写原因并点击保存，刷新/重启后保留，重复导入不会覆盖原因；Excel 和离线 HTML 也会带上已保存原因。清空输入后再次保存可移除原因。这个指标是约定的文本识别规则，并不等同于真实业务故障率。
- **MML 空返回**：`Scene` 为 `MML` 且 `Answer` 为空属于正常情况；不会仅因空白计为失败。其他空返回也不会自动计为失败，失败规则仍为是否包含 `Sorry`。
- **新增 / 回访用户**：根据已导入历史中的首次出现日期判断；没有导入的早期日志不参与判断。周期比较仅反映现有日志覆盖范围。
- 日期筛选同时影响报表中的日志趋势、排名和失败明细。Excel 和 PDF 按页面当前筛选结果生成；离线 HTML 包含完整数据快照并保留当前筛选条件。

## 用户分析 · 人均每周使用天数 / Weekly usage days per active user

在「用户分析」的「统计工作周」选择周一至周五的日期范围，例如 2026-11-02 至 2026-11-06。默认显示页面结束日所在的完整工作周。切换工作周只调整该指标，场景沿用页面筛选。每个可识别账号每天有一次或多次使用都计 1 天。将所有账号的使用天数相加，再除以该周工作日有使用的账号数。例如 A 使用 3 天、B 使用 2 天，人均为 2.5 天。仅在周末出现的账号、空账号、`NA` 和 `browser` 均排除。页面显示全部场景有日志的工作日数，便于判断该周的日志覆盖。无符合条件的账号时均值显示为「—」。

Under **User analytics**, select a Monday–Friday period in **Reporting week**. The default is the week containing the page end date. The metric follows the selected scene. It divides the sum of distinct weekdays used by each identifiable account by the number of weekday-active accounts. Excel includes the selected week's figures, and an offline HTML report reopens with the same week selection.

## 窗口留存与周期复用 / Retention windows and repeat usage

项目概览和成效统计均可调整留存观察天数，以及周期复用的门槛和是否要求连续。设置在当前浏览器保留；离线网页保留导出时的设置，Excel 和 AI 总结使用相同规则。

- **窗口留存率**：基准日可识别活跃账号中，在后续 N 个自然日内至少回来一次的账号占比。N 可选 1–3660 天，默认 1。观察结束日取页面筛选的结束日期；基准日 = 结束日向前 N 天。例：结束日 10 月 28 日，N = 7，基准日为 10 月 21 日，观察 10 月 22–28 日；21 日的账号在这 7 天任意一天回来即算回访。基准日当天的重复使用不算，后续新账号不计入分子，同一账号回来多次只计一次。不要求每天用，也不是恰好第 N 天留存。
- **周期复用率**：所选期间达到门槛的账号数 ÷ 期间全部可识别活跃账号数。门槛默认 3 天，可选 2–3660 天；默认“不要求连续”，按不同活跃日期数判断。选择“要求连续”则按期间内最长连续自然日数判断，中间断一天就重新计算，不跨筛选边界。
- **活跃天数占比**：已观察活跃日期数 ÷ 所选自然日数；它描述频率，与上面两项比例不同。

两个指标均排除 NA、browser 和空账号，Task Id 去重，MML 正常空回答也算活动。基准日与观察窗口采用同一 Scene；日志覆盖按任意 Scene 判断。基准日或后续任一天无日志时，窗口留存显示不可用，不能直接补成 0%；已有日志也不证明导入完整。周期长度或已观察日志日期数不足复用门槛、无可识别账号时，复用率也不可用。后加入账号观察时间较短，未观察到回访不代表流失。

滚动窗口明细每行使用相同 N 天，以该行日期为观察结束日，最多计算最近 3660 个结束日期；屏幕显示最近 14 行，AI 最多引用 31 行，Excel 导出全部已计算行。基准日及窗口可早于当前筛选开始日，使用完整已导入历史。用户频率明细导出不受屏幕分页限制。

**Window retention** counts baseline-day identifiable accounts returning at least once during the following N calendar days, divided by all baseline-day identifiable accounts. Set N to 1–3660 (default 1). The window ends on the page's end date; the baseline is N days earlier. For an October 28 end and N = 7, the baseline is October 21 and follow-up is October 22–28 inclusive. Baseline-day repeats and later new accounts do not qualify; each returning baseline account counts once. This is neither exact-day-N nor every-day retention.

**Period repeat-use rate** divides qualifying accounts by all identifiable accounts active in the selected period. Set the threshold to 2–3660 days (default 3). **Any dates** (default) uses distinct active dates; **Consecutive dates** uses the longest consecutive calendar-day streak entirely inside the selected range. A gap resets the streak. The denominator stays the same in both modes.

Both metrics exclude NA, browser and blank IDs, deduplicate Task IDs, and count MML activity. The same Scene filter applies to account sets; all-Scene logs establish observed date coverage. Missing baseline or any follow-up date yields unavailable window retention. Existing logs do not prove complete imports; ongoing days are provisional. Periods shorter than the repeat threshold, insufficient observed log dates or no identifiable users also yield unavailable repeat usage. Settings persist per browser and are captured in offline HTML, Excel and AI prompts. No database migration or log reimport is required.

## Line group 与客户反馈

- 按日期填写 Line group 总人数。同一天重新填写会更新该日记录，填写的是群总人数，不是新增人数；需要至少两个不同日期的快照才能体现跨日增长。保存真实人数或反馈后自动退出演示模式，筛选日期会自动包含新增记录。
- 人数趋势和增量根据已记录的人数计算；没有填写的日期不会编造数据。增长率基数为 0 时不计算百分比。
- 可以补录历史日期，维护客户评价、来源/作者和反馈截图。截图支持 PNG、JPEG、GIF、WebP，单张最多 10 MB。
- Line group 人数和应用活跃用户是两个独立指标。除非有明确对应关系，不应将两者直接解释为精确的用户转化率。

## 数据保存、备份与重启

服务数据保存在本机：

```text
data/
  report.db       SQLite 数据库：日志、失败原因、预置问题、人数、反馈、导入历史、每日总结与已保存汇报
  uploads/        反馈截图
```

关闭浏览器或重启服务不会清空数据。迁移电脑时，可以在页面下载完整备份 ZIP，再在新服务中恢复。恢复会替换当前正式数据，服务会先保存一份当前数据备份；请核对你选择的备份文件。

“清空日志”仅删除日志、对应失败原因和导入历史，保留预置问题、Line group 人数、反馈、每日总结与已保存汇报。如需找回清空的日志，需重新导入原始 Excel 或恢复备份。

不要在服务运行时直接修改或删除数据库文件。建议定期通过页面备份，并保留原始 Excel。

## 给客户演示

同一台电脑展示时，直接打开本机地址即可。若需要同一局域网的其他电脑访问：

```bash
python server.py --host 0.0.0.0 --port 8000
```

在其他电脑访问 `http://你的局域网IP:8000`，并按需放行系统防火墙。服务默认没有账号登录，局域网中能够访问地址的人也能操作数据；仅在可信网络中使用，不要直接开放到公网。

## 导出给无法访问本机服务的领导

页面可以导出三种报告，适合不同的查看方式：

| 格式 | 查看方式 | 内容与限制 |
| --- | --- | --- |
| **离线 HTML** | 把导出的单个 `.html` 文件发给领导，双击即可在浏览器打开 | 不需要 Python、本地服务或联网；内含导出时的完整日志快照、人数记录、反馈截图和全部每日总结归档，可切换中英文、筛选日期、查看图表和导出明细；离线报告禁止新增、修改和删除数据 |
| **PDF** | 点击打印，再在浏览器打印窗口选择“另存为 PDF” | 保存当前页面及其当前筛选结果的静态展示；不是整个网站所有页面的自动合集，不包含交互操作 |
| **Excel 工作簿** | 使用 Excel 或兼容软件打开导出的 `.xlsx` | 便于进一步处理结构化指标与明细；不保留网页交互、布局或完整截图展示，展示型汇报建议用离线 HTML 或 PDF |

离线 HTML 的内容固定在导出时刻，后续导入的数据不会自动出现在已发出的文件中；更新后重新导出即可。它包含完整导出快照中的原始问题、回答与截图，文件大小会随日志及截图数量增加。导出时请确认选择了正式数据还是带有“演示数据”标识的示例数据。

## AI总结 / AI summary

左侧 **工作空间 / Workspace** 中的 **AI总结 / AI summary** 用来准备本地 AI 工具所需的完整提示词，无需在网页配置 API 地址、模型或 Key：

1. 导入日志，更新 Line group 人数与反馈，保存已知失败原因。
2. 在工作空间打开“AI总结”，选择日期和 Scene；点击“仅看最近有日志的一天”可生成日报范围。多日范围会要求输出阶段汇报。
3. 可补充汇报风格要求，点击“生成 AI 总结提示词”。提示词包含当前统计汇总、问题排行、自主提问、窗口留存与周期复用、有限的失败上下文与已填原因、群人数及文字反馈。截图不会放入提示词；示例上限和截断情况会保留。
4. 复制完整提示词交给本地 AI 工具，或者下载 `FMEMate_AI_Report_Prompt_起始日期_结束日期.md` 并放到项目根目录。在该目录打开本地 AI 工具，粘贴页面提供的“请读取 …，按要求生成中英文汇报”指令。
5. 提示词要求生成 `reports/FMEMate_Progress_起始日期_结束日期_zh.md` 和对应 `_en.md`，按使用情况、客户需求、失败排查、群运营、下一步组织自然语言汇报。核对后可复制到群里，也可存入“每日总结”归档。

生成提示词的过程完全在浏览器本地完成，不调用模型接口、不读取 Key、不自动启动本地 AI 工具，也不自动发消息。离线 HTML 也可以根据其数据快照生成提示词。修改筛选范围或补充要求后请重新生成；已下载的文件是当时的固定快照。

提示词沿用页面口径：`browser` 的实际人数未知；MML 不计自主提问且空返回正常；没有 `Sorry` 不代表业务成功；未保存原因的失败应写为待排查；没有可比群人数时不编造增长；不能从截图存在标识推断好评。模型只使用附带的事实数据，不重算数据库、不修改源码或 Git、不读取密钥配置、不额外调用接口。模型输出仍需人工核对。

下载的提示词和生成的 `reports/` 可能包含日志证据，已加入 `.gitignore`。上一版已经保存的汇报保留，可在历史草稿中查看、复制和下载；完整备份及离线 HTML 继续包含已保存汇报。旧的本地 API 配置文件不会被删除，新流程无需使用它。

The **AI summary** tab is under **Workspace**. It creates a self-contained prompt locally from the current dates, scene and calculated metrics. No API URL or key is needed in the dashboard. Copy the prompt into your local AI tool, or download `FMEMate_AI_Report_Prompt_FROM_TO.md` into the project root, open the tool there and use the displayed read-file instruction. The prompt requests separate Chinese and English Markdown reports in `reports/`, with dated headings and concise paragraphs for usage, needs, failure investigation, community progress and suggested next actions. It includes bounded textual evidence, window retention and period repeat-usage metrics, and reporting rules; screenshots are excluded. Offline snapshots support the same local prompt flow. Regenerate after changing filters or writing preferences. Review the output before sharing or saving it in **Daily summaries**. Existing saved report drafts remain available. Downloaded prompt files and generated reports are ignored by Git.

## 每日总结 / Daily summaries

左侧 **项目成效 / Project intelligence** 中的 **每日总结 / Daily summaries** 保存已核对的中英文汇报，作为按日期归档的项目进展记录，与日志筛选范围分开管理。

1. 打开“每日总结”。已有记录时默认显示最新日期的总结；可以选择其他归档日期查看，或选择新日期创建记录。
2. 填写总结日期和可选标题，将中文、英文汇报分别粘贴到对应输入框；也可分别导入本地 `.md` 文件。导入只填入草稿，检查内容后再点击保存。至少填写一种语言即可保存。
3. **每个日期保留一份总结**。再次保存同一天会更新该日期的内容，适合补充当天进展；其他日期的历史记录继续保留。关闭浏览器、刷新页面或重启服务后，已保存内容仍在。
4. 需要回顾进展时，从日期归档中打开对应记录，查看或复制已保存正文。新生成的 AI 文本不会自动覆盖归档，需由你核对后保存。

每日总结保存在本地数据库中，完整备份 ZIP 会包含全部日期的归档；恢复备份时随正式数据一同恢复。“清空日志”保留每日总结。导出离线 HTML 时会包含**全部已保存的每日总结**，不只包含当前打开的日期；接收者可查看归档，离线模式不允许新增、修改、导入或删除总结。已发出的离线文件不会自动更新，需要重新导出。

Open **Project intelligence → Daily summaries** to archive reviewed reports by date. The latest saved date opens by default when records exist. Choose a date and an optional title, then paste the Chinese and English texts into their respective fields or import a `.md` file for either language. Import fills a draft; review it and save explicitly. At least one language is required. There is one record per date: saving the same date updates it while other dates remain available. Saved summaries persist across refreshes and service restarts, and generated AI text does not overwrite them automatically.

Full backups include the complete daily archive, and clearing logs preserves it. An offline HTML export includes all saved daily summaries, with viewing and copying available and editing or importing disabled. Offline files remain fixed snapshots; export again to share later updates.

## 打印与 PDF

点击打印会导出**当前 Tab、当前筛选结果、当前表格页**，不会自动合并其他 Tab 或所有表格页。默认使用 A4 横向；浏览器打印窗口中选择“另存为 PDF”即可。打印版会显示日期、Scene、搜索条件以及表格页码和行范围。完整记录仍请导出 Excel 或离线 HTML。

Overview 与 Line group 使用单独的固定坐标矢量图打印，避免屏幕图表在纸面重新测量后变形。问题排行等表格使用打印列宽、自动换行和重复表头；普通行避免在两页之间拆开，内容较长时会继续分页。Custom / Failure 打印完整 Answer 和已保存失败原因。网页交互控件不会出现在打印结果里。

Print / Save PDF covers the current tab, filters and visible table page. It defaults to A4 landscape and includes static filter and row-range context. Charts use stable vector geometry, tables wrap and repeat headers across pages, and saved failure causes and full answers are retained. Use Excel or offline HTML for the complete dataset.

## 修改前端源码

发布包已包含构建后的 `dist/`，日常启动无需构建。如果修改 React / TypeScript / CSS 源码，需要安装 **Node.js 22.13 或更高版本**，然后在项目目录执行：

```bash
npm install
npm run build
python server.py
```

前端构建只读取本项目依赖，不需要模型 API Key。构建产物写入 `dist/`，由 Python 服务提供页面和 API。

验证命令：

```bash
python backend_tests.py
python ai_backend_tests.py
npm run test
```

## English quick guide

This is a local bilingual dashboard for FMEMate application usage and Line group progress, with local AI summary prompts and a dated archive of reviewed reports. Chinese and English views share one persisted dataset.

1. Install Python **3.10+** and extract the entire package.
2. Run `start.bat` on Windows, `bash start.sh` on macOS / Linux, or `python server.py`.
3. Open **http://127.0.0.1:8000**. Keep the terminal open; use `Ctrl+C` to stop.
4. Import Excel logs, configure preset questions, enter daily Line group membership, and add customer feedback with screenshots.
5. For **Job MTTR**, open **Effectiveness**. Set the alarm ID allowlist and import both the alarm workbook and the Job-to-assignee workbook. Job column AL supplies the person for all MTTR results. Set the saved AL personnel rule, then choose dates and optionally select one or more AL names within those dates. See the column map and worked example below.
6. Under **Workspace**, use **AI summary** to prepare a prompt for your local AI tool, then paste or import the reviewed Chinese and English reports into **Project intelligence → Daily summaries** and save them by date.

The package includes a prebuilt `dist/` directory. Node.js and pip packages are not required to run it. To rebuild edited frontend source, use Node.js 22.13+, run `npm install`, then `npm run build`.

Expected **application log** columns are **Task Id, Client Id, Question, Time, Answer, Scene**. Time may be an Excel date cell or a string such as `9/22/2026 16:57`; wall-clock values are preserved without timezone conversion. Task Id is globally unique: repeated imports keep the first record and count later occurrences as duplicates, including conflicting records.

The shared Client ID `NA` counts once per day in DAU and is excluded from period user counts, usage frequency, rankings and interaction statistics. The invalid Client ID `browser` (case-insensitive, surrounding whitespace ignored) is excluded from all people counts and user rankings. Its records remain in interaction, question and failure totals and raw exports; only non-MML unmatched records count as custom questions. Uses per user is based only on identifiable-user interactions. Existing records are recalculated automatically without reimporting.

Preset matching ignores case, whitespace, punctuation and symbols. MML scenes are always excluded from custom-question counts and details (case and surrounding spaces are ignored), while their usage, active users, question frequency and failures remain counted. In other scenes, questions outside the configured presets are classified as custom questions by rule; this does not prove keyboard input. Failures are answers containing `Sorry`, case-insensitively. An empty answer in the MML scene is valid. Each failure row has a saved cause field that persists after refresh/restart and duplicate imports. Clear and save to remove a cause. Excel and offline HTML exports include saved causes. Full failure details can be exported for analysis. Demo data is clearly labelled and never mixed with persisted imports.

Data lives in `data/report.db` and `data/uploads/`. Use the dashboard ZIP backup and restore controls to move data between computers. Restoring replaces the current dataset and automatically backs up the existing dataset first. Clearing logs removes logs, their saved failure causes, and import history, while preserving presets, Line group records, feedback, saved report drafts, and the complete daily summary archive.

For leaders who cannot access your local service, export a **single offline HTML report** and send that file. Double-clicking it opens the report without Python, a server, or Internet access. It includes the export-time snapshot of all imported source logs, membership records, feedback screenshots, and the complete daily summary archive; language switching, filters, charts and detail exports remain available, while editing is disabled. Existing offline files do not update automatically—export again after updating the dataset. The file grows with the amount of log and image data.

Use the browser's print dialog to save the **current page** as a static PDF; this does not automatically combine every dashboard tab. The **XLSX export** is for structured indicators and records, and does not reproduce the website's interactive layout or screenshot gallery.

For a different port, run `python server.py --port 8080`. For trusted LAN access, use `python server.py --host 0.0.0.0`; other devices can visit `http://<your-lan-ip>:8000`. The local service has no account authentication, so do not expose it directly to the public Internet.

## 示例与导出说明

`examples/` 中的 Sample 文件有 20 条模拟日志；接着导入 Overlap 文件，会再新增 10 条并跳过 10 条重复，最终共 30 条。Blank Template 只有六列表头。`Offline_Demo.html` 是可直接打开的离线演示报表，所有数据均为模拟。

Excel 单元格有文本长度上限。超过上限的完整 Answer 等文本会拆到 `Answer (cont. 2)` 等续列中，不会截断；按列顺序连接即可还原。离线 HTML 保留完整原始文本与截图。浏览器打印 / 保存 PDF 针对当前页面，表格分页仅打印当前页；完整明细请导出 Excel 或离线 HTML。

开发时可使用 `npm run dev`，它自动启动本地 Python API，并提供前端热更新；默认 API 端口 8000，数据保存在同一个 `data/` 目录。日常展示只运行 `start.bat` 或 `python server.py` 即可。

## 更新到当前版本

保留原目录的 `data/`，覆盖程序文件和完整 `dist/` 后重启服务即可，无需重新导入日志。旧的离线 HTML 是固定快照，更新统计口径后需要重新导出。当前版本：**2.5.3**。升级到 2.4.0 后已有统计可继续查看。要按 Alarm SN 对历史告警去重，重传带 SN 的原告警文件，或单独清空告警后重导完整数据。旧版 Job 人员表只保存了 AG，无法还原 AL。从 2.1.x 升级后，需要重新导入原始 Job 人员工作簿一次；已导入并关联 Job ID 的告警无须重传。从 2.0 升级的旧告警还需重传原文件，才能恢复 Job ID。1.x 的 TT/Job 旧指标不能合并进新指标。已有的 App 使用日志、留存数据和日报无需重新上传。

遇到接口 500 时，启动窗口会显示异常类型、出错文件与行号；`NameError` 还会显示未定义的 Python 变量名。诊断不打印请求内容、源码行、局部变量或原始异常消息。排查时保留这些定位行即可，历史日期的 Line group 人数支持补录和同日更新。

For API 500 errors, the server console shows the exception type and file/line locations; `NameError` also identifies the undefined Python name. Diagnostics omit request content, source lines, local values and raw exception messages. Historical Line group dates support backfilling and same-date updates.

## 从 GitHub 获取

```bash
git clone https://github.com/520liyangzi/FMEMateDashBoard.git
cd FMEMateDashBoard
python server.py
```

仓库包含可直接运行的 `dist/`，克隆后无需安装 Node.js 或 npm 依赖即可启动。个人日志、数据库、截图和备份不纳入 Git 版本管理。

Failure causes are stored by Task Id and included in full backups. Existing databases upgrade automatically; backups from older versions without causes remain supported. Line group entries are date-specific **total member counts**; saving the same date replaces that total. Saving real group data exits demo mode and expands the visible date range to include the new record.

## 用户人数展示口径

概览和用户分析固定展示“人数统计说明”，Top 用户排行旁也说明 `browser` 未计入人数。日志缺陷会把不同用户统一记为 `browser`，无法区分真实人数；因此页面和 Excel 使用“可识别活跃用户”命名，相关使用次数仍计入总量。例如当前只有 `browser` 和 `yangzi` 时，可识别账号数为 1，实际使用总人数无法从这些日志确定，不能理解为只有 1 人使用。中英文页面、离线报表、PDF 打印和 Excel 均采用相同展示口径。

Overview and User analytics always explain the user-count methodology. A logging bug merges multiple users into `browser`; that ID is excluded from people counts and rankings while its interactions stay in usage totals. The displayed **identifiable active users** count is not the actual total number of users. The explanation is also included in Excel and offline reports.


## 上站记录 / Site visits

在「上站记录」中选择上站日期，填写站点或区域（选填）与现场简介，并添加照片。支持同一天多条记录、补录历史日期、编辑与删除；保存后日期筛选会扩展以显示刚保存的记录。支持 JPG、PNG、WebP、GIF，每条最多 10 张、每张不超过 10 MB。手机 HEIC 照片请先转为 JPG。文字简介与照片至少填写一项。界面支持中英文切换，用户输入内容保留原文。

照片点击可查看原图。按当前日期范围统计上站天数、记录数和照片数，Scene 筛选不影响上站记录。Excel 导出日期、站点、简介和照片数；图片请通过离线 HTML 或打印 / 保存 PDF 分享。离线网页包含全部上站记录及嵌入照片，可切换日期查看，不能修改。演示数据导出不携带真实上站记录。

记录与照片保存在本地 data 目录，重启后保留；ZIP 备份与恢复包含上站记录及照片，兼容旧版无上站记录的备份。清空应用日志不会删除上站记录。请使用新版本恢复含上站记录的新备份。

**Site visits** supports a visit date, optional site/area, description and up to 10 photos per entry. Multiple visits on the same day and historical backfills are supported. Edit or delete saved entries; competing edits are detected before overwriting. JPG, PNG, WebP and GIF are accepted, up to 10 MB each; convert HEIC to JPG first. Include a description or at least one photo. User-authored text retains its original language.

Date filters apply to visit counts, visit days and photo totals independently of Scene. Click photos to view them in full. Excel includes visit text and photo counts; use offline HTML or Print / Save PDF to share photos. Offline HTML embeds the complete visit archive and images, remains read-only, and excludes real visits from demo exports. Local persistence and ZIP backups include visits/photos; old backups without visits remain compatible. Clearing application logs preserves site visits.


## 工单 MTTR（按最长告警估算）/ Job MTTR from alarm duration (v2.2.3)

进入 **成效统计**。在告警白名单中填入 `26540,26564,26568` 这样的逗号分隔列表，分别选择一份或多份告警文件、Job 人员文件；这两类数据的先后顺序不限。计算整体、多人或个人 MTTR 都需要告警和人员归属。Job 表用 C 列关联工单、用 AL 列确定人员，不使用它的创建、关闭时间，也不需要 TT 表。每个 Excel 工作簿仅读取第一个工作表，第 1 行为表头，从第 2 行开始读取。

| 来源 / Source | 列 | 用途 / Use |
| --- | --- | --- |
| 告警 / Alarms | A | Alarm SN，跨文件去重的告警流水号。 / Unique alarm occurrence serial number across imports. |
| 告警 / Alarms | B | 告警 ID；完整匹配可配置的白名单。 / Alarm ID; exact match to an allowlisted ID. |
| 告警 / Alarms | I | Duration，`时:分:秒` 或 Excel 原生时长。`0:05:10` = 310 秒；0 表示未清除，排除。 / Text `h:mm:ss` or a native Excel duration. Zero means uncleared. |
| 告警 / Alarms | K | 告警发生日期时间，按源表自然日分期。 / Occurrence date and time in the source calendar. |
| 告警 / Alarms | AE | Job ID；非空才能纳入，用于将同一工单的告警归组。 / Nonblank Job ID used to group alarms. |
| Job | C | jb_id，按此去重并与告警 AE 关联。 / Unique jb_id matching alarm column AE. |
| Job | AL | 此工单的统计人员；整体筛选、个人分组及提升率排名均以此列为准。 / Person used for global filtering, grouping and individual ranking. |

**先归并工单，再选日期。** 对每个 Job，只保留白名单命中、Job ID 非空、K 日期有效且 Duration 大于 0 的告警。将这些告警中**最长的一条 Duration** 作为该 Job 的估算 MTTR，并以这条告警的 K 日期作为工单的统计日期。最长时长并列时取最早的发生日期。比如某 Job 在周日有一条 8 分钟的告警、周一有一条 11 分钟的告警，该 Job 只归到周一，时长为 11 分钟。先对全部已导入数据归并，避免在两个不重叠区间重复计入同一工单。更改白名单或补传更长告警后，该 Job 的时长和统计日期都可能变化。

**可选的工单时长上限。** 在成效统计中启用上限，输入大于 0 的小时数（可以是小数）并应用。先取每张工单最长的有效告警时长，再排除**严格超过**上限的整张工单。例如上限为 2 小时，一张工单有 30 分钟和 3 小时两条有效告警，则整单不计；恰好 2 小时的工单保留。两期、人员排名、工单明细、Excel 与 AI 总结使用同一上限。页面标注的超时排除数覆盖全部日期、所有通过 AL 名单的工单。此设置默认关闭，记在当前浏览器；关闭即可恢复未限时结果，原始数据不变。新版离线 HTML 保存 AL 规则允许的全部有效工单（包括当前超过上限的工单）和导出时的设置，可离线调整或关闭上限；没有逐单数据的旧快照不能按时长重算。

**哪些工单算有效？** 告警 AE 列的 Job ID 必须与 Job 表 C 列匹配，且 AL 列有人名。即使 AG 与 AL 不同，所有筛选、分组和排名都只看 AL；AG 可以为空，AL 为空时不取 AG 补齐。只有既有合格告警、又能关联到 AL 人员且符合已保存名单规则的工单才计入整体均值、个人统计和工单明细。只有 Job 记录而无合格告警的工单也不计入。页面分别列出全部已导入日期中“未匹配 AL”和“已匹配 AL 但被名单排除”的工单数；这些告警仍保留，以后补传人员表即可纳入，不必重传告警。

**先设置项目的 AL 人员名单。** “不按名单筛选”纳入所有已匹配的 AL 人员；“仅包含名单内人员”只统计名单中的 AL 姓名；“排除名单内人员”统计其余 AL 姓名。输入完整姓名，以逗号、分号或换行分隔后保存。匹配忽略大小写、首尾及多余空格，并统一全角等 Unicode 书写差异，不做部分姓名匹配。包含或排除模式至少需要一个名字；要恢复全量，选“关闭筛选并清空名单”。名单保存在本地服务，对已有和新导入的工单生效，也适用于两期明细、Excel、离线报表和 AI 总结。它与告警 B 列的 ID 白名单是两个独立条件。

**选择本次报表的 AL 人员和比较期。** 选择全部时，仍只统计通过已保存 AL 名单规则的有效工单。基准期、对比期任一期有有效工单的人都可搜索、勾选；两期均无单的人不会出现在候选或排名中。粘贴名单时可用逗号或换行分隔姓名。只保留与当前候选人员完全匹配的姓名，并列出已忽略的名字。全部未命中时保留空选择，不会自动切回全部人员。每期均值 = **所选范围内各有效 Job 最长时长之和 ÷ 有效 Job 数**。例如 A 有 2 个 Job（15、9 分钟），B 有 1 个 Job（36 分钟），选择 A+B 的均值是 `(15+9+36)/3=20` 分钟；单看 A 是 12 分钟，单看 B 是 36 分钟。

基准期和对比期都包含起止当天。**减少率 =（基准期均值 − 对比期均值）÷ 基准期均值 × 100%**。上述 A+B 如果对比期均值是 10 分钟，减少率为 50%。个人榜按各人自己的减少率从高到低排序，仅一期有有效 Job 的人员仍可查看该期工单和均值，但没有提升率或名次。页面排行只展示 AL 人员、基准期 MTTR、对比期 MTTR 和提升率。点击姓名可在工单明细里核对两期样本量。指标反映的是由告警估算的工单时长变化，不能单独证明 FMEMate 导致了改善。

**查看计算规则。** 在成效统计的整体 MTTR 或“工单明细”旁展开规则，即可核对这组数字的算法。整体说明对应当前报表人员组；个人明细说明对应正在查看的人，返回报表范围后则对应整组。两处均可核对基准期和对比期的实际总时长、工单数、均值和由此得到的提升率。正提升率表示平均工单时长缩短，负值表示延长，0 表示不变。排名按未四舍五入的个人提升率排序：相同的原始提升率并列（如第 1、1、3 名），仅一期有工单时没有名次。新导出的离线 HTML 也可以展开这些说明。打印或保存 PDF 时，只包含打印前已展开的规则；保持收起即可省略。

**按人核对两期工单。** “工单明细”默认跟随当前报表。可以在这里搜索并选中一个 AL 人员，也可以点击提升率排名里的姓名，直接查看此人在基准期和对比期的 Job ID、AL 人员和 MTTR（时:分:秒）。每期独立翻页，工单数和均值按该期全部明细计算。若此人仅一期有单，另一侧显示无单，个人提升率没有可比值。

明细区只能在已保存的 AL 名单、本次报表已选人员和两个日期区间限定的范围内选人。例如项目名单是东区团队、当前报表选了 A 和 B，在明细看 A 时，顶部对比、排名、AI 总结及常规 Excel 仍是 A+B；“返回报表范围”会把明细也切回 A+B。

**导出与线下查看。** 查看某人时点“导出此人明细”，Excel 中基准期和对比期的工单明细分别列出此人在各期的全部工单；查看当前报表范围时点“导出完整明细”，得到所选人员组的两期明细。顶部常规 Excel 导出始终使用本次报表范围。打印或保存 PDF 时，两张明细表各显示当前页。

离线 HTML 会记住导出时正在查看的人，同时保留可切换的工单明细。接收者无需联网即可改看另一位 AL 人员或返回报表范围。文件包含已保存 AL 规则允许的所有有效工单（包括初始日期和临时人员筛选之外的 Job ID 与 AL 姓名），以及导出时的名单设置；离线不能扩大该规则或修改它。未记录个人明细选择的快照默认跟随报表范围；旧文件若根本没有逐单数据，需要从当前服务重新导出。

**重复导入告警。** 可多选告警文件，按页面顺序逐份保存。A 列 Alarm SN 在同一文件、不同文件和重复导入之间都只计一次。相同 SN 的最后一条有效记录可更新时长、日期和关联工单；不同 SN 即使 B 列告警 ID 相同也分别计数。带 SN 表头的记录如缺少有效 SN 会跳过。旧格式（A 为站点或未提供 SN 列）沿用原有行指纹规则。升级前已导入的记录没有保存 SN，重传含 SN 的原文件可按原行匹配。若只有更正后的导出，可点“清空已导入告警”后重导完整告警数据。在“Job 人员归属”右侧点“清空已导入的 Job 文件”，确认后即可重导 Job 文件，无需重传告警。“清空本次选择”只清空当前文件列表，已导入的数据继续保留。两项操作均保留筛选设置。

**批量导入 Job 人员表。** 在 Job 人员文件选择框中可一次选多份 `.xlsx` 或 UTF-8 `.csv`。页面列出的顺序就是导入顺序，每份文件单独保存。不同文件里的工单会累积；同一 Job ID 在多份文件出现时，以最后一份成功导入的非空 AL 姓名为准，工单仍只计一次。例：第一份为 J1→A、J2→B，第二份为 J1→C，结果是 J1→C、J2→B。如果一份更正表必须最后生效，可先完成其他文件，再单独上传更正表。同一文件内，同一 ID 的同名 AL 重复行只计一条；出现不同的非空 AL 姓名时整份文件不保存。AG 的差异不构成冲突。空 AL 行会跳过，不会清除此前从 AL 导入的归属；整份文件均无有效 C、AL 配对时，导入失败。

中途失败或取消时，已完成的文件保留，后面的文件暂不导入。如果取消时服务已经开始解析当前文件，该文件仍可能完成，请以页面显示的结果为准。若只是临时中断，可用“继续导入未完成文件”处理待传文件。文件内容需要更正时，请重新选择**修正后的文件和排在它后面的未完成文件**。重新打开网页或重启服务后，也只需重新选择待传文件；已保存的归属继续有效。导入新文件不会清空以前的 Job，也不需要重传告警。

修改白名单或补充人员归属后，统计会使用已保存的数据重新计算。支持 `.xlsx` 和 UTF-8 `.csv`；旧 `.xls` 请另存。两类文件分块上传，默认单文件上限 1 GiB（`--mttr-max-file-mb` 可调整）。XLSX 展开后的大小限制独立于上传限制。导出的报表记录对比日期与人员范围；新的离线 HTML 可以在快照内切换人员和日期。

**升级：** 从 2.0 升级时保留 `data/`。此前的汇总只保留了告警行指纹和时长，不能反推出 Job ID。按页面提示重新上传原告警文件以补齐历史关联，再上传 Job 人员表。来自 1.x 的 TT/Job 时长也不会计入新版结果。应用日志、群记录和留存不受影响；旧离线文件仍代表导出当时的口径。从 2.1.x 升级或恢复旧备份时，已关联的告警可继续使用，但旧 AG 名单不会作为 AL 人员。重新导入原 Job 文件（多份可批量导入）即可补齐 AL。新备份可恢复已导入的 AL 归属及名单设置；旧离线 HTML 的内容与口径不会随服务更新。

**English.** Under **Effectiveness**, enter the comma-separated alarm ID allowlist and import one or more alarm exports and one or more Job-to-assignee files. Either source can be imported first. Both are required for overall, group and individual MTTR. In every workbook only the first worksheet is read, with headers in row 1 and data from row 2. Job timestamps are not used.

The dashboard first groups eligible alarms across all imported dates by their nonblank Job ID. It excludes IDs outside the allowlist, invalid occurrence dates and nonpositive durations. For each Job, it takes the **maximum eligible alarm duration** as a proxy for its resolution time. The K date of that alarm determines which period contains the Job; tied maxima use the earliest occurrence date. Each Job therefore counts once across nonoverlapping periods. Changing the allowlist or importing a longer alarm for the same Job can change both its contribution and its period.

**Optional Job duration cap.** Under **Effectiveness**, enable the cap, enter a positive number of hours (decimals are accepted) and apply it. The dashboard first finds each Job’s longest eligible alarm, then excludes the entire Job only if that duration **exceeds** the cap. At a 2-hour cap, a Job with eligible alarms of 30 minutes and 3 hours is excluded; a Job lasting exactly 2 hours stays in. Both periods, personal rankings, Job details, Excel and AI summaries use the same cap. The displayed exclusion count covers all dates and all Jobs admitted by the AL policy. It starts off and is remembered in the current browser. Turning it off restores the uncapped report without changing imported data. A new offline HTML snapshot includes every Job admitted by the saved AL policy, even Jobs hidden by the current cap, along with the captured setting, so the cap can be adjusted or disabled offline. Older snapshots without individual Job rows cannot recalculate it.

A Job also needs a matching ID in Job column C and a name in column AL. All filtering, grouping, and rankings use AL. AG can be blank or different; it is never a fallback when AL is blank. Unmatched Jobs stay out of the overall mean, individual statistics and detail tables. Across all imported dates, the dashboard counts missing AL assignments separately from Jobs with a known AL person excluded by the saved list. It keeps their alarm records. Import a missing assignment later and the Job can count without reimporting alarms. A Job containing no eligible alarms does not count even if its owner is known.

**Save the project-wide AL personnel list.** Choose **No list filter** to keep every matched AL person, **Include listed people** to keep only the listed AL names, or **Exclude listed people** to omit them. Enter full names separated by commas, semicolons or line breaks and save. Names match as a whole after Unicode normalization, case folding and collapsing whitespace. Include and exclude require at least one name; use **Turn off and clear list** to restore all matched AL names. This rule covers historical and future Jobs, including detail rows, Excel, offline reports and AI summaries. The alarm ID allowlist on column B remains a separate condition.

For an individual comparison, search for one AL person, select several, or compare everyone admitted by the saved list. The picker and ranking include only people who have a qualifying Job in at least one of the two periods. Paste names separated by commas or line breaks. Exact matches in the current picker are selected; skipped names are shown. If no names match, the selection stays empty. Within each inclusive date range, the mean is the **sum of the selected Jobs’ maximum durations divided by their Job count**. If A’s two Jobs take 15 and 9 minutes and B’s one Job takes 36 minutes, A+B’s baseline mean is 20 minutes, while A’s own mean is 12 minutes. A comparison mean of 10 minutes for A+B is a 50% reduction. The ranking compares each named assignee’s own baseline and comparison means, sorting signed percentage reductions in descending order. A person with Jobs in only one period remains visible with that period’s mean and count but receives no percentage or rank; check each period’s Job count alongside the percentage.

**View the calculation rules.** Expand the explanation beside the overall MTTR or under **Job details**. The first explains the current report group; the second follows the person in focus, or the group when no one is selected. Each lets you check both periods’ actual total Job durations, Job counts and means, and the resulting improvement rate. Positive improvement means the mean Job duration fell, negative means it rose, and zero means no change. Personal ranks use unrounded rates: equal rates share a rank (for example, 1, 1, 3), and a person with Jobs in just one period has no rank. The explanations also open in a newly exported offline HTML report. Print and Save PDF include only the rules you have expanded; leave them collapsed to omit them.

**Check one person’s Jobs in both periods.** **Job details** follows the current report scope until you search for an AL person there or click their name in the improvement ranking. The baseline and comparison tables then show that person’s Job IDs, longest eligible alarm dates and MTTR (h:mm:ss). Each table pages independently; its count and mean cover the full period. A person with Jobs in only one period can still be inspected. The other table has no Jobs and there is no comparable individual rate.

The focus picker can only narrow the saved AL rule, the report’s current personnel selection and the two date ranges. For example, if a regional AL list is active and the report selects A and B, inspecting A leaves the headline comparison, ranking, AI summary and general Excel report at A+B. **Use report scope** returns the tables to A+B.

**Export and review offline.** With a person in focus, choose **Export this person’s details** for separate baseline and comparison sheets containing all their matching Jobs. With **Current report scope** active, **Export all detail rows** exports the group’s Jobs. The general Excel export always uses the report’s personnel selection. Printing or saving a PDF shows the current page of each detail table.

Offline HTML remembers the captured detail focus but retains the data for switching to another AL person or following the report group without a server. The file includes Job IDs and AL names across the saved policy’s eligible history, even outside the initial dates and temporary person selection, plus the saved rule and its configured names. The saved project rule cannot be expanded or edited offline. Snapshots without a recorded detail focus default to the report group; if an older file has no individual Job rows, export a new copy from the current service.

Keep the existing data directory on upgrade. Version 2.1.x stored AG assignments, not AL. After upgrading or restoring an older backup, reimport the original Job workbook(s) once. Already linked alarm records are retained. A new backup restores AL assignments and the saved personnel rule; older offline HTML files keep the calculations and data they originally contained. When upgrading from 2.0, old alarm fingerprints cannot reconstruct Job IDs: reimport the original alarm files to recover historical Job links, and import the Job workbook for ownership. Old TT/Job duration data and archived HTML reports keep their previous meanings. Application logs do not need to be reimported.

**Repeat alarm imports.** Select multiple alarm files in the order shown. Each Alarm SN in column A counts once within and across files. The last valid row for a serial updates its duration, date and linked Job. Different serials with the same alarm code count separately. Rows with missing serials in an Alarm SN export are skipped. Older exports with a site in A or no serial column retain row-fingerprint matching. Reimport original SN exports to match previously stored rows, or clear imported alarms and reload the complete corrected dataset. Under **Job ownership**, choose **Clear imported Job files** and confirm to remove all imported assignments. You can then reimport Job files using the saved alarms. **Clear selection** resets only the file list and keeps imported data. Both actions preserve filter settings.

**Import multiple Job files.** Select several `.xlsx` or UTF-8 `.csv` files in the Job file picker. Each file is saved independently, in the displayed order. Distinct Job IDs accumulate; for the same ID, the last successfully imported nonblank AL assignment wins. If file 1 assigns J1 to A and J2 to B, and file 2 assigns J1 to C, the result is J1 → C and J2 → B, with each Job counted once. To make a correction file take precedence, upload it separately after the others. Within one file, repeated identical AL assignments count once, conflicting nonblank AL names reject that file, and differences in AG are ignored. A blank AL cell is skipped and does not erase an existing AL assignment. Files without any valid C/AL pair are rejected.

If an import fails or you cancel, completed files stay saved and subsequent files wait. A file already being parsed when you cancel may finish; check its displayed status. Choose **Retry remaining files** after a temporary interruption. To fix a workbook, select the corrected file and the files that still follow it. After reopening the dashboard or restarting the service, select just the outstanding files: saved assignments remain available in later sessions. You do not need to reupload completed files or alarms. The saved allowlist and Job ownership apply to the stored history, so they can be updated without reuploading both sources. Export a fresh offline report to share the new methodology and selectable periods and people.

### v1.9.6 — Daily active users / 每日活跃用户

Overview now includes a separate DAU chart using the selected date and scene filters. Each identifiable Client ID counts once per day; browser activity is excluded from user counts. The chart is included in print/PDF and offline HTML reports.

概览新增独立日活图，跟随日期和 Scene 筛选，每日按 Client ID 去重，排除 browser 人数。打印/PDF 和离线 HTML 同步包含该图。

### v1.9.7 — Trend date range / 趋势时间范围

The usage and DAU charts share an inclusive From–To selector. They follow the page dates by default; custom chart dates leave other page metrics unchanged and still respect the scene filter. Shortcuts (7/30 days or all log dates) end on the latest imported log date. Chart ranges appear in print/PDF, are preserved and editable in offline HTML, and have separate data/scope sheets in Excel exports.

使用趋势和日活图支持共用的起止日期（含起止当天），默认跟随页面日期；自定义只影响两张图，仍应用 Scene 筛选。近 7/30 天以最新日志日期为结束日。打印/PDF 标注图表范围，离线 HTML 保留并支持修改范围，Excel 新增趋势图数据和范围工作表。

An optional **Exclude weekends** checkbox removes Saturday/Sunday points from both charts and their Excel data. It uses the date shown in the source log, without timezone shifts; the selection is captured in offline reports.

可勾选“排除周末”：按日志中的自然日期剔除周六、周日，仅影响两张趋势图及对应 Excel 数据，并在离线报表中保留选项。


## Job MTTR（报告时间口径）

2.5.3 白名单规则更新为“至少一个关联告警命中”。已按 C/AE 导入的数据会在服务重启后自动重新统计，无需清空重导；旧离线 HTML 请重新导出。

2.5.2 将独立 MTTR 页签改为按 **每个 jb_id** 计算，告警通过 **Job C 列 → 告警 AE 列** 关联。从 2.5.1 及更早版本升级时，请在本页重新导入原告警和 Job 文件，这些旧导入没有保存 AE 关联。支持多文件导入、重复导入、分别清空后重导。

| 文件 | 列 | 用途 |
| --- | --- | --- |
| 告警 | A | Alarm SN，跨文件去重 |
| 告警 | B | 告警 ID，核对白名单 |
| 告警 | AE | jobid，关联 Job 的 C 列 |
| Job | C | jb_id，每个 ID 单独统计；重复时以最后导入记录为准 |
| Job | G | jb_create_date，创建时间及日期分期依据 |
| Job | H | jb_report_date，报告时间 |
| Job | AL | 该 Job 的人员归属 |

每个 Job 的 **MTTR = jb_report_date − jb_create_date**。不同 jb_id 即使属于同一个 tt_id，也各自计算。人员取各自 AL，日期取各自创建日期。报告时间为空、时间无效、负耗时或 AL 为空的 Job 不纳入，零耗时有效。支持 `2026/10/1 8:26`、`2026/11/1  1:02:33` 及 Excel 原生日期数值。同一 jb_id 重新导入空报告时间时，之前的有效记录也会退出统计。

每个 Job 关联的告警中，**至少一个告警 ID 命中白名单**，即可满足告警条件。其他白名单外或空 ID 告警不影响该 Job；全部告警均未命中或没有关联告警的 Job 不计。多个告警命中时，同一 Job 仍只计一次。核对完整已导入告警集合，包含未清除告警，不按告警时间或持续时长裁剪，请导入完整告警文件。没有 Alarm SN 的行使用完整行指纹去重，缺少 jobid 的行显示在导入统计中。

应用 AL 名单、报表人员、日期和可选时长上限后，**每期平均 MTTR = 有效 Job 总时长 ÷ 有效 Job 数**。上限严格排除超过阈值的 Job，等于上限保留。提升率 =（基准均值 − 对比均值）÷ 基准均值 × 100%。基准均值为零或任一期没有有效 Job 时不计算提升率。

支持两期日期、3/7 天快捷对比、AL 名单包含/排除、搜索与粘贴人员、多选人员、四列排行、按人查看两期明细、Excel、打印及离线 HTML。Excel 包含对比、人员排行、两期明细和计算规则；完整报表导出也包含这些独立 sheet。离线快照保存全部通过白名单及已保存 AL 规则的 Job，可调整日期、报表人员和时长上限。完整备份包含本页原始数据及配置。

“关联与时间核对”显示已导入、已关联、未关联、白名单不合格的 Job 数，及空报告时间、空创建时间、格式无效和负耗时数量，并给出 C/AE 列的独立 ID 示例。旧导入未保存异常原因时显示“尚未区分原因”，重新导入 Job 文件即可分类。无结果提示区分导入、关联、日期覆盖、时长上限及人员选择问题。

The **Job MTTR (report time)** tab calculates each `jb_id` separately as `jb_report_date − jb_create_date`, using that Job’s AL person and G creation date. Join Job C to alarm AE. Require at least one linked alarm ID in B to be allowlisted, including uncleared alarms. Other non-allowlisted or blank IDs do not disqualify that Job. Multiple matches still count as one Job. Exclude Jobs with blank report times, invalid times, negative intervals or blank AL. Duplicate jb_id values use the last imported row. After personnel, date and optional duration filters, mean MTTR is total eligible Job duration divided by eligible Job count. When upgrading from 2.5.1 or earlier, reimport the source files to supply AE links. Imports from 2.5.2 are automatically recalculated when the service restarts. Both periods, ranking, detail export and offline reports share this per-Job calculation.
