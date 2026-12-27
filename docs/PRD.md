# Product requirements

## Purpose

Learning Agent receives conversations from multiple providers, preserves source records, and provides a durable foundation for turning useful learning into organized notes. It is independent of The Creator and exposes provider-neutral contracts.

## Milestone 1 scope

Implemented: strict TypeScript project foundation; ChatGPT data export parsing; a source adapter contract; ingestion validation, duplicate detection, and per-item results; local conversation persistence; Note validation and a Markdown repository interface/implementation.

Planned: live capture, AI analysis and note generation, user-facing API, agent loop, MCP, background jobs, and production deployment.

## Responsibilities

- Connectors parse provider data and preserve source-specific details.
- Ingestion validates and assigns internal identity and timestamps.
- Conversation storage retains original conversations independently of notes.
- Note repository stores Markdown notes independently of conversation ingestion.
- Core models and interfaces do not depend on a provider SDK.

## Quality requirements

Keep original source data, report malformed/unsupported data, make duplicate imports idempotent, and keep components testable with local files and fixtures.

## Known limitations

ChatGPT export JSON is not documented as a stable machine API schema. The parser supports the observed mapping graph form and reports unsupported content; it does not extract binary attachments. The Creator contract is defined but no Creator API or event transport is implemented.
