// Chat input rules, Minecraft-style: Enter always closes the chat line and
// sends it first if anything was typed. Kept outside React so a repro can
// check the behaviour without a DOM.

export const CHAT_MAX_LENGTH = 200;

/** What happens when the player presses Enter in the chat line. */
export function submitChatLine(raw: string, send: (text: string) => void, close: () => void): void {
  const text = raw.trim().slice(0, CHAT_MAX_LENGTH);
  if (text) send(text);
  close();
}
