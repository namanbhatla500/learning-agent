# Architecture

## Components

`connectors/` owns source parsing. A connector implements `ConversationSource` and returns normalized `ConversationInput` records plus diagnostics. `ingestion/` does not understand provider payloads: it validates connector output, assigns an internal UUID and timestamps, and saves each item independently. `storage/` provides replaceable conversation persistence. `notes/` provides the note model and Markdown repository, with no generation logic.

## Conversation lifecycle

Source payload → connector parsing and diagnostics → ingestion validation and normalization → source identity duplicate check → atomic local file write → query by source identity or list.

The normalized message text is convenient for future consumers. Each conversation also retains the complete original source record, while each message retains provider metadata/content parts. Unsupported content yields a warning and remains available in retained source data.

## Persistence

Milestone 1 uses one JSON file per source conversation under an injected directory. Files are separated by source and base64url-encoded original ID. This avoids a database and makes backups and inspection simple. Note files use Markdown with a compact JSON metadata header. `knowledge/notes/` is the initial repository location; applications can inject another directory. No user-specific path is assumed.

Conversation writes use a temporary file followed by atomic no-overwrite link installation. A source identity is the duplicate key. This is suitable for local filesystems supporting hard links; cross-filesystem and network storage support is not intended. Note updates use temporary file plus rename.

## Boundaries and planned work

There is no live ChatGPT API integration, LLM, agent loop, MCP server, scheduler, or background worker. Future HTTP/event endpoints can adapt the existing source contracts without coupling ingestion to those transports.
