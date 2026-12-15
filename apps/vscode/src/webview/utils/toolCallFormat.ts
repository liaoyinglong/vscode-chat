import type { ToolCallItem } from '../types';

export type AgyFastToolKind =
  | 'batch_search'
  | 'apply_edits'
  | 'run_checks'
  | 'quick_outline'
  | 'read_slices';

export interface FormattedToolTitle {
  /** Short category badge such as "Fast Search" or an MCP server name. */
  badge?: string;
  /** Human-readable title for cards, group summaries, and modal headers. */
  title: string;
  /** Detected agy-fast tool kind when applicable. */
  agyFastKind?: AgyFastToolKind;
}

export interface ParsedSearchQuerySection {
  index: number;
  type: string;
  pattern: string;
  path?: string;
  glob?: string;
  output?: string;
}

export interface ParsedEditEntry {
  path: string;
  mode: 'create' | 'overwrite' | 'hunks';
  createContent?: string;
  hunks?: Array<{ target: string; replacement: string; startLine?: number; endLine?: number }>;
}

export interface ParsedCheckEntry {
  name?: string;
  command: string;
  cwd?: string;
}

export interface ParsedReadEntry {
  kind: 'outline' | 'slice' | 'range';
  label: string;
  path?: string;
  line?: number;
}

export interface StructuredAgyFastData {
  kind: AgyFastToolKind;
  cwd?: string;
  toolSummary?: string;
  rawOutputText?: string;
  searchQueries?: ParsedSearchQuerySection[];
  edits?: ParsedEditEntry[];
  verifyCommand?: string;
  dryRun?: boolean;
  checks?: ParsedCheckEntry[];
  reads?: ParsedReadEntry[];
}

export interface StructuredCommandData {
  kind: 'command';
  command: string;
  cwd?: string;
  toolSummary?: string;
  exitCode?: number;
  output?: string;
  stderr?: string;
}

export interface StructuredFileOpData {
  kind: 'file_op';
  path: string;
  startLine?: number;
  endLine?: number;
  target?: string;
  replacement?: string;
  content?: string;
  output?: string;
}

export interface ParsedStepItem {
  title: string;
  status: string;
}

export interface StructuredStepsData {
  kind: 'steps';
  steps: ParsedStepItem[];
}

export interface ParsedQuestionItem {
  question: string;
  options: string[];
  isMultiSelect?: boolean;
}

export interface StructuredQuestionsData {
  kind: 'questions';
  questions: ParsedQuestionItem[];
  output?: string;
}

export interface ParsedCodemodeCall {
  name: string;
  status?: string;
  durationMs?: number;
  args?: string;
}

export interface StructuredCodemodeData {
  kind: 'codemode';
  code: string;
  calls?: ParsedCodemodeCall[];
  output?: string;
}

export interface StructuredMcpData {
  kind: 'mcp';
  serverName: string;
  toolName: string;
  cwd?: string;
  arguments?: Record<string, unknown>;
  rawArgumentsText?: string;
  output?: string;
}

export type StructuredToolData =
  | StructuredAgyFastData
  | StructuredCommandData
  | StructuredFileOpData
  | StructuredStepsData
  | StructuredQuestionsData
  | StructuredCodemodeData
  | StructuredMcpData;

