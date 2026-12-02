import { isOriginAllowed, parseAllowedOrigins } from '../src/network/originPolicy';
import { resolveRemoteApiUrl, resolveWsUrl } from '../src/network/serverEndpoints';

function check(name: string, actual: unknown, expected: unknown) {
  if (actual !== expected) {
    console.error(`${name}: ожидали ${JSON.stringify(expected)}, получили ${JSON.stringify(actual)}`);
    process.exitCode = 1;
  }
}

const allowed = parseAllowedOrigins('https://cybernattor.github.io/, ,not a url,ftp://x.y');
check('в списке только валидные http(s)', allowed.size, 1);
check('без Origin пускаем (не браузер)', isOriginAllowed(undefined, 'a.com', allowed), true);
check('тот же хост', isOriginAllowed('https://a.com', 'a.com', allowed), true);
check('фронтенд с Pages', isOriginAllowed('https://cybernattor.github.io', 'a.com', allowed), true);
check('чужой сайт отклонён', isOriginAllowed('https://evil.example', 'a.com', allowed), false);
check('другой аккаунт github.io отклонён', isOriginAllowed('https://other.github.io', 'a.com', allowed), false);
check('мусорный Origin', isOriginAllowed('null', 'a.com', allowed), false);
check('пустой список = только свой хост', isOriginAllowed('https://cybernattor.github.io', 'a.com', parseAllowedOrigins('')), false);

const page = { protocol: 'https:', host: 'cybernattor.github.io' };
check('без бэкенда: хост страницы', resolveWsUrl(undefined, { protocol: 'http:', host: 'localhost:3000' }), 'ws://localhost:3000/ws');
check('https-бэкенд', resolveWsUrl('https://sandbox-rp.onrender.com/', page), 'wss://sandbox-rp.onrender.com/ws');
check('wss-бэкенд', resolveWsUrl('wss://sandbox-rp.onrender.com', page), 'wss://sandbox-rp.onrender.com/ws');
check('битый адрес падает на хост страницы', resolveWsUrl('мусор', page), 'wss://cybernattor.github.io/ws');
check('api удалённого сервера', resolveRemoteApiUrl('https://sandbox-rp.onrender.com/', '/api/health'), 'https://sandbox-rp.onrender.com/api/health');
check('api того же хоста', resolveRemoteApiUrl(undefined, '/api/health'), null);

if (!process.exitCode) console.log('FIXED: фронтенд на другом сайте ходит на удалённый сервер, чужие Origin отклоняются.');
