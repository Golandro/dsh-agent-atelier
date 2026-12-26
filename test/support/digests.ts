import type { PromptDigests } from '../../src/contract/index.ts'

/** A fixed prompt digest fixture for hand-built definitions; catalog tests use the real helper. */
export const TEST_DIGESTS: PromptDigests = {
  entryETag: 'b3s:goeO2KSA7kF3VjaCDgWpNMpcdHIjymQwZljuWYLmwic',
  chunks: [{ slot: 0, etag: 'b3s:rxNJufX5oaagQE3qNtzJSZvLJcmtwRK3zJqTyuQfMmI' }],
}
