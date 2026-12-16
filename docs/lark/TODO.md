# Feishu / Lark follow-up

- [ ] Evaluate supporting both the Bot’s main chat and dedicated chats for Feishu direct messages. The current behavior is one dedicated Orca chat per Feishu direct conversation. After this path is validated, compare the benefit of sharing local context with the cost of mixing conversations. Define who may use the main chat, where replies go, and how changing modes affects existing chats before implementing a setting.
- [ ] Consolidate enhancements into community `src/main/lark`: first define migration of credentials, conversation keys and approvals, then port permission checks and group approval replay. Accept only after existing bindings and queued replies survive migration and a single connector serves both new and migrated apps.

## 飞书 / Lark 待做项

- [ ] 评估是否支持飞书私聊的「Bot 主聊天 / 独立支线聊天」两种模式。当前只使用「一个飞书私聊对应一条 Orca 支线」。等现有方案验收后，再比较共享上下文的收益与混用会话的代价，明确谁能进入主聊天、回复去向和切换对历史会话的影响，再决定是否实现。
- [ ] 将增强能力收敛到社区 `src/main/lark`：先设计密钥、会话键与群授权迁移，再移植权限检查和群审批补处理。验收要求已有绑定与待发回复迁移后保留，由单一连接器同时服务新增和已迁移应用。
