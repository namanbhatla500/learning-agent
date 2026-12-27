# Roadmap

## Milestone 1 — foundation and ingestion (current)

Strict TypeScript, provider-neutral conversation model, ChatGPT export connector, Creator contract, ingestion service, local JSON conversation store, Note model and Markdown repository, and baseline tests.

## Milestone 2 — operational import and contract hardening

Add a small CLI for selecting extracted export files and a configured data directory; validate against user-provided, privacy-reviewed export fixtures; define versioning and migration behavior for stored records; harden concurrent writes and diagnostics.

## Milestone 3 — Creator transport

Agree the event contract with The Creator, then implement an independently testable authenticated API or event adapter with retries and idempotent event handling.

## Milestone 4 — learning notes

Add explicit reviewable workflows for selecting conversations and drafting notes. Keep source references and note provenance, and add generation only after note quality and privacy requirements are defined.

## Later

Search, topic organization, live capture integrations where supported, and optional background processing. MCP and agent loops are intentionally out of current scope.
