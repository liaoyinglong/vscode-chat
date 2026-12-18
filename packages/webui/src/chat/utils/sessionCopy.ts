export function buildSessionReadPrompt(sessionId: string, title?: string): string {
  const cleanTitle = title?.trim();
  const targetDesc =
    cleanTitle && cleanTitle !== 'New Thread'
      ? `我在另一个会话「${cleanTitle}」`
      : '我在另一个会话';
  return `你可以运行 \`duneagent session read ${sessionId}\` 读取${targetDesc}中的上下文，或运行 \`duneagent session send ${sessionId} "<消息>"\` 直接向该会话发送消息。`;
}

export async function copySessionReadPrompt(sessionId: string, title?: string): Promise<boolean> {
  const text = buildSessionReadPrompt(sessionId, title);
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below.
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
