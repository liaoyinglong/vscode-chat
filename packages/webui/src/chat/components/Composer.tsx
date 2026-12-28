import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, For, onCleanup, onSettled, Show } from 'solid-js';
import type {
  AcpConnectionState,
  AgentDescriptor,
  AgentId,
  ContextUsageState,
  HistorySessionRef,
  HistorySessionSummary,
  KeepaliveSessionStatus,
  ReviewCommentItem,
  SessionConfigState,
  SlashCommandItem,
  UsageQuotaState,
  WorkspaceFileItem,
} from '@vscode-chat/shared/protocol';
import { useChatHost } from '../hostContext';
import type { QueuedPromptItem } from '../types';
import {
  applySafeDropEffect,
  extractDroppedUris,
  isFileOrUriDrag,
  syncImageChips,
  syncMentionChips,
} from '../utils/composerDnd';
import {
  insertImageTokenAtCursor,
  nextImageTokenLabel,
  readImageFile,
  removeImageTokenFromText,
  type PastedImageItem,
} from '../utils/inlineImages';
import {
  BUILTIN_SLASH_COMMANDS,
  detectSlashTrigger,
  filterAndRankSlashItems,
  type SlashTriggerMatch,
} from '../utils/slashTrigger';
import {
  AgyIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  OmpIcon,
  PiIcon,
  PlusIcon,
  SearchIcon,
  StopSquareIcon,
} from './Icons';
import { ImagePreviewModal } from './ImagePreviewModal';
import { TelemetryBar } from './TelemetryBar';

