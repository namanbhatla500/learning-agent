# Roadmap

## Milestone 1 — foundation and ingestion (current)

Strict TypeScript, provider-neutral conversation model, ChatGPT export connector, Creator contract, ingestion service, local JSON conversation store, Note model and Markdown repository, and baseline tests.

## Milestone 2 — note format versioning and contract hardening

Establish the strict versioned Markdown note contract; validate export handling against user-provided, privacy-reviewed fixtures; add a small CLI for selecting extracted export files and a configured data directory; harden concurrent writes and diagnostics.

## Milestone 3 — Creator transport

Agree the event contract with The Creator, then implement an independently testable authenticated API or event adapter with retries and idempotent event handling.

## Milestone 4 — learning notes

Add explicit reviewable workflows for selecting conversations and drafting notes. Keep source references and note provenance, and add generation only after note quality and privacy requirements are defined.

## Later

Search, topic organization, live capture integrations where supported, and optional background processing. MCP and agent loops are intentionally out of current scope.
