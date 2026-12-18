import { Context, Effect, Layer } from 'effect';
import type { PairingTokenRecord, PairingTokenSummary } from '@vscode-chat/shared/daemonProtocol';
import { DaemonAuthError } from './errors.js';
import type { LanInfoPayload } from './httpApp.js';

export interface PairingServiceApi {
  readonly getLanInfo: Effect.Effect<LanInfoPayload>;
  readonly setLanEnabled: (
    enabled: boolean,
    isLoopback: boolean
  ) => Effect.Effect<LanInfoPayload, DaemonAuthError>;
  readonly listTokens: (
    isLoopback: boolean
  ) => Effect.Effect<PairingTokenSummary[], DaemonAuthError>;
  readonly createToken: (
    label: string | undefined,
    isLoopback: boolean
  ) => Effect.Effect<PairingTokenRecord, DaemonAuthError>;
  readonly revokeToken: (
    id: string,
    isLoopback: boolean
  ) => Effect.Effect<boolean, DaemonAuthError>;
}

export class PairingService extends Context.Service<PairingService, PairingServiceApi>()(
  'duneagent/PairingService'
) {}

function requireLoopback(isLoopback: boolean): Effect.Effect<void, DaemonAuthError> {
  return isLoopback
    ? Effect.void
    : Effect.fail(
        new DaemonAuthError({
          message: 'Pairing administration is only accessible from localhost',
          statusCode: 403,
        })
      );
}

/**
 * Encapsulates pairing token & LAN toggle administration and enforces the
 * connection-level `isLoopback` invariant required by both HTTP and WS RPC.
 */
export function makePairingServiceLayer(deps: {
  readonly getLanInfo: () => LanInfoPayload;
  readonly setLanEnabled: (enabled: boolean) => void;
  readonly listTokens: () => PairingTokenSummary[];
  readonly createToken: (label?: string) => PairingTokenRecord;
  readonly revokeToken: (id: string) => boolean;
}): Layer.Layer<PairingService> {
  return Layer.succeed(PairingService, {
    getLanInfo: Effect.sync(() => deps.getLanInfo()),
    setLanEnabled: (enabled, isLoopback) =>
      requireLoopback(isLoopback).pipe(
        Effect.tap(() => Effect.sync(() => deps.setLanEnabled(enabled))),
        Effect.map(() => deps.getLanInfo())
      ),
    listTokens: (isLoopback) =>
      requireLoopback(isLoopback).pipe(Effect.map(() => deps.listTokens())),
    createToken: (label, isLoopback) =>
      requireLoopback(isLoopback).pipe(Effect.map(() => deps.createToken(label))),
    revokeToken: (id, isLoopback) =>
      requireLoopback(isLoopback).pipe(Effect.map(() => deps.revokeToken(id))),
  });
}
