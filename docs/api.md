# Paper Report 接口说明

[返回项目首页](../README.md)

## 部署边界

应用以 `POST /mcp` 接收 JSON-RPC，以 `GET /` 提供网页。托管环境必须使用可信身份网关注入站点范围的 `oai-authenticated-user-id`。所有数据读写在服务端确定当前账号，客户端不指定用户编号或存储前缀。匿名请求可读取工具定义与不含数据的 UI 模板，不能调用个人数据工具。

如果改用其他宿主，请先在网关删除外部传入的身份头，完成认证后重新注入已验证的稳定用户标识，并禁止绕过网关直接访问后端。还需替换登录链接。普通反向代理直通请求头会破坏账号隔离。生产存储需要提供与 R2 等价的 `get`、按前缀分页的 `list` 和支持 ETag 条件写入的 `put`。本地适配器只用于单进程开发。

每个账号的设置与日报分别存入 `users/<id-hash>/profile.json` 和 `users/<id-hash>/issues/<date-key>.json`。哈希用于组织存储路径，不提供内容加密。密钥、访问控制、备份和保留期限由部署者管理。

## MCP 工具

| 名称 | 主要参数 | 结果 |
| --- | --- | --- |
| `open_paper_tracker` | 可选 `date` | 打开阅读器，默认显示最新一期 |
| `read_research_profile` | `{}` | 读取字段定义、布局、`values` 和 `revision` |
| `update_research_profile` | `set`，可选 `expectedRevision` | 局部更新设置，返回新值及版本 |
| `read_paper_digest` | 可选 `date` | 返回当前账号的 profile 及最近七期，指定日期时返回当期和版本 |
| `read_paper_archive_page` | 可选 `cursor`、`metadataOnly` | 返回一页及 `nextCursor`，为 null 表示结束 |
| `save_paper_digest` | `issue`、`expectedRevision` | 以整期为单位保存，返回日期和版本 |

支持结构化设置的宿主可读取 `openai/settings` 能力。其他宿主可通过阅读器中的研究设置或工具调用编辑。工具成功时读取 `structuredContent`，失败时检查 `isError` 与 `content`，不要把失败当作空结果。

### 设置示例

先读取设置，再把需要更新的字段放在 `set` 中。首次写入用 `null`，后续传入上次读到的修订号。聊天中也可以让智能体只改一个字段。

```json
{
  "set": {
    "topics": "机器人学习, 计算机视觉",
    "include": "imitation learning, grasping",
    "exclude": "survey, 综述",
    "venues": "CoRL, RSS, CVPR",
    "focus": "如何减少真机示范数量？",
    "language": "简体中文",
    "timeZone": "Asia/Shanghai",
    "lookback": 7,
    "maxPapers": 5,
    "peerReviewedOnly": true
  },
  "expectedRevision": null
}
```

### 写入日报

以下为虚构格式示例。论文日期可能早于日报日期。每期最多 2,000 条，序列化后不超过 6 MiB。可选字段未提供时沿用同一原文链接的已有内容，显式传入 `null` 可清除。要保留其他论文，必须在 `papers` 中提交合并后的完整数组。

```json
{
  "issue": {
    "date": "2025-01-07",
    "note": "演示条目",
    "papers": [{
      "date": "2025-01-06",
      "title": "[Demo] An example paper",
      "venue": "演示来源 · 机器人学习",
      "reading": "虚构示例 · 版本日期",
      "url": "https://example.org/paper",
      "summary": "这个虚构例子展示如何保留论文的问题与方法。",
      "abstractEn": null,
      "abstractUrl": "https://example.org/paper#abstract",
      "researchNote": null
    }]
  },
  "expectedRevision": null
}
```

1. 按日期读取。对于已有数据，保留原始笔记并按 DOI、预印本编号、规范化标题和作者在检索端核对。服务端会拒绝同一期中完全重复的原文链接。
2. 提交整期。版本冲突时重新读取、重新合并，再次提交。相同内容重复保存不会产生重复记录。
3. 再次按日期读取，比较日期、标题、链接、阅读状态和可选字段。不要记录原始授权头。

### 网页接口

- `GET /api/profile` 与 `POST /api/profile` 读取、保存设置。网页保存必须传 `expectedRevision`。
- `GET /api/issues?date=YYYY-MM-DD` 读取指定日期。去掉日期并传 `timeline=1` 返回最新七期和日期列表。
- `GET /api/archive` 读取分页归档，后续请求传 URL 编码的 `cursor`。
- `POST /api/issues` 只供已通过身份验证、无浏览器 Origin 的后端调用者写入。建议智能体使用 `save_paper_digest`。只有服务通行权限、缺少用户身份的请求不能访问个人数据。

## 从单人旧版升级

新项目无需旧版设置。旧版若把归档存放在根目录的 `issues/` 下，先备份并核对所有者。可在服务端设置 `LEGACY_OWNER_ID_HASH` 为已核验站点用户 ID 的 SHA-256 小写十六进制值。也可使用 `LEGACY_OWNER_EMAIL_HASH` 匹配平台已验证、去首尾空格且小写化的邮箱，ID 配置优先。只在可信网关同时验证用户 ID 和邮箱时使用后者。

可选的 `LEGACY_ARCHIVE_URL` 指向该账号原有的 Space 页面，`LEGACY_PROFILE` 为符合设置字段的初始 JSON 对象。它们只对匹配的旧版所有者生效。配置应存为受保护的部署变量，勿提交到仓库。映射只改变读取路径，不复制、删除或重写旧数据。首次部署后用所有者账号和独立测试账号分别检查可见性。旧任务若依赖无用户身份的共享写入方式，需改用已连接账号的 MCP 工具。
