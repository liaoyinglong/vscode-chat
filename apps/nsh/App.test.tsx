import { expect, open, test, type App } from 'nsh/test';
import { QUICK_QUOTE_ACTIONS } from '@vscode-chat/shared/protocol';

async function selectReply(app: App) {
  const heading = app.layout('text:Review complete')!;
  await app.drag('text:Review complete', { x: 50 - heading.width / 2, y: 0 });
  await app.waitFor('id:selection-toolbar');
}

test('renders Main chat without Approval Inbox and switches to Dashboard keeping unified sidebar', async () => {
  const app = await open('./App.tsx', { width: 1040, height: 740, platform: 'macos' });
  const initialTexts = app.texts();
  expect(initialTexts).toContain('Dune');
  expect(app.layout('text:Dune')!.x).toBeGreaterThanOrEqual(70);
  expect(initialTexts).toContain('Main chat');
  expect(initialTexts).not.toContain('Approval Inbox');
  expect(initialTexts).not.toContain('Chats');

  await app.press('id:bot-tab-dashboard');
  await app.waitFor('id:dashboard-view');
  const dashTexts = app.texts().join('\n');
  // Unified sidebar remains mounted when switching to Dashboard.
  expect(dashTexts).toContain('Main chat');
  expect(dashTexts).toContain('Today');
  expect(dashTexts).toContain('PROJECTS');
  expect(dashTexts).toContain('TODAY USAGE');
  expect(dashTexts).toContain('MODEL QUOTAS');
  expect(dashTexts).toContain('SESSIONS');

  // Daemon Connection now lives under Settings -> Connection.
  await app.press('id:bot-tab-settings');
  await app.press('id:settings-connection');
  await app.waitFor('id:settings-daemon-url');
});

test('sends a prompt, renders streamed thought/tool/text, and stops without bottom Quote clutter', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.waitFor('text:Review complete');
  expect(app.texts().join('\n')).toContain('Check the migration before release.');
  expect(app.layout('id:quote-response-1')).toBeFalsy();
  await app.type('id:chat-input', 'Explain this');
  await app.submit('id:chat-input');
  await app.waitFor('id:stop');
  expect(app.texts('id:sent-prompt').join('')).toContain('Explain this');
  expect(app.value('id:chat-input')).toBe('');
  await app.press('Emit tool');
  // Expand Show Work while streaming and verify subsequent chunks/finish keep it expanded.
  await app.press('text:Running Read notes (0/1)');
  await app.waitFor('id:tool-live');
  await app.press('Emit chunk');
  await app.waitFor('text:Streaming reply');
  expect(app.layout('id:tool-live')).toBeTruthy();
  expect(app.texts().join('\n')).toContain('Quoted result.');
  await app.press('id:stop');
  await app.waitFor('id:send');
  expect(app.layout('id:tool-live')).toBeTruthy();
});

test('drops a file path into the native composer and submits using Return', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', 'Check ');
  await app.dropFiles('id:chat-composer', ['file:///repo/my%20notes.md']);
  expect(app.value('id:chat-input')).toContain('/repo/my notes.md');
  await app.submit('id:chat-input');
  await app.waitFor('id:stop');
  expect(app.texts('id:sent-prompt').join('')).toContain('/repo/my notes.md');
});

test('pastes an image attachment, inserts [#image1] token into draft, and sends it as a separate content block', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.paste('id:chat-input', { files: ['test-fixtures/sample.png'], text: 'Inspect image' });
  await app.waitFor('text:sample.png');
  expect(app.value('id:chat-input')).toContain('Inspect image');
  expect(app.value('id:chat-input')).toContain('[#image1]');
  await app.submit('id:chat-input');
  await app.waitFor('id:stop');
  expect(app.texts('id:sent-images').join('')).toBe('1');
});

test('uses unified 3-column model/agent/thinking picker and preserves an unsent multiline draft', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', 'first');
  await app.keyboard.press('Shift+Enter');
  await app.type('id:chat-input', 'second');
  expect(app.value('id:chat-input')).toBe('first\nsecond');
  await app.press('id:model-picker-trigger');
  await app.waitFor('id:model-picker-popover');
  await app.press('id:model-opt-other');
  expect(app.texts().join(' ')).toContain('Other model');
  await app.press('id:backend-agy');
  expect(app.value('id:chat-input')).toBe('first\nsecond');
  await app.keyboard.press('Escape');
});

