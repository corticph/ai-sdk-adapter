# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

These changes are planned for 1.0.0.

### Migration to 1.0.0

- Failed or rejected agent tasks now emit `finishReason: 'error'` instead of
  `stop`; continue to inspect message metadata for the exact task state.
- Supported peer major versions are `@a2a-js/sdk` 1, `@corti/sdk` 6, `ai` 6,
  and TypeScript 5. Node.js 20 or newer is required.
- Corti authentication now uses all headers returned by `CortiClient.getHeaders()`.
- Stream errors now invoke `onError`, including errors from the source iterator.
- `onEvent` return values are now consumed and promises awaited; observer-only
  callbacks should return nothing rather than incidental values.

### Added

- Streaming artifact text is converted incrementally.
- `onEvent` callbacks can return synchronous or asynchronous arrays of data-only chunks, emitted before built-in event conversion
- Invalid callback output is discarded with payload-free warnings; pending callback output is discarded after stream cancellation

### Fixed

- Data parts in final status updates are emitted as data chunks.
- Corti metadata from final status updates is preserved.
- ESM and CommonJS consumers resolve their respective TypeScript declarations.

## [0.4.0] - 2026-08-19

### Added

- Support for the Corti agentic v2 API and A2A v1 protocol, alongside v1 compatibility.
- `createA2AClientFactory` function to create A2A client factories with automatic Corti authentication
- `createFetchImplementation` helper function for creating authenticated fetch wrappers
- CI with automated checks and tag-driven publishing.

## [0.1.1] - 2026-04-08

### Fixed

- Corrected package.json entry points to match actual build output (index.js for ESM, index.cjs for CommonJS)
- Updated main field to point to dist/index.cjs instead of dist/index.js
- Updated module field to point to dist/index.js instead of dist/index.mjs
- Updated exports import/require mappings to use correct file extensions

## [0.1.0] - 2026-03-26

### Changed

- Updated README with correct usage examples showing adapter functions (`buildParams`, `toUIMessageStream`, `convertA2AResponse`) instead of incorrect provider pattern
- Improved documentation with streaming and non-streaming examples
- Added "How It Works" section explaining context and task continuity
- Clarified package purpose as an adapter, not a traditional AI SDK provider

## [0.0.0] - 2026-03-26

### Added

- Initial release of @corti/ai-sdk-adapter
- Support for Corti A2A agents API integration
- Chat model implementation with doGenerate and doStream support
- Custom CortiUIMessage type export
- Support for A2A-specific metadata (contextId, taskId, credits)
- Bearer token and OAuth 2.0 credential handling
- Runtime support for Node.js and Edge runtimes
- Comprehensive TypeScript type definitions
- Provider options for context and task continuity

### Known Limitations

- Tool support not yet implemented
- toCortiUIMessageStream implementation deferred to future release

[0.1.1]: https://github.com/corticph/ai-sdk-adapter/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/corticph/ai-sdk-adapter/releases/tag/v0.1.0
[0.4.0]: https://github.com/corticph/ai-sdk-adapter/compare/v0.1.1...v0.4.0
