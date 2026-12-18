import type {
  DaemonRpcMethod,
  DaemonRpcRequestMap,
  DaemonRpcResponseMap,
} from '@vscode-chat/shared/daemonProtocol';
import { wsClient } from './wsClient';

/**
 * Typed WebSocket RPC helper replacing `hono/client` (`hc<DaemonAppType>`).
 * Auth/probe routes (`/api/auth/*`, `/health`) continue to use lightweight `fetch`.
 */
export function rpcCall<M extends DaemonRpcMethod>(
  method: M,
  params: DaemonRpcRequestMap[M],
  timeoutMs?: number
): Promise<DaemonRpcResponseMap[M]> {
  return wsClient.request<DaemonRpcResponseMap[M]>(
    method,
    params as unknown as Record<string, unknown>,
    timeoutMs
  );
}
