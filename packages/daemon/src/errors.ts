import { Data } from 'effect';
import type { AgentId } from '@vscode-chat/shared/protocol';
import { SendSessionError } from './sessionMessaging.js';

export class DaemonConfigError extends Data.TaggedError('DaemonConfigError')<{
  readonly message: string;
  readonly path?: string;
  readonly cause?: unknown;
}> {}

export class DaemonStoreError extends Data.TaggedError('DaemonStoreError')<{
  readonly message: string;
  readonly operation?: string;
  readonly cause?: unknown;
}> {}

export class DaemonBackendError extends Data.TaggedError('DaemonBackendError')<{
  readonly message: string;
  readonly agentId?: AgentId;
  readonly operation?: string;
  readonly cause?: unknown;
}> {}

export class DaemonAuthError extends Data.TaggedError('DaemonAuthError')<{
  readonly message: string;
  readonly statusCode: 401 | 403;
}> {}

export class DaemonRpcError extends Data.TaggedError('DaemonRpcError')<{
  readonly message: string;
  readonly method?: string;
  readonly code?: string;
  readonly cause?: unknown;
}> {}

export class DaemonSessionMessagingError extends Data.TaggedError('DaemonSessionMessagingError')<{
  readonly message: string;
  readonly statusCode: 400 | 404 | 409 | 429;
  readonly sessionId?: string;
  readonly cause?: unknown;
}> {}

export type DaemonError =
  | DaemonConfigError
  | DaemonStoreError
  | DaemonBackendError
  | DaemonAuthError
  | DaemonRpcError
  | DaemonSessionMessagingError;

export function fromSendSessionError(
  err: SendSessionError,
  sessionId?: string
): DaemonSessionMessagingError {
  return new DaemonSessionMessagingError({
    message: err.message,
    statusCode: err.statusCode,
    sessionId,
    cause: err,
  });
}

export function toSendSessionError(err: DaemonSessionMessagingError): SendSessionError {
  return new SendSessionError(err.message, err.statusCode);
}
