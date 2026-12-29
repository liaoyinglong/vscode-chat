import { expect, open, test } from 'nsh/test';

test('renders Personal Agent without Approval Inbox and switches to Dashboard overview', async () => {
  const app = await open('./App.tsx', { width: 1040, height: 740, platform: 'macos' });
  const initialTexts = app.texts();
  expect(initialTexts).toContain('DuneAgent');
  expect(initialTexts).toContain('Personal Agent');
  expect(initialTexts).not.toContain('Approval Inbox');
  expect(initialTexts).not.toContain('Chats');

  await app.press('Dashboard');
  const dashTexts = app.texts().join('\n');
  expect(dashTexts).toContain('Usage Overview');
  expect(dashTexts).toContain('Quotas');
  expect(dashTexts).toContain('Project Sessions');
});

test('quotes an existing reply into a multiline draft, sends it, renders streamed thought/tool/text, and stops', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.waitFor('text:Review complete');
  expect(app.texts().join('\n')).toContain('Check the migration before release.');
  // Quote action on the assistant turn uses the same composer as a fresh prompt.
  await app.press('id:quote-response-1');
  expect(app.value('id:chat-input') ?? '').toContain('> ');
  await app.type('id:chat-input', 'Explain this');
  await app.submit('id:chat-input');
  await app.waitFor('id:stop');
  expect(app.texts('id:sent-prompt').join('')).toContain('Explain this');
  expect(app.value('id:chat-input')).toBe('');
  await app.press('Emit tool');
  await app.press('Emit chunk');
  await app.waitFor('text:Streaming reply');
  expect(app.texts().join('\n')).toContain('Quoted result.');
  await app.press('id:stop');
  await app.waitFor('id:send');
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

test('pastes an image attachment and sends it as a separate content block', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.paste('id:chat-input', { files: ['test-fixtures/sample.png'], text: 'Inspect image' });
  await app.waitFor('text:sample.png');
  expect(app.value('id:chat-input')).toBe('Inspect image');
  await app.submit('id:chat-input');
  await app.waitFor('id:stop');
  expect(app.texts('id:sent-images').join('')).toBe('1');
});

test('uses real model selector and preserves an unsent multiline draft', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', 'first');
  await app.keyboard.press('Shift+Enter');
  await app.type('id:chat-input', 'second');
  expect(app.value('id:chat-input')).toBe('first\nsecond');
  await app.press('text:Demo model ▾');
  await app.press('text:Other model');
  expect(app.texts().join(' ')).toContain('Other model');
  expect(app.value('id:chat-input')).toBe('first\nsecond');
});

test('quotes only the selected fragment of a streamed Markdown reply', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1000,
    height: 840,
    platform: 'macos',
  });
  const heading = app.layout('text:Review complete')!;
  await app.drag('text:Review complete', { x: 50 - heading.width / 2, y: 0 });
  await app.waitFor('text:Quote selection');
  await app.press('text:Quote selection');
  const draft = app.value('id:chat-input') ?? '';
  expect(draft.startsWith('> ')).toBe(true);
  expect(draft).not.toContain('Check the migration before release.');
});

test('captures native chat evidence', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    colorScheme: 'dark',
  });
  await app.waitFor('text:Review complete');
  await app.press('text:Thought process');
  const capture = async (name: string) => {
    try {
      await app.screenshot(`.nsh/evidence/${name}.png`);
    } catch (err) {
      // Core/headless tests still exercise the interaction. Only a graphical target can draw pixels.
      if (!String(err).includes('a screenshot needs a real platform')) throw err;
    }
  };
  await capture('01-thread');
  await app.press('id:quote-response-1');
  await app.type('id:chat-input', 'Please explain this change.');
  await capture('02-quote-and-compose');
  await app.submit('id:chat-input');
  await app.press('Emit chunk');
  await app.press('Emit tool');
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

test('switches backend without losing the draft and shows compact tool details', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    platform: 'macos',
  });
  await app.type('id:chat-input', 'draft');
  await app.press('id:backend-agy');
  expect(app.value('id:chat-input')).toBe('draft');
  await app.press('id:backend-omp');
  expect(app.value('id:chat-input')).toBe('draft');
  await app.press('id:backend-pi');
  expect(app.value('id:chat-input')).toBe('draft');
  await app.press('id:tools-response-1');
  await app.press('id:tool-read');
  expect(app.texts().join(' ')).toContain('CHANGELOG.md');
});

test('opens Bot Home, dispatches a job, pauses a routine, and searches prior messages', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    colorScheme: 'dark',
  });
  expect(app.texts()).not.toContain('New Chat');
  await app.press('id:bot-home-toggle');
  await app.waitFor('text:New background job');
  await app.type('id:bot-title', 'Check build');
  await app.type('id:bot-prompt', 'Read status');
  await app.press('id:bot-dispatch');
  await app.waitFor('text:Check build');
  await app.press('id:bot-tab-routines');
  await app.waitFor('text:Daily Jira review');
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

test('captures native chat evidence: Bot Home and history search', async () => {
  const app = await open('./test-fixtures/PersonalChat.tsx', {
    width: 1040,
    height: 840,
    colorScheme: 'dark',
  });
  await app.press('id:bot-home-toggle');
  await app.waitFor('text:Background runs');
  const capture = async (name: string) => {
    try {
      await app.screenshot(`.nsh/evidence/${name}.png`);
    } catch (err) {
      if (!String(err).includes('a screenshot needs a real platform')) throw err;
    }
  };
  await capture('04-bot-home');
  await app.press('id:bot-tab-routines');
  await app.waitFor('text:Daily Jira review');
  await capture('05-bot-routines');
  await app.press('id:bot-tab-history');
  await app.type('id:bot-search-input', 'cache key');
  await app.press('id:bot-search');
  await app.waitFor('text:Cache key: GET and POST must remain distinct.');
  await capture('06-bot-search');
  await app.press('id:bot-tab-settings');
  await capture('07-bot-context');
});
