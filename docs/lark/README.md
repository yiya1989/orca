# Feishu / Lark connector for Orca

[中文](README.zh-CN.md)

Orca connects a Feishu app to an Orca Bot using the official SDK's event long connection. No public callback address or TraeX installation is required. The configured `botId` selects a Bot, and that Bot's agent performs the work. Supported Bot backends include Claude, Codex, and TraeX; the connector does not hardcode an agent.

Both Feishu (`domain: "feishu"`) and international Lark (`domain: "lark"`) are supported. The domains keep separate access state and conversation keys.

Go to **Bots → your bot → Connectors → Feishu / Lark**. Choose Feishu or Lark, then **Show QR code**. Scan with the selected platform to choose an existing app or create a new one. The official registration option `createOnly=false` allows both. The lower-left link switches between QR and manual App ID / App Secret entry for either platform.

Both QR and manual setup require the owner to DM the exact command **`Orca pair 264495`**, using the six-digit code currently shown. Knowing the owner's ID or sending an ordinary question does not complete setup. Codes expire after one hour, with per-sender and per-code attempt limits. A known owner cannot be replaced by another sender. Legacy confirmed installations remain usable.

**Pairing needed** stays visible while the app is reconnecting or temporarily has no code. When manually adding an enabled app, select the platform where it was created. Orca verifies the selected platform's long connection before saving; if verification fails, correct the platform or event settings and try again.

An App ID can only be bound once per host. To move it to a different Bot or correct its platform, first remove the old app from that Bot’s **Connectors** page. Then add it again on the correct platform and complete owner pairing.

Official registration, encrypted credentials and the native long connection now feed the existing authorization, display-name and conversation modules. Confirmed native apps receive a secret-free `native: true` entry in `feishu-bot.json`; the secret is resolved from the native encrypted store. Existing bindings and authorization files remain supported. Native and existing connectors use the same section layout and actions. **Who can ask** retains group approvals, names/links, expiry policies and group controls on its detail page.

The connector retains its native heading, **How to ask**, diagnostics export and pairing/approval callouts. **App information** appears above **How to ask**, with **Refresh** at the right. Its four rows are **App ID**, **App name**, **Owner** and **Last received**. The App ID opens the developer console; the app name opens the bot chat using `/client/bot/open?appId=...` (case-sensitive); owner names open their chat.

All section headings sit outside matching native cards. Missing owner or receive-time metadata shows `—`; receive times use `YYYY/M/D HH:mm`. The top-right **⋯** menu contains four regular actions in order: **Check permissions**, **Update app secret**, **Reconnect**, and **Export diagnostics**. App settings remain accessible through the App ID link. A single red **Remove Feishu...** or **Remove Lark...** action sits below a separator at the bottom; there is no duplicate unbind or test action.

Existing Feishu connections use the same native detail-page navigation as registered Lark connections. **Who can ask** opens the existing access page, with guidance below its card for managing people, groups and authorizations.

**Who can ask** on the connector page shows the same summary value as the settings root inside a native section card. Click it to open the full access page, which retains the native **Add people** control and invitations alongside group approvals. Native invitations are read from the current Bot member list for the matching Lark app, so adding or removing a person takes effect without restarting. QR/manual setup and chat naming are unchanged.

The settings summary counts native and existing Feishu/Lark connections as one connector service. **Who can ask** includes administrators, active grants, enabled groups and pending requests; expired grants are excluded. Until access state loads, it avoids claiming **None** or **Only you**.

Every external direct conversation, including the owner's, uses an independent Bot side chat. Group threads keep their existing names and conversation isolation. No external message targets the Bot's main chat.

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

| Responsibility                           | Source                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------- |
| Configuration, startup and shutdown      | `src/main/lark/lark-config.ts`, `feishu-host-install.ts`, `feishu-host.ts`              |
| Text, rich text, routing and admission   | `src/main/lark/lark-compat-message-text.ts`, `feishu-routing.ts`, `feishu-admission.ts` |
| Approval cards and durable authorization | `src/main/lark/lark-authorization.ts`, `feishu-authorization-store.ts`                  |
| Last pending mention replay              | `src/main/lark/lark-pending-message.ts`, `feishu-authorization-replay.ts`               |
| Display names and group rename sync      | `src/main/lark/lark-display-names.ts`, `feishu-group-title-sync.ts`                     |
| Explicit posts from Orca                 | `src/main/lark/lark-mirror.ts`                                                          |
| Reply scheduling and backoff             | `src/main/lark/lark-reply-scheduler.ts`                                                 |

