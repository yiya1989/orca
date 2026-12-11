# Generic Feishu connector for Orca

[中文](README.zh-CN.md)

Orca connects a Feishu app to an Orca Bot using the official SDK's event long connection. No public callback address or TraeX installation is required. The configured `botId` selects a Bot, and that Bot's agent performs the work. Supported Bot backends include Claude, Codex, and TraeX; the connector does not hardcode an agent.

This directory uses the name Lark for documentation. The current implementation accepts only the Feishu service domain, `domain: "feishu"`; it does not enable the international Lark service domain. Source files, logs, configuration and persisted state retain the `feishu` name.

## Architecture

```mermaid
flowchart LR
    User[Feishu user] --> WS[SDK event long connection]
    WS --> Gate[Parsing / user and group authorization]
    Gate --> Link[Conversation binding / deduplication / queue]
    Link --> Bot[Orca Bot]
    Bot --> Agent[Configured agent]
    Agent --> Outbox[Durable reply queue]
    Outbox --> Thread[Original direct chat / group thread]
    Link --> Desktop[Orca conversation list]
```

Each entry in the `bots` array binds one Feishu app to one Orca Bot. Multiple apps may use the same Orca Bot; each app must appear only once. Per-group Bot selection is not implemented. Direct conversations bind by app, chat and sender; group conversations bind by app, chat and root message. Independent threads in one group remain separate.

Deleted conversations can be recreated, and a manual rebind to another Bot isolates the old conversation. Incoming Feishu messages queue through Orca's common conversation path. Replies are persisted and retried. Pending approval replays, failed sends or temporarily unavailable reply storage start at 30 seconds and back off exponentially to five minutes. Idle work stops the timer; new reply and approval events wake processing immediately. Shutdown cancels retries.

| Responsibility                           | Source                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Configuration, startup and shutdown      | `src/main/feishu/feishu-config.ts`, `feishu-host-install.ts`, `feishu-host.ts`                    |
| Text, rich text, routing and admission   | `src/main/feishu/feishu-message-text.ts`, `feishu-routing.ts`, `feishu-admission.ts`              |
| Approval cards and durable authorization | `src/main/feishu/feishu-authorization.ts`, `feishu-authorization-store.ts`                        |
| Last pending mention replay              | `src/main/feishu/feishu-pending-message.ts`, `feishu-authorization-replay.ts`                     |
| Display names and group rename sync      | `src/main/feishu/feishu-display-names.ts`, `feishu-group-title-sync.ts`                           |
| Explicit posts from Orca                 | `src/main/feishu/feishu-mirror.ts`                                                                |
| Reply scheduling and backoff             | `src/main/feishu/feishu-reply-scheduler.ts`                                                       |
| Common conversations and reply journal   | `src/main/external-conversations/`, `src/shared/agent-session/journal/journal-connector-reply.ts` |

## Configuration

Examples contain placeholders only. Replace them with the real app credentials, open IDs and Orca Bot ID.

### Independent configuration: recommended

Create `feishu-bot.json` in the actual Orca host's user data directory. The current Linux root deployment uses `/root/.config/orca/feishu-bot.json`; other users, systems and launch modes must use their actual `userDataPath`.

The root must be `{"bots": [...]}`. Put each app's existing fields inside one entry; `{"bots": []}` disables all Feishu connections. A bare binding object is no longer accepted. All entries and authorization stores are validated before connections start.

Copy [feishu-bot.example.json](examples/feishu-bot.example.json). No external credential file is required:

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

| Field                       | Meaning                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------ |
| `botId`                     | Existing, enabled Orca Bot ID; not a Feishu app ID or display name                   |
| `app_id`, `app_secret`      | Feishu app credentials, independent of the selected agent's model login              |
| `domain`                    | Currently only `feishu`                                                              |
| `owner_open_id`             | App-scoped user open ID of the owner who may approve cards                           |
| `bot_open_id`               | The Feishu bot's own open ID, required for group mentions                            |
| `allowed_users`             | Optional global user allowlist (`ou_…`); omitting it defaults to the owner only      |
| `allowed_groups`            | Initially enabled groups (`oc_…`); an empty list allows dynamic owner activation     |
| `authorization_expiry_days` | Lifetime for future group approvals: 1–3650 whole days, default 30                   |
| `conversation_names`        | Optional fixed aliases for user (`ou_…`), group (`oc_…`) or thread root (`om_…`) IDs |
| `group_messages_authorized` | An explicit `false` prevents configuring or enabling group messaging                 |

Thread aliases take precedence over group aliases. For example, `"conversation_names": {"oc_group_example": "Engineering", "ou_owner_example": "Owner"}`.

### Optional external credential file

Copy [credentials.example.json](examples/credentials.example.json) to `credentials.json` in the user data directory, then copy [feishu-bot.credentials.example.json](examples/feishu-bot.credentials.example.json) as `feishu-bot.json`:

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

Relative credential paths resolve against the directory containing `feishu-bot.json`; absolute paths also work. Do not provide an inline `app_secret` when referencing a credential file. Any explicit `app_id` must match that file.

An existing TraeX `~/.trae/lark/credentials.json` may be reused as an optional compatibility source. `scanning_open_id` does not grant access. An explicit `group_messages_authorized: false` is respected. This credential import does not start or require TraeX's native Feishu channel. Stop any previous consumer of the same app before Orca takes over, and retain the referenced file.

Restart Orca after configuration edits. New group activation and user approvals take effect immediately at runtime. A changed approval lifetime affects future approvals; existing grants retain their stored expiry.

