import { vi } from 'vitest';

export class MockPosition {
  constructor(
    public readonly line: number,
    public readonly character: number
  ) {}
}

export class MockRange {
  public readonly start: MockPosition;
  public readonly end: MockPosition;

  constructor(
    a: number | { line: number; character: number },
    b: number | { line: number; character: number },
    c?: number,
    d?: number
  ) {
    if (typeof a === 'number') {
      this.start = new MockPosition(a, b as number);
      this.end = new MockPosition(c ?? a, d ?? (b as number));
    } else {
      this.start = new MockPosition(a.line, a.character);
      const end = b as { line: number; character: number };
      this.end = new MockPosition(end.line, end.character);
    }
  }
}

export class MockSelection extends MockRange {}

export const registeredCommands = new Map<string, (...args: unknown[]) => unknown>();
export const mockExecuteCommand = vi.fn();
export const mockRegisterCommand = vi.fn(
  (id: string, handler: (...args: unknown[]) => unknown) => {
    registeredCommands.set(id, handler);
    return { dispose: vi.fn() };
  }
);
export const mockRegisterProvider = vi.fn(() => ({ dispose: vi.fn() }));
export const mockOpenTextDocument = vi.fn();
export const mockShowTextDocument = vi.fn();
export const mockShowWarningMessage = vi.fn();
export const mockShowQuickPick = vi.fn();
export const mockStat = vi.fn();
export const mockGetWorkspaceFolder = vi.fn();
export const mockFindFiles = vi.fn(async () => [
  { fsPath: '/repo/src/b.ts' },
  { fsPath: '/repo/src/a.ts' },
  { fsPath: '/repo/README.md' },
]);
export const mockControllerDispose = vi.fn();

export interface MockWindowState {
  activeTextEditor?: { document: { uri: { scheme: string; fsPath: string } } };
  tabGroups: {
    all: Array<{
      tabs: Array<{
        input?: {
          uri?: { scheme: string; fsPath: string };
          modified?: { scheme: string; fsPath: string };
          original?: { scheme: string; fsPath: string };
        };
      }>;
    }>;
  };
  showTextDocument: typeof mockShowTextDocument;
  showWarningMessage: typeof mockShowWarningMessage;
  showQuickPick: typeof mockShowQuickPick;
}

export const mockWindow: MockWindowState = {
  activeTextEditor: undefined,
  tabGroups: { all: [] },
  showTextDocument: mockShowTextDocument,
  showWarningMessage: mockShowWarningMessage,
  showQuickPick: mockShowQuickPick,
};

export const vscodeMock = {
  Uri: {
    from: (parts: { scheme: string; path: string; query?: string }) => ({
      ...parts,
      fsPath: parts.path,
      toString: () => `${parts.scheme}:${parts.path}`,
    }),
    file: (fsPath: string) => ({
      scheme: 'file',
      path: fsPath,
      fsPath,
      query: '',
      toString: () => `file://${fsPath}`,
    }),
    parse: vi.fn((raw: string) => {
      if (raw.includes('bad-uri')) {
        throw new Error('bad uri');
      }
      const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(raw);
      const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : 'file';
      const withoutScheme = raw.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
      const queryIdx = withoutScheme.indexOf('?');
      const pathPart = queryIdx >= 0 ? withoutScheme.slice(0, queryIdx) : withoutScheme;
      const query = queryIdx >= 0 ? decodeURIComponent(withoutScheme.slice(queryIdx + 1)) : '';
      return { scheme, fsPath: pathPart, query };
    }),
  },
  Position: MockPosition,
  Range: MockRange,
  Selection: MockSelection,
  FileType: {
    Unknown: 0,
    File: 1,
    Directory: 2,
    SymbolicLink: 64,
  },
  CommentMode: {
    Editing: 0,
    Preview: 1,
  },
  CommentThreadCollapsibleState: {
    Collapsed: 0,
    Expanded: 1,
  },
  TextEditorRevealType: {
    InCenter: 2,
  },
  comments: {
    createCommentController: () => ({
      options: undefined,
      commentingRangeProvider: undefined,
      dispose: mockControllerDispose,
    }),
  },
  commands: {
    executeCommand: mockExecuteCommand,
    registerCommand: mockRegisterCommand,
  },
  workspace: {
    registerTextDocumentContentProvider: mockRegisterProvider,
    openTextDocument: mockOpenTextDocument,
    getWorkspaceFolder: mockGetWorkspaceFolder,
    findFiles: mockFindFiles,
    fs: {
      stat: mockStat,
    },
  },
  window: mockWindow,
};

export function resetVscodeMock(): void {
  vi.clearAllMocks();
  registeredCommands.clear();
  mockWindow.activeTextEditor = undefined;
  mockWindow.tabGroups = { all: [] };
}
