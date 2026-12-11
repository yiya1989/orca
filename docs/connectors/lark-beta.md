# Feishu (飞书) & Lark Connector — Beta Testing Guide

> **Scope:** Local-only connector running directly on your computer or paired `orca serve` / `orcad` host. Credentials stay on the host and are never sent to Orca Cloud. They are encrypted when the host has a secret store; an `orcad` host running a disposable profile, or with plaintext storage explicitly enabled, stores them unencrypted. No VPN is required for Feishu traffic (`open.feishu.cn`).

---

## English Guide

### Prerequisites

- An Orca desktop or paired server build with local Feishu / Lark support (on by default; no Orca Cloud sign-in required).
- A Feishu or Lark account and its mobile app for QR scanning. Manual setup requires access to the selected platform’s developer console.
- At least one group chat (for `@mention` and thread tests) and optionally a teammate to verify `Who can ask`.

### Setup

Open **Connectors → Add → Feishu / Lark** and choose your region. Both platforms offer QR and manual setup.

#### QR setup

1. Choose Feishu or Lark and click **Show QR code**.
2. Scan with the selected platform’s mobile app, or click **Open in browser**, then choose an app or create one.
   - Orca requests group-message access (`im:message.group_msg`) at setup so threads can accept follow-up replies without repeating `@mention`. If your org requires admin approval, click **Copy admin approval link**, send it to an admin, and click **Check again** once approved.
3. To use an app you create yourself instead, click **Set up manually** and follow the Lark steps below in the Feishu Developer Console.

#### Manual setup

1. Choose **Lark** and click **Set up manually**.
2. Click **Open Lark Developer Console** and click **Create Custom App**, named after your Orca agent.
3. In **Add Features**, enable **Bot**. In **Permissions & Scopes**, batch-import the permissions JSON (**Copy permissions JSON** in the dialog).
4. In **Credentials & Basic Info**, copy the **App ID** (for example `cli_a1b2c3d4e5f60001`) and **App Secret** into Orca and click **Connect**. Orca connects first, then shows the remaining console steps under **Finish in Lark**:
   1. **Events & Callbacks → Event configuration:** set Subscription mode to **Receive events through persistent connection**, then **Verify** and **Save**.
   2. **Add Events:** add `im.message.receive_v1` (Messenger tab → "Message received").
   3. **Callback configuration:** choose persistent connection, **Save**, then add `card.action.trigger`.
   4. **Version Management & Release:** create a version and publish.
   5. Direct message the app. Send the `Orca pair <code>` command displayed by Orca to verify ownership.

### Core Verification Checklist

1. **Direct message:** Send `Summarize today's deploy` to your newly created app (for example `Scout`). Verify the `👀` reaction, live-updating status card with **Stop**, and final answer card.
2. **Group `@mention` & threads:** Add the app to a test group and send `@Scout check staging logs`. Confirm a thread opens, then send an unmentioned follow-up inside that thread.
3. **Interactive cards:** Trigger an approval or question prompt and click a button on both desktop and mobile. Confirm the card resolves within 3 seconds, invited **Who can ask** members can answer or approve prompts, and uninvited people are refused.
4. **Who can ask:** Have an uninvited teammate `@mention` the app (expect one plain-text decline per hour, no thread). Add them under **Who can ask** in Orca and confirm their next mention succeeds.
5. **Long replies:** Trigger a response larger than 24 KB and confirm Orca posts a summary card plus a `reply.md` file attachment.
6. **Sleep / reconnect:** Sleep your computer for a few minutes and wake it; verify WebSocket reconnects automatically with no duplicate replies.

### Exporting Redacted Diagnostics

Open the connector's **⋯** menu and choose **Export diagnostics** to copy a redacted JSON bundle to your clipboard. The bundle includes **only**:

- `region`, `orcaVersion`, `platform`, masked `appId` (`cli_****0001`),
- WebSocket state and the last 20 state transitions,
- Last 20 API error statuses/codes and query-stripped endpoint paths,
- Group-message permission status (`active` / `pending_admin` / `missing` / `unknown`).

Secrets (`App Secret`, tokens), message contents, usernames, and chat/org names are **never** included.

---

## 简体中文测试指南（飞书中国大陆）

### 准备工作

- 支持本地飞书 / Lark 连接器的 Orca 版本（默认开启，无需登录 Orca Cloud）。
- 已安装 **飞书** 手机客户端（用于扫码创建应用）。连接飞书无需 VPN，Orca 直接从本机连接 `open.feishu.cn`。
- 一个测试群组（可选邀请一位同事验证「谁可以提问」权限控制）。

### 扫码连接步骤

1. 在 Orca 中打开 **Connectors → Add → Feishu / Lark**。
2. 选择飞书或 Lark，点击 **Show QR code**。
3. 使用飞书手机端「扫一扫」扫描二维码（或点击 **Open in browser**）并确认创建专属应用。
   - 若企业开启了应用审核，可点击 **Copy admin approval link** 将审批链接发给管理员，审批完成后点击 **Check again**。
4. 如需手动配置，可点击 **Set up manually**：在对应平台的开发者后台创建自建应用、导入权限 JSON，将 `App ID` 与 `App Secret` 粘贴到 Orca 并点击 **Connect**；随后按弹窗指引订阅长连接事件和卡片回调，发布版本，并在私聊中发送弹窗显示的 `Orca pair <code>` 命令完成绑定。

### 反馈问题与导出脱敏诊断信息

如遇异常，请在连接器详情页右上角点击 **⋯ → Export diagnostics** 复制脱敏诊断 JSON，并在反馈中附上：

1. 组织类型（个人/未认证团队管理员、已认证企业管理员、或企业普通成员）
2. 出错步骤与飞书端提示截图
3. 预期与实际结果
4. 导出的脱敏诊断 JSON（不含 `App Secret`、Token、聊天内容、用户名或群名）
