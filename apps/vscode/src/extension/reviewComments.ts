import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ReviewCommentItem } from '@vscode-chat/shared/protocol';
import { openWorkspaceFile, resolveWorkspacePath } from './diffProvider.js';

const CONTROLLER_ID = 'vscodeChat.reviewComments';
const SUPPORTED_SCHEMES = new Set(['file', 'vscode-chat-diff', 'git', 'untitled']);
const MAX_SNIPPET_CHARS = 2400;

class PendingReviewComment implements vscode.Comment {
  public readonly id: string;
  public body: string | vscode.MarkdownString;
  public mode: vscode.CommentMode = vscode.CommentMode.Preview;
  public author: vscode.CommentAuthorInformation = { name: 'You' };
  public contextValue = 'pendingReview';
  public label = '待发至 Chat';
  public savedBody: string;

  constructor(
    id: string,
    body: string,
    public readonly thread: vscode.CommentThread
  ) {
    this.id = id;
    this.body = body;
    this.savedBody = body;
  }
}

interface ManagedReviewEntry {
  item: ReviewCommentItem;
  comment: PendingReviewComment;
  thread: vscode.CommentThread;
  uri: vscode.Uri;
  range: vscode.Range;
}

function parseDocumentMeta(
  uri: vscode.Uri,
  workspaceCwd: string
): { fullPath: string; relativePath: string; diffSide?: 'before' | 'after' } {
  if (uri.scheme === 'vscode-chat-diff') {
    const rawPath = uri.query || uri.path;
    const fullPath = resolveWorkspacePath(rawPath, workspaceCwd);
    const relativePath = path.relative(workspaceCwd, fullPath) || path.basename(fullPath);
    const match = /^\/\d+-(before|after)-/.exec(uri.path);
    const diffSide = match?.[1] === 'before' ? 'before' : match?.[1] === 'after' ? 'after' : undefined;
    return { fullPath, relativePath, diffSide };
  }

  if (uri.scheme === 'git') {
    let rawPath = uri.fsPath;
    let diffSide: 'before' | 'after' | undefined = 'before';
    if (uri.query) {
      try {
        const parsed = JSON.parse(uri.query) as { path?: string; ref?: string };
        if (parsed.path) {
          rawPath = parsed.path;
        }
        if (parsed.ref === '') {
          diffSide = 'after';
        }
      } catch {
        // Keep uri.fsPath fallback
      }
    }
    const fullPath = resolveWorkspacePath(rawPath, workspaceCwd);
    const relativePath = path.relative(workspaceCwd, fullPath) || path.basename(fullPath);
    return { fullPath, relativePath, diffSide };
  }

  const fullPath = uri.fsPath || uri.path;
  const relativePath =
    uri.scheme === 'file'
      ? path.relative(workspaceCwd, fullPath) || path.basename(fullPath)
      : path.basename(fullPath) || uri.toString();
  return { fullPath, relativePath };
}

async function extractCodeSnippet(uri: vscode.Uri, range: vscode.Range): Promise<string> {
  try {
    const doc = await vscode.workspace.openTextDocument(uri);
    const maxLine = Math.max(0, doc.lineCount - 1);
    const startLine = Math.max(0, Math.min(range.start.line, maxLine));
    const endLine = Math.max(startLine, Math.min(range.end.line, maxLine));
    const endChar = doc.lineAt(endLine).text.length;
    const raw = doc.getText(new vscode.Range(startLine, 0, endLine, endChar));
    if (raw.length > MAX_SNIPPET_CHARS) {
      return `${raw.slice(0, MAX_SNIPPET_CHARS)}\n... [truncated]`;
    }
    return raw;
  } catch {
    return '';
  }
}

function commentBodyToString(body: string | vscode.MarkdownString): string {
  return typeof body === 'string' ? body : body.value;
}

export class ReviewCommentManager implements vscode.Disposable {
  private readonly controller: vscode.CommentController;
  private readonly entries = new Map<string, ManagedReviewEntry>();
  private readonly disposables: vscode.Disposable[] = [];
  private counter = 0;

  constructor(
    private readonly workspaceCwd: string,
    private readonly onChanged: (comments: ReviewCommentItem[]) => void
  ) {
    this.controller = vscode.comments.createCommentController(CONTROLLER_ID, 'VSCode Chat Review');
    this.controller.options = {
      prompt: '输入 review 批注...',
      placeHolder: '添加批注并加入待发列表 (Cmd+Enter)',
    };
    this.controller.commentingRangeProvider = {
      provideCommentingRanges: (document: vscode.TextDocument) => {
        if (!SUPPORTED_SCHEMES.has(document.uri.scheme) || document.lineCount === 0) {
          return [];
        }
        return [new vscode.Range(0, 0, Math.max(0, document.lineCount - 1), 0)];
      },
    };

    this.disposables.push(
      this.controller,
      vscode.commands.registerCommand(
        'vscodeChat.review.addPending',
        async (reply: vscode.CommentReply) => {
          await this.handleAddPending(reply);
        }
      ),
      vscode.commands.registerCommand(
        'vscodeChat.review.editComment',
        (comment: PendingReviewComment) => {
          this.handleEditComment(comment);
        }
      ),
      vscode.commands.registerCommand(
        'vscodeChat.review.saveComment',
        (comment: PendingReviewComment) => {
          this.handleSaveComment(comment);
        }
      ),
      vscode.commands.registerCommand(
        'vscodeChat.review.cancelEdit',
        (comment: PendingReviewComment) => {
          this.handleCancelEdit(comment);
        }
      ),
      vscode.commands.registerCommand(
        'vscodeChat.review.deleteComment',
        (comment: PendingReviewComment) => {
          this.removeComment(comment.id);
        }
      ),
      vscode.commands.registerCommand(
        'vscodeChat.review.deleteThread',
        (thread: vscode.CommentThread) => {
          this.removeThread(thread);
        }
      )
    );
  }

