import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// На телефоне палец лежит на руле, а вторым нажимают R. Для второго касания браузер
// не создаёт click, поэтому кнопка заднего хода обязана срабатывать на pointerdown.
const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'VirtualControls.tsx'),
  'utf8',
);
const start = source.indexOf('id="vbtn-reverse"');
const end = source.indexOf('aria-label="Задний ход"', start);
const button = start >= 0 && end > start ? source.slice(start, end) : '';

const failures: string[] = [];
if (!button) failures.push('кнопка заднего хода (#vbtn-reverse) не найдена');
if (!/onPointerDown=\{[^}]*\n?[^}]*toggleReverse\(\)/.test(button)) {
  failures.push('задний ход не переключается на pointerdown: с пальцем на руле кнопка не сработает');
}
if (!/e\.detail === 0/.test(button)) {
  failures.push('click должен работать только для клавиатуры (detail === 0), иначе касание переключит дважды');
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('FIXED: задний ход включается вторым пальцем при зажатом руле.');
}
