import { hc } from 'hono/client';
import type { DaemonAppType } from '@vscode-chat/daemon/httpApp';

export const api = hc<DaemonAppType>('/');