const AGY_FAST_LABELS: Record<AgyFastToolKind, string> = {
  batch_search: 'Fast Search',
  apply_edits: 'Fast Edit',
  run_checks: 'Fast Checks',
  quick_outline: 'Fast Outline',
  read_slices: 'Fast Slices',
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeTerminalText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function extractRawOutputText(rawOutput: unknown): string | undefined {
  if (typeof rawOutput === 'string') {
    return normalizeTerminalText(rawOutput);
  }
  const rec = asRecord(rawOutput);
  if (!rec) {
    return undefined;
  }
  if (typeof rec.text === 'string') {
    return normalizeTerminalText(rec.text);
  }
  if (typeof rec.output === 'string') {
    return normalizeTerminalText(rec.output);
  }
  if (typeof rec.stdout === 'string') {
    return normalizeTerminalText(rec.stdout);
  }
  if (Array.isArray(rec.content)) {
    const parts = rec.content
      .map((part) => {
        const p = asRecord(part);
        return p && typeof p.text === 'string' ? p.text : undefined;
      })
      .filter((v): v is string => Boolean(v));
    if (parts.length > 0) {
      return normalizeTerminalText(parts.join('\n'));
    }
  }
  return undefined;
}

interface McpToolCallInput {
  serverName: string;
  toolName: string;
  args: Record<string, unknown> | null;
  rawArgumentsText?: string;
}

function extractMcpToolCallInput(input: Record<string, unknown> | null): McpToolCallInput | null {
  if (!input) {
    return null;
  }
  const serverName = asString(input.ServerName) ?? asString(input.serverName);
  const toolName = asString(input.ToolName) ?? asString(input.toolName);
  if (!serverName || !toolName) {
    return null;
  }

  const rawArgs = input.Arguments ?? input.arguments;
  const recordArgs = asRecord(rawArgs);
  if (recordArgs) {
    return { serverName, toolName, args: recordArgs };
  }
  if (typeof rawArgs === 'string') {
    const trimmed = rawArgs.trim();
    if (trimmed.length > 0) {
      try {
        const parsed = asRecord(JSON.parse(trimmed));
        if (parsed) {
          return { serverName, toolName, args: parsed };
        }
      } catch {
        // Preserve non-JSON string arguments for display.
      }
      return { serverName, toolName, args: null, rawArgumentsText: trimmed };
    }
  }
  return { serverName, toolName, args: null };
}

function stripMcpServerPrefix(server: string, tool: string): string {
  const doublePrefix = `${server}_`;
  return tool.startsWith(doublePrefix) ? tool.slice(doublePrefix.length) : tool;
}

function summarizeMcpArguments(args: Record<string, unknown> | null): string | undefined {
  if (!args) {
    return undefined;
  }
  const direct =
    asString(args.toolSummary) ??
    asString(args.cmd) ??
    asString(args.command) ??
    asString(args.CommandLine) ??
    asString(args.query);
  if (direct) {
    return direct;
  }
  if (Array.isArray(args.cmds) && args.cmds.length > 0) {
    return `${args.cmds.length} ${args.cmds.length === 1 ? 'command' : 'commands'}`;
  }
  if (Array.isArray(args.jobs) && args.jobs.length > 0) {
    return `${args.jobs.length} ${args.jobs.length === 1 ? 'job' : 'jobs'}`;
  }
  return undefined;
}

function detectAgyFastKind(rawTitle: string): AgyFastToolKind | undefined {
  const normalized = rawTitle.replace(/^Run\s+/i, '').trim();
  const match = normalized.match(
    /^(?:mcp_)?agy-fast_fast_(batch_search|apply_edits|run_checks|quick_outline|read_slices)$/
  );
  if (match) {
    return match[1] as AgyFastToolKind;
  }
  return undefined;
}

function fallbackAgyFastSummary(kind: AgyFastToolKind, input: Record<string, unknown> | null): string {
  if (!input) {
    return AGY_FAST_LABELS[kind];
  }
  switch (kind) {
    case 'batch_search': {
      const count = Array.isArray(input.queries) ? input.queries.length : 0;
      return count > 0 ? `${count} ${count === 1 ? 'query' : 'queries'}` : 'Search';
    }
    case 'apply_edits': {
      const count = Array.isArray(input.edits) ? input.edits.length : 0;
      return count > 0 ? `${count} ${count === 1 ? 'file' : 'files'}` : 'Edit files';
    }
    case 'run_checks': {
      const count = Array.isArray(input.commands) ? input.commands.length : 0;
      return count > 0 ? `${count} ${count === 1 ? 'command' : 'commands'}` : 'Run checks';
    }
    case 'quick_outline': {
      const count = Array.isArray(input.paths) ? input.paths.length : 0;
      return count > 0 ? `${count} ${count === 1 ? 'file' : 'files'}` : 'Outline';
    }
    case 'read_slices': {
      const outlines = Array.isArray(input.outlines) ? input.outlines.length : 0;
      const slices = Array.isArray(input.slices) ? input.slices.length : 0;
      const ranges = Array.isArray(input.lineRanges) ? input.lineRanges.length : 0;
      const total = outlines + slices + ranges;
      return total > 0 ? `${total} ${total === 1 ? 'target' : 'targets'}` : 'Read slices';
    }
  }
}

function parseQuestionsInput(input: Record<string, unknown> | null): ParsedQuestionItem[] | null {
  if (!Array.isArray(input?.questions) || input.questions.length === 0) {
    return null;
  }
  const questions: ParsedQuestionItem[] = input.questions
    .map((q): ParsedQuestionItem | null => {
      const rec = asRecord(q);
      const question = asString(rec?.question);
      if (!question) {
        return null;
      }
      const options = Array.isArray(rec?.options)
        ? rec.options.map((opt) => asString(opt)).filter((v): v is string => Boolean(v))
        : [];
      const isMultiSelect = Boolean(rec?.is_multi_select ?? rec?.isMultiSelect);
      return {
        question,
        options,
        ...(isMultiSelect ? { isMultiSelect: true } : {}),
      };
    })
    .filter((v): v is ParsedQuestionItem => v !== null);
  return questions.length > 0 ? questions : null;
}

export function formatToolCallTitle(item: ToolCallItem): FormattedToolTitle {
  const rawTitle = item.title || item.toolCallId;
  const rawInput = asRecord(item.rawInput);
  const mcpCall = extractMcpToolCallInput(rawInput);
  const input = mcpCall ? mcpCall.args : rawInput;
  const agyKind =
    detectAgyFastKind(rawTitle) ??
    (mcpCall ? detectAgyFastKind(`${mcpCall.serverName}_${mcpCall.toolName}`) : undefined);

  if (agyKind) {
    const summary = asString(input?.toolSummary) ?? fallbackAgyFastSummary(agyKind, input);
    return {
      badge: AGY_FAST_LABELS[agyKind],
      title: summary,
      agyFastKind: agyKind,
    };
  }

  // Generic MCP naming cleanup: "Run mcp_<server>_<tool>" -> badge "<server>", title "<tool>"
  const stripped = rawTitle.replace(/^Run\s+/i, '').trim();
  if (Array.isArray(input?.steps) && input.steps.length > 0) {
    const steps = input.steps
      .map((s) => {
        const rec = asRecord(s);
        const title = asString(rec?.title);
        const status = asString(rec?.status) ?? 'pending';
        return title ? { title, status } : null;
      })
      .filter((v): v is ParsedStepItem => v !== null);
    if (steps.length > 0) {
      const doneCount = steps.filter((s) => s.status === 'done').length;
      const active = steps.find((s) => s.status === 'in_progress');
      return {
        badge: 'Steps',
        title: active ? `${active.title} (${doneCount}/${steps.length})` : `${doneCount}/${steps.length} done`,
      };
    }
  }
  const questions = parseQuestionsInput(input);
  if (questions) {
    return {
      badge: 'Question',
      title:
        questions.length === 1
          ? questions[0].question
          : `${questions.length} questions · ${questions[0].question}`,
    };
  }
  if (stripped === 'codemode' || typeof input?.code === 'string') {
    const outRec = asRecord(item.rawOutput);
    const details = asRecord(outRec?.details);
    const calls = Array.isArray(details?.calls) ? details.calls : [];
    const callNames = calls
      .map((c) => asString(asRecord(c)?.name))
      .filter((n): n is string => Boolean(n));
    const firstCodeLine = asString(input?.code)?.split('\n')[0]?.trim();
    return {
      badge: 'Codemode',
      title:
        callNames.length > 0
          ? `${callNames.length} ${callNames.length === 1 ? 'call' : 'calls'} (${callNames.slice(0, 3).join(', ')}${callNames.length > 3 ? ', ...' : ''})`
          : firstCodeLine || 'Script',
    };
  }
  if (mcpCall) {
    const tool = stripMcpServerPrefix(mcpCall.serverName, mcpCall.toolName);
    const summary = summarizeMcpArguments(mcpCall.args);
    return {
      badge: mcpCall.serverName,
      title: summary ? `${tool} · ${summary}` : tool,
    };
  }
  const mcpMatch = stripped.match(/^mcp_([a-zA-Z0-9-]+?)_(.+)$/);
  if (mcpMatch) {
    const server = mcpMatch[1];
    const tool = stripMcpServerPrefix(server, mcpMatch[2]);
    const summary = asString(input?.toolSummary);
    return {
      badge: server,
      title: summary ? `${tool} · ${summary}` : tool,
    };
  }

  return { title: rawTitle };
}

function parseBatchSearchOutputSections(outputText?: string): Map<number, string> {
  const map = new Map<number, string>();
  if (!outputText) {
    return map;
  }
  const lines = outputText.split('\n');
  let currentIdx: number | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentIdx !== null) {
      map.set(currentIdx, buffer.join('\n').trim());
    }
    buffer = [];
  };

  for (const line of lines) {
    const headerMatch = line.match(/^##\s+Query\s+(\d+)\b/);
    if (headerMatch) {
      flush();
      currentIdx = Number(headerMatch[1]);
      continue;
    }
    if (currentIdx !== null) {
      buffer.push(line);
    }
  }
  flush();
  return map;
}

