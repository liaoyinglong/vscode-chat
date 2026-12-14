#!/usr/bin/env node
import { getDaemonHomeDir } from './config.js';
import {
  appendDaemonLog,
  ensureDaemonRunning,
  getDaemonLogPath,
  getRunningDaemon,
  removeDaemonState,
  requestDaemonShutdown,
  writeDaemonState,
} from './lifecycle.js';
import { DAEMON_VERSION, DEFAULT_DAEMON_PORT, DaemonServer } from './server.js';

interface ParsedArgs {
  command: string;
  foreground: boolean;
  ifRunning: boolean;
  json: boolean;
  host: string;
  port: number;
  homeDir?: string;
}

function parseArgs(argv: string[]): ParsedArgs {
  const args = argv.slice(2);
  let cursor = 0;
  let command = args[cursor] ?? 'help';
  if (command === 'daemon') {
    cursor += 1;
    command = args[cursor] ?? 'status';
  }
  let foreground = false;
  let ifRunning = false;
  let json = false;
  let host = '127.0.0.1';
  let port = DEFAULT_DAEMON_PORT;
  let homeDir: string | undefined;

  for (let i = cursor + 1; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--foreground' || token === '-f') {
      foreground = true;
    } else if (token === '--if-running') {
      ifRunning = true;
    } else if (token === '--json') {
      json = true;
    } else if (token === '--host' && args[i + 1]) {
      host = args[++i];
    } else if (token === '--port' && args[i + 1]) {
      port = Number.parseInt(args[++i], 10) || 0;
    } else if (token === '--home' && args[i + 1]) {
      homeDir = args[++i];
    }
  }

  return { command, foreground, ifRunning, json, host, port, homeDir };
}

function printUsage(): void {
  console.log(
    [
      'Usage: duneagent daemon <command> [options]',
      '',
      'Commands:',
      '  daemon start    Start the resident daemon (or report if already running)',
      '  daemon stop     Stop the running daemon',
      '  daemon restart  Restart the daemon (use --if-running to skip if stopped)',
      '  daemon status   Show daemon status',
      '  version         Show duneagent version',
      '',
      'Options:',
      '  --foreground, -f   Run in foreground instead of detaching',
      '  --if-running       With restart, do nothing if daemon is not running',
      '  --host <host>      Bind host (default: 127.0.0.1)',
      '  --port <port>      Bind port (default: 53827, falls back if in use)',
      '  --home <dir>       Override config/state directory (~/.config/duneagent)',
      '  --json             Output status as JSON',
      '  --version, -v      Show duneagent version',
    ].join('\n')
  );
}

async function runForeground(parsed: ParsedArgs): Promise<void> {
  process.title = 'duneagent';
  const homeDir = getDaemonHomeDir(parsed.homeDir);
  const existing = await getRunningDaemon(homeDir);
  if (existing) {
    console.log(
      `Daemon already running (pid=${existing.state.pid}, url=http://${existing.state.host}:${existing.state.port})`
    );
    return;
  }

  const log = (msg: string) => {
    const line = `[${new Date().toISOString()}] ${msg}`;
    appendDaemonLog(homeDir, line);
    if (process.stderr.isTTY) {
      console.error(line);
    }
  };

  let shuttingDown = false;
  const server = new DaemonServer({
    host: parsed.host,
    port: parsed.port,
    homeDir,
    log,
    onShutdownRequested: () => {
      void shutdown('http');
    },
  });

  const info = await server.start();
  writeDaemonState(
    {
      pid: process.pid,
      host: info.host,
      port: info.port,
      token: info.token,
      startedAt: Date.now(),
      version: DAEMON_VERSION,
    },
    homeDir
  );

  const shutdown = async (reason: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    log(`Shutting down daemon (${reason})...`);
    removeDaemonState(homeDir, process.pid);
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('exit', () => {
    removeDaemonState(homeDir, process.pid);
  });
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv);
  const homeDir = getDaemonHomeDir(parsed.homeDir);

  switch (parsed.command) {
    case 'start': {
      if (parsed.foreground) {
        await runForeground(parsed);
        return;
      }
      const existing = await getRunningDaemon(homeDir);
      if (existing) {
        if (parsed.json) {
          console.log(JSON.stringify({ alreadyRunning: true, ...existing.state, health: existing.health }));
        } else {
          console.log(
            `Daemon already running (pid=${existing.state.pid}, url=http://${existing.state.host}:${existing.state.port})`
          );
        }
        return;
      }
      const started = await ensureDaemonRunning({
        homeDir,
        host: parsed.host,
        port: parsed.port,
      });
      if (parsed.json) {
        console.log(JSON.stringify({ alreadyRunning: false, ...started }));
      } else {
        console.log(
          `Daemon started (pid=${started.pid}, url=http://${started.host}:${started.port}, log=${getDaemonLogPath(homeDir)})`
        );
      }
      return;
    }

    case 'stop': {
      const running = await getRunningDaemon(homeDir);
      if (!running) {
        console.log('Daemon is not running.');
        return;
      }
      const stopped = await requestDaemonShutdown(running.state, homeDir);
      if (stopped) {
        console.log(`Daemon stopped (pid=${running.state.pid}).`);
      } else {
        console.error(`Failed to stop daemon (pid=${running.state.pid}).`);
        process.exitCode = 1;
      }
      return;
    }

    case 'restart': {
      const running = await getRunningDaemon(homeDir);
      if (!running && parsed.ifRunning) {
        if (parsed.json) {
          console.log(JSON.stringify({ restarted: false, reason: 'not_running' }));
        } else {
          console.log('Daemon is not running; skipping restart.');
        }
        return;
      }
      if (running) {
        const stopped = await requestDaemonShutdown(running.state, homeDir);
        if (!stopped) {
          console.error(`Failed to stop daemon (pid=${running.state.pid}).`);
          process.exitCode = 1;
          return;
        }
      }
      const started = await ensureDaemonRunning({
        homeDir,
        host: parsed.host,
        port: parsed.port,
      });
      if (parsed.json) {
        console.log(JSON.stringify({ restarted: true, previousPid: running?.state.pid ?? null, ...started }));
      } else {
        console.log(
          running
            ? `Daemon restarted (${running.state.pid} -> ${started.pid}, url=http://${started.host}:${started.port})`
            : `Daemon started (pid=${started.pid}, url=http://${started.host}:${started.port}, log=${getDaemonLogPath(homeDir)})`
        );
      }
      return;
    }

    case 'status': {
      const running = await getRunningDaemon(homeDir);
      if (!running) {
        if (parsed.json) {
          console.log(JSON.stringify({ running: false }));
        } else {
          console.log('Daemon is stopped.');
        }
        process.exitCode = 1;
        return;
      }
      if (parsed.json) {
        console.log(JSON.stringify({ running: true, ...running.state, health: running.health }));
      } else {
        console.log(
          `Daemon is running (pid=${running.state.pid}, url=http://${running.state.host}:${running.state.port}, clients=${running.health.activeClients}, subs=${running.health.activeSubscriptions})`
        );
      }
      return;
    }

    case '--version':
    case '-v':
    case 'version':
      console.log(parsed.json ? JSON.stringify({ version: DAEMON_VERSION }) : DAEMON_VERSION);
      return;

    case '--help':
    case '-h':
    case 'help':
      printUsage();
      return;

    default:
      console.error(`Unknown command: ${parsed.command}`);
      printUsage();
      process.exitCode = 1;
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
