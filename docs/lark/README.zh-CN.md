# Orca 通用飞书连接器

[English](README.md)

目标是在飞书单聊和群话题里调用 Orca Bot，并在 Orca 查看同一会话。Orca 直接使用飞书 SDK 维护事件长连接，按 `botId` 找到 Bot，并使用该 Bot 配置的 Agent 执行。可选择 Orca 支持的 Claude、Codex、TraeX 等 Bot 后端；不要求安装 TraeX，也不要求使用 TraeX 的飞书凭据文件。

本目录以 Lark 命名组织连接器文档。当前配置支持飞书服务域 `domain: "feishu"`，不代表已支持国际版 Lark 服务域；源码和持久配置继续使用 `feishu` 命名。

## 消息链路

```mermaid
flowchart LR
    User[飞书用户] --> WS[飞书事件长连接]
    WS --> Gate[Orca 消息解析 / 用户与群授权]
    Gate --> Link[外部会话绑定 / 消息去重与排队]
    Link --> Bot[Orca Bot]
    Bot --> ACP[Bot 配置的 Agent]
    ACP --> Outbox[持久回复队列]
    Outbox --> Thread[原始单聊 / 群话题]
    Link --> Desktop[Orca 会话列表]
```

`bots` 数组的每一项把一个飞书应用绑定到一个 Orca Bot。多个应用可以使用同一个 Orca Bot，但同一个应用只能出现一次。消息连接器通过 Orca 的公共会话链路运行，Agent 类型由 Bot 决定；按群选择不同 Bot 尚未支持。

单聊按应用、会话、发送者绑定；群聊按应用、群、话题根消息绑定。同一群可以有多个独立话题。会话被删除后允许重新建立绑定，手动换绑 Bot 时隔离旧会话。飞书输入排队进入 Agent，会话结果通过持久回复队列发送，发送失败保留待重试状态。有待补消息、回复发送失败或回复存储暂不可用时，按 30 秒起步、翻倍至最多 5 分钟退避重试；任务清空后停止计时，授权批准或新回复事件可立即触发处理，退出时取消计时。

主要实现入口：

| 职责                     | 文件                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| 读取配置、启动及退出     | `src/main/feishu/feishu-config.ts`、`feishu-host-install.ts`、`feishu-host.ts`                    |
| 文本、富文本、路由与准入 | `src/main/feishu/feishu-message-text.ts`、`feishu-routing.ts`、`feishu-admission.ts`              |
| 授权卡片及状态持久化     | `src/main/feishu/feishu-authorization.ts`、`feishu-authorization-store.ts`                        |
| 授权后补处理最后一条消息 | `src/main/feishu/feishu-pending-message.ts`、`feishu-authorization-replay.ts`                     |
| 会话显示名 / 群名同步    | `src/main/feishu/feishu-display-names.ts`、`feishu-group-title-sync.ts`                           |
| Orca 主动发送到飞书      | `src/main/feishu/feishu-mirror.ts`                                                                |
| 回复排空唤醒与退避重试   | `src/main/feishu/feishu-reply-scheduler.ts`                                                       |
| 通用会话及回复队列       | `src/main/external-conversations/`、`src/shared/agent-session/journal/journal-connector-reply.ts` |

## 配置方式

示例仅含占位值；复制后替换为实际应用和身份信息。

### 1. 独立配置：推荐入口

文件名固定为 `feishu-bot.json`，位于 **实际运行 Orca 的用户数据目录**。当前 Linux root 部署使用 `/root/.config/orca/feishu-bot.json`；其他用户、系统或启动方式以实际 `userDataPath` 为准。

根结构必须为 `{"bots": [...]}`，原有机器人字段放在数组的一项内。`{"bots": []}` 停用所有飞书连接；不再接受根层单个机器人对象。所有配置项及授权状态校验通过后才启动连接。

完整示例：[feishu-bot.example.json](examples/feishu-bot.example.json)。直接填写应用凭据，无须外部文件：

```json
{
  "bots": [
    {
      "botId": "REPLACE_WITH_ORCA_BOT_ID",
      "app_id": "cli_example",
      "app_secret": "REPLACE_WITH_APP_SECRET",
      "domain": "feishu",
      "owner_open_id": "ou_owner_example",
      "bot_open_id": "ou_bot_example",
      "allowed_groups": [],
      "authorization_expiry_days": 30,
      "conversation_names": {}
    }
  ]
}
```

| 字段                        | 含义                                                 |
| --------------------------- | ---------------------------------------------------- |
| `app_id`、`app_secret`      | 飞书自建应用凭据，与 Bot 的模型登录独立管理          |
| `domain`                    | 当前配置支持 `feishu`                                |
| `owner_open_id`             | Owner 在该应用下的用户 open ID；决定谁能批准授权卡片 |
| `group_messages_authorized` | 显式为 `false` 时禁止 Orca 配置或启用群消息          |

