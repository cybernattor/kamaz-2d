// Chat line (Minecraft-style): Enter sends what was typed and closes the chat
// right away; Enter on an empty line just closes it. Esc closes without sending.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAT_MAX_LENGTH, submitChatLine } from '../src/game/chatInput';

const fail = (msg: string) => { console.error(`chat-enter-closes: FAIL - ${msg}`); process.exit(1); };

const run = (raw: string) => {
  const sent: string[] = [];
  let closed = 0;
  submitChatLine(raw, (text) => sent.push(text), () => { closed += 1; });
  return { sent, closed };
};

const typed = run('  привет всем  ');
if (typed.sent.length !== 1 || typed.sent[0] !== 'привет всем') fail('Enter must send the trimmed text once');
if (typed.closed !== 1) fail('Enter after typing must close the chat');

const empty = run('   ');
if (empty.sent.length !== 0) fail('empty line must not be sent');
if (empty.closed !== 1) fail('Enter on an empty line must close the chat');

const long = run('x'.repeat(CHAT_MAX_LENGTH + 50));
if (long.sent[0].length !== CHAT_MAX_LENGTH) fail('message must be cut to CHAT_MAX_LENGTH');

// The component must route its form submit through submitChatLine with onClose,
// otherwise the chat would stay open after sending (the old behaviour).
const overlay = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'ChatOverlay.tsx'), 'utf8');
if (!/submitChatLine\(value,\s*onSendChat,\s*onClose\)/.test(overlay)) fail('ChatOverlay submit must use submitChatLine(value, onSendChat, onClose)');

// The Enter that opens the chat must not also submit it: in a browser the key
// reached the new input and closed the chat at once.
const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'), 'utf8');
const opening = app.slice(app.indexOf("e.code === 'Enter') {"), app.indexOf('setShowChat(true);'));
if (!opening.includes('e.preventDefault();')) fail('the Enter that opens the chat must be consumed (preventDefault)');

console.log('chat-enter-closes: OK - Enter sends and closes, empty Enter closes');