test('supports /new slash command in Main chat to renew context', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', '/new');
  await app.submit('id:chat-input');
  expect(app.texts('id:renewed-count').join('')).toBe('1');
  expect(app.value('id:chat-input')).toBe('');
});

test('quotes only the selected fragment of a streamed Markdown reply', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await selectReply(app);
  await app.press('id:selection-quote');
  const draft = app.value('id:chat-input') ?? '';
  expect(draft.startsWith('> ')).toBe(true);
  expect(draft).not.toContain('Check the migration before release.');
});

test('selection toolbar exposes all VS Code feedback actions and keyboard shortcuts, without auto-send', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', { width: 1040, height: 840, platform: 'macos' });
  await selectReply(app);
  await app.press('id:selection-quick');
  await app.waitFor('id:selection-quick-menu');
  for (const action of QUICK_QUOTE_ACTIONS) {
    expect(app.texts('id:selection-quick-menu').join(' ')).toContain(action.label);
  }
  await app.keyboard.press('3');
  expect(app.value('id:chat-input')).toContain('请核实这个结论是否正确。');
  expect(app.value('id:chat-input')).not.toContain('Check the migration before release.');
  expect(app.texts('id:sent-prompt').join('')).toBe('');
});

test('selection feedback supports approval, deletion, clipboard and escape without editing the transcript', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', { width: 1040, height: 840, platform: 'macos' });
  await selectReply(app);
  await app.press('id:selection-copy');
  await app.press('text:Read clipboard');
  expect(app.texts('id:copied-text').join('')).toContain('complete');
  expect(app.texts('id:copied-text').join('')).not.toContain('migration');
  expect(app.value('id:chat-input')).toBe('');
  await selectReply(app);
  await app.press('id:selection-like');
  expect(app.value('id:chat-input')).toContain('Looks good.');
  await selectReply(app);
  await app.press('id:selection-delete');
  expect(app.value('id:chat-input')).toContain('请删除这部分内容。');
  expect(app.texts().join(' ')).toContain('Review complete');
  await selectReply(app);
  await app.press('id:selection-quick');
  await app.keyboard.press('Escape');
  expect(app.layout('id:selection-quick-menu')).toBeFalsy();
  expect(app.layout('id:selection-toolbar')).toBeTruthy();
  await app.keyboard.press('Escape');
  expect(app.layout('id:selection-toolbar')).toBeFalsy();
  expect(app.texts('id:sent-prompt').join('')).toBe('');
});

test('selection feedback also works on expanded thought text', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', { width: 1040, height: 840, platform: 'macos' });
  await app.press('text:Thought process');
  const thought = app.layout('text:Inspect changed files.')!;
  await app.drag('text:Inspect changed files.', { x: 20 - thought.width / 2, y: 0 });
  await app.waitFor('id:selection-toolbar');
  await app.press('id:selection-quote');
  expect(app.value('id:chat-input')).toContain('> ');
  expect(app.value('id:chat-input')).not.toContain('Check the migration before release.');
});