飞书应用凭据不替代所选 Agent 的模型账号登录。

### 2. 可选：引用独立凭据文件

可以把应用凭据保存到用户数据目录的 `credentials.json`，由 `feishu-bot.json` 引用。凭据文件名和路径可自行选择。

完整示例：[credentials.example.json](examples/credentials.example.json) 和 [feishu-bot.credentials.example.json](examples/feishu-bot.credentials.example.json)。将后一个示例保存为实际的 `feishu-bot.json`：

```json
{
  "bots": [
    {
      "botId": "REPLACE_WITH_ORCA_BOT_ID",
      "credentials": "credentials.json",
      "bot_open_id": "ou_bot_example",
      "allowed_groups": [],
      "authorization_expiry_days": 30,
      "conversation_names": {}
    }
  ]
}
```

| 字段                        | 含义                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| `botId`                     | Orca 中实际存在、已启用的 Bot ID，不是飞书应用 ID 或 Bot 名称                             |
| `credentials`               | 凭据路径；相对路径按 `feishu-bot.json` 所在目录解析，示例引用同目录文件                   |
| `bot_open_id`               | 飞书机器人自身的 open ID，用于识别 @；群消息场景必须填写                                  |
| `allowed_users`             | 可选的全局用户白名单，使用 `ou_…`；省略时默认只有凭据中的 Owner，示例故意省略以保留此行为 |
| `allowed_groups`            | 初始启用群列表，使用 `oc_…`；空数组表示由 Owner @ 或卡片批准动态启用                      |
| `authorization_expiry_days` | 后续批准的群内用户授权期限，默认 30 天，允许 1–3650 的整数                                |
| `conversation_names`        | 可选固定别名映射；用户 `ou_…`、群 `oc_…` 或话题根消息 `om_…` 对应显示名                   |

别名写法例如 `"conversation_names": {"oc_group_example": "研发群", "ou_owner_example": "Owner"}`；话题别名优先于群别名。

引用凭据时不要同时填写 `app_secret`。修改配置文件后需要重启 Orca；动态启用新群和批准新用户在运行时立即生效。期限变更只影响后续批准，已有授权保留其到期时间。

也可以引用已有的 TraeX `~/.trae/lark/credentials.json`，这只是可选兼容方式。`scanning_open_id` 不授予使用权限，显式为 `false` 的 `group_messages_authorized` 禁止启用群消息。同一个应用原先由其他消息消费端使用时，先停止该消费端再由 Orca 接管；保留引用的凭据文件。

## 接入步骤

