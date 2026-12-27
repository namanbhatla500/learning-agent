# Note format

Notes are Markdown files with a compact JSON metadata header and a Markdown body. The header must contain `format: "learning-agent-note"` and `schemaVersion: 1`.

```markdown
---
{"format":"learning-agent-note","schemaVersion":1,"id":"note-123","title":"Example","topic":"Learning","conversationIds":["internal-conversation-id"],"createdAt":"2025-01-01T00:00:00.000Z","updatedAt":"2025-01-01T00:00:00.000Z","tags":["example"]}
---

Markdown body goes here.
```

## Validation

The version 1 schema requires the format marker, version, note ID, title, topic, Markdown content, internal conversation IDs, creation and update timestamps, and tags. The schema is strict: unknown metadata fields are rejected and identified in validation errors. `MarkdownNoteRepository` writes and validates a complete temporary file before replacing a note file.

Ordinary Markdown without the Learning Agent format marker is ignored. Recognized notes with invalid metadata, unsupported schema versions, or file read errors are reported through `listDetailed()` diagnostics. The simpler `list()` operation throws `NoteListingError` when diagnostics exist instead of silently returning an incomplete list.

## Future schema versions

Introduce a new schema version deliberately. Add an explicit schema and reader behavior for that version, decide how supported prior versions are handled, and add tests for valid, invalid, and unsupported files. Do not reinterpret a future version using the version 1 schema or silently strip fields.