export function parseStructuredToolData(item: ToolCallItem): StructuredToolData | null {
  const agy = parseStructuredAgyFastData(item);
  if (agy) {
    return agy;
  }

  const rawInput = asRecord(item.rawInput);
  const mcpCall = extractMcpToolCallInput(rawInput);
  const input = mcpCall ? mcpCall.args : rawInput;
  const output = asRecord(item.rawOutput);

  if (Array.isArray(input?.steps) && input.steps.length > 0) {
    const steps: ParsedStepItem[] = input.steps
      .map((s) => {
        const rec = asRecord(s);
        const title = asString(rec?.title);
        const status = asString(rec?.status) ?? 'pending';
        return title ? { title, status } : null;
      })
      .filter((v): v is ParsedStepItem => v !== null);
    if (steps.length > 0) {
      return {
        kind: 'steps',
        steps,
      };
    }
  }
  const questions = parseQuestionsInput(input);
  if (questions) {
    return {
      kind: 'questions',
      questions,
      output: extractRawOutputText(item.rawOutput),
    };
  }

  const command =
    asString(input?.CommandLine) ?? asString(input?.command) ?? asString(input?.cmd);
  if (command) {
    const exitCodeRaw = output?.exit_code ?? output?.exitCode;
    const exitCode = typeof exitCodeRaw === 'number' ? exitCodeRaw : undefined;
    const stderr =
      typeof output?.stderr === 'string' && output.stderr.trim().length > 0
        ? normalizeTerminalText(output.stderr)
        : undefined;
    const stdout = extractRawOutputText(item.rawOutput);

    return {
      kind: 'command',
      command,
      cwd: asString(input?.Cwd) ?? asString(input?.cwd),
      toolSummary: asString(input?.toolSummary),
      exitCode,
      output: stdout,
      stderr,
    };
  }

  const code = typeof input?.code === 'string' ? input.code : undefined;
  if (code !== undefined) {
    const details = asRecord(output?.details);
    const rawCalls = Array.isArray(details?.calls) ? details.calls : [];
    const calls: ParsedCodemodeCall[] = rawCalls
      .map((c): ParsedCodemodeCall | null => {
        const cRec = asRecord(c);
        const name = asString(cRec?.name);
        if (!name) return null;
        return {
          name,
          status: asString(cRec?.status),
          durationMs: typeof cRec?.durationMs === 'number' ? cRec.durationMs : undefined,
          args: typeof cRec?.args === 'string' ? cRec.args : undefined,
        };
      })
      .filter((v): v is ParsedCodemodeCall => v !== null);

    return {
      kind: 'codemode',
      code,
      calls: calls.length > 0 ? calls : undefined,
      output: extractRawOutputText(item.rawOutput),
    };
  }

  if (Array.isArray(input?.cmds) || Array.isArray(input?.jobs)) {
    const checks: ParsedCheckEntry[] = [];
    if (Array.isArray(input?.cmds)) {
      for (const cmd of input.cmds) {
        const text = asString(cmd);
        if (text) {
          checks.push({ command: text });
        }
      }
    }
    if (Array.isArray(input?.jobs)) {
      for (const job of input.jobs) {
        const jRec = asRecord(job);
        const text = asString(jRec?.cmd) ?? asString(jRec?.command);
        if (text) {
          checks.push({ name: asString(jRec?.id), command: text });
        }
      }
    }
    if (checks.length > 0) {
      return {
        kind: 'run_checks',
        cwd: asString(input?.cwd) ?? asString(input?.Cwd),
        toolSummary: asString(input?.toolSummary),
        rawOutputText: extractRawOutputText(item.rawOutput),
        checks,
      };
    }
  }

  const filePath = !mcpCall
    ? asString(input?.Path) ?? asString(input?.path) ?? asString(input?.file_path)
    : undefined;
  if (filePath) {
    const offset = typeof input?.offset === 'number' ? input.offset : undefined;
    const limit = typeof input?.limit === 'number' ? input.limit : undefined;
    const startLine =
      typeof input?.StartLine === 'number'
        ? input.StartLine
        : typeof input?.startLine === 'number'
          ? input.startLine
          : offset;
    const endLine =
      typeof input?.EndLine === 'number'
        ? input.EndLine
        : typeof input?.endLine === 'number'
          ? input.endLine
          : offset !== undefined && limit !== undefined
            ? offset + limit - 1
            : undefined;
    const target =
      typeof input?.Target === 'string'
        ? input.Target
        : typeof input?.oldText === 'string'
          ? input.oldText
          : undefined;
    const replacement =
      typeof input?.Replacement === 'string'
        ? input.Replacement
        : typeof input?.newText === 'string'
          ? input.newText
          : undefined;
    const content =
      typeof input?.Content === 'string'
        ? input.Content
        : typeof input?.content === 'string'
          ? input.content
          : undefined;
    const outText = extractRawOutputText(item.rawOutput);

    return {
      kind: 'file_op',
      path: filePath,
      startLine,
      endLine,
      target,
      replacement,
      content,
      output: outText,
    };
  }

  if (mcpCall) {
    return {
      kind: 'mcp',
      serverName: mcpCall.serverName,
      toolName: mcpCall.toolName,
      cwd: asString(input?.cwd) ?? asString(input?.Cwd),
      arguments: mcpCall.args ?? undefined,
      rawArgumentsText: mcpCall.rawArgumentsText,
      output: extractRawOutputText(item.rawOutput),
    };
  }

  return null;
}

