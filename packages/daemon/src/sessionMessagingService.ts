import { Context, Effect, Layer } from 'effect';
import { DaemonSessionMessagingError } from './errors.js';
import {
  DEFAULT_AGENT_MESSAGE_MAX_HOPS,
  formatAgentMessageEnvelope,
  type AgentMessageEnvelopeOptions,
  type SendSessionOptions,
  type SendSessionResult,
} from './sessionMessaging.js';

export interface SessionMessagingServiceApi {
  readonly defaultMaxHops: number;
  readonly formatEnvelope: (options: AgentMessageEnvelopeOptions) => string;
  readonly runSend: (
    sessionId: string,
    options: SendSessionOptions,
    dispatch: (sessionId: string, options: SendSessionOptions) => Promise<SendSessionResult>
  ) => Effect.Effect<SendSessionResult, DaemonSessionMessagingError>;
}

export class SessionMessagingService extends Context.Service<
  SessionMessagingService,
  SessionMessagingServiceApi
>()('duneagent/SessionMessagingService') {}

export const SessionMessagingLive: Layer.Layer<SessionMessagingService> = Layer.succeed(
  SessionMessagingService,
  {
    defaultMaxHops: DEFAULT_AGENT_MESSAGE_MAX_HOPS,
    formatEnvelope: formatAgentMessageEnvelope,
    runSend: (sessionId, options, dispatch) =>
      Effect.tryPromise({
        try: () => dispatch(sessionId, options),
        catch: (err) => {
          if (err instanceof DaemonSessionMessagingError) {
            return err;
          }
          return new DaemonSessionMessagingError({
            message: err instanceof Error ? err.message : String(err),
            statusCode: 400,
            sessionId,
            cause: err,
          });
        },
      }),
  }
);