const styles = stylex.create({
  wrapper: {
    position: 'relative',
    width: '100%',
    padding: '8px 16px 12px 16px',
    display: 'flex',
    justifyContent: 'center',
    boxSizing: 'border-box',
  },
  wrapperHero: {
    padding: '0 16px',
  },
  container: {
    position: 'relative',
    width: '100%',
    maxWidth: '740px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  mentionPopup: {
    position: 'absolute',
    bottom: '100%',
    left: 0,
    right: 0,
    marginBottom: '8px',
    maxHeight: '220px',
    overflowY: 'auto',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: 'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.22)',
    padding: '4px',
    zIndex: 30,
  },
  mentionItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    width: '100%',
    textAlign: 'left',
    padding: '6px 10px',
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '12px',
    cursor: 'pointer',
  },
  mentionItemMain: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    flex: 1,
  },
  mentionItemTitle: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  mentionItemBadge: {
    fontSize: '10px',
    lineHeight: '14px',
    padding: '0 5px',
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    flexShrink: 0,
  },
  mentionItemMeta: {
    fontSize: '10px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    flexShrink: 0,
  },
  mentionItemActive: {
    backgroundColor: 'var(--vscode-list-activeSelectionBackground, rgba(59, 130, 246, 0.18))',
  },
  slashPopup: {
    position: 'absolute',
    bottom: '100%',
    left: 0,
    right: 0,
    marginBottom: '8px',
    maxHeight: '260px',
    overflowY: 'auto',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: 'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.22)',
    padding: '4px',
    zIndex: 30,
  },
  slashItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    width: '100%',
    textAlign: 'left',
    padding: '6px 9px',
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12px',
    cursor: 'pointer',
  },
  slashItemLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    minWidth: 0,
    flexShrink: 0,
    maxWidth: '52%',
  },
  slashItemName: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '12px',
    fontWeight: 500,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  slashBadge: {
    fontSize: '10px',
    lineHeight: 1.2,
    padding: '1px 5px',
    borderRadius: '999px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    flexShrink: 0,
  },
  slashBadgeSkill: {
    backgroundColor: 'color-mix(in srgb, var(--vscode-textLink-foreground, #3b82f6) 16%, transparent)',
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
  },
  slashItemDesc: {
    flex: 1,
    minWidth: 0,
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    textAlign: 'right',
  },
  card: {
    position: 'relative',
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '12px 14px 10px 14px',
    borderRadius: '14px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    backgroundColor: 'var(--vscode-input-background, var(--vscode-editorWidget-background, rgba(128, 128, 128, 0.06)))',
    boxShadow: '0 1px 4px rgba(0, 0, 0, 0.04)',
    boxSizing: 'border-box',
    transition: 'border-color 150ms ease, box-shadow 150ms ease',
  },
  cardFocused: {
    borderColor: 'color-mix(in srgb, var(--vscode-focusBorder, #3b82f6) 75%, transparent)',
    boxShadow: '0 0 0 3px color-mix(in srgb, var(--vscode-focusBorder, #3b82f6) 10%, transparent), 0 2px 8px rgba(0, 0, 0, 0.04)',
  },
  cardDragging: {
    borderColor: 'var(--vscode-focusBorder, #3b82f6)',
    borderStyle: 'dashed',
  },
  dropOverlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 1000,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    boxSizing: 'border-box',
    pointerEvents: 'none',
    backgroundColor: 'color-mix(in srgb, var(--vscode-editor-background, #18181b) 72%, transparent)',
    backdropFilter: 'blur(2px)',
  },
  dropOverlayBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    borderRadius: '12px',
    borderWidth: '1.5px',
    borderStyle: 'dashed',
    borderColor: 'var(--vscode-focusBorder, #3b82f6)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-focusBorder, #3b82f6) 8%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '13px',
    fontWeight: 500,
  },
  contextRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px',
  },
  imageChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '2px 6px 2px 3px',
    borderRadius: '8px',
    fontSize: '11px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: 'rgba(128, 128, 128, 0.08)',
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  imagePreviewTrigger: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: 0,
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
  },
  imageThumb: {
    width: '22px',
    height: '22px',
    borderRadius: '5px',
    objectFit: 'cover',
    display: 'block',
    flexShrink: 0,
  },
  imageTokenLabel: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '2px 8px',
    borderRadius: '999px',
    fontSize: '11px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: 'rgba(128, 128, 128, 0.08)',
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  chipDismiss: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    cursor: 'pointer',
    padding: '1px',
    borderRadius: '4px',
  },
  reviewBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '6px 8px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 5%, transparent)',
  },
  reviewHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  reviewTitle: {
    fontSize: '11px',
    fontWeight: 600,
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
  },
  reviewClearBtn: {
    fontSize: '11px',
    padding: '1px 6px',
    borderRadius: '5px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #a1a1aa)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    cursor: 'pointer',
  },
  reviewList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    maxHeight: '132px',
    overflowY: 'auto',
  },
  reviewItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    borderRadius: '6px',
    padding: '3px 5px',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 8%, transparent)',
    },
  },
  reviewJumpBtn: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    textAlign: 'left',
    padding: 0,
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
  },
  reviewLoc: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  reviewBody: {
    flex: 1,
    minWidth: 0,
    fontSize: '12px',
    color: 'var(--vscode-foreground, #e4e4e7)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  queueActionBtn: {
    fontSize: '11px',
    padding: '1px 6px',
    borderRadius: '5px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  steerBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '26px',
    padding: '0 8px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '11px',
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  queueSendBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '26px',
    padding: '0 9px',
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'var(--vscode-button-background, #3b82f6)',
    color: 'var(--vscode-button-foreground, #ffffff)',
    fontSize: '11px',
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  editorWrap: {
    position: 'relative',
    width: '100%',
  },
  backdrop: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    padding: 0,
    margin: 0,
    borderWidth: 0,
    borderStyle: 'none',
    boxSizing: 'border-box',
    overflow: 'hidden',
    pointerEvents: 'none',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    wordWrap: 'break-word',
    fontFamily: 'var(--vscode-font-family, system-ui, sans-serif)',
    fontSize: 'var(--chat-font-size, 14px)',
    lineHeight: 1.5,
    letterSpacing: 'normal',
    wordSpacing: 'normal',
    color: 'var(--vscode-input-foreground, var(--vscode-foreground, #e4e4e7))',
  },
  tokenSkill: {
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-textLink-foreground, #3b82f6) 16%, transparent)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--vscode-textLink-foreground, #3b82f6) 16%, transparent)',
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
  },
  tokenCommand: {
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  tokenMention: {
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-charts-green, #10b981) 15%, transparent)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--vscode-charts-green, #10b981) 15%, transparent)',
    color: 'var(--vscode-charts-green, #10b981)',
  },
  tokenImage: {
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-charts-purple, #a855f7) 15%, transparent)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--vscode-charts-purple, #a855f7) 15%, transparent)',
    color: 'var(--vscode-charts-purple, #a855f7)',
  },
  textarea: {
    position: 'relative',
    display: 'block',
    width: '100%',
    resize: 'none',
    borderWidth: 0,
    borderStyle: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: 'transparent',
    caretColor: 'var(--vscode-input-foreground, var(--vscode-foreground, #e4e4e7))',
    fontFamily: 'var(--vscode-font-family, system-ui, sans-serif)',
    fontSize: 'var(--chat-font-size, 14px)',
    lineHeight: 1.5,
    letterSpacing: 'normal',
    wordSpacing: 'normal',
    minHeight: '40px',
    maxHeight: '180px',
    padding: 0,
    margin: 0,
    boxSizing: 'border-box',
    overflowY: 'auto',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    wordWrap: 'break-word',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    paddingTop: '2px',
  },
  footerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    minWidth: 0,
    flex: 1,
  },
  hiddenFileInput: {
    display: 'none',
  },
  attachBtn: {
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    width: '26px',
    height: '26px',
    padding: 0,
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'background-color 120ms ease, color 120ms ease',
    '@media (max-width: 760px)': {
      display: 'inline-flex',
    },
    '@media (pointer: coarse)': {
      display: 'inline-flex',
    },
  },
  pickerWrap: {
    position: {
      default: 'relative',
      '@media (max-width: 760px)': 'static',
    },
    display: 'inline-flex',
    alignItems: 'center',
    minWidth: 0,
  },
  effortPickerWrap: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
  },
  footerDivider: {
    width: '1px',
    height: '12px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    margin: '0 2px',
    flexShrink: 0,
  },
  footerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  modelBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    maxWidth: '100%',
    height: '26px',
    padding: '0 8px',
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    },
    color: {
      default: 'var(--vscode-foreground, #e4e4e7)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    transition: 'background-color 120ms ease, color 120ms ease',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  effortBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '26px',
    padding: '0 7px',
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    transition: 'background-color 120ms ease, color 120ms ease',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  pickerBtnOpen: {
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  modelNameText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  sparkIcon: {
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
  },
  modelMenu: {
    position: 'absolute',
    bottom: 'calc(100% + 8px)',
    left: 0,
    right: {
      default: 'auto',
      '@media (max-width: 760px)': 0,
    },
    width: {
      default: 'min(460px, calc(100vw - 28px))',
      '@media (max-width: 760px)': 'auto',
    },
    height: {
      default: '290px',
      '@media (max-width: 760px)': 'auto',
    },
    maxHeight: {
      default: 'none',
      '@media (max-width: 760px)': 'min(420px, calc(var(--vv-height, 100dvh) - 160px))',
    },
    borderRadius: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: 'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
    zIndex: 40,
    display: 'flex',
    flexDirection: {
      default: 'row',
      '@media (max-width: 760px)': 'column',
    },
    overflow: 'hidden',
  },
  agentRail: {
    width: {
      default: '42px',
      '@media (max-width: 760px)': 'auto',
    },
    flexShrink: 0,
    display: 'flex',
    flexDirection: {
      default: 'column',
      '@media (max-width: 760px)': 'row',
    },
    alignItems: 'center',
    padding: {
      default: '8px 4px',
      '@media (max-width: 760px)': '6px 8px',
    },
    gap: '6px',
    borderRightWidth: {
      default: '1px',
      '@media (max-width: 760px)': 0,
    },
    borderRightStyle: 'solid',
    borderRightColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    borderBottomWidth: {
      default: 0,
      '@media (max-width: 760px)': '1px',
    },
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 3%, transparent)',
  },
  agentRailBtn: {
    position: 'relative',
    width: '32px',
    height: '32px',
    borderRadius: '8px',
    borderWidth: 0,
    borderStyle: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    },
    transition: 'background-color 120ms ease, color 120ms ease',
  },
  agentRailBtnActive: {
    backgroundColor: 'color-mix(in srgb, var(--vscode-focusBorder, #3b82f6) 15%, transparent)',
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
  },
  modelColumn: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    borderRightWidth: {
      default: '1px',
      '@media (max-width: 760px)': 0,
    },
    borderRightStyle: 'solid',
    borderRightColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    borderBottomWidth: {
      default: 0,
      '@media (max-width: 760px)': '1px',
    },
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
  },
  searchBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '8px 10px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  searchInput: {
    width: '100%',
    borderWidth: 0,
    borderStyle: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12px',
    padding: 0,
  },
  modelList: {
    flex: 1,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    maxHeight: {
      default: 'none',
      '@media (max-width: 760px)': '220px',
    },
    padding: '5px',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  effortColumn: {
    width: {
      default: '132px',
      '@media (max-width: 760px)': 'auto',
    },
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  effortColumnHeader: {
    fontSize: '11px',
    fontWeight: 600,
    color: 'var(--vscode-descriptionForeground, #71717a)',
    padding: {
      default: '9px 10px',
      '@media (max-width: 760px)': '6px 10px 2px 10px',
    },
    borderBottomWidth: {
      default: '1px',
      '@media (max-width: 760px)': 0,
    },
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    whiteSpace: 'nowrap',
  },
  effortList: {
    flex: 1,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    padding: '5px',
    display: 'flex',
    flexDirection: {
      default: 'column',
      '@media (max-width: 760px)': 'row',
    },
    flexWrap: {
      default: 'nowrap',
      '@media (max-width: 760px)': 'wrap',
    },
    gap: {
      default: '2px',
      '@media (max-width: 760px)': '4px',
    },
  },
  effortItem: {
    width: {
      default: '100%',
      '@media (max-width: 760px)': 'auto',
    },
    gap: '6px',
  },
  menuItemLeft: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    flex: 1,
  },
  menuItemText: {
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  menuSectionLabel: {
    fontSize: '11px',
    fontWeight: 600,
    color: 'var(--vscode-descriptionForeground, #71717a)',
    padding: '4px 8px 2px 8px',
  },
  menuStatus: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 8px',
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  menuRetryBtn: {
    padding: '2px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '11px',
    cursor: 'pointer',
  },
  menuItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    textAlign: 'left',
    padding: '5px 8px',
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'rgba(128, 128, 128, 0.12)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12px',
    cursor: 'pointer',
  },
  menuItemSelected: {
    backgroundColor: 'var(--vscode-list-activeSelectionBackground, rgba(59, 130, 246, 0.18))',
    fontWeight: 600,
  },
  effortPills: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '4px',
    padding: '2px 6px 4px 6px',
  },
  effortPill: {
    padding: '3px 9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    backgroundColor: 'transparent',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '11px',
    cursor: 'pointer',
  },
  effortPillActive: {
    backgroundColor: 'var(--vscode-button-background, #2563eb)',
    borderColor: 'transparent',
    color: 'var(--vscode-button-foreground, #ffffff)',
  },
  sendBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '28px',
    height: '28px',
    padding: 0,
    borderRadius: '999px',
    borderWidth: 0,
    borderStyle: 'none',
    cursor: 'pointer',
    color: 'var(--vscode-button-foreground, #ffffff)',
    backgroundColor: 'var(--vscode-button-background, #2563eb)',
    opacity: {
      default: 1,
      ':hover': 0.88,
    },
    transition: 'opacity 120ms ease, background-color 120ms ease',
  },
  sendBtnDisabled: {
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    opacity: 1,
    cursor: 'default',
  },
  stopBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '5px',
    height: '28px',
    padding: '0 10px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-errorForeground, rgba(239, 68, 68, 0.4))',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 500,
    color: 'var(--vscode-errorForeground, #ef4444)',
    backgroundColor: 'var(--vscode-inputValidation-errorBackground, rgba(239, 68, 68, 0.12))',
  },
});

