# Source integration

## Connector interface

Implement `ConversationSource` with a stable, non-empty string `id` and `parse(input)` method. Parsing is responsible for mapping source-specific records into `ConversationInput` and returning diagnostics for malformed or unsupported content. It must not persist data. Register the connector with `IngestionService`; ingestion remains unaware of its format. Adding a source does not require extending a core enum.

## ChatGPT

Import extracted export JSON. Official OpenAI guidance describes a ZIP containing conversation JSON and notes large exports may split into numbered conversation JSON files. The parser accepts one conversation array or an object with a `conversations` array; callers can combine numbered files. It handles records with `mapping` node graphs, chooses the branch ending at `current_node`, and walks parents to preserve conversation order. ChatGPT `update_time` is normalized to the provider-neutral `sourceUpdatedAt` ISO timestamp. The full raw conversation is retained.

The export schema can change and the official documentation does not specify the JSON node schema. The parser does not read ZIP files, retrieve exports, make live API calls, or decode attachment assets. If the current node is missing, it uses stable mapping order and reports unsupported/non-text message parts. Branches not on the active path remain available in original source data but are not included as normalized messages yet.

## The Creator

`CreatorConversationEventSchema` defines `conversation.snapshot` and `conversation.message` events carrying a provider-neutral conversation. `CreatorSourceAdapter` validates either one event or an array of events. A reliable provider modification timestamp should be supplied as `sourceUpdatedAt`; without it, ingestion will only classify an identical snapshot as unchanged and will return a conflict for changed content. This is the integration boundary for a future API/event transport. No dependency on The Creator source code or assumed API exists. Transport authentication, retries, event ordering, message-level delta semantics, and contract versioning remain pending.
