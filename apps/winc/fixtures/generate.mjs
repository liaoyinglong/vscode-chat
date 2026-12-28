// Generate Winc's native screenshot fixtures from the actual Chat render tree.
import { writeFile } from 'node:fs/promises';
import { Chat, validatedImage } from '../dist/main.mjs';
const fixtureImage = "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";
const fixture = async (name, configure) => {
  const chat = new Chat(() => {}, undefined, undefined, name === 'editor-tab' ? 'chat-tab' : 'chat', () => {});
  Object.assign(chat, {
    cwd: '/sample-project', agent: 'pi', status: 'connected', backendState: 'ready',
    panelId: 'snapshot', sessionId: 'session', tab: 1, inputVersion: name === 'details' ? 1 : name === 'streaming' ? 2 : 0,
    sessions: [{ id: 'session', title: 'Refactor greeting' }],
    sessionConfig: {
      modelId: 'example', modelName: 'Example Model', availableModels: [{ value: 'example', name: 'Example Model' }],
      effortId: 'medium', availableEfforts: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }],
    },
    usage: { usedTokens: 5240, contextWindow: 128000, inputTokens: 1240, outputTokens: 380, cacheReadTokens: 4000, lastCacheHitPercent: 76, tokensPerSecond: 48.2 },
    turns: [
      { id: 'u1', role: 'user', text: 'Can you extract the greeting into a small function and add a unit test?' },
      { id: 'a1', role: 'assistant', thought: 'I’ll inspect the entry point and make a small, testable refactor.', toolCalls: [
        { toolCallId: 'edit', title: 'Read short.rs', status: 'completed', rawInput: { path: '/sample-project/short.rs' }, rawOutput: 'fn main() { println!("hello"); }', diff: { path: '/sample-project/short.rs', oldText: 'println!("hello");', newText: 'println!("{}", greeting());' } },
      ], text: 'The entry point only prints a greeting. I’d keep the change small:\n\n- Extract a pure function.\n- Call it from `main`.\n- Add a test for the return value.\n\n```rust\nfn greeting() -> &\'static str {\n    "hello"\n}\n```\n\nThe result is easy to test without running the entire program.' },
    ],
  });
  await configure(chat);
  if (name === 'panel') {
    chat.hostRequest = async (method, params) => {
      if (method !== 'winc/showPick') throw Error('Expected a native model picker');
      await writeFile(new URL('model-menu.json', import.meta.url), JSON.stringify(params, null, 2) + '\n');
      return { index: null };
    };
    await chat.pickModel();
  }
  let page;
  chat.sendPage = (method, data) => { if (method === 'winc/render') page = data; };
  chat.render();
  const assets = Array.from(chat.nextAssets, ([key, image]) => ({ key, mime: image.mimeType, data: image.data }));
  await writeFile(new URL(name + '.json', import.meta.url), JSON.stringify({ nodes: page.nodes, width: page.width, inlineHeader: page.inlineHeader, ...(page.reviewLines ? { reviewLines: true, reviewMarks: page.reviewMarks } : {}), assets }, null, 2) + '\n');
};
const withAttachment = chat => {
  chat.draft = 'Use this reference: /sample-project/short.rs';
  chat.addImage(validatedImage(fixtureImage, 'image/png', 'reference.png'));
};
await fixture('panel', withAttachment);
await fixture('details', chat => {
  chat.turns[1].text = 'The greeting is now a small, pure function.';
  chat.nodes();
  const toolGroup = [...chat.actions.keys()].find(k => k.startsWith('tools:'));
  chat.expanded.add(toolGroup);
  chat.nodes();
  chat.expanded.add([...chat.actions.keys()].find(k => k.startsWith('tool:')));
});
await fixture('streaming', chat => {
  chat.turns.push({ id: 'u2', role: 'user', text: 'Could you implement the test too?' },
    { id: 'a2', role: 'assistant', thought: 'Checking the test setup.', isStreaming: true, text: 'I’ll add a focused unit test inside the same module. This will check the return value directly, without launching the executable.' });
  chat.busy = true;
});
await fixture('editor-tab', withAttachment);

await fixture('mixed-streaming', chat => {
  chat.sessions[0].title = '中文会话 · Refactor greeting and verify the integration tests with a considerably longer session title';
  chat.sessionConfig.availableModels[0].name = 'Example Model with an unusually long provider identifier';
  chat.turns = [
    { id: 'zh-user', role: 'user', text: '请检查 `src/hello.rs`，不要修改已有的文件路径和 API。' },
    { id: 'zh-agent', role: 'assistant', thought: '查看已有测试。', toolCalls: [
      { toolCallId: 'read', title: 'Read /sample-project/src/hello.rs', status: 'completed', rawInput: { path: '/sample-project/src/hello.rs' } },
      { toolCallId: 'check', title: 'Run cargo test', status: 'in_progress' },
    ], isStreaming: true, text: '### 已找到问题\n\n当前实现会在边界条件下丢失数据。先保留 API 和原始路径 `/sample-project/src/hello.rs`，再加入测试。\n\n- 验证空字符串和 Unicode 输入。\n- 保持现有接口返回值不变。\n\n```rust\nlet greeting = "你好, Winc";\nassert!(!greeting.is_empty());\n```\n\n正在执行测试，稍后更新结果。' },
  ];
  chat.busy = true;
  chat.draft = '继续检查 src/hello.rs';
});

await fixture('review-center', chat => {
  chat.reviewOpen = true;
  chat.reviewComments = [
    { id: 'review-a', path: '/sample-project/short.rs', startLine: 2, endLine: 2, codeSnippet: '    println!("hello");', comment: 'Extract this greeting into a pure function.', anchor: {document: 2, revision: 0, side: 'editor', sideRevision: 0, line: 2} },
    { id: 'review-b', path: '/sample-project/src/main.rs', startLine: 3, endLine: 3, codeSnippet: '    greeting();', comment: 'Keep the original public API on this side.', anchor: {document: 3, revision: 0, side: 'after', sideRevision: 0, line: 3} },
  ];
});
await fixture('review-draft', chat => {
  chat.reviewOpen = true;
  chat.reviewDraft = { id: 'review-new', path: '/sample-project/short.rs', startLine: 2, endLine: 2, codeSnippet: '    println!("hello");', comment: 'Could we extract this into a testable function?', anchor: {document: 2, revision: 0, side: 'editor', sideRevision: 0, line: 2} };
});
