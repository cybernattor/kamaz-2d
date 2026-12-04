import { MultiplayerClient } from '../src/network/multiplayerClient';

/** Реконнект (сон сервера, свёрнутая вкладка) должен вернуть игрока туда, где он был, а не в исходный спавн. */
class FakeSocket {
  static instances: FakeSocket[] = [];
  static readonly OPEN = 1;
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.instances.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
}

const globals = globalThis as unknown as Record<string, unknown>;
globals.window = { location: { protocol: 'http:', host: 'localhost:3000' } };
globals.WebSocket = FakeSocket;

const failures: string[] = [];
const client = new MultiplayerClient('Tester', {});
client.connect('room', { x: 100, y: 100, angle: 0, vehicleType: 'sedan', vehicleColor: '#fff' });
const first = FakeSocket.instances[0];
first.open();

const drive = (x: number, y: number) => client.sendUpdate({
  x, y, angle: 1.5, speed: 40, steering: 0, inVehicle: true, vehicleType: 'sedan', vehicleColor: '#fff',
  condition: 100, headlights: 0, turnSignal: 'none', isHonking: false, isSiren: false,
});
drive(2000, 2100);

// Сокет оборвался; игра ещё какое-то время продолжает слать позицию, пока идёт реконнект.
first.readyState = 3;
first.onclose?.({ code: 1006, reason: '', wasClean: false });
drive(2200, 2300);

// Реконнект (форсируем без ожидания таймера).
client.connect('room');
const second = FakeSocket.instances[FakeSocket.instances.length - 1];
second.open();
const join = second.sent.find((m) => m.type === 'join');
if (!join) failures.push('после реконнекта не отправлен join');
else if (join.x !== 2200 || join.y !== 2300 || join.angle !== 1.5) {
  failures.push(`join просит ${join.x},${join.y} вместо последней позиции 2200,2300`);
}

client.disconnect();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('FIXED: после реконнекта join просит последнюю позицию игрока, а не исходный спавн.');
