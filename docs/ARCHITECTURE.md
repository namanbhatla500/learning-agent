# Architecture

## Components

`connectors/` owns source parsing. A connector implements `ConversationSource` and returns normalized `ConversationInput` records plus diagnostics. `ingestion/` does not understand provider payloads: it validates connector output, assigns an internal UUID and timestamps, and saves each item independently. `storage/` provides replaceable conversation persistence. `notes/` provides the note model and Markdown repository, with no generation logic.

## Conversation lifecycle

Source payload → connector parsing and diagnostics → ingestion validation and normalization → source identity duplicate check → atomic local file write → query by source identity or list.

The normalized message text is convenient for future consumers. Each conversation also retains the complete original source record, while each message retains provider metadata/content parts. Unsupported content yields a warning and remains available in retained source data.

## Persistence

Milestone 1 uses one JSON file per source conversation under an injected directory. Files are separated by source and base64url-encoded original ID. This avoids a database and makes backups and inspection simple. Creates install a complete temporary file with an atomic no-overwrite link. Updates validate a complete replacement, acquire an exclusive same-host lock, verify the expected stored snapshot, write a same-directory temporary file, and atomically rename it over the destination. Lock files are removed only by their owner; stale or unverifiable locks fail closed and require manual recovery. Network filesystems are not supported for conditional updates. Note files use Markdown with a compact JSON metadata header containing `format: "learning-agent-note"` and `schemaVersion: 1`. `knowledge/notes/` is the initial repository location; applications can inject another directory. No user-specific path is assumed.

`ConversationStore` supports retrieval by source identity and internal ID, create-if-absent, and compare-and-swap update against the snapshot previously read. Ingestion uses provider `sourceUpdatedAt` only: it never uses `importedAt` or `ingestedAt` to infer freshness. Missing source timestamps cannot authorize a content-changing overwrite.

Conversation creates use atomic no-overwrite link installation and updates use same-directory rename. A source identity is the duplicate key. This is suitable for local filesystems supporting hard links and atomic rename; network storage support is not intended. Note saves validate a complete temporary file before same-directory atomic rename. Unrelated Markdown is ignored; recognized invalid notes and unsupported versions are available through detailed listing diagnostics. See [NOTE-FORMAT.md](NOTE-FORMAT.md).

## Boundaries and planned work

There is no live ChatGPT API integration, LLM, agent loop, MCP server, scheduler, or background worker. Future HTTP/event endpoints can adapt the existing source contracts without coupling ingestion to those transports.
