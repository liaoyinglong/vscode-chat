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