export function parseStructuredAgyFastData(item: ToolCallItem): StructuredAgyFastData | null {
  const rawInput = asRecord(item.rawInput);
  const mcpCall = extractMcpToolCallInput(rawInput);
  const kind =
    detectAgyFastKind(item.title || '') ??
    (mcpCall ? detectAgyFastKind(`${mcpCall.serverName}_${mcpCall.toolName}`) : undefined);
  if (!kind) {
    return null;
  }

  const input = mcpCall ? mcpCall.args : rawInput;
  const cwd = asString(input?.cwd);
  const toolSummary = asString(input?.toolSummary);
  const rawOutputText = extractRawOutputText(item.rawOutput);

  if (kind === 'batch_search') {
    const outputSections = parseBatchSearchOutputSections(rawOutputText);
    const rawQueries = Array.isArray(input?.queries) ? input.queries : [];
    const searchQueries: ParsedSearchQuerySection[] = rawQueries.map((q, idx) => {
      const qRec = asRecord(q);
      const qIndex = idx + 1;
      return {
        index: qIndex,
        type: asString(qRec?.type) ?? 'query',
        pattern: asString(qRec?.pattern) ?? '',
        path: asString(qRec?.path),
        glob: asString(qRec?.glob),
        output: outputSections.get(qIndex),
      };
    });
    return {
      kind,
      cwd,
      toolSummary,
      rawOutputText,
      searchQueries,
    };
  }

  if (kind === 'apply_edits') {
    const rawEdits = Array.isArray(input?.edits) ? input.edits : [];
    const edits: ParsedEditEntry[] = rawEdits
      .map((entry): ParsedEditEntry | null => {
        const eRec = asRecord(entry);
        const path = asString(eRec?.path);
        if (!path) {
          return null;
        }
        if (typeof eRec?.create === 'string') {
          return {
            path,
            mode: eRec.overwrite ? 'overwrite' : 'create',
            createContent: eRec.create,
          };
        }
        const rawHunks = Array.isArray(eRec?.hunks) ? eRec.hunks : [];
        const hunks = rawHunks
          .map((h) => {
            const hRec = asRecord(h);
            if (!hRec || typeof hRec.target !== 'string' || typeof hRec.replacement !== 'string') {
              return null;
            }
            return {
              target: hRec.target,
              replacement: hRec.replacement,
              startLine: typeof hRec.startLine === 'number' ? hRec.startLine : undefined,
              endLine: typeof hRec.endLine === 'number' ? hRec.endLine : undefined,
            };
          })
          .filter((v): v is NonNullable<typeof v> => v !== null);
        return {
          path,
          mode: 'hunks',
          hunks,
        };
      })
      .filter((v): v is ParsedEditEntry => v !== null);

    return {
      kind,
      cwd,
      toolSummary,
      rawOutputText,
      edits,
      verifyCommand: asString(input?.verify),
      dryRun: Boolean(input?.dryRun),
    };
  }

  if (kind === 'run_checks') {
    const rawCommands = Array.isArray(input?.commands) ? input.commands : [];
    const checks: ParsedCheckEntry[] = rawCommands
      .map((c): ParsedCheckEntry | null => {
        const cRec = asRecord(c);
        const command = asString(cRec?.command);
        if (!command) {
          return null;
        }
        return {
          name: asString(cRec?.name),
          command,
          cwd: asString(cRec?.cwd),
        };
      })
      .filter((v): v is ParsedCheckEntry => v !== null);
    return {
      kind,
      cwd,
      toolSummary,
      rawOutputText,
      checks,
    };
  }

  if (kind === 'quick_outline') {
    const rawPaths = Array.isArray(input?.paths) ? input.paths : [];
    const reads: ParsedReadEntry[] = rawPaths
      .map((p): ParsedReadEntry | null => {
        const path = asString(p);
        return path ? { kind: 'outline', label: path, path } : null;
      })
      .filter((v): v is ParsedReadEntry => v !== null);
    return {
      kind,
      cwd,
      toolSummary,
      rawOutputText,
      reads,
    };
  }

  // read_slices
  const reads: ParsedReadEntry[] = [];
  if (Array.isArray(input?.outlines)) {
    for (const p of input.outlines) {
      const path = asString(p);
      if (path) {
        reads.push({ kind: 'outline', label: path, path });
      }
    }
  }
  if (Array.isArray(input?.slices)) {
    for (const s of input.slices) {
      const sRec = asRecord(s);
      const path = asString(sRec?.path);
      if (!path) continue;
      const ranges = Array.isArray(sRec?.ranges)
        ? sRec.ranges
            .map((r) => (Array.isArray(r) && r.length >= 2 ? `${r[0]}-${r[1]}` : ''))
            .filter(Boolean)
            .join(', ')
        : '';
      const firstLine =
        Array.isArray(sRec?.ranges) &&
        Array.isArray(sRec.ranges[0]) &&
        typeof sRec.ranges[0][0] === 'number'
          ? sRec.ranges[0][0]
          : undefined;
      reads.push({
        kind: 'slice',
        label: ranges ? `${path}:${ranges}` : path,
        path,
        line: firstLine,
      });
    }
  }
  if (Array.isArray(input?.lineRanges)) {
    for (const r of input.lineRanges) {
      const text = asString(r);
      if (!text) continue;
      const colonIdx = text.lastIndexOf(':');
      const path = colonIdx > 0 ? text.slice(0, colonIdx) : text;
      const firstNum = colonIdx > 0 ? Number(text.slice(colonIdx + 1).split(/[-,]/)[0]) : NaN;
      reads.push({
        kind: 'range',
        label: text,
        path,
        line: Number.isFinite(firstNum) ? firstNum : undefined,
      });
    }
  }

  return {
    kind,
    cwd,
    toolSummary,
    rawOutputText,
    reads,
  };
}

