#!/usr/bin/env node
import * as fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as NodeServices from '@effect/platform-node/NodeServices';
import { Context, Effect, Layer, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import { getDaemonHomeDir } from './config.js';
import type { ReadSessionResult } from './httpApp.js';
import {
  ensureDaemonRunning,
  getDaemonLogPath,
  getRunningDaemon,
  requestDaemonShutdown,
  toClientHost,
} from './lifecycle.js';
import { runDaemonForegroundEffect } from './mainRuntime.js';
import { DAEMON_VERSION, DEFAULT_DAEMON_PORT } from './server.js';
import type { SendSessionResult } from './sessionMessaging.js';

export interface DaemonStartInput {
  readonly foreground: boolean;
  readonly host: string;
  readonly port: number;
  readonly homeDir?: string;
  readonly json: boolean;
}

export interface DaemonStopInput {
  readonly homeDir?: string;
}

export interface DaemonRestartInput {
  readonly ifRunning: boolean;
  readonly host: string;
  readonly port: number;
  readonly homeDir?: string;
  readonly json: boolean;
}

export interface DaemonStatusInput {
  readonly homeDir?: string;
  readonly json: boolean;
}

export interface SessionReadInput {
  readonly sessionId: string;
  readonly full: boolean;
  readonly raw: boolean;
  readonly json: boolean;
  readonly host: string;
  readonly port: number;
  readonly homeDir?: string;
}

export interface SessionSendInput {
  readonly sessionId: string;
  readonly message: string;
  readonly fromSessionId?: string;
  readonly fromTitle?: string;
  readonly hop?: number;
  readonly maxHops?: number;
  readonly wait: boolean;
  readonly json: boolean;
  readonly host: string;
  readonly port: number;
  readonly homeDir?: string;
}

export interface DuneCliHandlersShape {
  readonly daemonStart: (input: DaemonStartInput) => Effect.Effect<void, unknown>;
  readonly daemonStop: (input: DaemonStopInput) => Effect.Effect<void, unknown>;
  readonly daemonRestart: (input: DaemonRestartInput) => Effect.Effect<void, unknown>;
  readonly daemonStatus: (input: DaemonStatusInput) => Effect.Effect<void, unknown>;
  readonly sessionRead: (input: SessionReadInput) => Effect.Effect<void, unknown>;
  readonly sessionSend: (input: SessionSendInput) => Effect.Effect<void, unknown>;
  readonly version: (input: { readonly json: boolean }) => Effect.Effect<void, unknown>;
}

export class DuneCliHandlers extends Context.Service<DuneCliHandlers, DuneCliHandlersShape>()(
  'dune/cli/DuneCliHandlers'
) {}

const hostFlag = Flag.String('host').pipe(
  Flag.withDefault('0.0.0.0'),
  Flag.withDescription('Bind host')
);
const portFlag = Flag.Int('port').pipe(
  Flag.withDefault(DEFAULT_DAEMON_PORT),
  Flag.withDescription('Bind port (falls back if in use)')
);
const homeFlag = Flag.String('home').pipe(
  Flag.optional,
  Flag.withDescription('Override config/state directory (~/.config/duneagent)')
);
const jsonFlag = Flag.Boolean('json').pipe(
  Flag.withDefault(false),
  Flag.withDescription('Output as JSON')
);

const daemonStartCommand = Command.make(
  'start',
  {
    foreground: Flag.Boolean('foreground').pipe(
      Flag.withAlias('f'),
      Flag.withDefault(false),
      Flag.withDescription('Run in foreground instead of detaching')
    ),
    host: hostFlag,
    port: portFlag,
    home: homeFlag,
    json: jsonFlag,
  },
  (args) =>
    Effect.flatMap(DuneCliHandlers, (handlers) =>
      handlers.daemonStart({
        foreground: args.foreground,
        host: args.host,
        port: args.port,
        homeDir: Option.getOrUndefined(args.home),
        json: args.json,
      })
    )
).pipe(Command.withDescription('Start the resident daemon (or report if already running)'));

const daemonStopCommand = Command.make(
  'stop',
  {
    home: homeFlag,
  },
  (args) =>
    Effect.flatMap(DuneCliHandlers, (handlers) =>
      handlers.daemonStop({
        homeDir: Option.getOrUndefined(args.home),
      })
    )
).pipe(Command.withDescription('Stop the running daemon'));

const daemonRestartCommand = Command.make(
  'restart',
  {
    ifRunning: Flag.Boolean('if-running').pipe(
      Flag.withDefault(false),
      Flag.withDescription('Do nothing if daemon is not running')
    ),
    host: hostFlag,
    port: portFlag,
    home: homeFlag,
    json: jsonFlag,
  },
  (args) =>
    Effect.flatMap(DuneCliHandlers, (handlers) =>
      handlers.daemonRestart({
        ifRunning: args.ifRunning,
        host: args.host,
        port: args.port,
        homeDir: Option.getOrUndefined(args.home),
        json: args.json,
      })
    )
).pipe(Command.withDescription('Restart the daemon (use --if-running to skip if stopped)'));

const daemonStatusCommand = Command.make(
  'status',
  {
    home: homeFlag,
    json: jsonFlag,
  },
  (args) =>
    Effect.flatMap(DuneCliHandlers, (handlers) =>
      handlers.daemonStatus({
        homeDir: Option.getOrUndefined(args.home),
        json: args.json,
      })
    )
).pipe(Command.withDescription('Show daemon status'));

const daemonCommand = Command.make('daemon').pipe(
  Command.withDescription('Manage the duneagent background daemon'),
  Command.withSubcommands([
    daemonStartCommand,
    daemonStopCommand,
    daemonRestartCommand,
    daemonStatusCommand,
  ])
);

const sessionReadCommand = Command.make(
  'read',
  {
    sessionId: Argument.String('session-id').pipe(
      Argument.withDescription('Session ID to read')
    ),
    full: Flag.Boolean('full').pipe(
      Flag.withDefault(false),
      Flag.withDescription('Return full cleaned history without truncation')
    ),
    raw: Flag.Boolean('raw').pipe(
      Flag.withDefault(false),
      Flag.withDescription('Return raw turns JSON')
    ),
    json: jsonFlag,
    host: hostFlag,
    port: portFlag,
    home: homeFlag,
  },
  (args) =>
    Effect.flatMap(DuneCliHandlers, (handlers) =>
      handlers.sessionRead({
        sessionId: args.sessionId,
        full: args.full,
        raw: args.raw,
        json: args.json,
        host: args.host,
        port: args.port,
        homeDir: Option.getOrUndefined(args.home),
      })
    )
).pipe(Command.withDescription('Read cleaned session history (auto-starts daemon if stopped)'));

const sessionSendCommand = Command.make(
  'send',
  {
    sessionId: Argument.String('session-id').pipe(
      Argument.withDescription('Target session ID')
    ),
    message: Argument.String('message').pipe(Argument.withDescription('Message to send')),
    from: Flag.String('from').pipe(
      Flag.optional,
      Flag.withDescription('Sender session ID for reply instructions')
    ),
    fromTitle: Flag.String('from-title').pipe(
      Flag.optional,
      Flag.withDescription('Optional sender session title')
    ),
    hop: Flag.Int('hop').pipe(
      Flag.optional,
      Flag.withDescription('Current hop count (default: 1)')
    ),
    maxHops: Flag.Int('max-hops').pipe(
      Flag.optional,
      Flag.withDescription('Maximum allowed hops (default: 6)')
    ),
    wait: Flag.Boolean('wait').pipe(
      Flag.withDefault(false),
      Flag.withDescription('Wait for target turn completion and print reply')
    ),
    json: jsonFlag,
    host: hostFlag,
    port: portFlag,
    home: homeFlag,
  },
  (args) =>
    Effect.flatMap(DuneCliHandlers, (handlers) =>
      handlers.sessionSend({
        sessionId: args.sessionId,
        message: args.message,
        fromSessionId: Option.getOrUndefined(args.from),
        fromTitle: Option.getOrUndefined(args.fromTitle),
        hop: Option.getOrUndefined(args.hop),
        maxHops: Option.getOrUndefined(args.maxHops),
        wait: args.wait,
        json: args.json,
        host: args.host,
        port: args.port,
        homeDir: Option.getOrUndefined(args.home),
      })
    )
).pipe(Command.withDescription('Send a message to another session (auto-starts daemon if stopped)'));

const sessionCommand = Command.make('session').pipe(
  Command.withDescription('Read or send messages to agent sessions'),
  Command.withSubcommands([sessionReadCommand, sessionSendCommand])
);

const versionCommand = Command.make(
  'version',
  {
    json: jsonFlag,
  },
  (args) => Effect.flatMap(DuneCliHandlers, (handlers) => handlers.version({ json: args.json }))
).pipe(Command.withDescription('Show duneagent version'));

export const duneagentCommand = Command.make('duneagent').pipe(
  Command.withDescription('Manage the duneagent daemon and interact with agent sessions'),
  Command.withSubcommands([daemonCommand, sessionCommand, versionCommand])
);

async function runForeground(input: DaemonStartInput): Promise<void> {
  process.title = 'duneagent';
  const homeDir = getDaemonHomeDir(input.homeDir);
  const existing = await getRunningDaemon(homeDir);
  if (existing) {
    console.log(
      `Daemon already running (pid=${existing.state.pid}, url=http://${existing.state.host}:${existing.state.port})`
    );
    return;
  }

  await runDaemonForegroundEffect({
    host: input.host,
    port: input.port,
    homeDir,
  });
}

const ensureDaemonEffect = (input: {
  readonly homeDir?: string;
  readonly host: string;
  readonly port: number;
}) =>
  Effect.tryPromise(() =>
    ensureDaemonRunning({
      homeDir: getDaemonHomeDir(input.homeDir),
      host: input.host,
      port: input.port,
    })
  );

const fetchDaemonEndpoint = (
  state: { readonly host: string; readonly port: number; readonly token?: string },
  pathname: string,
  options: { readonly searchParams?: Record<string, string>; readonly init?: RequestInit } = {}
) =>
  Effect.tryPromise(() => {
    const url = new URL(`http://${toClientHost(state.host)}:${state.port}${pathname}`);
    if (options.searchParams) {
      for (const [key, value] of Object.entries(options.searchParams)) {
        url.searchParams.set(key, value);
      }
    }
    const headers = new Headers(options.init?.headers);
    if (state.token) {
      headers.set('Authorization', `Bearer ${state.token}`);
    }
    return fetch(url, { ...options.init, headers });
  });

const DuneCliHandlersLive = Layer.succeed(DuneCliHandlers, {
  daemonStart: (input) =>
    Effect.gen(function* () {
      const homeDir = getDaemonHomeDir(input.homeDir);
      if (input.foreground) {
        yield* Effect.tryPromise(() => runForeground(input));
        return;
      }
      const existing = yield* Effect.tryPromise(() => getRunningDaemon(homeDir));
      if (existing) {
        if (input.json) {
          console.log(
            JSON.stringify({ alreadyRunning: true, ...existing.state, health: existing.health })
          );
        } else {
          console.log(
            `Daemon already running (pid=${existing.state.pid}, url=http://${existing.state.host}:${existing.state.port})`
          );
        }
        return;
      }
      const started = yield* ensureDaemonEffect(input);
      if (input.json) {
        console.log(JSON.stringify({ alreadyRunning: false, ...started }));
      } else {
        console.log(
          `Daemon started (pid=${started.pid}, url=http://${started.host}:${started.port}, log=${getDaemonLogPath(homeDir)})`
        );
      }
    }),

  daemonStop: (input) =>
    Effect.gen(function* () {
      const homeDir = getDaemonHomeDir(input.homeDir);
      const running = yield* Effect.tryPromise(() => getRunningDaemon(homeDir));
      if (!running) {
        console.log('Daemon is not running.');
        return;
      }
      const stopped = yield* Effect.tryPromise(() => requestDaemonShutdown(running.state, homeDir));
      if (stopped) {
        console.log(`Daemon stopped (pid=${running.state.pid}).`);
      } else {
        console.error(`Failed to stop daemon (pid=${running.state.pid}).`);
        process.exitCode = 1;
      }
    }),

  daemonRestart: (input) =>
    Effect.gen(function* () {
      const homeDir = getDaemonHomeDir(input.homeDir);
      const running = yield* Effect.tryPromise(() => getRunningDaemon(homeDir));
      if (!running && input.ifRunning) {
        if (input.json) {
          console.log(JSON.stringify({ restarted: false, reason: 'not_running' }));
        } else {
          console.log('Daemon is not running; skipping restart.');
        }
        return;
      }
      if (running) {
        const stopped = yield* Effect.tryPromise(() =>
          requestDaemonShutdown(running.state, homeDir)
        );
        if (!stopped) {
          console.error(`Failed to stop daemon (pid=${running.state.pid}).`);
          process.exitCode = 1;
          return;
        }
      }
      const started = yield* ensureDaemonEffect(input);
      if (input.json) {
        console.log(
          JSON.stringify({ restarted: true, previousPid: running?.state.pid ?? null, ...started })
        );
      } else {
        console.log(
          running
            ? `Daemon restarted (${running.state.pid} -> ${started.pid}, url=http://${started.host}:${started.port})`
            : `Daemon started (pid=${started.pid}, url=http://${started.host}:${started.port}, log=${getDaemonLogPath(homeDir)})`
        );
      }
    }),

  daemonStatus: (input) =>
    Effect.gen(function* () {
      const homeDir = getDaemonHomeDir(input.homeDir);
      const running = yield* Effect.tryPromise(() => getRunningDaemon(homeDir));
      if (!running) {
        if (input.json) {
          console.log(JSON.stringify({ running: false }));
        } else {
          console.log('Daemon is stopped.');
        }
        process.exitCode = 1;
        return;
      }
      if (input.json) {
        console.log(JSON.stringify({ running: true, ...running.state, health: running.health }));
      } else {
        console.log(
          `Daemon is running (pid=${running.state.pid}, url=http://${running.state.host}:${running.state.port}, clients=${running.health.activeClients}, subs=${running.health.activeSubscriptions})`
        );
      }
    }),

  sessionRead: (input) =>
    Effect.gen(function* () {
      const state = yield* ensureDaemonEffect(input);
      const searchParams: Record<string, string> = {};
      if (input.full) searchParams['full'] = '1';
      if (input.raw) searchParams['raw'] = '1';
      const res = yield* fetchDaemonEndpoint(
        state,
        `/api/sessions/${encodeURIComponent(input.sessionId)}`,
        { searchParams }
      );
      if (res.status === 404) {
        console.error(`Session not found: ${input.sessionId}`);
        process.exitCode = 1;
        return;
      }
      if (!res.ok) {
        const body = yield* Effect.tryPromise(() => res.text().catch(() => ''));
        console.error(`Failed to read session (${res.status}): ${body || res.statusText}`);
        process.exitCode = 1;
        return;
      }
      const payload = (yield* Effect.tryPromise(() => res.json())) as ReadSessionResult;
      if (input.json || input.raw) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        console.log(payload.formattedText ?? '');
      }
    }),

  sessionSend: (input) =>
    Effect.gen(function* () {
      const state = yield* ensureDaemonEffect(input);
      const res = yield* fetchDaemonEndpoint(
        state,
        `/api/sessions/${encodeURIComponent(input.sessionId)}/send`,
        {
          init: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: input.message,
              ...(input.fromSessionId ? { fromSessionId: input.fromSessionId } : {}),
              ...(input.fromTitle ? { fromTitle: input.fromTitle } : {}),
              ...(input.hop !== undefined ? { hop: input.hop } : {}),
              ...(input.maxHops !== undefined ? { maxHops: input.maxHops } : {}),
              ...(input.wait ? { wait: true } : {}),
            }),
          },
        }
      );
      if (!res.ok) {
        const body = (yield* Effect.tryPromise(() => res.json().catch(() => null))) as {
          error?: string;
        } | null;
        console.error(`Failed to send message (${res.status}): ${body?.error ?? res.statusText}`);
        process.exitCode = 1;
        return;
      }
      const payload = (yield* Effect.tryPromise(() => res.json())) as SendSessionResult;
      if (input.json) {
        console.log(JSON.stringify(payload, null, 2));
      } else if (input.wait) {
        console.log(payload.reply ?? '');
      } else {
        console.log(
          `Sent message to session ${payload.sessionId} (${payload.agentId}, hop ${payload.hop}/${payload.maxHops}).`
        );
      }
    }),

  version: (input) =>
    Effect.sync(() => {
      console.log(input.json ? JSON.stringify({ version: DAEMON_VERSION }) : DAEMON_VERSION);
    }),
});

function isCliEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isCliEntrypoint()) {
  const program = Command.run(duneagentCommand, { version: DAEMON_VERSION }).pipe(
    Effect.provide(Layer.mergeAll(DuneCliHandlersLive, NodeServices.layer))
  );
  NodeRuntime.runMain(program);
}
