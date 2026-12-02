import { Role, type StreamResponse, TaskState } from '@a2a-js/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mockArtifactUpdateEvent,
  mockArtifactUpdateFirstChunk,
  mockArtifactUpdateLastChunk,
  mockArtifactUpdateMiddleChunk,
  mockArtifactWithFile,
  mockArtifactWithFileUri,
  mockInputRequiredStatusUpdate,
  mockNonFinalStatusUpdate,
  mockStatusUpdateEvent,
  mockSubmittedStatusUpdate,
} from '../__fixtures__/mock-responses.js';
import { toUIMessageStream } from '../to-ui-message-stream.js';
import type { CortiUIMessageChunk, CustomDataChunk, StreamCallbacks } from '../types.js';

async function* createMockStream(
  events: StreamResponse[],
): AsyncGenerator<StreamResponse, void, undefined> {
  for (const event of events) {
    yield event;
  }
}

async function collectChunks(
  stream: ReadableStream<CortiUIMessageChunk>,
): Promise<CortiUIMessageChunk[]> {
  const chunks: CortiUIMessageChunk[] = [];
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return chunks;
}

describe('toUIMessageStream', () => {
  describe('status-update events', () => {
    it('should handle final status update event', async () => {
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      expect(chunks.length).toBeGreaterThanOrEqual(4);

      const textStartChunk = chunks.find((c) => c.type === 'text-start');
      const textDeltaChunk = chunks.find((c) => c.type === 'text-delta');
      const textEndChunk = chunks.find((c) => c.type === 'text-end');
      const metadataChunk = chunks.find((c) => c.type === 'message-metadata');
      const finishChunk = chunks.find((c) => c.type === 'finish');

      expect(textStartChunk).toBeDefined();
      expect(textDeltaChunk).toBeDefined();
      expect(textDeltaChunk?.type === 'text-delta' && textDeltaChunk.delta).toBe(
        'Final status message.',
      );
      expect(textEndChunk).toBeDefined();
      expect(metadataChunk).toBeDefined();
      expect(
        metadataChunk?.type === 'message-metadata' && metadataChunk.messageMetadata,
      ).toMatchObject({
        contextId: 'ctx-456',
        state: 'completed',
        corti: { usage: { creditsConsumed: 5 } },
      });
      expect(finishChunk).toBeDefined();
      expect(finishChunk?.type === 'finish' && finishChunk.finishReason).toBe('stop');
      expect(finishChunk?.type === 'finish' && finishChunk.messageMetadata).toBeUndefined();
    });

    it('should handle non-final status update as data-status-update', async () => {
      const stream = createMockStream([mockNonFinalStatusUpdate, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const statusUpdateChunk = chunks.find((c) => c.type === 'data-status-update');
      expect(statusUpdateChunk).toBeDefined();
      expect(
        statusUpdateChunk?.type === 'data-status-update' && statusUpdateChunk.data,
      ).toMatchObject({
        state: 'working',
        message: 'Processing your request...',
      });
    });

    it('should handle submitted status without message', async () => {
      const stream = createMockStream([mockSubmittedStatusUpdate, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const finishChunk = chunks.find((c) => c.type === 'finish');
      expect(finishChunk).toBeDefined();
    });

    it('should handle input-required state as final', async () => {
      const stream = createMockStream([mockInputRequiredStatusUpdate]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      // input-required is a terminal state (agent waits for user input)
      const metadataChunk = chunks.find((c) => c.type === 'message-metadata');
      expect(metadataChunk).toBeDefined();
      expect(
        metadataChunk?.type === 'message-metadata' && metadataChunk.messageMetadata.state,
      ).toBe('input-required');
    });

    it.each([
      [TaskState.TASK_STATE_FAILED, 'failed'],
      [TaskState.TASK_STATE_REJECTED, 'rejected'],
    ])('reports unsuccessful terminal state %s as an error', async (state, label) => {
      if (mockStatusUpdateEvent.payload?.$case !== 'statusUpdate') {
        throw new Error('Expected status update fixture');
      }
      const update = mockStatusUpdateEvent.payload.value;
      const event: StreamResponse = {
        ...mockStatusUpdateEvent,
        payload: {
          $case: 'statusUpdate',
          value: {
            ...update,
            contextId: '',
            taskId: '',
            metadata: undefined,
            status: { ...update.status, state },
          },
        },
      };
      const chunks = await collectChunks(toUIMessageStream(createMockStream([event])));
      expect(chunks.find((chunk) => chunk.type === 'finish')).toMatchObject({
        finishReason: 'error',
      });
      expect(chunks.find((chunk) => chunk.type === 'message-metadata')).toMatchObject({
        messageMetadata: { state: label },
      });
    });

    it('should extract metadata from final status update', async () => {
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const metadataChunk = chunks.find((c) => c.type === 'message-metadata');
      expect(metadataChunk).toBeDefined();
      expect(
        metadataChunk?.type === 'message-metadata' && metadataChunk.messageMetadata,
      ).toMatchObject({
        contextId: 'ctx-456',
        state: 'completed',
        corti: { usage: { creditsConsumed: 5 } },
      });
    });
  });

  describe('artifact-update events', () => {
    it('should handle single artifact with data part', async () => {
      const stream = createMockStream([mockArtifactUpdateEvent, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const dataChunk = chunks.find((c) => c.type === 'data-json');
      expect(dataChunk).toBeDefined();
      expect(dataChunk?.type === 'data-json' && dataChunk.data).toMatchObject({
        type: 'analysis',
        results: [1, 2, 3],
        confidence: 0.95,
      });
    });

    it('should handle streaming artifacts with multiple chunks', async () => {
      const stream = createMockStream([
        mockArtifactUpdateFirstChunk,
        mockArtifactUpdateFirstChunk,
        mockArtifactUpdateMiddleChunk,
        mockArtifactUpdateLastChunk,
        mockStatusUpdateEvent,
      ]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      // Artifact text parts are streamed as text-start/text-delta/text-end using the artifactId.
      const textStartChunk = chunks.find((c) => c.type === 'text-start');
      const textDeltas = chunks.filter((c) => c.type === 'text-delta');
      const textEndChunk = chunks.find((c) => c.type === 'text-end');

      expect(textStartChunk).toBeDefined();
      expect(textStartChunk?.type === 'text-start' && textStartChunk.id).toBe('artifact-stream');
      expect(textDeltas.length).toBe(3);
      const allText = textDeltas.map((c) => (c.type === 'text-delta' ? c.delta : '')).join('');
      expect(allText).toBe(
        'First part of streamed content. Second part of streamed content. Final part of streamed content.',
      );
      expect(textEndChunk).toBeDefined();

      // The final statusUpdate's own message text is suppressed since text already
      // streamed via artifacts; it must not duplicate the artifact-streamed text.
      expect(allText).not.toContain('Final status message.');
    });

    it('should preserve data and close text from a final artifact snapshot without repeating text', async () => {
      const finalSnapshot: StreamResponse = {
        payload: {
          $case: 'artifactUpdate',
          value: {
            taskId: 'task-789',
            contextId: 'ctx-456',
            artifact: {
              artifactId: 'artifact-stream',
              name: '',
              description: '',
              metadata: undefined,
              extensions: [],
              parts: [
                {
                  content: {
                    $case: 'text',
                    value: 'First part of streamed content. Second part of streamed content.',
                  },
                  metadata: undefined,
                  filename: '',
                  mediaType: '',
                },
                {
                  content: { $case: 'data', value: { result: 'success' } },
                  metadata: undefined,
                  filename: '',
                  mediaType: '',
                },
              ],
            },
            append: false,
            lastChunk: true,
            metadata: undefined,
          },
        },
      };
      const stream = createMockStream([
        mockArtifactUpdateFirstChunk,
        mockArtifactUpdateMiddleChunk,
        finalSnapshot,
        mockNonFinalStatusUpdate,
        mockStatusUpdateEvent,
      ]);
      const chunks = await collectChunks(toUIMessageStream(stream));

      expect(chunks.map((chunk) => chunk.type)).toEqual([
        'text-start',
        'text-delta',
        'text-delta',
        'data-json',
        'text-end',
        'data-status-update',
        'message-metadata',
        'finish',
      ]);
      expect(chunks).toContainEqual({ type: 'data-json', data: { result: 'success' } });
      expect(chunks).toContainEqual({ type: 'text-end', id: 'artifact-stream' });
    });

    it('should handle artifacts with file (bytes) — filtered out', async () => {
      const stream = createMockStream([mockArtifactWithFile, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      // File parts in artifacts are filtered out (only data parts processed)
      const fileChunk = chunks.find((c) => c.type === 'file');
      expect(fileChunk).toBeUndefined();

      const finishChunk = chunks.find((c) => c.type === 'finish');
      expect(finishChunk).toBeDefined();
    });

    it('should handle artifacts with file (URI) — filtered out', async () => {
      const stream = createMockStream([mockArtifactWithFileUri, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const fileChunk = chunks.find((c) => c.type === 'file');
      expect(fileChunk).toBeUndefined();

      const finishChunk = chunks.find((c) => c.type === 'finish');
      expect(finishChunk).toBeDefined();
    });

    it('should handle files from status-update messages', async () => {
      const statusWithFile: StreamResponse = {
        payload: {
          $case: 'statusUpdate',
          value: {
            taskId: 'task-123',
            contextId: 'ctx-123',
            status: {
              state: TaskState.TASK_STATE_COMPLETED,
              timestamp: new Date().toISOString(),
              message: {
                messageId: 'msg-file',
                contextId: 'ctx-123',
                taskId: 'task-123',
                role: Role.ROLE_AGENT,
                parts: [
                  {
                    content: { $case: 'text', value: 'Here is your file.' },
                    metadata: undefined,
                    filename: '',
                    mediaType: 'text/plain',
                  },
                  {
                    content: {
                      $case: 'raw',
                      value: Buffer.from(
                        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
                        'base64',
                      ),
                    },
                    metadata: undefined,
                    filename: 'test.png',
                    mediaType: 'image/png',
                  },
                ],
                metadata: undefined,
                extensions: [],
                referenceTaskIds: [],
              },
            },
            metadata: undefined,
          },
        },
      };

      const stream = createMockStream([statusWithFile]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const fileChunk = chunks.find((c) => c.type === 'file');
      expect(fileChunk).toBeDefined();
      expect(fileChunk?.type === 'file' && fileChunk.url).toContain('data:image/png;base64,');
      expect(fileChunk?.type === 'file' && fileChunk.mediaType).toBe('image/png');
    });

    it('should emit text-end on final status update', async () => {
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const textEndChunk = chunks.find((c) => c.type === 'text-end');
      expect(textEndChunk).toBeDefined();

      // Non-final + final: only one text-end from the final
      const stream2 = createMockStream([mockNonFinalStatusUpdate, mockStatusUpdateEvent]);
      const uiStream2 = toUIMessageStream(stream2);
      const chunks2 = await collectChunks(uiStream2);

      const textEndChunks = chunks2.filter((c) => c.type === 'text-end');
      expect(textEndChunks.length).toBe(1);
    });
  });

  describe('text streaming lifecycle', () => {
    it('should emit text-start, text-delta, text-end for text content', async () => {
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      expect(chunks.find((c) => c.type === 'text-start')).toBeDefined();
      expect(chunks.filter((c) => c.type === 'text-delta').length).toBeGreaterThan(0);
      expect(chunks.find((c) => c.type === 'text-end')).toBeDefined();
    });

    it('should handle multiple text parts with same ID', async () => {
      const multiTextEvent: StreamResponse = {
        payload: {
          $case: 'statusUpdate',
          value: {
            taskId: 'task-123',
            contextId: 'ctx-123',
            status: {
              state: TaskState.TASK_STATE_COMPLETED,
              timestamp: new Date().toISOString(),
              message: {
                messageId: 'msg-multi',
                contextId: 'ctx-123',
                taskId: 'task-123',
                role: Role.ROLE_AGENT,
                parts: [
                  {
                    content: { $case: 'text', value: 'First part. ' },
                    metadata: undefined,
                    filename: '',
                    mediaType: 'text/plain',
                  },
                  {
                    content: { $case: 'text', value: 'Second part.' },
                    metadata: undefined,
                    filename: '',
                    mediaType: 'text/plain',
                  },
                ],
                metadata: undefined,
                extensions: [],
                referenceTaskIds: [],
              },
            },
            metadata: undefined,
          },
        },
      };

      const stream = createMockStream([multiTextEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const textDeltaChunks = chunks.filter((c) => c.type === 'text-delta');
      expect(textDeltaChunks.length).toBeGreaterThan(0);
      const allText = textDeltaChunks.map((c) => (c.type === 'text-delta' ? c.delta : '')).join('');
      expect(allText).toContain('First part');
      expect(allText).toContain('Second part');
    });

    it('should track active text IDs correctly', async () => {
      const stream = createMockStream([mockNonFinalStatusUpdate, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const textStartIndex = chunks.findIndex((c) => c.type === 'text-start');
      const firstTextDeltaIndex = chunks.findIndex((c) => c.type === 'text-delta');
      expect(textStartIndex).toBeLessThan(firstTextDeltaIndex);

      const textEndChunks = chunks.filter((c) => c.type === 'text-end');
      expect(textEndChunks.length).toBeGreaterThan(0);
    });
  });

  describe('callbacks', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('should enqueue returned data chunks before built-in chunks', async () => {
      const extra: CustomDataChunk[] = [
        { type: 'data-enrichment', data: { ready: true } },
        { type: 'data-json', data: { source: 'callback' } },
      ];
      const callbacks: StreamCallbacks = {
        onEvent: () => extra,
      };
      const chunks = await collectChunks(
        toUIMessageStream(createMockStream([mockStatusUpdateEvent]), { callbacks }),
      );

      expect(chunks.slice(0, 2)).toEqual(extra);
      expect(chunks[2].type).toBe('text-start');
      expect(chunks.filter((chunk) => chunk.type === 'finish')).toHaveLength(1);
    });

    it('should await async chunks before converting the event or processing later events', async () => {
      let resolveChunks!: (chunks: CustomDataChunk[]) => void;
      const pending = new Promise<CustomDataChunk[]>((resolve) => {
        resolveChunks = resolve;
      });
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const callbacks: StreamCallbacks = {
        onEvent: vi.fn(() => {
          markStarted();
          return pending;
        }),
        onFinish: vi.fn(),
      };
      const reader = toUIMessageStream(
        createMockStream([mockNonFinalStatusUpdate, mockStatusUpdateEvent]),
        { callbacks },
      ).getReader();
      const received = vi.fn();
      const firstRead = reader.read().then((result) => {
        received();
        return result;
      });
      await started;

      expect(received).not.toHaveBeenCalled();
      expect(callbacks.onEvent).toHaveBeenCalledTimes(1);
      expect(callbacks.onFinish).not.toHaveBeenCalled();

      const extra: CustomDataChunk = { type: 'data-json', data: { ready: true } };
      resolveChunks([extra]);
      expect((await firstRead).value).toEqual(extra);
      const remaining: CortiUIMessageChunk[] = [];
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        remaining.push(result.value);
      }
      reader.releaseLock();
      expect(remaining[0].type).toBe('data-status-update');
      expect(remaining[remaining.length - 1].type).toBe('finish');
      expect(callbacks.onEvent).toHaveBeenCalledTimes(2);
      expect(callbacks.onFinish).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, []])('should accept empty callback output: %s', async (output) => {
      const chunks = await collectChunks(
        toUIMessageStream(createMockStream([mockStatusUpdateEvent]), {
          callbacks: { onEvent: () => output },
        }),
      );
      expect(chunks[0].type).toBe('text-start');
      expect(chunks[chunks.length - 1].type).toBe('finish');
    });

    it.each(['throw', 'reject'])('should report callback failures: %s', async (mode) => {
      const error = new Error('Enrichment failed');
      const callbacks: StreamCallbacks = {
        onEvent: () => {
          if (mode === 'throw') throw error;
          return Promise.reject(error);
        },
        onError: vi.fn(),
        onFinish: vi.fn(),
      };
      await expect(
        collectChunks(toUIMessageStream(createMockStream([mockStatusUpdateEvent]), { callbacks })),
      ).rejects.toBe(error);
      expect(callbacks.onError).toHaveBeenCalledTimes(1);
      expect(callbacks.onError).toHaveBeenCalledWith(error);
      expect(callbacks.onFinish).not.toHaveBeenCalled();
    });

    it.each([
      [{ type: 'finish' }],
      [{ type: 'text-delta', id: 'text', delta: 'unsafe' }],
      [{ type: 'data-json' }],
      [{ type: 'data-', data: null }],
      [{ type: 'data-json', data: null, id: 123 }],
      [{ type: 'data-json', data: null, transient: 'yes' }],
      [null],
    ])(
      'should warn and discard invalid chunks while retaining valid chunks: %j',
      async (invalid) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const first: CustomDataChunk = { type: 'data-json', data: 'valid first chunk' };
        const last: CustomDataChunk = { type: 'data-json', data: 'valid last chunk' };
        const callbacks: StreamCallbacks = {
          onEvent: () => [first, invalid, last] as unknown as CustomDataChunk[],
          onError: vi.fn(),
          onFinish: vi.fn(),
        };
        const chunks = await collectChunks(
          toUIMessageStream(createMockStream([mockStatusUpdateEvent]), { callbacks }),
        );
        expect(chunks.slice(0, 2)).toEqual([first, last]);
        expect(chunks[2].type).toBe('text-start');
        expect(chunks[chunks.length - 1].type).toBe('finish');
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
          'onEvent returned an invalid data chunk. Chunk discarded.',
        );
        expect(callbacks.onError).not.toHaveBeenCalled();
        expect(callbacks.onFinish).toHaveBeenCalledTimes(1);
      },
    );

    it('should call onStart when stream initializes', async () => {
      const callbacks: StreamCallbacks = { onStart: vi.fn() };
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream, { callbacks });
      await collectChunks(uiStream);
      expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    });

    it.each(['resolve', 'reject'])(
      'should discard pending callback output after cancellation: %s',
      async (mode) => {
        let resolveChunks!: (chunks: CustomDataChunk[]) => void;
        let rejectChunks!: (error: Error) => void;
        const pending = new Promise<CustomDataChunk[]>((resolve, reject) => {
          resolveChunks = resolve;
          rejectChunks = reject;
        });
        let markStarted!: () => void;
        const started = new Promise<void>((resolve) => {
          markStarted = resolve;
        });
        const callbacks: StreamCallbacks = {
          onEvent: vi.fn(() => {
            markStarted();
            return pending;
          }),
          onError: vi.fn(),
          onFinish: vi.fn(),
        };
        let markClosed!: () => void;
        const closed = new Promise<void>((resolve) => {
          markClosed = resolve;
        });
        async function* source() {
          try {
            yield mockStatusUpdateEvent;
          } finally {
            markClosed();
          }
        }
        const reader = toUIMessageStream(source(), { callbacks }).getReader();
        const read = reader.read();
        await started;
        const cancellation = reader.cancel('consumer disconnected');
        if (mode === 'resolve') {
          resolveChunks([{ type: 'data-json', data: 'late' }]);
        } else {
          rejectChunks(new Error('Late failure'));
        }
        await cancellation;
        await closed;
        expect(await read).toEqual({ done: true, value: undefined });
        expect(await reader.read()).toEqual({ done: true, value: undefined });
        reader.releaseLock();
        expect(callbacks.onEvent).toHaveBeenCalledTimes(1);
        expect(callbacks.onError).not.toHaveBeenCalled();
        expect(callbacks.onFinish).not.toHaveBeenCalled();
      },
    );

    it.each([null, {}, 'invalid'])(
      'should warn and discard non-array callback output: %j',
      async (output) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const callbacks: StreamCallbacks = {
          onEvent: () => output as unknown as CustomDataChunk[],
          onError: vi.fn(),
        };
        const chunks = await collectChunks(
          toUIMessageStream(createMockStream([mockStatusUpdateEvent]), { callbacks }),
        );
        expect(chunks[0].type).toBe('text-start');
        expect(chunks[chunks.length - 1].type).toBe('finish');
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
          'onEvent returned invalid output; expected an array of data chunks or void. Output discarded.',
        );
        expect(callbacks.onError).not.toHaveBeenCalled();
      },
    );

    it('should report synchronous observer errors through onError', async () => {
      const error = new Error('Observer failed');
      const callbacks: StreamCallbacks = {
        onEvent: () => {
          throw error;
        },
        onError: vi.fn(),
      };
      await expect(
        collectChunks(toUIMessageStream(createMockStream([mockStatusUpdateEvent]), { callbacks })),
      ).rejects.toBe(error);
      expect(callbacks.onError).toHaveBeenCalledWith(error);
    });

    it('should call onEvent for each StreamResponse', async () => {
      const callbacks: StreamCallbacks = { onEvent: vi.fn() };
      const stream = createMockStream([mockNonFinalStatusUpdate, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream, { callbacks });
      await collectChunks(uiStream);

      expect(callbacks.onEvent).toHaveBeenCalledTimes(2);
      expect(callbacks.onEvent).toHaveBeenCalledWith(mockNonFinalStatusUpdate);
      expect(callbacks.onEvent).toHaveBeenCalledWith(mockStatusUpdateEvent);
    });

    it('should call onFinish with TaskStatus when stream completes', async () => {
      const callbacks: StreamCallbacks = { onFinish: vi.fn() };
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream, { callbacks });
      await collectChunks(uiStream);

      expect(callbacks.onFinish).toHaveBeenCalledTimes(1);
      const finishedState = (callbacks.onFinish as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(finishedState).toBeDefined();
      expect(finishedState.state).toBe(TaskState.TASK_STATE_COMPLETED);
    });

    it('should call onError when stream encounters error', async () => {
      const callbacks: StreamCallbacks = { onError: vi.fn() };

      async function* errorStream(): AsyncGenerator<StreamResponse, void, undefined> {
        yield mockNonFinalStatusUpdate;
        throw new Error('Stream error');
      }

      const uiStream = toUIMessageStream(errorStream(), { callbacks });
      await expect(collectChunks(uiStream)).rejects.toThrow('Stream error');
      expect(callbacks.onError).toHaveBeenCalledOnce();
      expect(callbacks.onError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Stream error' }),
      );
    });

    it('should propagate callback errors to the stream', async () => {
      const callbacks: StreamCallbacks = {
        onStart: vi.fn(() => {
          throw new Error('Callback error');
        }),
        onError: vi.fn(),
      };
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream, { callbacks });
      await expect(collectChunks(uiStream)).rejects.toThrow('Callback error');
      expect(callbacks.onStart).toHaveBeenCalled();
      expect(callbacks.onError).toHaveBeenCalledOnce();
    });

    it('should call all callbacks in correct order', async () => {
      const callOrder: string[] = [];
      const callbacks: StreamCallbacks = {
        onStart: vi.fn(() => callOrder.push('start')),
        onEvent: vi.fn(() => {
          callOrder.push('event');
          return undefined;
        }),
        onFinish: vi.fn(() => callOrder.push('finish')),
      };
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream, { callbacks });
      await collectChunks(uiStream);

      expect(callOrder[0]).toBe('start');
      expect(callOrder[callOrder.length - 1]).toBe('finish');
      expect(callOrder).toContain('event');
    });
  });

  describe('metadata extraction', () => {
    it('should forward all Corti metadata without unrelated namespaces', async () => {
      const corti = {
        usage: { creditsConsumed: 0.015127999999999999, requests: 2 },
        details: { model: 'agent', tags: ['test'] },
      };
      const event: StreamResponse = {
        payload: {
          $case: 'statusUpdate',
          value: {
            taskId: 'task-123',
            contextId: 'ctx-123',
            status: {
              state: TaskState.TASK_STATE_COMPLETED,
              timestamp: new Date().toISOString(),
              message: undefined,
            },
            metadata: { corti, other: { ignored: true } },
          },
        },
      };
      const chunks = await collectChunks(toUIMessageStream(createMockStream([event])));

      expect(chunks).toContainEqual({
        type: 'message-metadata',
        messageMetadata: {
          contextId: 'ctx-123',
          taskId: 'task-123',
          state: 'completed',
          corti,
        },
      });
      expect(chunks.at(-1)).toEqual({ type: 'finish', finishReason: 'stop' });
    });

    it('should extract contextId, taskId, state, and Corti metadata from final status', async () => {
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const metadataChunk = chunks.find((c) => c.type === 'message-metadata');
      expect(metadataChunk).toBeDefined();
      expect(
        metadataChunk?.type === 'message-metadata' && metadataChunk.messageMetadata,
      ).toMatchObject({
        contextId: 'ctx-456',
        taskId: 'task-789',
        state: 'completed',
        corti: { usage: { creditsConsumed: 5 } },
      });
    });

    it('should handle missing metadata fields gracefully', async () => {
      const eventWithoutMetadata: StreamResponse = {
        payload: {
          $case: 'statusUpdate',
          value: {
            taskId: 'task-123',
            contextId: 'ctx-123',
            status: {
              state: TaskState.TASK_STATE_COMPLETED,
              timestamp: new Date().toISOString(),
              message: {
                messageId: 'msg-123',
                contextId: 'ctx-123',
                taskId: 'task-123',
                role: Role.ROLE_AGENT,
                parts: [
                  {
                    content: { $case: 'text', value: 'Done' },
                    metadata: undefined,
                    filename: '',
                    mediaType: 'text/plain',
                  },
                ],
                metadata: undefined,
                extensions: [],
                referenceTaskIds: [],
              },
            },
            metadata: undefined,
          },
        },
      };

      const stream = createMockStream([eventWithoutMetadata]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const metadataChunk = chunks.find((c) => c.type === 'message-metadata');
      expect(metadataChunk).toBeDefined();
      expect(
        metadataChunk?.type === 'message-metadata' && metadataChunk.messageMetadata.corti,
      ).toBeUndefined();
    });

    it('should emit message-metadata before finish event', async () => {
      const stream = createMockStream([mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const metadataIndex = chunks.findIndex((c) => c.type === 'message-metadata');
      const finishIndex = chunks.findIndex((c) => c.type === 'finish');
      expect(metadataIndex).toBeGreaterThan(-1);
      expect(finishIndex).toBeGreaterThan(-1);
      expect(metadataIndex).toBeLessThan(finishIndex);
    });
  });

  describe('error handling', () => {
    it('should handle stream errors', async () => {
      async function* errorStream(): AsyncGenerator<StreamResponse, void, undefined> {
        yield mockNonFinalStatusUpdate;
        throw new Error('Test error');
      }

      const uiStream = toUIMessageStream(errorStream());
      try {
        await collectChunks(uiStream);
      } catch {
        // Expected
      }
    });

    it('should handle invalid event payload gracefully', async () => {
      const invalidEvent = { payload: undefined } as StreamResponse;
      const stream = createMockStream([invalidEvent, mockStatusUpdateEvent]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const finishChunk = chunks.find((c) => c.type === 'finish');
      expect(finishChunk).toBeDefined();
    });
  });

  describe('complete stream scenarios', () => {
    it('should handle full task flow: submitted → working → completed', async () => {
      const stream = createMockStream([
        mockSubmittedStatusUpdate,
        mockNonFinalStatusUpdate,
        mockStatusUpdateEvent,
      ]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const statusUpdates = chunks.filter((c) => c.type === 'data-status-update');
      expect(statusUpdates.length).toBeGreaterThan(0);

      const metadataChunk = chunks.find((c) => c.type === 'message-metadata');
      const finishChunk = chunks.find((c) => c.type === 'finish');
      expect(metadataChunk).toBeDefined();
      expect(finishChunk).toBeDefined();
    });

    it('should handle stream with artifacts and status updates', async () => {
      const stream = createMockStream([
        mockNonFinalStatusUpdate,
        mockArtifactUpdateEvent,
        mockStatusUpdateEvent,
      ]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      expect(chunks.find((c) => c.type === 'data-status-update')).toBeDefined();
      expect(chunks.find((c) => c.type === 'data-json')).toBeDefined();
    });

    it('should handle stream with multiple artifacts and mixed content', async () => {
      const stream = createMockStream([
        mockNonFinalStatusUpdate,
        mockArtifactUpdateEvent,
        mockArtifactWithFile,
        mockStatusUpdateEvent,
      ]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      expect(chunks.find((c) => c.type === 'data-json')).toBeDefined();
      expect(chunks.find((c) => c.type === 'file')).toBeUndefined();
      expect(chunks.find((c) => c.type === 'finish')).toBeDefined();
    });

    it('should always emit finish event at the end', async () => {
      const stream = createMockStream([
        mockNonFinalStatusUpdate,
        mockArtifactUpdateEvent,
        mockStatusUpdateEvent,
      ]);
      const uiStream = toUIMessageStream(stream);
      const chunks = await collectChunks(uiStream);

      const lastChunk = chunks[chunks.length - 1];
      expect(lastChunk?.type).toBe('finish');
    });
  });
});