test('sidebar pins Active sessions, groups Repo -> Worktree -> Sessions, and opens two-line project chat', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', { width: 1040, height: 840, colorScheme: 'dark' });
  await app.type('id:chat-input', 'Keep this draft');
  expect(app.layout('id:sidebar-active-section')).toBeTruthy();
  expect(app.layout('id:sidebar-active-proj-sess-1')).toBeTruthy();
  expect(app.layout('id:sidebar-repo-vscode-chat')).toBeTruthy();
  expect(app.layout('id:sidebar-repo-payment-gateway')).toBeTruthy();
  expect(app.texts().join(' ')).toContain('1 inactive worktree');
  await app.press('id:toggle-inactive-vscode-chat');
  expect(app.texts().join(' ')).toContain('exp/android-drawer');

  await app.press('id:sidebar-active-proj-sess-1');
  await app.waitFor('id:project-new-session');
  expect(app.texts().join('\n')).toContain('NSH sidebar and worktree UI');
  expect(app.texts().join('\n')).toContain('vscode-chat / feat/nsh-multi-chat');

  // Consecutive keepalive ping+pong turns collapse into a single expandable divider pill.
  expect(app.texts().join(' ')).toContain('Cache keepalive · 2 pings');
  expect(app.texts().join(' ')).not.toContain('Automated cache ping');
  await app.press('id:keepalive-toggle-keepalive-proj-sess-1-ka1-u');
  await app.waitFor('id:keepalive-list-keepalive-proj-sess-1-ka1-u');
  expect(app.texts('id:keepalive-list-keepalive-proj-sess-1-ka1-u').join(' ')).toContain('13:29:16');

  // Project sort dropdown lets the user pick Recent, Status, or Name.
  expect(app.texts('id:sidebar-sort-projects').join('')).toContain('Recent');
  await app.press('id:sidebar-sort-projects');
  await app.waitFor('id:sidebar-sort-menu');
  await app.press('id:sort-opt-status');
  expect(app.texts('id:sidebar-sort-projects').join('')).toContain('Status');
  await app.press('id:sidebar-sort-projects');
  await app.waitFor('id:sidebar-sort-menu');
  await app.press('id:sort-opt-name');
  expect(app.texts('id:sidebar-sort-projects').join('')).toContain('Name');

  // New chat launcher lets the user pick a repo + worktree and start a session.
  await app.press('id:bot-tab-new-chat');
  await app.waitFor('id:new-chat-target-card');
  await app.press('id:new-chat-repo-vscode-chat');
  await app.press('id:new-chat-wt-main');
  await app.type('id:chat-input', 'Start from launcher');
  await app.submit('id:chat-input');
  await app.waitFor('id:project-new-session');
  expect(app.texts('id:sent-prompt').join('')).toBe('Start from launcher');

  await app.press('id:bot-tab-chat');
  expect(app.value('id:chat-input')).toBe('Keep this draft');

  // Empty single-worktree project opens a new session directly instead of toggling an empty tree.
  await app.press('id:sidebar-repo-btn-empty-repo');
  await app.waitFor('text:New session in empty-repo');

  // Sidebar supports collapse/expand toggle and exposes a drag resize handle.
  expect(app.layout('id:sidebar-resize-handle')).toBeTruthy();
  await app.press('id:sidebar-toggle');
  expect(app.layout('id:sidebar-resize-handle')).toBeFalsy();
  await app.press('id:sidebar-toggle');
  expect(app.layout('id:sidebar-resize-handle')).toBeTruthy();

  await app.keyboard.press('Cmd+k');
  await app.waitFor('id:bot-search-input');
});

test('narrow layout keeps Chat, Today, routines and settings accessible', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', { width: 420, height: 840, platform: 'macos' });
  await app.waitFor('id:chat-input');
  await app.press('id:bot-tab-settings');
  await app.waitFor('text:Bot identity');
  await app.press('id:settings-memory');
  await app.waitFor('text:Long-term memory');
  await app.press('id:bot-tab-runs');
  await app.waitFor('text:Activity');
  await app.press('id:bot-tab-chat');
  await app.waitFor('id:chat-input');
});

test('captures native chat evidence', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    colorScheme: 'dark',
    platform: 'macos',
    host: { params: { visual: true } },
  });
  await app.waitFor('text:Review complete');
  const capture = async (name: string) => {
    try {
      await app.screenshot(`.nsh/evidence/${name}.png`);
    } catch (err) {
      // Core/headless tests still exercise the interaction. Only a graphical target can draw pixels.
      if (!String(err).includes('a screenshot needs a real platform')) throw err;
    }
  };
  await capture('01-thread');
  await app.press('id:tools-response-1');
  await capture('13-show-work');
  await app.press('id:tools-response-1');
  await selectReply(app);
  await capture('08-selection-toolbar');
  await app.press('id:selection-quick');
  await app.waitFor('id:selection-quick-menu');
  await capture('09-quick-feedback');
  await app.press('id:selection-action-3');
  await app.type('id:chat-input', 'Please explain this change.');
  await capture('02-quote-and-compose');
  await app.submit('id:chat-input');
  await app.waitFor('text:Streaming reply');
  await capture('03-streaming');
});

