import { Context, Effect, Layer, PubSub, Ref, Stream } from 'effect';
import type { AgentId } from '@vscode-chat/shared/protocol';

/**
 * Connection-level authentication context captured during the WebSocket HTTP
 * upgrade handshake. Used by RPC handlers (e.g. `pairing/*`) to enforce
 * loopback-only restrictions even after pairing.
 */
export interface WsAuthContext {
  readonly isLoopback: boolean;
  readonly token: string | null;
}

export interface WsSubscriptionEntry {
  readonly clientId: string;
  readonly panelId: string;
  readonly workspaceKey: string;
  readonly cwd?: string;
  readonly agentId: AgentId;
  readonly sessionId: string | null;
  readonly unreadCount?: number;
}

export interface WsGatewayStats {
  readonly activeClients: number;
  readonly activeSubscriptions: number;
}

export interface WsGatewayServiceApi<TEvent = unknown> {
  readonly registerClient: (clientId: string, auth: WsAuthContext) => Effect.Effect<void>;
  readonly unregisterClient: (clientId: string) => Effect.Effect<void>;
  readonly getClientAuth: (clientId: string) => Effect.Effect<WsAuthContext | undefined>;
  readonly getAllClientIds: Effect.Effect<ReadonlyArray<string>>;
  readonly getClientIdsForWorkspace: (workspaceKey: string) => Effect.Effect<ReadonlyArray<string>>;
  readonly setSubscription: (entry: WsSubscriptionEntry) => Effect.Effect<void>;
  readonly removeSubscription: (
    clientId: string,
    panelId: string
  ) => Effect.Effect<WsSubscriptionEntry | null>;
  readonly getAllSubscriptions: Effect.Effect<ReadonlyArray<WsSubscriptionEntry>>;
  readonly getWorkspaceSubscriptions: (
    workspaceKey: string
  ) => Effect.Effect<ReadonlyArray<WsSubscriptionEntry>>;
  readonly getActiveSubscriberCount: (
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string
  ) => Effect.Effect<number>;
  readonly getStats: Effect.Effect<WsGatewayStats>;
  readonly publish: (event: TEvent) => Effect.Effect<boolean>;
  readonly events: Stream.Stream<TEvent>;
}

export class WsGatewayService extends Context.Service<WsGatewayService, WsGatewayServiceApi>()(
  'duneagent/WsGatewayService'
) {}

export const makeWsGatewayService = <TEvent = unknown>(): Effect.Effect<
  WsGatewayServiceApi<TEvent>
> =>
  Effect.gen(function* () {
    const clientsRef = yield* Ref.make(new Map<string, WsAuthContext>());
    const subsRef = yield* Ref.make(new Map<string, Map<string, WsSubscriptionEntry>>());
    const pubsub = yield* PubSub.unbounded<TEvent>();

    const registerClient = (clientId: string, auth: WsAuthContext) =>
      Ref.update(clientsRef, (map) => {
        const next = new Map(map);
        next.set(clientId, auth);
        return next;
      });

    const unregisterClient = (clientId: string) =>
      Effect.all([
        Ref.update(clientsRef, (map) => {
          const next = new Map(map);
          next.delete(clientId);
          return next;
        }),
        Ref.update(subsRef, (map) => {
          const next = new Map(map);
          next.delete(clientId);
          return next;
        }),
      ]).pipe(Effect.asVoid);

    const getClientAuth = (clientId: string) =>
      Ref.get(clientsRef).pipe(Effect.map((map) => map.get(clientId)));

    const getAllClientIds = Ref.get(clientsRef).pipe(Effect.map((map) => Array.from(map.keys())));

    const getClientIdsForWorkspace = (workspaceKey: string) =>
      Ref.get(subsRef).pipe(
        Effect.map((map) => {
          const matched: string[] = [];
          for (const [clientId, panels] of map.entries()) {
            for (const sub of panels.values()) {
              if (sub.workspaceKey === workspaceKey) {
                matched.push(clientId);
                break;
              }
            }
          }
          return matched;
        })
      );

    const setSubscription = (entry: WsSubscriptionEntry) =>
      Ref.update(subsRef, (map) => {
        const next = new Map(map);
        const panels = new Map(next.get(entry.clientId) ?? []);
        panels.set(entry.panelId, entry);
        next.set(entry.clientId, panels);
        return next;
      });

    const removeSubscription = (clientId: string, panelId: string) =>
      Ref.modify(subsRef, (map): readonly [WsSubscriptionEntry | null, Map<string, Map<string, WsSubscriptionEntry>>] => {
        const current = map.get(clientId);
        if (!current) {
          return [null, map];
        }
        const removed = current.get(panelId) ?? null;
        if (!removed) {
          return [null, map];
        }
        const next = new Map(map);
        const panels = new Map(current);
        panels.delete(panelId);
        if (panels.size === 0) {
          next.delete(clientId);
        } else {
          next.set(clientId, panels);
        }
        return [removed, next];
      });

    const getAllSubscriptions = Ref.get(subsRef).pipe(
      Effect.map((map) => {
        const all: WsSubscriptionEntry[] = [];
        for (const panels of map.values()) {
          for (const sub of panels.values()) {
            all.push(sub);
          }
        }
        return all;
      })
    );

    const getWorkspaceSubscriptions = (workspaceKey: string) =>
      Ref.get(subsRef).pipe(
        Effect.map((map) => {
          const matched: WsSubscriptionEntry[] = [];
          for (const panels of map.values()) {
            for (const sub of panels.values()) {
              if (sub.workspaceKey === workspaceKey) {
                matched.push(sub);
              }
            }
          }
          return matched;
        })
      );

    const getActiveSubscriberCount = (
      workspaceKey: string,
      agentId: AgentId,
      sessionId: string
    ) =>
      Ref.get(subsRef).pipe(
        Effect.map((map) => {
          let count = 0;
          for (const panels of map.values()) {
            for (const sub of panels.values()) {
              if (
                sub.workspaceKey === workspaceKey &&
                sub.agentId === agentId &&
                sub.sessionId === sessionId
              ) {
                count += 1;
              }
            }
          }
          return count;
        })
      );

    const getStats = Effect.all([Ref.get(clientsRef), Ref.get(subsRef)]).pipe(
      Effect.map(([clients, subs]) => {
        let activeSubscriptions = 0;
        for (const panels of subs.values()) {
          activeSubscriptions += panels.size;
        }
        return {
          activeClients: clients.size,
          activeSubscriptions,
        };
      })
    );

    return {
      registerClient,
      unregisterClient,
      getClientAuth,
      getAllClientIds,
      getClientIdsForWorkspace,
      setSubscription,
      removeSubscription,
      getAllSubscriptions,
      getWorkspaceSubscriptions,
      getActiveSubscriberCount,
      getStats,
      publish: (event: TEvent) => PubSub.publish(pubsub, event),
      events: Stream.fromPubSub(pubsub),
    };
  });

/**
 * Effect-native WebSocket client/subscription registry backed by `Ref` and
 * event broadcast backed by `PubSub`.
 */
export function makeWsGatewayLayer<TEvent = unknown>(): Layer.Layer<WsGatewayService> {
  return Layer.effect(
    WsGatewayService,
    makeWsGatewayService<TEvent>().pipe(
      Effect.map((svc) => svc as WsGatewayServiceApi<unknown>)
    )
  );
}
