# Conversation model

`Conversation` has a Learning Agent UUID, source (`chatgpt` or `the-creator`), original source conversation ID, title, ordered normalized messages, source metadata, complete `originalSourceData`, and import/ingestion timestamps.

Each message has an ID, role, normalized text content, optional timestamp, and provider metadata. Roles include system, developer, user, assistant, tool, and unknown. Tool calls/results and multimodal fields are not flattened into a new complex core type yet: connectors retain their source structures in metadata and the complete original record. This preserves future extension paths while making text conversations straightforward to consume.

Conversation IDs are generated at ingestion. `importedAt` and `ingestedAt` record Learning Agent processing time; source conversation create/update times remain in source metadata. Duplicate identity is `(source, sourceConversationId)`. Re-import currently reports a duplicate and does not overwrite the first stored record.

All external structures pass runtime Zod validation. ISO timestamps are used internally; absent source timestamps remain absent in messages and source metadata retains conversation creation/update times where available.
