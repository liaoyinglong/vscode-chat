import type { AgentId } from '@vscode-chat/shared/protocol';

export const DEFAULT_AGENT_MESSAGE_MAX_HOPS = 6;

export class SendSessionError extends Error {
  public readonly statusCode: 400 | 404 | 409 | 429;

  constructor(message: string, statusCode: 400 | 404 | 409 | 429) {
    super(message);
    this.name = 'SendSessionError';
    this.statusCode = statusCode;
  }
}

export interface SendSessionOptions {
  message: string;
  fromSessionId?: string;
  fromTitle?: string;
  hop?: number;
  maxHops?: number;
  wait?: boolean;
}

export interface SendSessionResult {
  ok: true;
  status: 'sent' | 'completed';
  sessionId: string;
  agentId: AgentId;
  workspaceKey: string;
  cwd: string;
  title: string;
  hop: number;
  maxHops: number;
  reply?: string;
}

export interface AgentMessageEnvelopeOptions {
  targetSessionId: string;
  message: string;
  fromSessionId?: string;
  fromTitle?: string;
  hop: number;
  maxHops: number;
}

export function formatAgentMessageEnvelope(options: AgentMessageEnvelopeOptions): string {
  const fromId = options.fromSessionId?.trim();
  const fromTitle = options.fromTitle?.trim();
  const fromLabel = fromId
    ? fromTitle && fromTitle !== 'New Thread'
      ? `${fromId} (${fromTitle})`
      : fromId
    : 'external';

  const lines = [
    '[Agent Message]',
    `From session: ${fromLabel} [hop ${options.hop}/${options.maxHops}]`,
    `Target session: ${options.targetSessionId}`,
    '',
    options.message.trim(),
  ];

  if (fromId) {
    lines.push('', '[Reply Instructions]');
    if (options.hop < options.maxHops) {
      lines.push(
        `If you need to reply to the sender, run:`,
        `duneagent session send ${fromId} "<your reply>" --from ${options.targetSessionId} --hop ${options.hop + 1}`
      );
    } else {
      lines.push(
        `Max hop limit (${options.maxHops}) reached; do not send further automated replies.`
      );
    }
  }

  return lines.join('\n');
}