test('retry resends the previous prompt without deleting a new draft', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', 'unsent draft');
  await app.press('text:Retry');
  await app.waitFor('id:stop');
  expect(app.texts('id:sent-prompt').join('')).toBe('Review today’s changes.');
  expect(app.value('id:chat-input')).toBe('unsent draft');
});

test('adds a suggested follow-up to the existing draft without sending', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', { width: 420, height: 840 });
  await app.type('id:chat-input', 'Keep this draft.');
  await app.press('text:Summarize next steps');
  expect(app.value('id:chat-input')).toBe('Keep this draft.\n\nSummarize the next steps.');
  expect(app.texts('id:sent-prompt').join('')).toBe('');
  await app.submit('id:chat-input');
  await app.waitFor('id:stop');
  expect(app.texts()).not.toContain('Summarize next steps');
});

test('switches backend via unified popover without losing draft and shows clean tool details', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', 'draft');
  await app.press('id:model-picker-trigger');
  await app.waitFor('id:model-picker-popover');
  await app.press('id:backend-agy');
  expect(app.value('id:chat-input')).toBe('draft');
  await app.press('id:backend-omp');
  expect(app.value('id:chat-input')).toBe('draft');
  await app.press('id:backend-pi');
  expect(app.value('id:chat-input')).toBe('draft');
  await app.keyboard.press('Escape');
  await app.press('id:tools-response-1');
  await app.press('id:tool-read');
  expect(app.texts().join(' ')).toContain('CHANGELOG.md');
});

test('opens Today, dual-pane Settings (Routines/Memory), and unified Search', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    colorScheme: 'dark',
  });
  expect(app.texts()).not.toContain('New Chat');
  await app.press('id:bot-tab-runs');
  expect(app.texts()).not.toContain('New background job');
  await app.press('id:bot-new-job');
  await app.waitFor('text:New background job');
  await app.type('id:bot-title', 'Check build');
  await app.type('id:bot-prompt', 'Read status');
  await app.press('id:bot-dispatch');
  await app.waitFor('text:Check build');
  await app.press('id:bot-tab-settings');
  await app.press('id:settings-routines');
  await app.waitFor('text:Daily Jira review');
  await app.press('id:bot-new-routine');
  await app.press('id:bot-schedule-interval');
  expect(app.value('id:bot-routine-minutes')).toBe('60');
  await app.press('id:bot-schedule-once');
  expect(app.value('id:bot-routine-at')).toBe('');
  await app.press('id:bot-schedule-daily');
  expect(app.value('id:bot-routine-at')).toBe('18:00');
  await app.press('text:Pause');
  await app.waitFor('text:Resume');
  await app.press('id:bot-tab-history');
  await app.type('id:bot-search-input', 'cache key');
  await app.press('id:bot-search');
  await app.waitFor('text:Cache key: GET and POST must remain distinct.');
  await app.press('text:Read surrounding messages');
  await app.press('text:Quote');
  await app.waitFor('id:chat-input');
  expect(app.value('id:chat-input')).toContain('Cache key');
});

test('captures native chat evidence: Today, Settings, and history search', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    colorScheme: 'dark',
    host: { params: { visual: true } },
  });
  await app.press('id:bot-tab-runs');
  await app.waitFor('text:Activity');
  const capture = async (name: string) => {
    try {
      await app.screenshot(`.nsh/evidence/${name}.png`);
    } catch (err) {
      if (!String(err).includes('a screenshot needs a real platform')) throw err;
    }
  };
  await capture('04-bot-home');
  await app.press('id:bot-tab-settings');
  await capture('07-bot-context');
  await app.press('id:settings-routines');
  await app.waitFor('text:Daily Jira review');
  await app.press('id:bot-new-routine');
  await capture('05-bot-routines');
  await app.press('id:bot-tab-history');
  await app.type('id:bot-search-input', 'cache key');
  await app.press('id:bot-search');
  await app.waitFor('text:Cache key: GET and POST must remain distinct.');
  await capture('06-bot-search');
});