Feishu and Lark share the `lark` host and renderer directories. The app's region selects the API, registration, developer and admin consoles, and chat links in `larkEndpoints`. Existing configuration filenames and the `bots.feishu.configure` RPC keep their original names for compatibility.
| Common conversations and reply journal | `src/main/external-conversations/`, `src/shared/agent-session/journal/journal-connector-reply.ts` |

## Configuration

Use the connector screen to test, update the App Secret, reconnect or disconnect. Orca saves a credential reference in `feishu-bot.json`. The bot's host protects the secret with the same SecretStore as Telegram. When encryption is unavailable, Orca logs a warning and restricts the separate plaintext credential file to the host user (`0600` on Unix).

Use **Refresh** in the connector or **Who can ask**. Both run the same operation, update the bot name, synchronize owner and administrator information from the [app collaborators API](https://open.feishu.cn/document/application-v6/application-collaborators/get), and show success or failure feedback. Orca also reads the bot name on connection and reconnect, without periodic polling. If the lookup fails or the app owner changes, Orca keeps the saved access and group approvals; changing the approval owner requires explicit rebinding. The connector's App ID opens the app console; the owner name opens their chat.

This manual refresh is an enhancement over community main `92e5039`. That baseline reads names during setup, manual credential checks, owner pairing and an explicit **Check again** for pending approval. The background approval recheck only updates the name when a pending approval changes state. Its ordinary UI refresh reads cached host state, so a remote rename alone is not guaranteed to update automatically.

Connector details show the **Owner**; administrator access remains in **Who can ask**. Both show names when available; click a person to open their Feishu or Lark direct chat. The collaborators API returns roles and Open IDs. If the [directory API](https://open.feishu.cn/api-explorer?project=contact&resource=user&apiName=get&version=v3) omits the name and group lookups cannot supply it, Orca shows the clickable Open ID. Check the app’s permission to read names and its directory visibility. Missing names do not change access. Older clients see Lark conversations as ordinary side chats; the Lark settings require a client that supports the connector.

Existing file-based connections still run. To move an existing connection to SecretStore, use **Update app secret** and enter its valid secret. Orca reads the new credential back and checks the event connection before replacing the config reference. It does not remove the original external file, which may still be used by TraeX. Group approvals remain in their separate files.

## Setup

1. On the actual host, sign in to the selected agent and verify its model. Create or select a working Orca Bot.
2. For manual setup, enable the bot on an internal app in the selected platform’s developer console, and import the permission JSON. Configure event long connection for `im.message.receive_v1` and card callback `card.action.trigger`. For follow-up messages without mentions, grant `im:message.group_msg`. For receipt reactions, grant `im:message.reactions:write_only`.
3. Publish the app, verify its visibility and invitation rules, and add the bot to the target group.
4. Stop any other consumer of the same Feishu app before switching to Orca.
5. In Orca, select Feishu or Lark. Scan its QR code and choose an app, or switch to manual entry and provide the App ID and App Secret.
6. DM `Orca pair <six-digit-code>` to complete setup. Then test an owner direct message and an owner mention in a new group.
7. In another new group, have a non-owner send two different mentions before approval. Verify that the card appears in the main group and approving it processes only the last mention.

## Permission checks

Choose **Check permissions** in an existing connector. The report separates
granted tenant permissions, configured permissions awaiting a grant, and missing or unverifiable
permissions. Core permissions cover sending replies and receiving direct messages and group mentions.
The report marks `im:chat.members:read`
(or an existing equivalent) as required for group member lookup and lists `im:chat:read` for
group names. People without a name match in a readable group may still show an Open ID.
Orca also checks `im:chat.members:bot_access` and `application:application:self_manage`.
The latter lets Orca look up the app owner and administrators. Directory and basic user
information scopes are outside the setup list. Name resolution still uses data the app can already read.
`im:message.group_msg` is optional and enables follow-ups without an @mention
in linked threads and retrieval from group history. An existing connector checks the long connection
and whether a sample group's name and member list are readable. A missing sample is not an error.

On an existing connector, **Check permissions** temporarily adds a matching native section below **Who can ask**. Missing and unverified permissions remain visible; granted details are folded by default. **Collapse** removes the section. The bottom shows and copies only permissions reported as missing; pending, unknown and granted permissions are excluded. JSON is compact, its preview is limited to three lines, and the single **Copy** button copies the complete JSON. With no missing permissions, there is no copy button. The copy operation uses the app clipboard API for desktop and web clients. Checking or copying does not change permissions.

`src/shared/lark-permission-report.ts` defines the permission catalog and accepted equivalent scopes. Both runtime checking and the complete QR/manual creation list derive from it, including native message updates and resources. JSON generation is shared; existing-connector copying passes only the missing subset.

**Update app secret** opens the same native section style. **Collapse** keeps the draft in this page's memory; reopen it from the menu. **Cancel** or Escape clears the draft and closes the section. Only **Update app secret** submits it, and success clears the draft. Neither collapse nor cancel changes the saved secret.

During manual setup, copy the permission JSON and paste it into **Permission Management → Bulk Import**
in the developer console. Feishu and Lark share 12 tenant scopes: the 11 upstream scopes plus
`application:application:self_manage`.
Publish the app after importing. Orca can request a
bundle of already configured permissions after confirmation only when the reported pending
tenant permissions match the reviewed list. The [Feishu grant API](https://open.feishu.cn/document/application-v6/scope/apply)
does not let Orca select individual scopes. If the bundle cannot be verified or the service
rejects it, use the developer console. Check again after approval; permission grants and
directory visibility are separate settings.

## Group authorization and last-message replay

- A valid text or rich-text mention from the owner or a synced administrator enables a new group and processes that message. Empty mentions, attachments and app senders cannot enable groups.
- A user without access who mentions the bot in a new group receives an approval card in the main group conversation. The card displays the actual Orca Bot name. Sending a card does not enable the group or execute the question.
- Only `owner_open_id` can approve. Approval atomically enables the group, grants the applicant access only to that group, and records the last message for replay. It grants neither direct-message nor other-group access.
- Repeated requests from the same applicant in the same group reuse one card and retain only the newest valid mention by message time. Approval processes that message with its original text, rich text and thread; earlier mentions are ignored.
- Pending replay survives restarts and uses normal admission and durable replies. Repeated approvals do not resubmit the same message. Older cards without saved text recover the last same-user pre-approval mention from at most 250 recent messages. Missing or deleted originals are logged.
- Cards expire after 24 hours. Grants default to 30 days. In **Who can ask**, set the lifetime for new grants in 5-day increments; saving does not change existing grants. Expired users must apply again. Clicking an already approved card does not renew access.
- In **Enabled groups**, use **Keep active** to pin a group above the others and prevent automatic archiving. Previously configured groups start pinned. Select **Cancel long-term access** to restart the 60-day idle period. A group archives after 60 days without an accepted question if it has no valid grant or pending request. Pinning or unpinning does not change individual grant expiry.
- An archived group stays out of **Enabled groups**. The owner or a synced administrator can mention the bot to reopen it. Any unauthorized user can mention the bot to request access; approval reopens the group. Authorization history is retained and kept out of the console.
- Group activation, grants and replay state use separate files per app: `feishu-group-authorizations-<app_id>.json`. An existing `feishu-group-authorizations.json` remains in use for its matching app, Bot and owner, preserving current grants. Reordering `bots` does not change state ownership. Changing the app, Bot or owner invalidates the previous state; malformed state disables the connector. Missing owner identity prevents new approvals.
- Legacy grants without expiry migrate once using the old file modification time as approval time and the configured lifetime. Restarts do not extend grants.
- `allowed_users` is global configuration access; card approvals are group scoped. Globally allowlisted users do not independently enable unknown groups.

Use **Turn off group** in **Who can ask** to disable a group, clear its pin and revoke its grants. The owner or a synced administrator can reopen it with a valid mention. Other users can request approval; reopening does not restore old grants.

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

Choose **More actions → Unbind connection** to remove this binding and its stored credentials and stop new messages. The Feishu/Lark application, existing Orca chats and authorization history are retained. Add the connector again to resume. Logs and persisted files continue to use the `feishu` name.
