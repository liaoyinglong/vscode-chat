import * as stylex from '@stylexjs/stylex';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';
import type {
  AgentId,
  ChatSessionSummary,
  ChatToolCall,
  ChatTurn,
  KnownWorkspaceItem,
  PersistedTurnSkillRef,
  SessionConfigState,
  SlashCommandItem,
} from '../types';
import { rpcCall } from '../api';
import { wsClient, type WsEventEnvelope } from '../wsClient';
import {
  ActiveStepsBar,
  ChatHostProvider,
  ChatTimeline,
  CheckIcon,
  Composer,
  CopyIcon,
  copySessionReadPrompt,
  type ChatTurn as SharedChatTurn,
} from '../chat';
import { AGENT_IDS } from '@vscode-chat/shared/protocol';
import type {
  HistorySessionRef,
  HistorySessionSummary,
  SessionConfigState as SharedSessionConfigState,
} from '@vscode-chat/shared/protocol';

function toEpochMs(value?: number | string): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function fmtShortAgo(value?: number | string): string {
  const ts = toEpochMs(value);
  if (ts === null) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'now';
  const m = Math.floor(diffSec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  const w = Math.floor(d / 7);
  if (w < 5) return `${w}w`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getTimeBucket(value?: number | string): 'Today' | 'Yesterday' | 'Previous 7 days' | 'Earlier' {
  const ts = toEpochMs(value);
  if (ts === null) return 'Earlier';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  if (ts >= startOfToday) return 'Today';
  if (ts >= startOfToday - dayMs) return 'Yesterday';
  if (ts >= startOfToday - 7 * dayMs) return 'Previous 7 days';
  return 'Earlier';
}

function getParentPath(cwd: string): string {
  const parts = cwd.split('/').filter(Boolean);
  if (parts.length <= 1) return cwd;
  return parts.slice(Math.max(0, parts.length - 3), -1).join('/');
}

const pulseDotKeyframes = stylex.keyframes({
  '0%, 100%': { opacity: 1, transform: 'scale(1)' },
  '50%': { opacity: 0.4, transform: 'scale(0.85)' },
});

function getSessionListStatus(
  session: ChatSessionSummary,
  activeId: string | null,
  activeStreaming: boolean
): 'running' | 'error' | 'idle' {
  if (activeId && session.id === activeId && activeStreaming) {
    return 'running';
  }
  const turns = session.turns;
  if (!turns || turns.length === 0) return 'idle';
  const last = turns[turns.length - 1];
  if (last.role !== 'assistant') return 'idle';
  if (last.isStreaming) return 'running';
  if (last.error) return 'error';
  return 'idle';
}

function getFolderStatus(
  list: ChatSessionSummary[] | undefined,
  activeId: string | null,
  activeStreaming: boolean
): 'running' | 'error' | 'idle' {
  if (!list || list.length === 0) return 'idle';
  let hasError = false;
  for (const s of list) {
    const st = getSessionListStatus(s, activeId, activeStreaming);
    if (st === 'running') return 'running';
    if (st === 'error') hasError = true;
  }
  return hasError ? 'error' : 'idle';
}

const styles = stylex.create({
  root: {
    display: 'grid',
    gridTemplateColumns: '264px minmax(0, 1fr)',
    backgroundColor: 'var(--surface)',
    overflow: 'hidden',
    height: 'calc(100dvh - 49px)',
    minHeight: 460,
    '@media (max-width: 760px)': {
      gridTemplateColumns: '1fr',
      backgroundColor: 'transparent',
      height:
        'calc(var(--vv-height, 100dvh) - var(--mobile-topbar-offset, 49px) - var(--mobile-nav-offset, calc(65px + env(safe-area-inset-bottom, 0px))) - env(safe-area-inset-top, 0px))',
      minHeight: 0,
    },
  },
  sidebar: {
    borderRightWidth: 1,
    borderRightStyle: 'solid',
    borderRightColor: 'var(--line)',
    backgroundColor: 'var(--bg)',
    padding: '10px 8px 8px',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    minHeight: 0,
    position: 'relative',
    zIndex: 10,
    '@media (max-width: 760px)': {
      borderRightWidth: 0,
      backgroundColor: 'var(--bg)',
      padding: '12px 12px 8px',
    },
  },
  topBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  searchWrapFlex: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  folderList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    paddingRight: 2,
  },
  folderGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
    marginTop: 6,
    ':first-child': {
      marginTop: 0,
    },
  },
  folderHeaderRow: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    borderRadius: 6,
    transition: 'background-color 120ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
      },
    },
  },
  folderHeaderBtn: {
    flex: 1,
    minWidth: 0,
    height: 30,
    paddingLeft: 6,
    paddingRight: 6,
    borderWidth: 0,
    borderRadius: 6,
    backgroundColor: 'transparent',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'transform 130ms var(--ease-out)',
    ':active': {
      transform: 'scale(0.99)',
    },
    '@media (max-width: 760px)': {
      height: 38,
      paddingLeft: 8,
    },
  },
  folderChevron: {
    color: 'var(--faint)',
    display: 'inline-flex',
    flexShrink: 0,
    transition: 'transform 160ms var(--ease-out)',
    '@media (prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
  },
  folderChevronCollapsed: {
    transform: 'rotate(-90deg)',
  },
  folderIcon: {
    color: 'var(--muted)',
    display: 'inline-flex',
    flexShrink: 0,
  },
  folderIconActive: {
    color: 'var(--text)',
  },
  folderName: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: 600,
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    letterSpacing: '-0.01em',
  },
  folderCount: {
    fontSize: 11,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
    paddingRight: 2,
  },
  folderNewBtn: {
    width: 24,
    height: 24,
    marginRight: 3,
    borderRadius: 5,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'transform 130ms var(--ease-out), background-color 120ms ease, color 120ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--active)',
        color: 'var(--text)',
      },
    },
    ':active': {
      transform: 'scale(0.92)',
    },
    '@media (max-width: 760px)': {
      width: 30,
      height: 30,
      marginRight: 4,
    },
  },
  folderBody: {
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
    paddingLeft: 18,
  },
  folderHint: {
    fontSize: 11.5,
    color: 'var(--faint)',
    padding: '5px 8px 6px',
  },
  addPathBar: {
    padding: '2px 0 4px',
  },
  mobileHidden: {
    '@media (max-width: 760px)': {
      display: 'none',
    },
  },
  wsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    position: 'relative',
  },
  wsTrigger: {
    flex: 1,
    minWidth: 0,
    height: 30,
    paddingInline: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: 'var(--text)',
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: '-0.01em',
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease, border-color 140ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
      },
    },
    ':active': {
      transform: 'scale(0.985)',
      backgroundColor: 'var(--active)',
    },
    '@media (max-width: 760px)': {
      height: 36,
      backgroundColor: 'var(--surface)',
      borderColor: 'var(--line)',
    },
  },
  wsTriggerOpen: {
    backgroundColor: 'var(--hover)',
    borderColor: 'var(--line)',
  },
  wsTriggerIcon: {
    color: 'var(--muted)',
    display: 'inline-flex',
    flexShrink: 0,
  },
  wsTriggerLabel: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  wsTriggerChevron: {
    color: 'var(--faint)',
    display: 'inline-flex',
    flexShrink: 0,
    transition: 'transform 160ms var(--ease-out)',
  },
  wsTriggerChevronOpen: {
    transform: 'rotate(180deg)',
  },
  wsPopover: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    left: 0,
    width: 'min(340px, calc(100vw - 24px))',
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 10,
    boxShadow: '0 12px 32px rgba(0, 0, 0, 0.16)',
    zIndex: 40,
    padding: 5,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    transformOrigin: 'top left',
    opacity: 1,
    transform: 'scale(1) translateY(0)',
    transition: 'opacity 150ms var(--ease-out), transform 150ms var(--ease-out)',
    '@starting-style': {
      opacity: 0,
      transform: 'scale(0.97) translateY(-4px)',
    },
  },
  wsMenuList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
    maxHeight: 280,
    overflowY: 'auto',
  },
  wsMenuItem: {
    width: '100%',
    borderWidth: 0,
    borderRadius: 7,
    backgroundColor: 'transparent',
    padding: '7px 8px',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'background-color 120ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
      },
    },
    ':active': {
      backgroundColor: 'var(--active)',
    },
  },
  wsMenuItemActive: {
    backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)',
      },
    },
  },
  wsMenuDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--faint)',
    flexShrink: 0,
  },
  wsMenuDotActive: {
    backgroundColor: 'var(--vscode-testing-iconPassed)',
  },
  wsMenuMain: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
  },
  wsMenuName: {
    fontSize: 12.5,
    fontWeight: 500,
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  wsMenuPath: {
    fontSize: 11,
    color: 'var(--faint)',
    fontFamily: 'var(--font-mono)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  wsMenuCheck: {
    color: 'var(--accent)',
    display: 'inline-flex',
    flexShrink: 0,
  },
  wsMenuDivider: {
    height: 1,
    backgroundColor: 'var(--line)',
    margin: '4px 4px',
  },
  wsAddBtn: {
    width: '100%',
    borderWidth: 0,
    borderRadius: 7,
    backgroundColor: 'transparent',
    padding: '7px 8px',
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    cursor: 'pointer',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--muted)',
    transition: 'background-color 120ms ease, color 120ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
        color: 'var(--text)',
      },
    },
  },
  composeBtn: {
    width: 30,
    height: 30,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    transition:
      'transform 140ms var(--ease-out), background-color 140ms ease, color 140ms ease, border-color 140ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
        borderColor: 'var(--line-strong)',
      },
    },
    ':active': {
      transform: 'scale(0.94)',
      backgroundColor: 'var(--active)',
    },
    ':disabled': {
      opacity: 0.4,
      cursor: 'default',
      transform: 'none',
    },
    '@media (max-width: 760px)': {
      width: 36,
      height: 36,
    },
  },
  addPathForm: {
    padding: '4px 4px 2px',
  },
  addPathInput: {
    width: '100%',
    height: 30,
    paddingInline: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--accent)',
    backgroundColor: 'var(--bg)',
    color: 'var(--text)',
    fontFamily: 'var(--font-mono)',
    fontSize: 11.5,
    outline: 'none',
  },
  searchWrap: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
  },
  searchIcon: {
    position: 'absolute',
    left: 9,
    color: 'var(--faint)',
    display: 'inline-flex',
    pointerEvents: 'none',
  },
  searchInput: {
    width: '100%',
    height: 28,
    paddingLeft: 28,
    paddingRight: 24,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'var(--hover)',
    color: 'var(--text)',
    fontSize: 12,
    outline: 'none',
    transition: 'border-color 140ms ease, background-color 140ms ease',
    '::placeholder': {
      color: 'var(--faint)',
    },
    ':focus': {
      borderColor: 'var(--accent)',
      backgroundColor: 'var(--surface)',
    },
    '@media (max-width: 760px)': {
      height: 34,
      fontSize: 13,
    },
  },
  searchClear: {
    position: 'absolute',
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--faint)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        color: 'var(--text)',
        backgroundColor: 'var(--active)',
      },
    },
  },
  agentBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingInline: 2,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
  },
  agentTabs: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
  },
  agentTab: {
    height: 24,
    paddingInline: 8,
    borderRadius: 5,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.03em',
    cursor: 'pointer',
    transition: 'transform 130ms var(--ease-out), background-color 140ms ease, color 140ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        color: 'var(--text)',
        backgroundColor: 'var(--hover)',
      },
    },
    ':active': {
      transform: 'scale(0.96)',
    },
  },
  agentTabActive: {
    backgroundColor: 'var(--active)',
    color: 'var(--text)',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--active)',
      },
    },
  },
  sessionCount: {
    fontSize: 11,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
    paddingRight: 4,
  },
  groupLabel: {
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--faint)',
    padding: '10px 8px 4px',
  },
  groupLabelFirst: {
    paddingTop: 2,
  },
  sessionList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    paddingRight: 2,
  },
  sessionItem: {
    width: '100%',
    textAlign: 'left',
    padding: '7px 8px',
    borderRadius: 6,
    borderWidth: 0,
    backgroundColor: 'transparent',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    transition: 'transform 120ms var(--ease-out), background-color 120ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
      },
    },
    ':active': {
      transform: 'scale(0.99)',
      backgroundColor: 'var(--active)',
    },
    '@media (max-width: 760px)': {
      padding: '10px 8px',
    },
  },
  sessionItemActive: {
    backgroundColor: 'var(--active)',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--active)',
      },
    },
  },
  sessionTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: 450,
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    lineHeight: 1.35,
  },
  sessionTitleActive: {
    fontWeight: 600,
  },
  sessionMeta: {
    fontSize: 11,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  sessionMetaRunning: {
    color: 'var(--accent)',
    fontWeight: 500,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    flexShrink: 0,
  },
  statusDotRunning: {
    backgroundColor: 'var(--accent)',
    animationName: pulseDotKeyframes,
    animationDuration: '1.4s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': {
      animationName: 'none',
    },
  },
  statusDotError: {
    backgroundColor: 'var(--danger)',
  },
  emptyActionBtn: {
    marginTop: 6,
    height: 32,
    paddingInline: 14,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--accent)',
    backgroundColor: 'var(--accent)',
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: 500,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    cursor: 'pointer',
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease, opacity 140ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'color-mix(in srgb, var(--accent) 88%, #000000)',
      },
    },
    ':active': {
      transform: 'scale(0.97)',
    },
    ':disabled': {
      opacity: 0.45,
      cursor: 'default',
      transform: 'none',
    },
  },
  main: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    minHeight: 0,
    height: '100%',
    backgroundColor: 'var(--surface)',
    '@media (max-width: 760px)': {
      backgroundColor: 'var(--bg)',
      paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    },
  },
  mainHeader: {
    padding: '10px 24px',
    minHeight: 50,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexShrink: 0,
    backgroundColor: 'var(--surface)',
    '@media (max-width: 760px)': {
      padding: '10px 16px',
    },
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
    flex: 1,
  },
  backBtn: {
    display: 'none',
    width: 30,
    height: 30,
    marginLeft: -6,
    borderRadius: 7,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    cursor: 'pointer',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease',
    ':active': {
      transform: 'scale(0.94)',
      backgroundColor: 'var(--active)',
    },
    '@media (max-width: 760px)': {
      display: 'inline-flex',
    },
  },
  titleGroup: {
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  chatTitle: {
    fontSize: 14,
    fontWeight: 600,
    letterSpacing: '-0.01em',
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    lineHeight: 1.25,
  },
  chatSub: {
    fontSize: 11,
    color: 'var(--faint)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  headerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  copySessionBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: {
      default: 'var(--bg)',
      ':hover': 'var(--surface-sunken)',
    },
    color: {
      default: 'var(--muted)',
      ':hover': 'var(--text)',
    },
    cursor: 'pointer',
    flexShrink: 0,
  },
  modelSelect: {
    height: 28,
    maxWidth: 185,
    paddingInline: 8,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--bg)',
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    outline: 'none',
    flexShrink: 0,
  },
  timeline: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    padding: '20px 20px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
    '@media (max-width: 760px)': {
      padding: '16px 14px 12px',
      gap: 16,
    },
  },
  emptyWrap: {
    margin: 'auto',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 10,
    textAlign: 'center',
    paddingInline: 24,
    maxWidth: 320,
  },
  emptyIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--hover)',
    color: 'var(--muted)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text)',
  },
  emptyDesc: {
    fontSize: 13,
    color: 'var(--muted)',
    lineHeight: 1.5,
  },
});

