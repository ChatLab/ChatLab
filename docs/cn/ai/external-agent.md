---
outline: deep
---

# 使用外部 AI Agent 分析

ChatLab 可以让 Codex、Claude Code、HermesAgent 等 AI Agent 在本地查询和分析聊天记录。查询全程只读，默认经过脱敏和黑名单过滤，使用时无需打开 ChatLab 桌面端或 Web 界面。

## 开始使用

需要 Node.js 22.19 或更高版本，并已在 ChatLab 中导入聊天记录。安装 ChatLab CLI 和分析 Skill：

```bash
npm install -g chatlab-cli
npx skills add ChatLab/ChatLab --skill chatlab-analyze -g
```

各语言共用同一个技能，可以直接用中文提出需求。曾安装 `chatlab-analyze-cn` 时，请先保留自定义改动，再安装上面的统一版本，并通过原安装工具移除旧入口，避免重复显示。

需要查阅聊天记录时，请主动调用 `chatlab-analyze`。在 Codex 中，输入 `$chatlab-analyze` 并写明需求，例如：

```text
$chatlab-analyze 我和小红最后约好哪天见面？
$chatlab-analyze 按之前和设计师聊好的方案，帮我核对这份报价单。
```

此技能在 Codex 中关闭了自动调用。其他 Agent 请使用各自的技能调用方式。

`chatlab-analyze` 始终只读。如果你希望 Agent 导入新的聊天导出文件，请改用独立的 `chatlab-import` Skill；它会先预览导入计划，再自动新建或增量导入，详见[导入聊天记录指南](/cn/usage/how-to-import)。

## 命令总览

```bash
clb sessions list                # 列出已导入的会话
clb sessions show                # 查看单个会话详情
clb members list                 # 会话成员列表
clb members history              # 成员改名历史
clb messages list                # 按时间窗口列消息
clb messages search <关键词...>   # 关键词搜索（支持多词、上下文、翻页）
clb messages context --id <id>   # 查看某条消息前后现场
clb messages between             # 筛选两名成员的发言，群聊中不一定是相互回复
clb stats overview               # 会话概览统计
clb stats activity               # 成员活跃度排行
clb stats time --by day          # 时间分布（hour/weekday/day/month）
clb stats keywords               # 高频词（已过隐私过滤）
clb stats response               # 回复速度排行
clb topics list                  # AI 分段摘要列表
clb topics show --id <id>        # 某个分段的原始消息
clb sql "<SELECT ...>"           # 只读 SQL 兜底（字符串默认脱敏）
clb schema                       # 查看数据库表结构
clb manifest                     # 机读命令清单（给 Agent 一次读全）
```

只有一个会话时可省略 `--session`；多个会话时命令会返回候选列表提示消歧。

## 输出格式

通过 `--format` 显式指定：

- **`agent`**：推荐给 AI Agent 的格式。返回 JSON 信封，正文是经过完整预处理管道（清洗、黑名单、去噪、合并连续发言、脱敏、token 截断）的紧凑文本；单条消息标记 `[#id]` / `[#id*]` 可用于 `messages context --id`，合并块范围 `[#a-b]` 仅用于展示。
- **`json`**：程序化解析格式。返回结构化消息数组，仍应用隐私步骤（清洗、黑名单、脱敏），但不合并、不去噪。适合 `--no-content`、`--fields` 之类的结构化勘察。
- **`text`**：人类可读输出（终端默认）。

agent/json 模式下 stdout 只包含一个 JSON 响应信封，日志一律走 stderr：

```json
{
  "ok": true,
  "command": "messages.search",
  "data": { "text": "returned: 2\n\n--- 2026/6/1 ---\n[#1*] 09:00 老王: 今年五一去旅游吧..." },
  "meta": {
    "totalHits": 2,
    "returnedHits": 2,
    "hasMore": false,
    "preprocess": { "desensitized": true },
    "apiVersion": 1
  }
}
```

失败时返回 `{ "ok": false, "error": { "code", "message", "hint", "candidates" } }`，并配合语义化退出码：0 成功、2 参数错误/能力未开启、3 未找到、4 歧义（附候选列表）、5 SQL 错误。

## 常用查询参数

- **时间**：`--since` / `--until` 支持 `2026-06-01`、`"2026-06-01 08:30"`、ISO 8601、`today`、`yesterday`；`--last 30d` 支持 h/d/w。日期形式的 `--until` 包含整天，解析后的绝对边界回显在 `meta.timeRange`。
- **成员**：`--member` 接受成员 id、精确名称或 `me`（数据所有者）；重名时返回候选 id。
- **翻页**：`meta.hasMore` 为 true 时，用 `--cursor <meta.nextCursor>` 取下一页；cursor 与查询条件绑定。
- **Token 控制**：`--limit`（主对象数）、`--max-messages`（上下文展开上限）、`--max-tokens`（agent 正文预算，默认 4000）、`--max-chars`（单条内容截断）。

## 隐私边界

- 所有查询命令默认应用你在 ChatLab 设置中的脱敏规则与黑名单，包括 `stats keywords` 的词表、`topics list` 的摘要和 `sql` 结果中的字符串字段；`sql` 读取消息 `content` 列需要显式 `--raw`。
- `--raw`（绕过预处理）默认禁用，仅当你显式执行 `clb config set cli.allow_raw true` 或设置 `CHATLAB_CLI_ALLOW_RAW=1` 后可用。
- 不需要 SQL 兜底能力时，可用 `clb config set cli.allow_sql false` 关闭 `sql` 命令。

## 查询示例

典型配方——"谁最早提到某个问题？查看现场"：

```bash
clb messages search "服务器迁移" --sort asc --limit 5 --context 3 --format agent
# 从返回文本的单条消息标记 [#1021*] 拿到消息 id，再深挖现场：
clb messages context --id 1021 --window 10 --format agent
```