export interface ParsedQuestionSelections {
  selected: string[][];
  others: string[];
}

function splitAnswerIntoOptionsAndOther(
  rawAnswer: string,
  options: string[],
  isMultiSelect?: boolean
): { matched: string[]; other: string } {
  const trimmed = rawAnswer.trim();
  if (!trimmed) {
    return { matched: [], other: '' };
  }
  const exact = options.find((opt) => normalizeForMatch(opt) === normalizeForMatch(trimmed));
  if (exact) {
    return { matched: [exact], other: '' };
  }
  if (!isMultiSelect) {
    return { matched: [], other: trimmed };
  }
  // Multi-select: greedily match longest preset options separated by commas,
  // preserving preset options that may themselves contain commas.
  const sorted = [...options].sort((a, b) => b.length - a.length);
  const matched: string[] = [];
  let remaining = trimmed;
  while (remaining.length > 0) {
    const cleaned = remaining.replace(/^[,\s]+/, '').replace(/[,\s]+$/, '');
    if (!cleaned) {
      break;
    }
    const hit = sorted.find(
      (opt) =>
        cleaned === opt ||
        cleaned.startsWith(`${opt},`)
    );
    if (!hit) {
      break;
    }
    if (!matched.includes(hit)) {
      matched.push(hit);
    }
    remaining = cleaned.slice(hit.length);
  }
  const other = remaining.replace(/^[,\s]+/, '').replace(/[,\s]+$/, '').trim();
  return { matched, other };
}