export interface ChatsViewProps {
  workspaces: KnownWorkspaceItem[];
  initialWorkspace?: string;
  initialAgentId?: AgentId;
  initialSessionId?: string;
  onRefreshWorkspaces: () => Promise<void>;
  onRouteSync: (workspace?: string, agentId?: AgentId, sessionId?: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onMobileThreadChange?: (open: boolean) => void;
}

export function ChatsView(props: ChatsViewProps) {
  const [selectedCwd, setSelectedCwd] = createSignal(props.initialWorkspace ?? '');
  const [agentId, setAgentId] = createSignal<AgentId>(props.initialAgentId ?? 'agy');
  const [sessions, setSessions] = createSignal<ChatSessionSummary[]>([]);
  const [sessionsByKey, setSessionsByKey] = createSignal<Record<string, ChatSessionSummary[]>>({});
  const [loadingByKey, setLoadingByKey] = createSignal<Record<string, boolean>>({});
  const [expandedCwds, setExpandedCwds] = createSignal<string[]>(
    props.initialWorkspace ? [props.initialWorkspace] : []
  );
  const [activeSessionId, setActiveSessionId] = createSignal<string | null>(props.initialSessionId ?? null);
  const [sessionCopied, setSessionCopied] = createSignal(false);
  let sessionCopyTimer: number | undefined;
  onCleanup(() => {
    if (sessionCopyTimer !== undefined) {
      window.clearTimeout(sessionCopyTimer);
    }
  });
  const [turns, setTurns] = createSignal<ChatTurn[]>([]);
  const [streaming, setStreaming] = createSignal(false);
  const [sessionConfig, setSessionConfig] = createSignal<SessionConfigState | null>(null);
  const [slashCommands, setSlashCommands] = createSignal<SlashCommandItem[]>([]);
  const [historySessions, setHistorySessions] = createSignal<HistorySessionSummary[]>([]);

  const refreshHistorySessions = async (cwd: string) => {
    try {
      const res = await wsClient.request<{ sessions: HistorySessionSummary[] }>('sessions/listAll', {
        cwd,
      });
      if (cwd === selectedCwd()) {
        setHistorySessions(res.sessions ?? []);
      }
    } catch {
      // ignore transient history list errors
    }
  };
  const [pendingQuote, setPendingQuote] = createSignal<{
    seq: number;
    text: string;
    prompt?: string;
  } | null>(null);
  const [pendingDraft, setPendingDraft] = createSignal<{
    seq: number;
    text: string;
    mode?: 'replace' | 'insert';
  } | null>(null);
  let quoteSeq = 0;
  let draftSeq = 0;
  const [loading, setLoading] = createSignal(false);
  const [wsConnected, setWsConnected] = createSignal(false);
  const [mobileShowChat, setMobileShowChat] = createSignal(Boolean(props.initialSessionId));
  createEffect(
    () => mobileShowChat(),
    (show) => {
      props.onMobileThreadChange?.(show);
    }
  );
  onCleanup(() => {
    props.onMobileThreadChange?.(false);
  });
  const [showAddPath, setShowAddPath] = createSignal(false);
  const [quickPath, setQuickPath] = createSignal('');
  const [sessionQuery, setSessionQuery] = createSignal('');

  let timelineRef: HTMLDivElement | undefined;

  const cacheKey = (cwd: string, agent: AgentId = agentId()) => `${agent}:${cwd}`;

  const getWorkspaceSessions = (cwd: string, agent: AgentId = agentId()): ChatSessionSummary[] => {
    return sessionsByKey()[cacheKey(cwd, agent)] ?? (cwd === selectedCwd() && agent === agentId() ? sessions() : []);
  };

  const filterSessionList = (list: ChatSessionSummary[]) => {
    const q = sessionQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) => (s.title || 'Untitled chat').toLowerCase().includes(q));
  };

  const totalVisibleSessions = createMemo(() => {
    const seen = new Set<string>();
    let total = 0;
    const prefix = `${agentId()}:`;
    const map = sessionsByKey();
    for (const key of Object.keys(map)) {
      if (!key.startsWith(prefix)) continue;
      seen.add(key);
      total += filterSessionList(map[key]).length;
    }
    if (selectedCwd() && !seen.has(cacheKey(selectedCwd()))) {
      total += filterSessionList(sessions()).length;
    }
    return total;
  });

  const isExpanded = (cwd: string) => {
    if (sessionQuery().trim()) return true;
    return expandedCwds().includes(cwd);
  };

  const toggleWorkspaceExpanded = (cwd: string) => {
    const currently = expandedCwds().includes(cwd);
    if (currently) {
      setExpandedCwds((prev) => prev.filter((item) => item !== cwd));
      return;
    }
    setExpandedCwds((prev) => (prev.includes(cwd) ? prev : [...prev, cwd]));
    const key = cacheKey(cwd, agentId());
    if (!sessionsByKey()[key]) {
      void fetchWorkspaceSessions(cwd, agentId());
    }
  };

  const fetchWorkspaceSessions = async (cwd: string, agent: AgentId) => {
    if (!cwd) return;
    const key = cacheKey(cwd, agent);
    setLoadingByKey((prev) => ({ ...prev, [key]: true }));
    try {
      const res = await wsClient.request<{
        sessions: ChatSessionSummary[];
        sessionConfig: SessionConfigState;
        slashCommands: SlashCommandItem[];
      }>('workspace/init', { cwd, agentId: agent });
      const list = res.sessions ?? [];
      setSessionsByKey((prev) => ({ ...prev, [key]: list }));
      if (cwd === selectedCwd() && agent === agentId()) {
        setSessions(list);
        setSessionConfig(res.sessionConfig ?? null);
        setSlashCommands(res.slashCommands ?? []);
        void refreshHistorySessions(cwd);
      }
      wsClient.subscribe(cwd, agent, cwd === selectedCwd() ? activeSessionId() : null);
    } catch (err) {
      props.onNotify(`Init failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoadingByKey((prev) => ({ ...prev, [key]: false }));
    }
  };

  const scrollToBottom = () => {
    if (timelineRef) {
      timelineRef.scrollTop = timelineRef.scrollHeight;
    }
  };

  const activeWorkspaceName = createMemo(() => {
    const cwd = selectedCwd();
    const match = props.workspaces.find((w) => w.cwd === cwd);
    return match?.name ?? (cwd ? cwd.split('/').filter(Boolean).pop() || cwd : '');
  });

  const modelOption = createMemo(() => {
    const opts = sessionConfig()?.configOptions ?? [];
    return opts.find((o) => o.category === 'model' || o.id === 'model') ?? null;
  });

  const activeSession = createMemo(() => {
    const id = activeSessionId();
    if (!id) return null;
    return sessions().find((s) => s.id === id) ?? null;
  });

  const ensureAssistantTurn = (prev: ChatTurn[], now = Date.now()): ChatTurn[] => {
    const last = prev[prev.length - 1];
    if (last && last.role === 'assistant' && last.isStreaming) {
      return prev;
    }
    return [
      ...prev,
      {
        id: `asst-${now}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: '',
        timestamp: now,
        isStreaming: true,
      },
    ];
  };

  const handleWsEvent = (env: WsEventEnvelope) => {
    const ev = env.event;
    const p = ev.payload ?? {};
    const sid = activeSessionId();

    if (ev.type === 'daemon/sessionsUpdated' && Array.isArray(p.sessions)) {
      const list = p.sessions as ChatSessionSummary[];
      const matchedWs = props.workspaces.find((w) => w.workspaceKey === env.workspaceKey);
      if (matchedWs) {
        setSessionsByKey((prev) => ({
          ...prev,
          [cacheKey(matchedWs.cwd, env.agentId)]: list,
        }));
      }
      if (env.agentId === agentId() && (!matchedWs || matchedWs.cwd === selectedCwd())) {
        setSessions(list);
      }
      if (!matchedWs || matchedWs.cwd === selectedCwd()) {
        const targetCwd = matchedWs?.cwd ?? selectedCwd();
        if (targetCwd) {
          void refreshHistorySessions(targetCwd);
        }
      }
      return;
    }
    if (ev.type === 'acp/availableCommands' && Array.isArray(p.items)) {
      if (env.agentId === agentId()) {
        setSlashCommands(p.items as SlashCommandItem[]);
      }
      return;
    }
    if (ev.type === 'acp/sessionConfig' && p.config) {
      if (env.agentId === agentId() && (!p.sessionId || p.sessionId === sid)) {
        setSessionConfig(p.config as SessionConfigState);
      }
      return;
    }
    if (!sid || (typeof p.sessionId === 'string' && p.sessionId !== sid)) {
      return;
    }
    if (env.agentId !== agentId()) {
      return;
    }

    if (ev.type === 'daemon/userTurnAppended') {
      const text = typeof p.prompt === 'string' ? p.prompt : '';
      const ts = typeof p.timestamp === 'number' ? p.timestamp : Date.now();
      const skillRefs = Array.isArray(p.skillRefs) ? (p.skillRefs as PersistedTurnSkillRef[]) : undefined;
      const historyRefs = Array.isArray(p.historyRefs) ? (p.historyRefs as HistorySessionRef[]) : undefined;
      const agentMessageFrom =
        p.agentMessageFrom && typeof p.agentMessageFrom === 'object'
          ? (p.agentMessageFrom as ChatTurn['agentMessageFrom'])
          : undefined;
      setTurns((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'user' && last.text === text && Math.abs(last.timestamp - ts) < 5000) {
          return prev;
        }
        return [
          ...prev,
          { id: `user-${ts}`, role: 'user', text, timestamp: ts, skillRefs, historyRefs, agentMessageFrom },
        ];
      });
      queueMicrotask(scrollToBottom);
      return;
    }
    if (ev.type === 'acp/agentMessageChunk') {
      const chunk = typeof p.text === 'string' ? p.text : '';
      setStreaming(true);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, text: last.text + chunk };
        return next;
      });
      queueMicrotask(scrollToBottom);
      return;
    }
    if (ev.type === 'acp/agentThoughtChunk') {
      const chunk = typeof p.text === 'string' ? p.text : '';
      setStreaming(true);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, thought: (last.thought ?? '') + chunk };
        return next;
      });
      return;
    }
    if (ev.type === 'acp/toolCall') {
      const callId = typeof p.toolCallId === 'string' ? p.toolCallId : String(p.id ?? Date.now());
      const callTitle = typeof p.title === 'string' ? p.title : typeof p.kind === 'string' ? p.kind : 'tool';
      const kind = typeof p.kind === 'string' ? p.kind : undefined;
      const status = typeof p.status === 'string' ? p.status : undefined;
      const rawInput = 'rawInput' in p ? p.rawInput : undefined;
      const rawOutput = 'rawOutput' in p ? p.rawOutput : undefined;
      const locations = Array.isArray(p.locations)
        ? (p.locations as Array<{ path: string; line?: number | null }>)
        : undefined;
      const diff =
        p.diff && typeof p.diff === 'object'
          ? (p.diff as { path: string; oldText?: string | null; newText: string })
          : undefined;
      setStreaming(true);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        const calls: ChatToolCall[] = (last.toolCalls ?? []).slice();
        const idx = calls.findIndex((c) => c.id === callId);
        const merged: ChatToolCall = {
          ...(idx >= 0 ? calls[idx] : { id: callId, title: callTitle }),
          id: callId,
          title: callTitle,
          ...(kind !== undefined ? { kind } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(rawInput !== undefined ? { rawInput } : {}),
          ...(rawOutput !== undefined ? { rawOutput } : {}),
          ...(locations !== undefined ? { locations } : {}),
          ...(diff !== undefined ? { diff } : {}),
        };
        if (idx >= 0) {
          calls[idx] = merged;
        } else {
          calls.push(merged);
        }
        next[next.length - 1] = { ...last, toolCalls: calls };
        return next;
      });
      queueMicrotask(scrollToBottom);
      return;
    }
    if (ev.type === 'acp/turnFinished') {
      setStreaming(false);
      setTurns((prev) =>
        prev.map((t, idx) => (idx === prev.length - 1 && t.isStreaming ? { ...t, isStreaming: false } : t))
      );
      return;
    }
    if (ev.type === 'acp/error') {
      const message = typeof p.message === 'string' ? p.message : 'Agent error';
      setStreaming(false);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, error: message, isStreaming: false };
        return next;
      });
    }
  };

  const initWorkspace = async (cwd: string, agent: AgentId) => {
    if (!cwd) return;
    setExpandedCwds((prev) => (prev.includes(cwd) ? prev : [...prev, cwd]));
    setLoading(true);
    try {
      const res = await wsClient.request<{
        sessions: ChatSessionSummary[];
        sessionConfig: SessionConfigState;
        slashCommands: SlashCommandItem[];
      }>('workspace/init', { cwd, agentId: agent });
      const list = res.sessions ?? [];
      setSessionsByKey((prev) => ({ ...prev, [cacheKey(cwd, agent)]: list }));
      setSessions(list);
      setSessionConfig(res.sessionConfig ?? null);
      setSlashCommands(res.slashCommands ?? []);
      wsClient.subscribe(cwd, agent, activeSessionId());
      void refreshHistorySessions(cwd);
      void props.onRefreshWorkspaces();
    } catch (err) {
      props.onNotify(`Init failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoading(false);
    }
  };

  const loadSession = async (sessionId: string, targetCwd?: string) => {
    const cwd = targetCwd ?? selectedCwd();
    if (!cwd) return;
    if (cwd !== selectedCwd()) {
      setSelectedCwd(cwd);
    }
    setActiveSessionId(sessionId);
    setMobileShowChat(true);
    props.onRouteSync(cwd, agentId(), sessionId);
    setLoading(true);
    try {
      const res = await wsClient.request<{
        session: ChatSessionSummary;
        sessionConfig: SessionConfigState;
        slashCommands: SlashCommandItem[];
      }>('sessions/load', { cwd, agentId: agentId(), sessionId });
      setTurns((res.session?.turns ?? []).map((t) => ({ ...t, isStreaming: false })));
      setSessionConfig(res.sessionConfig ?? null);
      setSlashCommands(res.slashCommands ?? []);
      wsClient.subscribe(cwd, agentId(), sessionId);
      queueMicrotask(scrollToBottom);
    } catch (err) {
      props.onNotify(`Load session failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoading(false);
    }
  };

  const createNewChat = async (targetCwd?: string) => {
    const cwd = targetCwd ?? selectedCwd();
    if (!cwd) {
      props.onNotify('Select or add a workspace path first', true);
      return;
    }
    if (cwd !== selectedCwd()) {
      setSelectedCwd(cwd);
    }
    setExpandedCwds((prev) => (prev.includes(cwd) ? prev : [...prev, cwd]));
    setLoading(true);
    try {
      const res = await wsClient.request<{
        session: ChatSessionSummary;
        sessionConfig: SessionConfigState;
        slashCommands: SlashCommandItem[];
      }>('sessions/create', { cwd, agentId: agentId() });
      setActiveSessionId(res.session.id);
      setTurns([]);
      setSessionConfig(res.sessionConfig ?? null);
      setSlashCommands(res.slashCommands ?? []);
      setMobileShowChat(true);
      wsClient.subscribe(cwd, agentId(), res.session.id);
      props.onRouteSync(cwd, agentId(), res.session.id);
      props.onNotify('New chat created');
    } catch (err) {
      props.onNotify(`Create failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoading(false);
    }
  };

  const handleModelChange = async (value: string) => {
    const cwd = selectedCwd();
    const sid = activeSessionId();
    const opt = modelOption();
    if (!cwd || !sid || !opt) return;
    try {
      const res = await wsClient.request<{ sessionConfig: SessionConfigState }>('config/setOption', {
        cwd,
        agentId: agentId(),
        sessionId: sid,
        configId: opt.id,
        value,
      });
      setSessionConfig(res.sessionConfig);
      props.onNotify('Model updated');
    } catch (err) {
      props.onNotify(`Model switch failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const sendPromptFromComposer = async (
    text: string,
    options: {
      mentions: string[];
      historyRefs?: HistorySessionRef[];
      images: Array<{ mimeType: string; data: string; name?: string; dataUrl?: string }>;
    }
  ) => {
    const cwd = selectedCwd();
    const sid = activeSessionId();
    const trimmed = text.trim();
    if (!cwd || !sid || (!trimmed && options.images.length === 0)) {
      return;
    }
    const mentionSuffix =
      options.mentions.length > 0 ? `\n\n${options.mentions.map((m) => `@${m}`).join(' ')}` : '';
    const finalText = `${trimmed}${mentionSuffix}`.trim();
    let promptPayload: string | unknown[] = finalText;
    if (options.images.length > 0) {
      const blocks: unknown[] = [];
      for (const img of options.images) {
        blocks.push({ type: 'image', mimeType: img.mimeType, data: img.data });
      }
      if (finalText) {
        blocks.push({ type: 'text', text: finalText });
      }
      promptPayload = blocks;
    }
    const displayPrompt =
      finalText || options.images.map((img) => `[Image: ${img.name ?? 'image'}]`).join(' ');

    const matchedSkills = slashCommands()
      .filter((s) => s.kind === 'skill' && s.filePath && finalText.includes(`/${s.name}`))
      .map((s) => ({ name: s.name, filePath: s.filePath as string, description: s.description }));

    setStreaming(true);
    setTurns((prev) => [
      ...prev,
      {
        id: `local-${Date.now()}`,
        role: 'user',
        text: displayPrompt,
        timestamp: Date.now(),
        skillRefs: matchedSkills.length > 0 ? matchedSkills : undefined,
        historyRefs:
          options.historyRefs && options.historyRefs.length > 0 ? options.historyRefs : undefined,
      },
    ]);
    queueMicrotask(scrollToBottom);

    try {
      await wsClient.request('prompt/send', {
        cwd,
        agentId: agentId(),
        sessionId: sid,
        prompt: promptPayload,
        displayPrompt,
        ...(matchedSkills.length > 0 ? { skillRefs: matchedSkills } : {}),
        ...(options.historyRefs && options.historyRefs.length > 0
          ? { historyRefs: options.historyRefs }
          : {}),
      });
    } catch (err) {
      setStreaming(false);
      props.onNotify(`Send failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const handleSetConfigOption = async (configId: string, value: string) => {
    const cwd = selectedCwd();
    const sid = activeSessionId();
    if (!cwd || !sid) return;
    try {
      const res = await wsClient.request<{ sessionConfig: SessionConfigState }>('config/setOption', {
        cwd,
        agentId: agentId(),
        sessionId: sid,
        configId,
        value,
      });
      setSessionConfig(res.sessionConfig);
    } catch (err) {
      props.onNotify(`Config update failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const stopGeneration = async () => {
    const cwd = selectedCwd();
    const sid = activeSessionId();
    if (!cwd || !sid) return;
    try {
      await wsClient.request('prompt/cancel', { cwd, agentId: agentId(), sessionId: sid });
      setStreaming(false);
    } catch (err) {
      props.onNotify(`Cancel failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const addQuickWorkspace = async (ev: Event) => {
    ev.preventDefault();
    const cwd = quickPath().trim();
    if (!cwd) return;
    try {
      const body = await rpcCall('workspaces/add', { cwd });
      setQuickPath('');
      setShowAddPath(false);
      await props.onRefreshWorkspaces();
      if (body.workspace?.cwd) {
        setSelectedCwd(body.workspace.cwd);
        setActiveSessionId(null);
        setTurns([]);
        void initWorkspace(body.workspace.cwd, agentId());
      }
      props.onNotify('Workspace added');
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  createEffect(
    () => ({
      cwd: selectedCwd(),
      firstWorkspaceCwd: props.workspaces[0]?.cwd ?? '',
    }),
    ({ cwd, firstWorkspaceCwd }) => {
      if (!cwd && firstWorkspaceCwd) {
        setSelectedCwd(firstWorkspaceCwd);
        void initWorkspace(firstWorkspaceCwd, agentId());
      }
    }
  );

  onSettled(() => {
    wsClient.connect();
    const offEvent = wsClient.onEvent(handleWsEvent);
    const offStatus = wsClient.onStatus(setWsConnected);
    const offReconnect = wsClient.onReconnect(() => {
      const cwd = selectedCwd();
      const sid = activeSessionId();
      if (cwd) {
        void initWorkspace(cwd, agentId()).then(() => {
          if (sid) {
            void loadSession(sid, cwd);
          }
        });
      }
    });
    if (props.initialWorkspace) {
      void initWorkspace(props.initialWorkspace, agentId()).then(() => {
        if (props.initialSessionId) {
          void loadSession(props.initialSessionId);
        }
      });
    }
    return () => {
      offEvent();
      offStatus();
      offReconnect();
    };
  });

  const mappedTurns = createMemo<SharedChatTurn[]>(() =>
    turns().map((t) => ({
      id: t.id,
      role: t.role,
      text: t.text,
      thought: t.thought,
      skillRefs: t.skillRefs,
      agentMessageFrom: t.agentMessageFrom,
      error: t.error,
      isStreaming: t.isStreaming,
      createdAt: t.timestamp,
      toolCalls: t.toolCalls?.map((tc) => ({
        toolCallId: tc.id,
        title: tc.title,
        kind: tc.kind,
        status: tc.status,
        rawInput: tc.rawInput,
        rawOutput: tc.rawOutput ?? tc.output,
        locations: tc.locations,
        diff: tc.diff,
      })),
    }))
  );

  return (
    <div {...stylex.attrs(styles.root)}>
      <aside {...stylex.attrs(styles.sidebar, mobileShowChat() && styles.mobileHidden)}>
        <div {...stylex.attrs(styles.topBar)}>
          <div {...stylex.attrs(styles.searchWrapFlex)}>
            <span {...stylex.attrs(styles.searchIcon)} aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
                <circle cx="7" cy="7" r="4.5" />
                <path d="m10.5 10.5 3 3" />
              </svg>
            </span>
            <input
              {...stylex.attrs(styles.searchInput)}
              type="text"
              placeholder="Search sessions…"
              aria-label="Search sessions"
              value={sessionQuery()}
              onInput={(ev) => setSessionQuery(ev.currentTarget.value)}
            />
            <Show when={sessionQuery()}>
              <button
                {...stylex.attrs(styles.searchClear)}
                type="button"
                aria-label="Clear search"
                onClick={() => setSessionQuery('')}
              >
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </Show>
          </div>
          <button
            {...stylex.attrs(styles.composeBtn)}
            type="button"
            title="Add workspace path"
            aria-label="Add workspace path"
            onClick={() => setShowAddPath(!showAddPath())}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" />
              <path d="M8 7.2v3.6M6.2 9h3.6" />
            </svg>
          </button>
        </div>

        <Show when={showAddPath()}>
          <form {...stylex.attrs(styles.addPathBar)} onSubmit={(ev) => void addQuickWorkspace(ev)}>
            <input
              {...stylex.attrs(styles.addPathInput)}
              type="text"
              placeholder="/path/to/repo (Enter)"
              autocapitalize="none"
              autocorrect="off"
              autofocus
              value={quickPath()}
              onInput={(ev) => setQuickPath(ev.currentTarget.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Escape') {
                  setShowAddPath(false);
                }
              }}
            />
          </form>
        </Show>

        <div {...stylex.attrs(styles.agentBar)}>
          <div {...stylex.attrs(styles.agentTabs)} role="tablist" aria-label="Agent">
            <For each={AGENT_IDS as AgentId[]}>
              {(id) => (
                <button
                  {...stylex.attrs(styles.agentTab, agentId() === id && styles.agentTabActive)}
                  type="button"
                  role="tab"
                  aria-selected={agentId() === id ? 'true' : 'false'}
                  onClick={() => {
                    if (agentId() === id) return;
                    setAgentId(id);
                    setActiveSessionId(null);
                    setTurns([]);
                    setSessionQuery('');
                    props.onRouteSync(selectedCwd() || undefined, id, undefined);
                    for (const cwd of expandedCwds()) {
                      if (cwd === selectedCwd()) {
                        void initWorkspace(cwd, id);
                      } else {
                        void fetchWorkspaceSessions(cwd, id);
                      }
                    }
                  }}
                >
                  {id.toUpperCase()}
                </button>
              )}
            </For>
          </div>
          <span {...stylex.attrs(styles.sessionCount)}>
            {totalVisibleSessions()}
          </span>
        </div>

        <div {...stylex.attrs(styles.folderList)}>
          <For
            each={props.workspaces}
            fallback={<p {...stylex.attrs(styles.folderHint)}>No workspaces yet. Tap + to add a folder.</p>}
          >
            {(ws) => {
              const cachedList = () => sessionsByKey()[cacheKey(ws.cwd, agentId())];
              const wsSessions = () => filterSessionList(getWorkspaceSessions(ws.cwd));
              const isFolderLoading = () => Boolean(loadingByKey()[cacheKey(ws.cwd, agentId())]);
              const isFolderRunning = () =>
                getFolderStatus(cachedList(), activeSessionId(), streaming()) === 'running';
              const isFolderError = () =>
                getFolderStatus(cachedList(), activeSessionId(), streaming()) === 'error';
              const collapsedCount = () => {
                const cached = cachedList();
                if (cached) return cached.length;
                return ws.sessionCount;
              };

              return (
                <div {...stylex.attrs(styles.folderGroup)}>
                  <div {...stylex.attrs(styles.folderHeaderRow)}>
                    <button
                      {...stylex.attrs(styles.folderHeaderBtn)}
                      type="button"
                      aria-expanded={Boolean(sessionQuery().trim()) || expandedCwds().includes(ws.cwd) ? 'true' : 'false'}
                      onClick={() => toggleWorkspaceExpanded(ws.cwd)}
                    >
                      <span
                        {...stylex.attrs(
                          styles.folderChevron,
                          !sessionQuery().trim() && !expandedCwds().includes(ws.cwd) && styles.folderChevronCollapsed
                        )}
                        aria-hidden="true"
                      >
                        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M4.5 6.2 8 9.8l3.5-3.6" />
                        </svg>
                      </span>
                      <span
                        {...stylex.attrs(
                          styles.folderIcon,
                          ws.cwd === selectedCwd() && styles.folderIconActive
                        )}
                        aria-hidden="true"
                      >
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6a1 1 0 0 1 .76.35L7.9 4.65A1 1 0 0 0 8.66 5H12.5A1.5 1.5 0 0 1 14 6.5v5A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-7Z" />
                        </svg>
                      </span>
                      <span {...stylex.attrs(styles.folderName)} title={ws.cwd}>
                        {ws.name}
                      </span>
                      <Show when={!sessionQuery().trim() && !expandedCwds().includes(ws.cwd) && isFolderRunning()}>
                        <span
                          {...stylex.attrs(styles.statusDot, styles.statusDotRunning)}
                          aria-label="Running"
                        />
                      </Show>
                      <Show when={!sessionQuery().trim() && !expandedCwds().includes(ws.cwd) && isFolderError()}>
                        <span
                          {...stylex.attrs(styles.statusDot, styles.statusDotError)}
                          aria-label="Error"
                        />
                      </Show>
                      <Show when={!sessionQuery().trim() && !expandedCwds().includes(ws.cwd) && collapsedCount() > 0}>
                        <span {...stylex.attrs(styles.folderCount)}>{collapsedCount()}</span>
                      </Show>
                    </button>
                    <button
                      {...stylex.attrs(styles.folderNewBtn)}
                      type="button"
                      title={`New chat in ${ws.name}`}
                      aria-label={`New chat in ${ws.name}`}
                      disabled={loading()}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void createNewChat(ws.cwd);
                      }}
                    >
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                        <path d="M8 3.2v9.6M3.2 8h9.6" />
                      </svg>
                    </button>
                  </div>

                  <Show when={Boolean(sessionQuery().trim()) || expandedCwds().includes(ws.cwd)}>
                    <div {...stylex.attrs(styles.folderBody)}>
                      <Show
                        when={!isFolderLoading() || wsSessions().length > 0}
                        fallback={<div {...stylex.attrs(styles.folderHint)}>Loading…</div>}
                      >
                        <For
                          each={wsSessions()}
                          fallback={
                            <div {...stylex.attrs(styles.folderHint)}>
                              {sessionQuery().trim() ? 'No matching sessions.' : 'No sessions yet.'}
                            </div>
                          }
                        >
                          {(s) => {
                            const isActive = () =>
                              activeSessionId() === s.id && ws.cwd === selectedCwd();
                            const isRunning = () =>
                              getSessionListStatus(s, ws.cwd === selectedCwd() ? activeSessionId() : null, streaming()) === 'running';
                            const isError = () =>
                              getSessionListStatus(s, ws.cwd === selectedCwd() ? activeSessionId() : null, streaming()) === 'error';
                            const lastError = () => {
                              const t = s.turns;
                              if (!t || t.length === 0) return undefined;
                              const last = t[t.length - 1];
                              return last.role === 'assistant' ? last.error : undefined;
                            };
                            return (
                              <button
                                {...stylex.attrs(
                                  styles.sessionItem,
                                  isActive() && styles.sessionItemActive
                                )}
                                type="button"
                                onClick={() => void loadSession(s.id, ws.cwd)}
                              >
                                <Show when={isRunning()}>
                                  <span
                                    {...stylex.attrs(styles.statusDot, styles.statusDotRunning)}
                                    title="Running"
                                    aria-label="Running"
                                  />
                                </Show>
                                <Show when={isError()}>
                                  <span
                                    {...stylex.attrs(styles.statusDot, styles.statusDotError)}
                                    title={lastError() || 'Error'}
                                    aria-label="Error"
                                  />
                                </Show>
                                <span
                                  {...stylex.attrs(
                                    styles.sessionTitle,
                                    isActive() && styles.sessionTitleActive
                                  )}
                                >
                                  {s.title || 'Untitled chat'}
                                </span>
                                <span
                                  {...stylex.attrs(
                                    styles.sessionMeta,
                                    isRunning() && styles.sessionMetaRunning
                                  )}
                                >
                                  {fmtShortAgo(s.updatedAt) || 'now'}
                                </span>
                              </button>
                            );
                          }}
                        </For>
                      </Show>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </aside>

      <section {...stylex.attrs(styles.main, !mobileShowChat() && styles.mobileHidden)}>
        <div {...stylex.attrs(styles.mainHeader)}>
          <div {...stylex.attrs(styles.headerLeft)}>
            <button
              {...stylex.attrs(styles.backBtn)}
              type="button"
              aria-label="Back to chats"
              onClick={() => setMobileShowChat(false)}
            >
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M10 3.5 5.5 8 10 12.5" />
              </svg>
            </button>
            <div {...stylex.attrs(styles.titleGroup)}>
              <span {...stylex.attrs(styles.chatTitle)}>
                {activeSession()?.title || (activeSessionId() ? 'New chat' : '')}
              </span>
              <Show when={activeSessionId() && activeWorkspaceName()}>
                <span {...stylex.attrs(styles.chatSub)}>
                  {activeWorkspaceName()} · {agentId().toUpperCase()}
                </span>
              </Show>
            </div>
          </div>
          <div {...stylex.attrs(styles.headerRight)}>
            <Show when={activeSessionId()}>
              {(sid) => (
                <button
                  type="button"
                  title={
                    sessionCopied()
                      ? 'Copied session read prompt'
                      : 'Copy session read prompt for external agent'
                  }
                  aria-label="Copy session read prompt"
                  {...stylex.attrs(styles.copySessionBtn)}
                  onClick={() => {
                    void copySessionReadPrompt(sid(), activeSession()?.title).then((ok) => {
                      if (!ok) return;
                      setSessionCopied(true);
                      if (sessionCopyTimer !== undefined) {
                        window.clearTimeout(sessionCopyTimer);
                      }
                      sessionCopyTimer = window.setTimeout(() => {
                        setSessionCopied(false);
                      }, 1500);
                    });
                  }}
                >
                  <Show when={sessionCopied()} fallback={<CopyIcon size={13} />}>
                    <CheckIcon size={13} />
                  </Show>
                </button>
              )}
            </Show>
            <Show when={activeSessionId() ? modelOption() : null}>
              {(opt) => (
                <select
                  {...stylex.attrs(styles.modelSelect)}
                  aria-label="Model"
                  value={opt().currentValue ?? ''}
                  onChange={(ev) => void handleModelChange(ev.currentTarget.value)}
                >
                  <For each={opt().options ?? []}>
                    {(choice) => (
                      <option value={choice.value} selected={choice.value === (opt().currentValue ?? '')}>
                        {choice.name}
                      </option>
                    )}
                  </For>
                </select>
              )}
            </Show>
          </div>
        </div>

        <Show
          when={activeSessionId() && turns().length > 0}
          fallback={
            <div ref={timelineRef} {...stylex.attrs(styles.timeline)}>
              <Show
                when={activeSessionId()}
                fallback={
                  <div {...stylex.attrs(styles.emptyWrap)}>
                    <div {...stylex.attrs(styles.emptyIcon)}>
                      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6.5L3 14v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z" />
                      </svg>
                    </div>
                    <div {...stylex.attrs(styles.emptyTitle)}>
                      {activeWorkspaceName() || 'Start a conversation'}
                    </div>
                    <div {...stylex.attrs(styles.emptyDesc)}>
                      Pick a session on the left or start a new {agentId().toUpperCase()} chat.
                    </div>
                    <button
                      {...stylex.attrs(styles.emptyActionBtn)}
                      type="button"
                      disabled={loading() || !selectedCwd()}
                      onClick={() => void createNewChat()}
                    >
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                        <path d="M8 3.2v9.6M3.2 8h9.6" />
                      </svg>
                      <span>New chat</span>
                    </button>
                  </div>
                }
              >
                <div {...stylex.attrs(styles.emptyWrap)}>
                  <div {...stylex.attrs(styles.emptyDesc)}>
                    {loading()
                      ? 'Loading conversation…'
                      : wsConnected()
                        ? 'Send a message or type / to use a skill.'
                        : 'Connecting to daemon…'}
                  </div>
                </div>
              </Show>
            </div>
          }
        >
          <ChatHostProvider host={{ workspaceName: () => activeWorkspaceName() || null }}>
            <ChatTimeline
              turns={mappedTurns()}
              isStreaming={streaming()}
              workspaceRoot={selectedCwd() || null}
              slashItems={slashCommands().map((s) => ({
                ...s,
                kind: s.kind ?? 'command',
                description: s.description ?? '',
              }))}
              toolCallsDefaultState="collapsed"
              thoughtDefaultState="collapsed"
              onQuote={(quoteText, prompt) => {
                const trimmed = quoteText.trim();
                if (!trimmed) return;
                setPendingQuote({ seq: ++quoteSeq, text: trimmed, prompt: prompt?.trim() || undefined });
              }}
              onEditPrompt={(nextDraft) => {
                const trimmed = nextDraft.trim();
                if (!trimmed) return;
                setPendingDraft({ seq: ++draftSeq, text: trimmed, mode: 'replace' });
              }}
              onRetryPrompt={(promptText) => {
                void sendPromptFromComposer(promptText, { mentions: [], images: [] });
              }}
              onAnswerQuestion={(answerText) => {
                void sendPromptFromComposer(answerText, { mentions: [], images: [] });
              }}
            />
          </ChatHostProvider>
        </Show>

        <Show when={activeSessionId()}>
          <ActiveStepsBar turns={mappedTurns()} />
          <ChatHostProvider host={{ workspaceName: () => activeWorkspaceName() || null }}>
            <Composer
              isStreaming={streaming()}
              agentId={agentId()}
              availableAgents={[
                { id: 'agy', name: 'Antigravity', shortName: 'agy' },
                { id: 'pi', name: 'Pi', shortName: 'pi' },
              ]}
              connectionState={wsConnected() ? 'ready' : 'connecting'}
              sessionConfig={sessionConfig() as unknown as SharedSessionConfigState | null}
              contextUsage={null}
              quota={null}
              keepaliveStatus={null}
              showTelemetry={false}
              reviewComments={[]}
              queuedPrompts={[]}
              pendingQuote={pendingQuote()}
              onPendingQuoteHandled={() => setPendingQuote(null)}
              pendingDraft={pendingDraft()}
              onPendingDraftHandled={() => setPendingDraft(null)}
              workspaceFiles={[]}
              historySessions={historySessions()}
              slashItems={slashCommands().map((s) => ({
                ...s,
                kind: s.kind ?? 'command',
                description: s.description ?? '',
              }))}
              onSend={(text, options) => {
                void sendPromptFromComposer(text, options);
              }}
              onQueue={(text, options) => {
                void sendPromptFromComposer(text, options);
              }}
              onInterruptAndSend={(text, options) => {
                void stopGeneration().then(() => sendPromptFromComposer(text, options));
              }}
              onRemoveQueued={() => {}}
              onSteerQueued={() => {}}
              onCancel={() => {
                void stopGeneration();
              }}
              onNewSession={() => {
                void createNewChat();
              }}
              onSwitchAgent={(nextAgent) => {
                setAgentId(nextAgent);
                const cwd = selectedCwd();
                if (cwd) {
                  void initWorkspace(cwd, nextAgent);
                }
              }}
              onSetConfigOption={(configId, value) => {
                void handleSetConfigOption(configId, value);
              }}
              onBootstrapConfig={() => {
                void createNewChat();
              }}
              onToggleKeepalivePause={() => {}}
              onRemoveReviewComment={() => {}}
              onClearReviewComments={() => {}}
              onRevealReviewComment={() => {}}
            />
          </ChatHostProvider>
        </Show>
      </section>
    </div>
  );
}