  public getComments(): ReviewCommentItem[] {
    return Array.from(this.entries.values())
      .map((entry) => entry.item)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  public removeComment(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) {
      return false;
    }
    this.entries.delete(id);
    const remaining = entry.thread.comments.filter(
      (c) => !(c instanceof PendingReviewComment && c.id === id)
    );
    if (remaining.length === 0) {
      entry.thread.dispose();
    } else {
      entry.thread.comments = remaining;
    }
    this.emitChanged();
    return true;
  }

  public clearAll(): void {
    if (this.entries.size === 0) {
      return;
    }
    const threads = new Set<vscode.CommentThread>();
    for (const entry of this.entries.values()) {
      threads.add(entry.thread);
    }
    this.entries.clear();
    for (const thread of threads) {
      thread.dispose();
    }
    this.emitChanged();
  }

  public consumeComments(ids?: string[]): ReviewCommentItem[] {
    const targetIds =
      ids && ids.length > 0 ? ids : Array.from(this.entries.keys());
    const consumed: ReviewCommentItem[] = [];
    const affectedThreads = new Set<vscode.CommentThread>();
    const consumedIdSet = new Set<string>();

    for (const id of targetIds) {
      const entry = this.entries.get(id);
      if (!entry) {
        continue;
      }
      consumed.push(entry.item);
      consumedIdSet.add(id);
      affectedThreads.add(entry.thread);
      this.entries.delete(id);
    }

    if (consumed.length === 0) {
      return [];
    }

    for (const thread of affectedThreads) {
      const remaining = thread.comments.filter(
        (c) => !(c instanceof PendingReviewComment && consumedIdSet.has(c.id))
      );
      if (remaining.length === 0) {
        thread.dispose();
      } else {
        thread.comments = remaining;
      }
    }

    consumed.sort((a, b) => a.createdAt - b.createdAt);
    this.emitChanged();
    return consumed;
  }

  public async revealComment(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) {
      return;
    }
    entry.thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    try {
      const doc = await vscode.workspace.openTextDocument(entry.uri);
      const editor = await vscode.window.showTextDocument(doc, { preview: true });
      editor.selection = new vscode.Selection(entry.range.start, entry.range.end);
      editor.revealRange(entry.range, vscode.TextEditorRevealType.InCenter);
    } catch {
      await openWorkspaceFile(
        entry.item.path,
        this.workspaceCwd,
        entry.item.startLine,
        entry.item.endLine
      );
    }
  }

  public dispose(): void {
    this.clearAll();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }

  private async handleAddPending(reply: vscode.CommentReply): Promise<void> {
    const body = reply.text.trim();
    const thread = reply.thread;
    if (!body) {
      if (thread.comments.length === 0) {
        thread.dispose();
      }
      return;
    }

    const range = thread.range ?? new vscode.Range(0, 0, 0, 0);
    const meta = parseDocumentMeta(thread.uri, this.workspaceCwd);
    const codeSnippet = await extractCodeSnippet(thread.uri, range);
    const id = `rc-${Date.now()}-${++this.counter}`;

    const comment = new PendingReviewComment(id, body, thread);
    thread.label = 'VSCode Chat 待发批注';
    thread.canReply = true;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    thread.comments = [...thread.comments, comment];

    const item: ReviewCommentItem = {
      id,
      path: meta.fullPath,
      relativePath: meta.relativePath,
      startLine: range.start.line + 1,
      endLine: range.end.line + 1,
      diffSide: meta.diffSide,
      codeSnippet,
      body,
      createdAt: Date.now(),
    };

    this.entries.set(id, {
      item,
      comment,
      thread,
      uri: thread.uri,
      range,
    });
    this.emitChanged();
  }

  private handleEditComment(comment: PendingReviewComment): void {
    if (!this.entries.has(comment.id)) {
      return;
    }
    comment.savedBody = commentBodyToString(comment.body);
    comment.mode = vscode.CommentMode.Editing;
    comment.thread.comments = [...comment.thread.comments];
  }

  private handleSaveComment(comment: PendingReviewComment): void {
    const entry = this.entries.get(comment.id);
    if (!entry) {
      return;
    }
    const nextBody = commentBodyToString(comment.body).trim();
    if (!nextBody) {
      this.removeComment(comment.id);
      return;
    }
    comment.body = nextBody;
    comment.savedBody = nextBody;
    comment.mode = vscode.CommentMode.Preview;
    comment.thread.comments = [...comment.thread.comments];
    entry.item = {
      ...entry.item,
      body: nextBody,
    };
    this.emitChanged();
  }

  private handleCancelEdit(comment: PendingReviewComment): void {
    if (!this.entries.has(comment.id)) {
      return;
    }
    comment.body = comment.savedBody;
    comment.mode = vscode.CommentMode.Preview;
    comment.thread.comments = [...comment.thread.comments];
  }

  private removeThread(thread: vscode.CommentThread): void {
    let changed = false;
    for (const c of thread.comments) {
      if (c instanceof PendingReviewComment && this.entries.delete(c.id)) {
        changed = true;
      }
    }
    thread.dispose();
    if (changed) {
      this.emitChanged();
    }
  }

  private emitChanged(): void {
    this.onChanged(this.getComments());
  }
}