interface MentionMatch {
  kind: 'file' | 'history';
  startIndex: number;
  query: string;
}

function findMentionAtCursor(value: string, cursorPos: number): MentionMatch | null {
  const before = value.slice(0, cursorPos);
  const historyMatch = /(?:^|\s)(@@([^\s@]*))$/.exec(before);
  if (historyMatch) {
    return {
      kind: 'history',
      startIndex: before.lastIndexOf('@@'),
      query: historyMatch[2] ?? '',
    };
  }
  const fileMatch = /(?:^|\s)(@([^\s@]*))$/.exec(before);
  if (!fileMatch) {
    return null;
  }
  return {
    kind: 'file',
    startIndex: before.lastIndexOf('@'),
    query: fileMatch[2] ?? '',
  };
}

type HighlightTokenKind = 'text' | 'skill' | 'command' | 'mention' | 'image';

interface HighlightSegment {
  text: string;
  kind: HighlightTokenKind;
}

function tokenizeComposerText(
  text: string,
  options: {
    skillNames: ReadonlySet<string>;
    commandNames: ReadonlySet<string>;
    mentions: ReadonlySet<string>;
    imageTokens: ReadonlySet<string>;
  }
): HighlightSegment[] {
  if (!text) {
    return [];
  }
  const segments: HighlightSegment[] = [];
  const tokenPattern = /(\[#image\d+\]|[^\s,;:!?)"'\]}>，。；：！？]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushSegment = (segmentText: string, kind: HighlightTokenKind) => {
    if (!segmentText) {
      return;
    }
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += segmentText;
    } else {
      segments.push({ text: segmentText, kind });
    }
  };

  while ((match = tokenPattern.exec(text)) !== null) {
    const word = match[1];
    const start = match.index;
    if (start > lastIndex) {
      pushSegment(text.slice(lastIndex, start), 'text');
    }

    let kind: HighlightTokenKind = 'text';
    if (word.startsWith('/skill:') && word.length > '/skill:'.length) {
      kind = 'skill';
    } else if (word.startsWith('/') && word.length > 1 && !/[/\\]/.test(word.slice(1))) {
      const name = word.slice(1).toLowerCase();
      if (options.skillNames.has(name)) {
        kind = 'skill';
      } else if (
        options.commandNames.has(name) &&
        text.slice(0, start).trim().length === 0
      ) {
        kind = 'command';
      }
    } else if (word.startsWith('@') && options.mentions.has(word.slice(1))) {
      kind = 'mention';
    } else if (options.imageTokens.has(word)) {
      kind = 'image';
    }

    pushSegment(word, kind);
    lastIndex = start + word.length;
  }

  if (lastIndex < text.length) {
    pushSegment(text.slice(lastIndex), 'text');
  }
  if (text.endsWith('\n')) {
    pushSegment('\u200b', 'text');
  }
  return segments;
}

type MentionOption =
  | { kind: 'history'; session: HistorySessionSummary }
  | { kind: 'file'; file: WorkspaceFileItem };

