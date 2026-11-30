import { generate, request, validateOptions } from './generator.js';

const $ = id => document.getElementById(id);
const form = $('generator-form');
const fields = form.elements;
let running = false, stopRequested = false, hasRun = false;
const number = value => new Intl.NumberFormat('ru-RU').format(value);
const types = { artists: 'Артист', venues: 'Площадка', events: 'Событие' };

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
fields.dateFrom.value = today;
fields.dateTo.value = new Date(Date.parse(today + 'T12:00:00Z') + 30 * 86400000).toISOString().slice(0, 10);

function showError(id, message = '') {
  $(id).textContent = message;
  $(id).hidden = !message;
}
function options() {
  return Object.fromEntries(['artists', 'venues', 'events', 'dateFrom', 'dateTo', 'priceMin', 'priceMax'].map(key => [key, fields[key].value]));
}
function updatePlan() {
  if (running || hasRun) return;
  const total = ['artists', 'venues', 'events'].reduce((sum, key) => sum + Math.max(0, Number(fields[key].value) || 0), 0);
  $('planned').textContent = number(total);
}
form.addEventListener('input', () => { showError('form-error'); updatePlan(); });
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => {
  const preset = { small: [10, 5, 30], medium: [50, 20, 200], large: [100, 50, 1000] }[button.dataset.preset];
  ['artists', 'venues', 'events'].forEach((key, i) => { fields[key].value = preset[i]; });
  showError('form-error'); updatePlan();
}));

async function refreshDatabase() {
  $('refresh').disabled = true;
  try {
    const summary = await request('/api/v1/dataset/summary');
    for (const kind of ['artists', 'venues', 'events']) $('db-' + kind).textContent = number(summary.counts[kind]);
    $('connection-dot').className = 'dot ready';
    $('connection').textContent = 'API подключён · PostgreSQL + PostGIS';
  } catch (error) {
    $('connection-dot').className = 'dot offline';
    $('connection').textContent = error.message;
    for (const kind of ['artists', 'venues', 'events']) $('db-' + kind).textContent = '—';
  } finally { $('refresh').disabled = false; }
}
$('refresh').addEventListener('click', refreshDatabase);

function progress({ phase, counts, total, done }) {
  $('done').textContent = number(done);
  $('planned').textContent = number(total);
  $('percent').textContent = Math.floor(done / total * 100) + '%';
  $('progress').max = total; $('progress').value = done;
  $('phase').textContent = stopRequested ? 'Останавливаемся после текущего запроса…' : phase;
  for (const kind of Object.keys(types)) $('created-' + kind).textContent = number(counts[kind]);
}
function addRecord({ kind, record }) {
  $('empty').hidden = true;
  const item = document.createElement('li');
  const check = document.createElement('span'); check.textContent = '✓'; check.setAttribute('aria-hidden', 'true');
  const details = document.createElement('div');
  const title = document.createElement('span'); title.textContent = record.title || record.name;
  const description = document.createElement('small'); description.textContent = `${types[kind]} · ${record.id}`;
  const time = document.createElement('time'); time.textContent = new Date().toLocaleTimeString('ru-RU'); time.dateTime = new Date().toISOString();
  details.append(title, description); item.append(check, details, time);
  $('journal').prepend(item);
  while ($('journal').children.length > 50) $('journal').lastElementChild.remove();
}
$('stop').addEventListener('click', () => {
  stopRequested = true; $('stop').disabled = true;
  $('phase').textContent = 'Останавливаемся после текущего запроса…';
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (running) return;
  let config;
  try { config = validateOptions(options()); } catch (error) { showError('form-error', error.message); return; }
  running = true; stopRequested = false; hasRun = true;
  $('fields').disabled = true; $('start').disabled = true;
  $('stop').hidden = false; $('stop').disabled = false;
  $('journal').replaceChildren(); $('empty').hidden = false;
  $('run-badge').textContent = 'СОЗДАЁМ';
  showError('form-error'); showError('run-error');
  try {
    const result = await generate(config, { isStopped: () => stopRequested, onProgress: progress, onCreated: addRecord });
    $('run-badge').textContent = result.stopped ? 'ОСТАНОВЛЕНО' : 'ГОТОВО';
    $('phase').textContent = result.stopped ? 'Остановлено. Подтверждённые записи сохранены.' : 'Готово! Все записи созданы и сохранены в базе.';
  } catch (error) {
    $('run-badge').textContent = 'ОШИБКА';
    $('phase').textContent = 'Заполнение прервано. Подтверждённые записи сохранены.';
    showError('run-error', error.message);
  } finally {
    running = false; $('fields').disabled = false; $('start').disabled = false;
    $('stop').hidden = true;
    await refreshDatabase();
  }
});
window.addEventListener('beforeunload', event => {
  if (running) { event.preventDefault(); event.returnValue = ''; }
});
refreshDatabase();
