# Learning Agent

Learning Agent is an independent application foundation for receiving conversations from multiple sources, preserving their original data, and eventually turning meaningful learning into organized notes.

The project is intentionally separate from The Creator. Integrations use source contracts and a provider-neutral conversation model; ingestion and storage do not depend on a source implementation.

## Implemented foundation

Implemented:

- Strict TypeScript project using Node.js and npm.
- Zod-validated conversation and note models.
- ChatGPT export JSON parser for mapping-based conversation records, with active-branch selection and diagnostics.
- The Creator snapshot/event contract and independently testable adapter; no Creator API is assumed or implemented.
- Ingestion service with source registration, per-item errors, and duplicate detection by source and original conversation ID.
- Local JSON conversation storage and a Markdown note repository foundation.
- Strictly validated, versioned Markdown notes using the `learning-agent-note` format marker and schema version 1.
- Vitest coverage with synthetic, non-personal fixtures.

Not implemented yet: live ChatGPT capture, export ZIP handling, attachment extraction, Creator transport, AI note generation, an agent loop, MCP, or background processing.

## Requirements

- Node.js 22 or compatible modern Node.js release
- npm

## Getting started

```sh
npm install
npm run build
npm test
```

## Project layout

```text
src/connectors/       Source-specific parsing and contracts
src/conversations/    Provider-neutral conversation model
src/ingestion/        Connector-independent ingestion service
src/storage/          Conversation storage interfaces and implementation
src/notes/            Note model and Markdown repository
knowledge/notes/      Initial Markdown knowledge repository location
tests/                Unit tests and synthetic fixtures
docs/                 Product, architecture, model, integration, and roadmap docs
```

## ChatGPT exports

Request and download an export through ChatGPT’s available data export settings, then extract the archive. The parser accepts a JSON array of conversations or an object containing a `conversations` array. Larger exports may provide numbered conversation JSON files; pass their records to the parser as an array. Import currently works from parsed JSON data rather than ZIP files.

ChatGPT’s public export help describes the presence of conversation JSON but does not define a stable machine-readable node schema. This implementation handles the commonly used `mapping` graph representation and retains each complete source record. Validate compatibility against a redacted export before relying on it for a particular export version. Unsupported message content generates diagnostics and remains in preserved source data.

## Data and privacy

Conversation persistence is configured with an injected local directory. It stores one JSON file per source conversation and does not use a database. Keep that directory protected because source conversations can contain sensitive information. Note Markdown is stored separately from conversation records.

## Documentation

- [Product requirements](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Conversation model](docs/CONVERSATION-MODEL.md)
- [Note format](docs/NOTE-FORMAT.md)
- [Source integration](docs/SOURCE-INTEGRATION.md)
- [Roadmap](docs/ROADMAP.md)