export function parseQuestionSelections(
  questions: ParsedQuestionItem[],
  answerText?: string
): ParsedQuestionSelections {
  const empty: ParsedQuestionSelections = {
    selected: questions.map(() => []),
    others: questions.map(() => ''),
  };
  if (!answerText || questions.length === 0) {
    return empty;
  }
  // Strip optional "A1: " prefix produced by ask_question tool output.
  const cleaned = answerText.trim().replace(/^A\d+:\s*/, '');
  if (!cleaned) {
    return empty;
  }
  if (questions.length === 1) {
    const { matched, other } = splitAnswerIntoOptionsAndOther(
      cleaned,
      questions[0].options,
      questions[0].isMultiSelect
    );
    return {
      selected: [matched],
      others: [other],
    };
  }
  const selected = questions.map(() => [] as string[]);
  const others = questions.map(() => '');
  const lines = cleaned.split('\n');
  let matchedAnyLine = false;
  for (const line of lines) {
    const m = line.trim().match(/^(\d+)\.\s*(.+?):\s*(.+)$/);
    if (!m) {
      continue;
    }
    const idxFromNum = Number(m[1]) - 1;
    const label = normalizeForMatch(m[2]);
    const value = m[3].trim();
    let targetIdx = -1;
    if (
      idxFromNum >= 0 &&
      idxFromNum < questions.length &&
      normalizeForMatch(questions[idxFromNum].question) === label
    ) {
      targetIdx = idxFromNum;
    } else {
      targetIdx = questions.findIndex((q) => normalizeForMatch(q.question) === label);
    }
    if (targetIdx < 0) {
      continue;
    }
    matchedAnyLine = true;
    const { matched, other } = splitAnswerIntoOptionsAndOther(
      value,
      questions[targetIdx].options,
      questions[targetIdx].isMultiSelect
    );
    selected[targetIdx] = matched;
    others[targetIdx] = other;
  }
  return matchedAnyLine ? { selected, others } : empty;
}