function formatHistoryAge(updatedAt: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000));
  if (diffSec < 60) return 'now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function Composer(props: {
  isHero?: boolean;
  isStreaming: boolean;
  agentId: AgentId;
  availableAgents: AgentDescriptor[];
  connectionState: AcpConnectionState;
  connectionError?: string;
  sessionConfig: SessionConfigState | null;
  defaultModel?: string;
  defaultEffort?: string;
  contextUsage: ContextUsageState | null;
  quota: UsageQuotaState | null;
  keepaliveStatus: KeepaliveSessionStatus | null;
  showTelemetry?: boolean;
  reviewComments: ReviewCommentItem[];
  queuedPrompts: QueuedPromptItem[];
  pendingQuote?: { seq: number; text: string; prompt?: string } | null;
  onPendingQuoteHandled?: () => void;
  pendingDraft?: { seq: number; text: string; mode?: 'replace' | 'insert' } | null;
  onPendingDraftHandled?: () => void;
  focusRequest?: number;
  onFocusRequestHandled?: () => void;
  workspaceFiles: WorkspaceFileItem[];
  historySessions?: HistorySessionSummary[];
  slashItems: SlashCommandItem[];
  onSend: (
    text: string,
    options: {
      mentions: string[];
      reviewCommentIds?: string[];
      historyRefs?: HistorySessionRef[];
      images: PastedImageItem[];
    }
  ) => void;
  onQueue: (
    text: string,
    options: {
      mentions: string[];
      reviewCommentIds?: string[];
      historyRefs?: HistorySessionRef[];
      images: PastedImageItem[];
    }
  ) => void;
  onInterruptAndSend: (
    text: string,
    options: {
      mentions: string[];
      reviewCommentIds?: string[];
      historyRefs?: HistorySessionRef[];
      images: PastedImageItem[];
    }
  ) => void;
  onRemoveQueued: (id: string) => void;
  onSteerQueued: (id: string) => void;
  onCancel: () => void;
  onNewSession: () => void;
  onSwitchAgent: (agentId: AgentId, ensureConfig?: boolean) => void;
  onSetConfigOption: (configId: string, value: string) => void;
  onBootstrapConfig: () => void;
  onToggleKeepalivePause: () => void;
  onRemoveReviewComment: (id: string) => void;
  onClearReviewComments: () => void;
  onRevealReviewComment: (id: string) => void;
}) {
  const host = useChatHost();
  const [text, setText] = createSignal('');
  const [mentions, setMentions] = createSignal<string[]>([]);
  const [historyRefs, setHistoryRefs] = createSignal<HistorySessionRef[]>([]);
  const [images, setImages] = createSignal<PastedImageItem[]>([]);
  const [previewIndex, setPreviewIndex] = createSignal<number | null>(null);
  const [pasteError, setPasteError] = createSignal<string | null>(null);
  const [isDragging, setIsDragging] = createSignal(false);
  const [mentionMatch, setMentionMatch] = createSignal<MentionMatch | null>(null);
  const [slashMatch, setSlashMatch] = createSignal<SlashTriggerMatch | null>(null);
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [slashSelectedIndex, setSlashSelectedIndex] = createSignal(0);
  const [pickerOpen, setPickerOpen] = createSignal(false);
  const [modelQuery, setModelQuery] = createSignal('');
  const [focused, setFocused] = createSignal(false);

  let textareaRef: HTMLTextAreaElement | undefined;
  let backdropRef: HTMLDivElement | undefined;
  let pickerGroupRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;
  let slashPopupRef: HTMLDivElement | undefined;
  let mentionPopupRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  let focusScrollTimer: number | undefined;

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (pickerOpen() && pickerGroupRef && !pickerGroupRef.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pickerOpen()) {
        setPickerOpen(false);
      }
    };
    let isInternalDrag = false;
    const resetDrag = () => {
      isInternalDrag = false;
      setIsDragging(false);
    };
    const onDocumentDragStart = () => {
      isInternalDrag = true;
    };
    const onWindowDragEnter = (e: DragEvent) => {
      if (isInternalDrag && !isFileOrUriDrag(e.dataTransfer) && !e.shiftKey) {
        return;
      }
      isInternalDrag = false;
      e.preventDefault();
      applySafeDropEffect(e.dataTransfer);
      setIsDragging(true);
    };
    const onWindowDragOver = (e: DragEvent) => {
      if (isInternalDrag && !isFileOrUriDrag(e.dataTransfer) && !e.shiftKey) {
        return;
      }
      isInternalDrag = false;
      e.preventDefault();
      applySafeDropEffect(e.dataTransfer);
      setIsDragging(true);
    };
    const onWindowDragLeave = (e: DragEvent) => {
      if (isInternalDrag) {
        return;
      }
      const outsideViewport =
        e.clientX <= 0 ||
        e.clientY <= 0 ||
        e.clientX >= window.innerWidth ||
        e.clientY >= window.innerHeight;
      const leftRoot =
        (e.target === document || e.target === document.documentElement) &&
        e.relatedTarget === null;
      if (outsideViewport || leftRoot) {
        resetDrag();
      }
    };
    const onWindowDrop = (e: DragEvent) => {
      const wasInternal = isInternalDrag;
      resetDrag();
      if (wasInternal) {
        return;
      }
      handleFileDrop(e);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('dragstart', onDocumentDragStart, true);
    window.addEventListener('dragenter', onWindowDragEnter, true);
    window.addEventListener('dragover', onWindowDragOver, true);
    window.addEventListener('dragleave', onWindowDragLeave, true);
    window.addEventListener('drop', onWindowDrop, true);
    window.addEventListener('dragend', resetDrag, true);
    window.addEventListener('blur', resetDrag);
    window.addEventListener('pointerdown', resetDrag, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('dragstart', onDocumentDragStart, true);
      window.removeEventListener('dragenter', onWindowDragEnter, true);
      window.removeEventListener('dragover', onWindowDragOver, true);
      window.removeEventListener('dragleave', onWindowDragLeave, true);
      window.removeEventListener('drop', onWindowDrop, true);
      window.removeEventListener('dragend', resetDrag, true);
      window.removeEventListener('blur', resetDrag);
      window.removeEventListener('pointerdown', resetDrag, true);
    };
  });

  let lastHandledQuoteSeq = 0;
  createEffect(
    () => props.pendingQuote,
    (incoming) => {
      if (!incoming || incoming.seq === lastHandledQuoteSeq) {
        return;
      }
      lastHandledQuoteSeq = incoming.seq;
      const quotedBlock = incoming.text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      const current = text();
      const start =
        textareaRef && document.activeElement === textareaRef
          ? (textareaRef.selectionStart ?? current.length)
          : current.length;
      const end =
        textareaRef && document.activeElement === textareaRef
          ? (textareaRef.selectionEnd ?? start)
          : current.length;
      const before = current.slice(0, start);
      const after = current.slice(end);
      const leadingSep =
        before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
      const suffix = incoming.prompt?.trim() ? `${incoming.prompt.trim()} ` : '';
      const inserted = `${leadingSep}${quotedBlock}\n\n${suffix}`;
      const nextValue = `${before}${inserted}${after}`;
      const nextCursor = before.length + inserted.length;
      setText(nextValue);
      props.onPendingQuoteHandled?.();
      queueMicrotask(() => {
        if (!textareaRef) {
          return;
        }
        resize();
        textareaRef.focus();
        textareaRef.setSelectionRange(nextCursor, nextCursor);
        textareaRef.scrollTop = textareaRef.scrollHeight;
      });
    }
  );

  let lastHandledDraftSeq = 0;
  createEffect(
    () => props.pendingDraft,
    (incoming) => {
      if (!incoming || incoming.seq === lastHandledDraftSeq) {
        return;
      }
      lastHandledDraftSeq = incoming.seq;
      let nextText = incoming.text;
      if (incoming.mode === 'insert') {
        const base = text().trimEnd();
        nextText = base ? `${base} ${incoming.text} ` : `${incoming.text} `;
      }
      setText(nextText);
      props.onPendingDraftHandled?.();
      queueMicrotask(() => {
        if (!textareaRef) {
          return;
        }
        resize();
        textareaRef.focus();
        const end = nextText.length;
        textareaRef.setSelectionRange(end, end);
        textareaRef.scrollTop = textareaRef.scrollHeight;
      });
    }
  );

  let lastHandledFocusSeq = 0;
  createEffect(
    () => props.focusRequest,
    (seq) => {
      if (!seq || seq === lastHandledFocusSeq) {
        return;
      }
      lastHandledFocusSeq = seq;
      queueMicrotask(() => {
        if (!textareaRef) {
          return;
        }
        textareaRef.focus();
        props.onFocusRequestHandled?.();
      });
    }
  );

  createEffect(
    () => text(),
    (current) => {
      setMentions((prev) => syncMentionChips(prev, current));
      setImages((prev) => syncImageChips(prev, current));
    }
  );

  const syncBackdropMetrics = () => {
    if (!textareaRef || !backdropRef) {
      return;
    }
    const scrollbarWidth = Math.max(0, textareaRef.offsetWidth - textareaRef.clientWidth);
    backdropRef.style.paddingRight = `${scrollbarWidth}px`;
    backdropRef.scrollTop = textareaRef.scrollTop;
  };

  const resize = () => {
    if (!textareaRef) {
      return;
    }
    textareaRef.style.height = 'auto';
    textareaRef.style.height = `${Math.min(textareaRef.scrollHeight, 180)}px`;
    syncBackdropMetrics();
  };

  const highlightedSegments = () => {
    const skillNames = new Set<string>();
    const commandNames = new Set<string>(
      BUILTIN_SLASH_COMMANDS.map((item) => item.name.toLowerCase())
    );
    for (const item of props.slashItems) {
      const clean = item.name.replace(/^\/+/, '').replace(/^skill:/i, '').toLowerCase();
      if (item.kind === 'skill') {
        skillNames.add(clean);
      } else {
        commandNames.add(clean);
      }
    }
    return tokenizeComposerText(text(), {
      skillNames,
      commandNames,
      mentions: new Set(mentions()),
      imageTokens: new Set(images().map((img) => img.token)),
    });
  };

  const updateTriggers = (currentText?: string) => {
    if (!textareaRef) {
      setMentionMatch(null);
      setSlashMatch(null);
      return;
    }
    const value = currentText ?? textareaRef.value;
    const cursor = textareaRef.selectionStart ?? value.length;

    const sMatch = detectSlashTrigger(value, cursor);
    setSlashMatch(sMatch);
    if (sMatch) {
      setSlashSelectedIndex(0);
      setMentionMatch(null);
      return;
    }

    const match = findMentionAtCursor(value, cursor);
    setMentionMatch(match);
    if (match) {
      setSelectedIndex(0);
      if (match.kind === 'file') {
        host.searchFiles?.(match.query);
      }
    }
  };

  const matchedSlashItems = () => {
    const match = slashMatch();
    if (!match) {
      return [];
    }
    const builtinNames = new Set(
      BUILTIN_SLASH_COMMANDS.map((item) => item.name.toLowerCase())
    );
    const merged = [
      ...BUILTIN_SLASH_COMMANDS,
      ...props.slashItems.filter(
        (item) => !(item.kind === 'command' && builtinNames.has(item.name.toLowerCase()))
      ),
    ];
    return filterAndRankSlashItems(merged, match, 20);
  };

  const showSlashPopup = () => slashMatch() !== null && matchedSlashItems().length > 0;

  createEffect(
    () => ({
      idx: slashSelectedIndex(),
      open: showSlashPopup(),
    }),
    ({ idx, open }) => {
      if (!open || !slashPopupRef) {
        return;
      }
      const activeEl = slashPopupRef.querySelector<HTMLElement>(`[data-slash-idx="${idx}"]`);
      activeEl?.scrollIntoView({ block: 'nearest' });
    }
  );

  createEffect(
    () => ({
      idx: selectedIndex(),
      open: showMentionPopup(),
    }),
    ({ idx, open }) => {
      if (!open || !mentionPopupRef) {
        return;
      }
      const activeEl = mentionPopupRef.querySelector<HTMLElement>(`[data-mention-idx="${idx}"]`);
      activeEl?.scrollIntoView({ block: 'nearest' });
    }
  );

  const applySlashItem = (item: SlashCommandItem) => {
    const match = slashMatch();
    if (!match) {
      return;
    }
    if (item.source === 'builtin' && item.name === 'new' && match.isAtPromptStart) {
      clearDraft();
      props.onNewSession();
      return;
    }
    const insertToken =
      item.insertText ??
      (item.kind === 'skill' ? `/skill:${item.name}` : `/${item.name}`);
    const before = text().slice(0, match.rangeStart);
    const after = text().slice(match.rangeEnd);
    const trailingSpace = after.startsWith(' ') ? '' : ' ';
    const nextText = `${before}${insertToken}${trailingSpace}${after}`;
    const nextCursor = before.length + insertToken.length + trailingSpace.length;
    setText(nextText);
    setSlashMatch(null);
    queueMicrotask(() => {
      if (!textareaRef) {
        return;
      }
      resize();
      textareaRef.focus();
      textareaRef.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const applyMention = (option: MentionOption) => {
    const match = mentionMatch();
    if (!match || !textareaRef) {
      return;
    }
    const cursor = textareaRef.selectionStart ?? text().length;
    const current = text();

    if (option.kind === 'history') {
      const before = current.slice(0, match.startIndex);
      const after = current.slice(cursor);
      const nextValue =
        before.endsWith(' ') && after.startsWith(' ')
          ? `${before}${after.slice(1)}`
          : `${before}${after}`;
      setText(nextValue);
      setHistoryRefs((prev) =>
        prev.some(
          (item) =>
            item.sessionId === option.session.sessionId &&
            item.agentId === option.session.agentId
        )
          ? prev
          : [
              ...prev,
              {
                sessionId: option.session.sessionId,
                agentId: option.session.agentId,
                title: option.session.title,
              },
            ]
      );
      setMentionMatch(null);
      resize();
      queueMicrotask(() => {
        if (!textareaRef) {
          return;
        }
        textareaRef.focus();
        textareaRef.setSelectionRange(before.length, before.length);
      });
      return;
    }

    const file = option.file;
    const inserted = `@${file.relativePath} `;
    const nextValue =
      current.slice(0, match.startIndex) + inserted + current.slice(cursor);
    setText(nextValue);
    setMentions((prev) =>
      prev.includes(file.relativePath) ? prev : [...prev, file.relativePath]
    );
    setMentionMatch(null);
    resize();
    queueMicrotask(() => {
      if (!textareaRef) {
        return;
      }
      const nextPos = match.startIndex + inserted.length;
      textareaRef.focus();
      textareaRef.setSelectionRange(nextPos, nextPos);
    });
  };

  const insertMentions = (files: string[]) => {
    if (files.length === 0) {
      return;
    }
    setMentions((prev) => {
      const next = [...prev];
      for (const file of files) {
        if (!next.includes(file)) {
          next.push(file);
        }
      }
      return next;
    });

    const current = text();
    const start = textareaRef?.selectionStart ?? current.length;
    const end = textareaRef?.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const leadingSpace = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
    const tokens = files.map((file) => `@${file}`).join(' ');
    const trailingSpace = after.length > 0 && !/^\s/.test(after) ? ' ' : ' ';
    const inserted = `${leadingSpace}${tokens}${trailingSpace}`;
    const nextValue = `${before}${inserted}${after}`;
    const nextPos = before.length + inserted.length;

    setText(nextValue);
    setPasteError(null);
    resize();
    queueMicrotask(() => {
      if (!textareaRef) {
        return;
      }
      textareaRef.focus();
      textareaRef.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleFileDrop = (e: DragEvent) => {
    const dt = e.dataTransfer;
    const droppedFiles = Array.from(dt?.files ?? []);
    const imageFiles = droppedFiles.filter((f) => f.type.startsWith('image/'));
    const uris = extractDroppedUris(dt);

    if (imageFiles.length === 0 && uris.length === 0 && !isFileOrUriDrag(dt)) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    if (imageFiles.length > 0) {
      void attachImageFiles(imageFiles);
    }

    const nonImageFileNames = droppedFiles
      .filter((f) => !f.type.startsWith('image/'))
      .map((f) => f.name)
      .filter(Boolean);

    if (uris.length > 0 || (nonImageFileNames.length > 0 && host.resolveDroppedFiles)) {
      host.resolveDroppedFiles?.({
        uris,
        ...(nonImageFileNames.length > 0 ? { fileNames: nonImageFileNames } : {}),
      });
      return;
    }

    if (imageFiles.length === 0) {
      const hasNonImageFiles = nonImageFileNames.length > 0;
      const types = Array.from(dt?.types ?? []).join(', ') || 'empty';
      setPasteError(
        hasNonImageFiles
          ? '无法获取 Finder 拖入的非图片文件路径（受 VS Code Webview 沙箱限制）。请从 VS Code 资源管理器按住 Shift 拖入，或使用 @ 引用文件。'
          : `未从拖入内容中解析到文件路径（types: ${types}）。`
      );
    }
  };

  const stopDroppedListener = host.onDroppedFilesResolved?.((result) => {
    if (result.files.length > 0) {
      insertMentions(result.files);
    } else if (result.error) {
      setPasteError(result.error);
    }
  });
  if (stopDroppedListener) {
    onCleanup(stopDroppedListener);
  }

  const attachImageFiles = async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      return;
    }

    let currentText = text();
    let cursorStart = textareaRef?.selectionStart ?? currentText.length;
    let cursorEnd = textareaRef?.selectionEnd ?? currentText.length;
    let currentImages = [...images()];

    setPasteError(null);
    for (const file of imageFiles) {
      try {
        const encoded = await readImageFile(file);
        const token = nextImageTokenLabel(currentImages);
        const item: PastedImageItem = {
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          token,
          mimeType: encoded.mimeType,
          data: encoded.data,
          dataUrl: encoded.dataUrl,
          name: encoded.name,
        };
        const inserted = insertImageTokenAtCursor(currentText, cursorStart, cursorEnd, token);
        currentText = inserted.nextValue;
        cursorStart = inserted.nextCursor;
        cursorEnd = inserted.nextCursor;
        currentImages = [...currentImages, item];
      } catch (err) {
        setPasteError(err instanceof Error ? err.message : 'Failed to read pasted image');
      }
    }

    setImages(currentImages);
    setText(currentText);
    resize();
    queueMicrotask(() => {
      if (!textareaRef) {
        return;
      }
      textareaRef.focus();
      textareaRef.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const removeImage = (item: PastedImageItem) => {
    setImages((prev) => prev.filter((img) => img.id !== item.id));
    setText((prev) => removeImageTokenFromText(prev, item.token));
    resize();
  };

  const canSend = () =>
    text().trim().length > 0 || images().length > 0 || props.reviewComments.length > 0;

  const clearDraft = () => {
    setText('');
    setMentions([]);
    setHistoryRefs([]);
    setImages([]);
    setMentionMatch(null);
    setSlashMatch(null);
    if (textareaRef) {
      textareaRef.style.height = '40px';
    }
  };

  const submit = (mode: 'default' | 'interrupt' = 'default') => {
    const value = text().trim();
    if (value === '/new') {
      clearDraft();
      props.onNewSession();
      return;
    }
    const attachedImages = images();
    const reviewCommentIds = props.reviewComments.map((item) => item.id);
    const selectedHistory = historyRefs();
    if (!value && attachedImages.length === 0 && reviewCommentIds.length === 0) {
      return;
    }
    const payload = {
      mentions: mentions(),
      reviewCommentIds,
      ...(selectedHistory.length > 0 ? { historyRefs: selectedHistory } : {}),
      images: attachedImages,
    };
    if (props.isStreaming) {
      if (mode === 'interrupt') {
        props.onInterruptAndSend(value, payload);
      } else {
        props.onQueue(value, payload);
      }
    } else {
      props.onSend(value, payload);
    }
    clearDraft();
  };

  const mentionOptions = (): MentionOption[] => {
    const match = mentionMatch();
    if (!match) {
      return [];
    }
    if (match.kind === 'history') {
      const query = match.query.trim().toLowerCase();
      return (props.historySessions ?? [])
        .filter((session) => {
          if (!query) return true;
          return (
            session.title.toLowerCase().includes(query) ||
            session.agentId.toLowerCase().includes(query)
          );
        })
        .slice(0, 12)
        .map((session) => ({ kind: 'history', session }));
    }

    return props.workspaceFiles.map((file) => ({
      kind: 'file',
      file,
    }));
  };

  const showMentionPopup = () =>
    Boolean(mentionMatch()) && mentionOptions().length > 0;

  const MODEL_DISPLAY_NAMES: Record<string, string> = {
    'gemini-4-neon': 'Gemini 4 Neon',
    'gemini-4-carbon': 'Gemini 4 Carbon',
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
    'gemini-pro-orchestrator-neon': 'Orchestrator (Neon)',
    'gemini-pro-orchestrator': 'Orchestrator (Carbon)',
    'gemini-pro-orchestrator-argon': 'Orchestrator (Argon)',
    'claude-opus-5-5': 'Claude Opus 5.5',
    'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  };

  const modelLabel = () => {
    if (props.sessionConfig?.modelName) {
      return props.sessionConfig.modelName;
    }
    const configured = props.defaultModel?.trim();
    if (configured) {
      return MODEL_DISPLAY_NAMES[configured] ?? configured;
    }
    return 'Default model';
  };
  const effortLabel = () => {
    const raw =
      props.sessionConfig?.effortLabel ??
      props.sessionConfig?.effortId ??
      props.defaultEffort?.trim();
    if (!raw) {
      return 'Default';
    }
    const lower = raw.toLowerCase();
    if (lower === 'medium') return 'med';
    if (lower === 'low') return 'Low';
    if (lower === 'high') return 'High';
    if (lower === 'xhigh') return 'Extra';
    return raw;
  };
  const hasModels = () =>
    Boolean(props.sessionConfig?.availableModels && props.sessionConfig.availableModels.length > 0);
  const hasEfforts = () =>
    Boolean(
      props.sessionConfig?.availableEfforts && props.sessionConfig.availableEfforts.length > 0
    );

  const filteredModels = () => {
    const list = props.sessionConfig?.availableModels ?? [];
    const q = modelQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) => m.name.toLowerCase().includes(q) || m.value.toLowerCase().includes(q)
    );
  };

  const renderAgentIcon = (id: AgentId, size = 13) =>
    id === 'pi' ? <PiIcon size={size} /> : id === 'omp' ? <OmpIcon size={size} /> : <AgyIcon size={size} />;

  const togglePicker = () => {
    const next = !pickerOpen();
    setPickerOpen(next);
    if (next) {
      setModelQuery('');
      if (!hasModels() && !hasEfforts() && props.connectionState !== 'connecting') {
        props.onBootstrapConfig();
      }
      queueMicrotask(() => searchInputRef?.focus());
    }
  };

  return (
    <div {...stylex.attrs(styles.wrapper, props.isHero && styles.wrapperHero)}>
      <Show when={isDragging()}>
        <div {...stylex.attrs(styles.dropOverlay)} aria-hidden="true">
          <div {...stylex.attrs(styles.dropOverlayBox)}>松开以添加到输入框</div>
        </div>
      </Show>
      <div {...stylex.attrs(styles.container)}>
        <Show when={showSlashPopup()}>
          <div ref={slashPopupRef} {...stylex.attrs(styles.slashPopup)} role="listbox">
            <For each={matchedSlashItems()}>
              {(item, index) => (
                <button
                  type="button"
                  role="option"
                  data-slash-idx={index()}
                  aria-selected={index() === slashSelectedIndex() ? 'true' : 'false'}
                  title={item.description || item.name}
                  {...stylex.attrs(
                    styles.slashItem,
                    index() === slashSelectedIndex() && styles.mentionItemActive
                  )}
                  onMouseEnter={() => setSlashSelectedIndex(index())}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlashItem(item);
                  }}
                >
                  <span {...stylex.attrs(styles.slashItemLeft)}>
                    <span {...stylex.attrs(styles.slashItemName)}>
                      {item.insertText ?? `/${item.name}`}
                    </span>
                    <span
                      {...stylex.attrs(
                        styles.slashBadge,
                        item.kind === 'skill' && styles.slashBadgeSkill
                      )}
                    >
                      {item.kind === 'skill' ? 'skill' : 'cmd'}
                    </span>
                  </span>
                  <Show when={item.description}>
                    <span {...stylex.attrs(styles.slashItemDesc)}>{item.description}</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show when={showMentionPopup()}>
          <div ref={mentionPopupRef} {...stylex.attrs(styles.mentionPopup)}>
            <For each={mentionOptions()}>
              {(option, index) => (
                <button
                  type="button"
                  data-mention-idx={index()}
                  {...stylex.attrs(
                    styles.mentionItem,
                    index() === selectedIndex() && styles.mentionItemActive
                  )}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(option);
                  }}
                >
                  {option.kind === 'history' ? (
                    <>
                      <span {...stylex.attrs(styles.mentionItemMain)}>
                        <span {...stylex.attrs(styles.mentionItemBadge)}>
                          {option.session.agentId}
                        </span>
                        <span {...stylex.attrs(styles.mentionItemTitle)}>
                          {option.session.title}
                        </span>
                      </span>
                      <span {...stylex.attrs(styles.mentionItemMeta)}>
                        History · {formatHistoryAge(option.session.updatedAt)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span {...stylex.attrs(styles.mentionItemMain)}>
                        <span {...stylex.attrs(styles.mentionItemTitle)}>
                          {option.file.relativePath}
                        </span>
                      </span>
                      <span {...stylex.attrs(styles.mentionItemMeta)}>File</span>
                    </>
                  )}
                </button>
              )}
            </For>
          </div>
        </Show>

        <div
          {...stylex.attrs(
            styles.card,
            focused() && styles.cardFocused,
            isDragging() && styles.cardDragging
          )}
        >
          <Show when={props.reviewComments.length > 0}>
            <div {...stylex.attrs(styles.reviewBox)}>
              <div {...stylex.attrs(styles.reviewHeader)}>
                <span {...stylex.attrs(styles.reviewTitle)}>
                  待发批注 ({props.reviewComments.length})
                </span>
                <button
                  type="button"
                  {...stylex.attrs(styles.reviewClearBtn)}
                  onClick={() => props.onClearReviewComments()}
                >
                  清空
                </button>
              </div>
              <div {...stylex.attrs(styles.reviewList)}>
                <For each={props.reviewComments}>
                  {(item) => {
                    const loc = () => {
                      const range =
                        item.startLine === item.endLine
                          ? `${item.startLine}`
                          : `${item.startLine}-${item.endLine}`;
                      const side = item.diffSide ? ` (${item.diffSide})` : '';
                      return `${item.relativePath}:${range}${side}`;
                    };
                    return (
                      <div {...stylex.attrs(styles.reviewItem)}>
                        <button
                          type="button"
                          title={`${loc()}\n${item.body}`}
                          {...stylex.attrs(styles.reviewJumpBtn)}
                          onClick={() => props.onRevealReviewComment(item.id)}
                        >
                          <span {...stylex.attrs(styles.reviewLoc)}>{loc()}</span>
                          <span {...stylex.attrs(styles.reviewBody)}>{item.body}</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove review comment ${loc()}`}
                          {...stylex.attrs(styles.chipDismiss)}
                          onClick={() => props.onRemoveReviewComment(item.id)}
                        >
                          <CloseIcon size={10} />
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>

          <Show when={props.queuedPrompts.length > 0}>
            <div {...stylex.attrs(styles.reviewBox)}>
              <div {...stylex.attrs(styles.reviewHeader)}>
                <span {...stylex.attrs(styles.reviewTitle)}>
                  待发送队列 ({props.queuedPrompts.length})
                </span>
              </div>
              <div {...stylex.attrs(styles.reviewList)}>
                <For each={props.queuedPrompts}>
                  {(item, idx) => {
                    const preview = () =>
                      item.text ||
                      (item.reviewCommentIds?.length
                        ? `待发批注 (${item.reviewCommentIds.length})`
                        : item.images?.map((img) => img.token).join(' ') ?? '');
                    return (
                      <div {...stylex.attrs(styles.reviewItem)}>
                        <span {...stylex.attrs(styles.reviewLoc)}>#{idx() + 1}</span>
                        <span {...stylex.attrs(styles.reviewBody)} title={preview()}>
                          {preview()}
                        </span>
                        <button
                          type="button"
                          title="取消当前生成并立即发送此条"
                          {...stylex.attrs(styles.queueActionBtn)}
                          onClick={() => props.onSteerQueued(item.id)}
                        >
                          插话
                        </button>
                        <button
                          type="button"
                          aria-label="Remove queued prompt"
                          {...stylex.attrs(styles.chipDismiss)}
                          onClick={() => props.onRemoveQueued(item.id)}
                        >
                          <CloseIcon size={10} />
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>

          <Show
            when={
              mentions().length > 0 ||
              historyRefs().length > 0 ||
              images().length > 0
            }
          >
            <div {...stylex.attrs(styles.contextRow)}>
              <For each={images()}>
                {(img, index) => (
                  <span {...stylex.attrs(styles.imageChip)} title={img.name ?? img.token}>
                    <button
                      type="button"
                      aria-label={`Preview ${img.token}`}
                      {...stylex.attrs(styles.imagePreviewTrigger)}
                      onClick={() => setPreviewIndex(index())}
                    >
                      <img src={img.dataUrl} alt={img.token} {...stylex.attrs(styles.imageThumb)} />
                      <span {...stylex.attrs(styles.imageTokenLabel)}>{img.token}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${img.token}`}
                      {...stylex.attrs(styles.chipDismiss)}
                      onClick={() => removeImage(img)}
                    >
                      <CloseIcon size={10} />
                    </button>
                  </span>
                )}
              </For>
              <For each={historyRefs()}>
                {(ref) => (
                  <span {...stylex.attrs(styles.chip)} title={`${ref.agentId}: ${ref.title}`}>
                    <span>@{ref.agentId}: {ref.title}</span>
                    <button
                      type="button"
                      aria-label={`Remove history ${ref.title}`}
                      {...stylex.attrs(styles.chipDismiss)}
                      onClick={() =>
                        setHistoryRefs((prev) =>
                          prev.filter(
                            (item) =>
                              !(item.sessionId === ref.sessionId && item.agentId === ref.agentId)
                          )
                        )
                      }
                    >
                      <CloseIcon size={10} />
                    </button>
                  </span>
                )}
              </For>
              <For each={mentions()}>
                {(file) => (
                  <span {...stylex.attrs(styles.chip)}>
                    <span>@{file}</span>
                    <button
                      type="button"
                      aria-label={`Remove @${file}`}
                      {...stylex.attrs(styles.chipDismiss)}
                      onClick={() =>
                        setMentions((prev) => prev.filter((item) => item !== file))
                      }
                    >
                      <CloseIcon size={10} />
                    </button>
                  </span>
                )}
              </For>
            </div>
          </Show>

          <Show when={pasteError()}>
            <div style={{ 'font-size': '11px', color: 'var(--vscode-errorForeground, #ef4444)' }}>
              {pasteError()}
            </div>
          </Show>

          <div {...stylex.attrs(styles.editorWrap)}>
            <Show when={text().length > 0}>
              <div ref={backdropRef} aria-hidden="true" {...stylex.attrs(styles.backdrop)}>
                <For each={highlightedSegments()}>
                  {(seg) =>
                    seg.kind === 'text' ? (
                      seg.text
                    ) : (
                      <span
                        {...stylex.attrs(
                          seg.kind === 'skill' && styles.tokenSkill,
                          seg.kind === 'command' && styles.tokenCommand,
                          seg.kind === 'mention' && styles.tokenMention,
                          seg.kind === 'image' && styles.tokenImage
                        )}
                      >
                        {seg.text}
                      </span>
                    )
                  }
                </For>
              </div>
            </Show>
            <textarea
              ref={textareaRef}
              rows={1}
              value={text()}
              placeholder="Ask anything... / commands & skills, @ files, paste images"
              {...stylex.attrs(styles.textarea)}
              onFocus={() => {
                setFocused(true);
                if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px), (pointer: coarse)').matches) {
                  if (focusScrollTimer !== undefined) {
                    window.clearTimeout(focusScrollTimer);
                  }
                  focusScrollTimer = window.setTimeout(() => {
                    textareaRef?.scrollIntoView({ block: 'nearest' });
                  }, 120);
                }
              }}
              onBlur={() => {
                setFocused(false);
                if (focusScrollTimer !== undefined) {
                  window.clearTimeout(focusScrollTimer);
                  focusScrollTimer = undefined;
                }
              }}
              onScroll={() => syncBackdropMetrics()}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                const imageFiles: File[] = [];
                const nonImageFileNames: string[] = [];
                for (const item of items) {
                  if (item.kind === 'file') {
                    const file = item.getAsFile();
                    if (!file) {
                      continue;
                    }
                    if (item.type.startsWith('image/') || file.type.startsWith('image/')) {
                      imageFiles.push(file);
                    } else if (file.name) {
                      nonImageFileNames.push(file.name);
                    }
                  }
                }
                if (imageFiles.length === 0 && nonImageFileNames.length === 0) {
                  const fallbackFiles = Array.from(e.clipboardData?.files ?? []);
                  for (const f of fallbackFiles) {
                    if (f.type.startsWith('image/')) {
                      imageFiles.push(f);
                    } else if (f.name) {
                      nonImageFileNames.push(f.name);
                    }
                  }
                }
                if (imageFiles.length > 0 || nonImageFileNames.length > 0) {
                  e.preventDefault();
                }
                if (imageFiles.length > 0) {
                  void attachImageFiles(imageFiles);
                }
                if (nonImageFileNames.length > 0) {
                  if (host.resolveDroppedFiles) {
                    host.resolveDroppedFiles({
                      uris: [],
                      fileNames: nonImageFileNames,
                      source: 'clipboard',
                    });
                  } else if (imageFiles.length === 0) {
                    setPasteError(
                      '无法获取粘贴的非图片文件路径（受 VS Code Webview 沙箱限制）。请使用 @ 引用文件。'
                    );
                  }
                }
              }}
              onInput={(e) => {
                const nextValue = e.currentTarget.value;
                setText(nextValue);
                resize();
                updateTriggers(nextValue);
              }}
              onClick={() => updateTriggers()}
              onKeyDown={(e) => {
              if (showSlashPopup()) {
                const items = matchedSlashItems();
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSlashSelectedIndex((i) => (i + 1) % items.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSlashSelectedIndex((i) => (i - 1 + items.length) % items.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  const picked = items[slashSelectedIndex()];
                  if (picked) {
                    e.preventDefault();
                    applySlashItem(picked);
                    return;
                  }
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setSlashMatch(null);
                  return;
                }
              }
              if (showMentionPopup()) {
                const items = mentionOptions();
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIndex((i) => (i + 1) % items.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIndex((i) => (i - 1 + items.length) % items.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  const picked = items[selectedIndex()];
                  if (picked) {
                    e.preventDefault();
                    applyMention(picked);
                    return;
                  }
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMentionMatch(null);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                if (props.isStreaming && (e.metaKey || e.ctrlKey)) {
                  submit('interrupt');
                } else {
                  submit('default');
                }
              }
            }}
            />
          </div>

          <div {...stylex.attrs(styles.footer)}>
            <div ref={pickerGroupRef} {...stylex.attrs(styles.footerLeft)}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                {...stylex.attrs(styles.hiddenFileInput)}
                onChange={(e) => {
                  const files = Array.from(e.currentTarget.files ?? []);
                  e.currentTarget.value = '';
                  if (files.length > 0) {
                    void attachImageFiles(files);
                  }
                }}
              />
              <button
                type="button"
                aria-label="Attach image"
                title="Attach image"
                {...stylex.attrs(styles.attachBtn)}
                onClick={() => fileInputRef?.click()}
              >
                <PlusIcon size={15} />
              </button>
              <div {...stylex.attrs(styles.pickerWrap)}>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={pickerOpen() ? 'true' : 'false'}
                  {...stylex.attrs(styles.modelBtn, pickerOpen() && styles.pickerBtnOpen)}
                  title="Switch agent, model, or thinking level"
                  onClick={togglePicker}
                >
                  <span {...stylex.attrs(styles.sparkIcon)}>
                    {renderAgentIcon(props.agentId, 13)}
                  </span>
                  <span {...stylex.attrs(styles.modelNameText)}>{modelLabel()}</span>
                  <span {...stylex.attrs(styles.footerDivider)} />
                  <span>{effortLabel()}</span>
                  <ChevronDownIcon size={11} />
                </button>

                <Show when={pickerOpen()}>
                  <div
                    role="dialog"
                    aria-label="Agent, Model & Thinking Level"
                    {...stylex.attrs(styles.modelMenu)}
                  >
                    <div {...stylex.attrs(styles.agentRail)}>
                      <For each={props.availableAgents}>
                        {(agent) => {
                          const isActive = () => agent.id === props.agentId;
                          return (
                            <button
                              type="button"
                              title={agent.name}
                              aria-label={`Switch to ${agent.name}`}
                              aria-pressed={isActive() ? 'true' : 'false'}
                              {...stylex.attrs(
                                styles.agentRailBtn,
                                isActive() && styles.agentRailBtnActive
                              )}
                              onClick={() => {
                                if (!isActive()) {
                                  setModelQuery('');
                                  props.onSwitchAgent(agent.id, true);
                                }
                              }}
                            >
                              {renderAgentIcon(agent.id, 15)}
                            </button>
                          );
                        }}
                      </For>
                    </div>

                    <div {...stylex.attrs(styles.modelColumn)}>
                      <div {...stylex.attrs(styles.searchBox)}>
                        <SearchIcon size={12} />
                        <input
                          ref={searchInputRef}
                          type="text"
                          value={modelQuery()}
                          placeholder="Search models..."
                          {...stylex.attrs(styles.searchInput)}
                          onInput={(e) => setModelQuery(e.currentTarget.value)}
                        />
                      </div>
                      <div {...stylex.attrs(styles.modelList)}>
                        <Show
                          when={hasModels()}
                          fallback={
                            <div {...stylex.attrs(styles.menuStatus)}>
                              <span>
                                {props.connectionState === 'error'
                                  ? props.connectionError ?? 'Failed to load models'
                                  : `Loading ${props.agentId} models…`}
                              </span>
                              <Show when={props.connectionState === 'error'}>
                                <button
                                  type="button"
                                  {...stylex.attrs(styles.menuRetryBtn)}
                                  onClick={() => props.onBootstrapConfig()}
                                >
                                  Retry
                                </button>
                              </Show>
                            </div>
                          }
                        >
                          <For each={filteredModels()}>
                            {(m) => {
                              const isSelected = () => m.value === props.sessionConfig?.modelId;
                              return (
                                <button
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={isSelected() ? 'true' : 'false'}
                                  {...stylex.attrs(
                                    styles.menuItem,
                                    isSelected() && styles.menuItemSelected
                                  )}
                                  onClick={() => {
                                    const cfgId = props.sessionConfig?.modelConfigId ?? 'model';
                                    props.onSetConfigOption(cfgId, m.value);
                                  }}
                                >
                                  <span {...stylex.attrs(styles.menuItemLeft)}>
                                    <span {...stylex.attrs(styles.sparkIcon)}>
                                      {renderAgentIcon(props.agentId, 12)}
                                    </span>
                                    <span {...stylex.attrs(styles.menuItemText)}>{m.name}</span>
                                  </span>
                                  <Show when={isSelected()}>
                                    <CheckIcon size={12} />
                                  </Show>
                                </button>
                              );
                            }}
                          </For>
                        </Show>
                      </div>
                    </div>

                    <div {...stylex.attrs(styles.effortColumn)}>
                      <div {...stylex.attrs(styles.effortColumnHeader)}>Thinking Level</div>
                      <div {...stylex.attrs(styles.effortList)}>
                        <Show
                          when={hasEfforts()}
                          fallback={
                            <div {...stylex.attrs(styles.menuStatus)}>
                              <span>{props.connectionState === 'error' ? '—' : 'Loading…'}</span>
                            </div>
                          }
                        >
                          <For each={props.sessionConfig!.availableEfforts}>
                            {(eff) => {
                              const isSelected = () => eff.value === props.sessionConfig?.effortId;
                              return (
                                <button
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={isSelected() ? 'true' : 'false'}
                                  {...stylex.attrs(
                                    styles.menuItem,
                                    styles.effortItem,
                                    isSelected() && styles.menuItemSelected
                                  )}
                                  onClick={() => {
                                    const cfgId =
                                      props.sessionConfig?.effortConfigId ?? 'thought_level';
                                    props.onSetConfigOption(cfgId, eff.value);
                                    setPickerOpen(false);
                                  }}
                                >
                                  <span>{eff.name}</span>
                                  <Show when={isSelected()}>
                                    <CheckIcon size={12} />
                                  </Show>
                                </button>
                              );
                            }}
                          </For>
                        </Show>
                      </div>
                    </div>
                  </div>
                </Show>
              </div>
            </div>

            <div {...stylex.attrs(styles.footerRight)}>
              <Show
                when={!props.isStreaming}
                fallback={
                  <>
                    <Show when={canSend()}>
                      <button
                        type="button"
                        title="打断当前生成并立即发送 (Cmd+Enter)"
                        {...stylex.attrs(styles.steerBtn)}
                        onClick={() => submit('interrupt')}
                      >
                        插话
                      </button>
                      <button
                        type="button"
                        title="加入排队，本轮结束后自动发送 (Enter)"
                        {...stylex.attrs(styles.queueSendBtn)}
                        onClick={() => submit('default')}
                      >
                        排队
                      </button>
                    </Show>
                    <button
                      type="button"
                      {...stylex.attrs(styles.stopBtn)}
                      onClick={() => props.onCancel()}
                    >
                      <StopSquareIcon size={11} />
                      <span>Stop</span>
                    </button>
                  </>
                }
              >
                <button
                  type="button"
                  title="Send (Enter)"
                  aria-label="Send message"
                  disabled={!canSend()}
                  {...stylex.attrs(
                    styles.sendBtn,
                    text().trim().length === 0 &&
                      images().length === 0 &&
                      props.reviewComments.length === 0 &&
                      styles.sendBtnDisabled
                  )}
                  onClick={() => submit('default')}
                >
                  <ArrowUpIcon size={14} />
                </button>
              </Show>
            </div>
          </div>
        </div>

        <Show when={props.showTelemetry !== false}>
          <TelemetryBar
            contextUsage={props.contextUsage}
            quota={props.quota}
            keepaliveStatus={props.keepaliveStatus}
            onToggleKeepalivePause={props.onToggleKeepalivePause}
          />
        </Show>
      </div>

      <Show when={previewIndex() !== null && images().length > 0}>
        <ImagePreviewModal
          images={images()}
          index={previewIndex() ?? 0}
          onChangeIndex={(next) => setPreviewIndex(next)}
          onClose={() => setPreviewIndex(null)}
        />
      </Show>
    </div>
  );
}
