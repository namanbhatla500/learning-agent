# Conversation model

`Conversation` has a Learning Agent UUID, a non-empty source identifier (currently `chatgpt` or `the-creator`), original source conversation ID, optional normalized `sourceUpdatedAt`, title, ordered normalized messages, source metadata, complete `originalSourceData`, and import/ingestion timestamps. New connectors can use another source identifier without changing the core model. ChatGPT `update_time` is converted from Unix seconds to ISO 8601 for `sourceUpdatedAt`; its original value remains in source metadata and raw source data.

Each message has an ID, role, normalized text content, optional timestamp, and provider metadata. Roles include system, developer, user, assistant, tool, and unknown. Tool calls/results and multimodal fields are not flattened into a new complex core type yet: connectors retain their source structures in `originalSourceData`; message metadata holds node/parent IDs, author name, and source metadata without copying the message content a second time. This preserves source inspection while making text conversations straightforward to consume.

Notes refer to conversations using Learning Agent internal IDs in `conversationIds`. This avoids collisions between providers that use the same original source ID.

Persisted notes include `format: "learning-agent-note"` and `schemaVersion: 1` in their Markdown metadata. Notes reference conversations by Learning Agent internal IDs. See [NOTE-FORMAT.md](NOTE-FORMAT.md) for the note metadata contract and listing diagnostics.

Conversation IDs are generated at first ingestion and retained across updates. `importedAt` records the original import time; `ingestedAt` records the latest successful ingestion. Duplicate identity is `(source, sourceConversationId)`.

Snapshot comparison ignores internal ID, `importedAt`, `ingestedAt`, and `sourceUpdatedAt`; it compares source identity, title, normalized messages, source metadata, and complete original source data using structural deep equality (object key order does not matter, array order does). For older ChatGPT records, the redundant per-message `sourceMetadata.content` copy is ignored because the same source content remains in `originalSourceData`. A newer source timestamp updates the stored snapshot even when the compared content is otherwise equal. An older timestamp returns `outdated`. Equal timestamps return `unchanged` for equal content and `conflicted` for different content. If either timestamp is missing, identical content is `unchanged`; changed content is `conflicted` and is not written. Processing timestamps never determine source freshness. The ChatGPT connector can resolve `update_time` from legacy stored source metadata or original source data when the normalized field is absent.

All external structures pass runtime Zod validation. ISO timestamps are used internally; absent source timestamps remain absent in messages and source metadata retains conversation creation/update times where available.