1. 在实际宿主完成所选 Agent 的登录与模型验证。在 Orca 创建或选择一个 Bot，确认其工作目录、模型和聊天可用，并记录真实 `botId`。飞书连接器不会自动安装或登录 Agent。
2. 在 [飞书开放平台](https://open.feishu.cn/app) 配置自建应用机器人。启用事件长连接，订阅 `im.message.receive_v1`，在回调配置中启用 `card.action.trigger`；开通发送消息、接收单聊及群 @ 消息的权限。为话题内免 @ 续聊开通 `im:message.group_msg`，为接收确认开通 `im:message.reactions:write_only`，并按开放平台要求开通用户、群信息读取权限。
3. 发布应用版本，确认应用可见范围、平台邀请规则及授权已生效，将机器人加入目标群。获取应用下的 Owner 用户 open ID 和机器人自身 open ID。
4. 同一应用应由一个消息消费端处理；切换到 Orca 前停止已有消费端。
5. 按独立配置示例准备实际文件；也可选择外部凭据方式。Linux/macOS 下限制文件访问权限：

   ```bash
   chmod 600 /root/.config/orca/feishu-bot.json
   ```

   非 root 用户替换为自己的实际路径。使用外部凭据文件时，也对该文件执行 `chmod 600`。文件不应提交到仓库。

6. 重启实际 Orca 桌面进程或 `orca serve` 服务，检查日志出现 `[feishu] event connection ready`。先由 Owner 单聊发送文字，再在新群发送有效的 @ 问题，验证群启用和话题回复。
7. 让非 Owner 在另一个新群 @，确认主群会话出现授权卡片；授权前连续发送不同问题，由 Owner 批准后确认只补处理最后一条。

## 群授权和最后一条消息补处理

```mermaid
flowchart TD
    Mention[新群收到有效 @ 消息] --> Owner{发送者是 Owner?}
    Owner -->|是| Enable[持久化启用群并处理消息]
    Owner -->|否且无权限| Card[主群会话发送授权卡片]
    Card --> Pending[同群同申请人仅保存最新有效 @]
    Pending --> Approve{Owner 批准?}
    Approve -->|是| Save[原子保存群启用 / 授权 / 待补消息]
    Save --> Replay[补处理最后一条原始消息]
    Replay --> Reply[回复原始话题]
```

- Owner 可以通过有效的文字或富文本 @ 自动启用新群，无须编辑白名单或重启。空 @、附件和应用发送的消息不会启用群。
- 非 Owner 在新群首次 @ 也会收到申请卡片。卡片直接发在群主会话，便于 Owner 看到；申请时不启用群、不执行问题。
- 申请卡片显示实际 Orca Bot 名称，不固定为某个 Agent 或特定助手。
- 只有 `owner_open_id` 对应用户能够批准。批准只授予申请人该群权限，不授予单聊或其他群权限，并同时启用该群。
- 同群同申请人的重复申请复用一张卡片，按消息时间保留最新有效 @；批准后只补处理这一条，原文、富文本和话题信息保留。
- 授权与待补消息一起持久化；重启可恢复，重复批准不会重复提交同一消息。旧版卡片没有保存原文时，最多从近期 250 条历史消息中寻找批准前同一申请人的最后一条 @；原消息不可用会记录日志。
- 申请卡片 24 小时过期；已批准权限默认 30 天到期。到期后重新申请，点击已批准的旧卡片不会续期。
- 群启用、授权和补处理状态按应用分别保存在用户数据目录的 `feishu-group-authorizations-<app_id>.json`。已有 `feishu-group-authorizations.json` 仍由其匹配的应用、Bot 和 Owner 使用，保留现有授权；调整 `bots` 顺序不会改变状态归属。应用、Bot 或 Owner 变更会使旧状态失效；损坏状态会停止连接器。
- 缺少 Owner 时无法批准新申请；旧版无到期时间授权按旧状态文件修改时间和配置期限迁移一次，重启不会延长授权。
- `allowed_users` 是全局配置白名单，群审批是按群授权。已有全局权限的用户仅凭 @ 不会自动启用未知群，应由 Owner 启用。

撤销动态启用群时，停止 Orca，从状态文件的 `enabledGroups` 和配置的 `allowed_groups` 中移除该群，再启动。之后 Owner 仍可再次 @ 或批准申请来启用群。

## 日常使用

- 单聊支持允许用户的文字和富文本。
- 群聊用 @ 开启话题；已经绑定的话题中，允许用户后续发消息可免 @。其他话题和群主会话仍需 @。
- 支持富文本标题、段落、链接和文字代码块；图片、文件节点不转为文本，纯附件和应用/机器人发送者会被忽略。
- 接收后添加 `OnIt` 表情确认，它是接收反馈，不是飞书原生“已读”；添加表情失败不阻断问答。
- 会话名称形如 `单聊•刘晨`、`群聊•研发群•问题前十个字...`。群名在下一条被接受的消息到达后同步，开场问题摘要跨重启保留；配置别名优先，用户在 Orca 自定义的名称保留。
- 回复保持在原始单聊或群话题，授权卡片始终在群主会话。
- 在所属 Orca 桌面发起新一轮 `飞书发送：<问题>`，成功且有最终回答后把问题和回答发到已绑定飞书会话。普通 Orca 输入默认不主动发送；显式发送失败会记日志，不自动重试。飞书发起的问答使用持久回复队列重试。
- Agent 能看到绑定会话之前的上下文，私有工作应使用独立会话。混入本地输入或其他来源的轮次不会把回答正文自动通过飞书回复队列发出。

## 验收和排查

| 现象                    | 检查内容                                                                        |
| ----------------------- | ------------------------------------------------------------------------------- |
| 没有连接就绪日志        | 实际用户数据目录、配置可读性、应用凭据、长连接配置及网络                        |
| 单聊不回复              | `allowed_users` 默认行为、Owner 身份、Bot ID、启用状态、所选 Agent 的登录及模型 |
| 新群不启用              | Owner 是否有效 @、`bot_open_id` 是否正确、群消息授权是否被显式禁止              |
| 首次 @ 没有申请卡片     | 群 @ 事件是否送达、应用发送权限、Owner 是否配置、申请是否过期                   |
| 批准卡片没生效          | `card.action.trigger` 长连接回调、操作者是否为 Owner、授权状态写入日志          |
| 授权后不补回复          | 最新原消息是否有效或已删除、补处理日志、Agent 准入及回复队列状态                |
| 话题内免 @ 不生效       | 是否已绑定该话题、用户是否有该群权限、`im:message.group_msg` 是否开通           |
| 名字未刷新 / 无接收表情 | 群和用户信息读取权限、reaction 写权限、对应日志                                 |

移除 `feishu-bot.json` 并重启 Orca 可以停止飞书接入。接收日志、配置文件和授权状态仍使用 `feishu` 名称。