test('captures native chat evidence: light appearance and compact layout', async () => {
  const capture = async (app: App, name: string) => {
    try { await app.screenshot(`.nsh/evidence/${name}.png`); }
    catch (err) { if (!String(err).includes('a screenshot needs a real platform')) throw err; }
  };
  const light = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1680, height: 840, colorScheme: 'light', host: { params: { visual: true } },
  });
  await capture(light, '11-light-thread');
  const compact = await open('./test-fixtures/PersonalChat.tsx', {
    width: 420, height: 840, colorScheme: 'dark', host: { params: { visual: true } },
  });
  await capture(compact, '12-compact-thread');
});

test('shows slash command popup on / and inserts selected skill or command', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', '/');
  await app.waitFor('id:slash-command-popup');
  const composerBox = app.layout('id:chat-composer')!;
  const popupBox = app.layout('id:slash-command-popup')!;
  expect(Math.abs(popupBox.x - composerBox.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(popupBox.width - composerBox.width)).toBeLessThanOrEqual(2);
  expect(app.layout('id:slash-item-new')).toBeTruthy();
  expect(app.layout('id:slash-item-compact')).toBeTruthy();
  expect(app.layout('id:slash-item-fstack-build')).toBeTruthy();

  await app.type('id:chat-input', 'fstack');
  expect(app.layout('id:slash-item-fstack-build')).toBeTruthy();
  expect(app.layout('id:slash-item-compact')).toBeFalsy();

  await app.press('id:slash-item-fstack-build');
  expect(app.value('id:chat-input')).toBe('/skill:fstack-build ');
  expect(app.layout('id:slash-command-popup')).toBeFalsy();
});

test('navigates slash command popup with down/up arrows and Tab while input is focused', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', '/');
  await app.waitFor('id:slash-command-popup');
  // Item 0 is /new, item 1 is /compact. Pressing Down + Tab should insert /compact.
  await app.keyboard.press('down');
  await app.keyboard.press('tab');
  expect(app.value('id:chat-input')).toBe('/compact ');
  expect(app.layout('id:slash-command-popup')).toBeFalsy();
});

test('triggers skills-only popup for $ mid-sentence and supports /new in project chat', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', 'please run $break');
  await app.waitFor('id:slash-command-popup');
  expect(app.layout('id:slash-item-break-ui')).toBeTruthy();
  expect(app.layout('id:slash-item-new')).toBeFalsy();
  await app.press('id:slash-item-break-ui');
  expect(app.value('id:chat-input')).toBe('please run /skill:break-ui ');

  // Switch to a project session in a clean window and invoke /new from the slash popup.
  const projApp = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    platform: 'macos',
  });
  await projApp.press('id:sidebar-active-proj-sess-1');
  await projApp.waitFor('id:project-new-session');
  await projApp.type('id:chat-input', '/new');
  await projApp.waitFor('id:slash-command-popup');
  await projApp.press('id:slash-item-new');
  expect(projApp.value('id:chat-input')).toBe('');
  expect(projApp.texts().join(' ')).toContain('New session');
});

test('switches to Dashboard without unmounting sidebar and opens a session directly from Dashboard', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    platform: 'macos',
  });
  await app.press('id:toggle-inactive-vscode-chat');
  expect(app.texts().join(' ')).toContain('exp/android-drawer');

  await app.press('id:bot-tab-dashboard');
  await app.waitFor('id:dashboard-view');
  // Sidebar expansion state is preserved while viewing Dashboard.
  expect(app.texts().join(' ')).toContain('exp/android-drawer');
  expect(app.layout('id:dashboard-usage-hero')).toBeTruthy();
  expect(app.layout('id:dashboard-quotas')).toBeTruthy();
  expect(app.layout('id:dashboard-sessions')).toBeTruthy();

  // Clicking a session row in Dashboard opens that project session in NSH.
  await app.press('id:dashboard-session-proj-sess-1');
  await app.waitFor('id:project-new-session');
  expect(app.texts().join('\n')).toContain('NSH sidebar and worktree UI');
});
