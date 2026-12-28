export interface DaemonSocket {
  send(data: string): void | Promise<void>;
  close(code?: number, reason?: string): void | Promise<void>;
  onMessage(listener: (data: string) => void): void;
  onClose(listener: (reason?: string) => void): void;
  onError(listener: (error: Error) => void): void;
}

export interface DaemonSocketConnectOptions {
  headers?: Record<string, string>;
}

export type DaemonSocketFactory = (
  url: string,
  options?: DaemonSocketConnectOptions
) => Promise<DaemonSocket>;

/** Minimal structural shape of NSH's `WebSocketConnection` from `import websocket from "websocket"`. */
export interface NshWebSocketLike {
  write(data: string | Uint8Array): Promise<void>;
  read(): Promise<string | Uint8Array | null>;
  close(code?: number | null, reason?: string | null): Promise<void>;
}

export type NshWebSocketConnectFn = (
  url: string,
  options?: { headers?: Record<string, string> } | null
) => Promise<NshWebSocketLike>;

function decodeFrame(frame: string | Uint8Array): string {
  if (typeof frame === 'string') {
    return frame;
  }
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(frame);
  }
  let out = '';
  for (let i = 0; i < frame.length; i += 1) {
    out += String.fromCharCode(frame[i]!);
  }
  return out;
}

/**
 * Adapts NSH's `websocket.connect` pull-based connection into the push-based `DaemonSocket`
 * interface used by `DaemonRpcClient`.
 */
export function createNshSocketFactory(connectFn: NshWebSocketConnectFn): DaemonSocketFactory {
  return async (url, options) => {
    const conn = await connectFn(
      url,
      options?.headers ? { headers: options.headers } : undefined
    );
    let messageHandler: ((data: string) => void) | null = null;
    let closeHandler: ((reason?: string) => void) | null = null;
    let errorHandler: ((error: Error) => void) | null = null;
    let closed = false;

    const startReadLoop = async () => {
      try {
        while (!closed) {
          const frame = await conn.read();
          if (frame === null) {
            break;
          }
          messageHandler?.(decodeFrame(frame));
        }
      } catch (err) {
        if (!closed) {
          const error = err instanceof Error ? err : new Error(String(err));
          errorHandler?.(error);
        }
      } finally {
        if (!closed) {
          closed = true;
          closeHandler?.();
        }
      }
    };

    // Defer read loop start to next microtask so callers can register handlers first.
    Promise.resolve().then(() => {
      void startReadLoop();
    });

    return {
      send: (data: string) => conn.write(data),
      close: async (code = 1000, reason = 'client close') => {
        if (closed) {
          return;
        }
        closed = true;
        try {
          await conn.close(code, reason);
        } finally {
          closeHandler?.(reason);
        }
      },
      onMessage: (listener) => {
        messageHandler = listener;
      },
      onClose: (listener) => {
        closeHandler = listener;
      },
      onError: (listener) => {
        errorHandler = listener;
      },
    };
  };
}