export function formatQuestionAnswers(
  questions: ParsedQuestionItem[],
  selections: string[][]
): string {
  if (questions.length === 1) {
    return (selections[0] ?? []).join(', ');
  }
  return questions
    .map((q, idx) => {
      const chosen = selections[idx] ?? [];
      if (chosen.length === 0) {
        return null;
      }
      return `${idx + 1}. ${q.question}: ${chosen.join(', ')}`;
    })
    .filter((line): line is string => line !== null)
    .join('\n');
}

function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function stripDuplicateQuestionMarkdown(
  text: string,
  questions: ParsedQuestionItem[]
): string {
  if (!text || questions.length === 0) {
    return text;
  }
  const questionSet = new Set(questions.map((q) => normalizeForMatch(q.question)));
  const optionSet = new Set(
    questions.flatMap((q) => q.options.map((opt) => normalizeForMatch(opt)))
  );

  const lines = text.split('\n');
  const kept: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      kept.push(line);
      continue;
    }

    const strippedQuestion = normalizeForMatch(
      trimmed.replace(/^#{1,6}\s+/, '').replace(/^\*\*(.+)\*\*$/, '$1')
    );
    if (questionSet.has(strippedQuestion)) {
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:[-*•]\s+)?\[\d+\]\s+(.+)$/);
    if (bulletMatch && optionSet.has(normalizeForMatch(bulletMatch[1]))) {
      continue;
    }

    kept.push(line);
  }

  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function isCurrentWorkspaceCwd(cwd?: string, workspaceName?: string | null): boolean {
  if (!cwd || !workspaceName) {
    return false;
  }
  const normalized = cwd.replace(/[/\\]+$/, '');
  const base = normalized.split(/[/\\]/).pop();
  return base === workspaceName;
}

export function resolveToolFilePath(filePath: string, cwd?: string): string {
  if (!cwd || filePath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(filePath)) {
    return filePath;
  }
  const base = cwd.replace(/\/+$/, '');
  const rel = filePath.replace(/^\.\//, '');
  return `${base}/${rel}`;
}