## Setup

1. On the actual host, sign in to the selected agent and verify its model. Create or select an Orca Bot, verify its working directory and own chat, and record its real `botId`. The connector does not install or sign in to the agent.
2. In the [Feishu Open Platform](https://open.feishu.cn/app), enable the bot on an internal app. Configure event long connection for `im.message.receive_v1` and card callback `card.action.trigger`. Grant sending messages, receiving direct messages and group mentions, and the required user/group metadata permissions. For follow-up messages without mentions, grant `im:message.group_msg`. For receipt reactions, grant `im:message.reactions:write_only`.
3. Publish the app, verify its visibility and invitation rules, add the bot to the group, and obtain the owner's app-scoped open ID and the bot's own open ID.
4. Stop any other consumer of the same Feishu app before switching to Orca.
5. Prepare the independent configuration or external-file configuration. On Linux/macOS, restrict the real files to the host user:

   ```bash
   chmod 600 /root/.config/orca/feishu-bot.json
   ```

   Substitute your actual path. If using an external credential file, also run `chmod 600` on it. Do not commit live credentials.

6. Restart the actual Orca desktop or `orca serve` process. Check for `[feishu] event connection ready`. Test an owner direct message, then an owner mention in a new group.
7. In another new group, have a non-owner send two different mentions before approval. Verify that the card appears in the main group and approving it processes only the last mention.

## Group authorization and last-message replay

- An effective owner text or rich-text mention dynamically enables a new group and processes that same message without configuration edits or restart. Empty mentions, attachments and app senders cannot enable groups.
- A non-owner's first mention in a new group receives an approval card in the main group conversation. The card displays the actual Orca Bot name. Sending a card does not enable the group or execute the question.
- Only `owner_open_id` can approve. Approval atomically enables the group, grants the applicant access only to that group, and records the last message for replay. It grants neither direct-message nor other-group access.
- Repeated requests from the same applicant in the same group reuse one card and retain only the newest valid mention by message time. Approval processes that message with its original text, rich text and thread; earlier mentions are ignored.
- Pending replay survives restarts and uses normal admission and durable replies. Repeated approvals do not resubmit the same message. Older cards without saved text recover the last same-user pre-approval mention from at most 250 recent messages. Missing or deleted originals are logged.
- Cards expire after 24 hours. Grants default to 30 days; expired users must apply again. Clicking an already approved card does not renew access.
- Group activation, grants and replay state use separate files per app: `feishu-group-authorizations-<app_id>.json`. An existing `feishu-group-authorizations.json` remains in use for its matching app, Bot and owner, preserving current grants. Reordering `bots` does not change state ownership. Changing the app, Bot or owner invalidates the previous state; malformed state disables the connector. Missing owner identity prevents new approvals.
- Legacy grants without expiry migrate once using the old file modification time as approval time and the configured lifetime. Restarts do not extend grants.
- `allowed_users` is global configuration access; card approvals are group scoped. Globally allowlisted users do not independently enable unknown groups.

To revoke a dynamically enabled group, stop Orca, remove it from state `enabledGroups` and configured `allowed_groups`, then restart. The owner may activate it again by mentioning the bot or approving a request.

## Daily use

- Allowed users may send direct text and rich-text (`post`) messages. Rich text preserves titles, paragraphs, links and textual code blocks. Image/file nodes do not become text; attachment-only messages and app/bot senders are ignored.
- Mention the bot to start a group thread. Allowed users may continue without mentions in that linked thread; other threads and messages outside threads still require a mention.
- The bot adds an `OnIt` reaction after admission. This is a receipt acknowledgment, not Feishu's native read status. Reaction failures are logged and do not block processing.
- Titles appear as `单聊•刘晨` or `群聊•研发群•问题前十个字...`. Opening previews remove mentions, collapse whitespace and retain at most 10 Unicode characters; ellipsis appears only for longer text. Group names refresh after the next accepted message, while the opening preview survives restarts. Configured aliases take precedence and custom Orca titles are preserved. Metadata failures do not block delivery.
- Answers stay in their original direct chat or group thread; approval cards stay in the main group.
- From the owning Orca desktop, start a fresh turn with `飞书发送：<question>` to explicitly post the question and final answer into the linked Feishu conversation after success. The prefix stays in Orca's transcript and is removed from the post. Failed explicit posts are logged and not retried. Feishu-initiated replies use the durable queue.
- Ordinary Orca input is private by default. Mixed local or other-source turns do not automatically send answer prose through the Feishu reply queue. The agent still sees earlier conversation context; use a separate conversation for private work.

## Verification and troubleshooting

| Symptom                            | Check                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| No connection-ready log            | Actual user data path, readable configuration, app credentials, long connection setup and network |
| No direct reply                    | Owner/allowlist, real Bot ID, Bot availability, selected agent login and model                    |
| New group not enabled              | Valid owner mention, correct bot open ID, explicit group messaging prohibition                    |
| No first-mention card              | Event delivery, send permissions, configured owner and card expiry                                |
| Approval ineffective               | Card action long connection callback, owner identity and persistence logs                         |
| No replay after approval           | Valid latest original message, replay logs, agent admission and reply queue                       |
| Thread follow-ups require mentions | Existing thread binding, user access and `im:message.group_msg` permission                        |
| Stale names or missing reaction    | User/group metadata permissions, reaction write permission and logs                               |

Remove `feishu-bot.json` and restart Orca to disconnect. Logs and persisted files continue to use the `feishu` name.
