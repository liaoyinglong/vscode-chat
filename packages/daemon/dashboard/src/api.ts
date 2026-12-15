import { hc } from 'hono/client';
import type { DaemonAppType } from '../../dist/httpApp';

export const api = hc<DaemonAppType>('/');
