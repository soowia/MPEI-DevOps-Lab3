import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, validateOptions, listAll } from '../frontend/public/generator.js';

const defaults = { artists: 2, venues: 2, events: 8, dateFrom: '2026-12-01', dateTo: '2026-12-01', priceMin: 0, priceMax: 10 };
function fakeApi({ failAt = Infinity } = {}) {
  const rows = { artists: [], venues: [], events: [] };
  let posted = 0;
  const api = async (path, options) => {
    if (path.endsWith('/genres')) return { data: [{ code: 'concert', name: 'Концерт' }] };
    if (path.endsWith('/districts')) return { data: [{ code: 'CAO', name: 'ЦАО' }] };
    const kind = path.split('/')[3].split('?')[0];
    if (!options) return { data: rows[kind], meta: { total: rows[kind].length } };
    if (++posted === failAt) throw new Error('Сервер недоступен');
    const record = { ...options.body, id: crypto.randomUUID() };
    if (kind === 'events') {
      assert.ok(rows.artists.some(item => item.id === record.artist_id));
      assert.ok(rows.venues.some(item => item.id === record.venue_id));
      const venue = rows.venues.find(item => item.id === record.venue_id);
      assert.ok(record.ticket_quota > 0 && record.ticket_quota <= venue.capacity);
      assert.ok(record.price_rub >= defaults.priceMin && record.price_rub <= defaults.priceMax);
      const bounds = validateOptions(defaults);
      assert.ok(Date.parse(record.starts_at) >= bounds.from);
      assert.ok(Date.parse(record.ends_at) < bounds.until);
      assert.ok(Date.parse(record.starts_at) < Date.parse(record.ends_at));
    }
    rows[kind].push(record);
    return record;
  };
  return { api, rows };
}

test('Валидация: пустой набор, дроби, отрицательные значения, цены и обратные даты', () => {
  for (const bad of [
    { artists: 0, venues: 0, events: 0 }, { artists: 1.5 }, { venues: -1 },
    { events: 10001 }, { priceMin: 11 }, { priceMax: -1 }, { priceMax: 1.5 },
    { dateFrom: '2026-12-02' }, { dateTo: '' }, { dateFrom: '2026-02-31' }, { artists: '' },
  ]) assert.throws(() => validateOptions({ ...defaults, ...bad }));
  assert.equal(validateOptions(defaults).priceMin, 0);
});
test('Пустая база: создание связанных записей с правильными ценами, датами и квотами', async () => {
  const { api, rows } = fakeApi();
  const progress = [];
  const result = await generate(defaults, { api, onProgress: value => progress.push(value) });
  assert.deepEqual(result.counts, { artists: 2, venues: 2, events: 8 });
  assert.equal(rows.events.length, 8);
  assert.equal(progress.at(-1).done, 12);
  assert.equal(result.stopped, false);
});
test('Остановка после подтверждённой записи сохраняет точные счётчики', async () => {
  const { api, rows } = fakeApi(); let stopped = false;
  const result = await generate(defaults, { api, isStopped: () => stopped, onCreated: () => { stopped = true; } });
  assert.deepEqual(result.counts, { artists: 1, venues: 0, events: 0 });
  assert.equal(result.stopped, true);
  assert.equal(rows.artists.length, 1);
});
test('Ошибка записи: счётчик не включает неудачный запрос, повтора нет', async () => {
  const { api, rows } = fakeApi({ failAt: 4 });
  await assert.rejects(generate(defaults, { api }), error => {
    assert.deepEqual(error.counts, { artists: 2, venues: 1, events: 0 }); return true;
  });
  assert.equal(rows.venues.length, 1);
});
test('Ноль новых артистов/площадок: повторное использование существующего каталога', async () => {
  const { api, rows } = fakeApi();
  await generate({ ...defaults, events: 0 }, { api });
  await generate({ ...defaults, artists: 0, venues: 0 }, { api });
  assert.equal(rows.artists.length, 2); assert.equal(rows.venues.length, 2); assert.equal(rows.events.length, 8);
});
test('Нельзя создавать события без зависимостей в пустой базе', async () => {
  const { api, rows } = fakeApi();
  await assert.rejects(generate({ ...defaults, artists: 0 }, { api }), /нет артистов/);
  assert.equal(rows.venues.length, 0);
});
test('Существующие записи читаются со всех страниц', async () => {
  const pages = [];
  const rows = await listAll('/api/v1/artists', async path => {
    pages.push(path); const page = Number(new URL('http://localhost' + path).searchParams.get('page'));
    return { data: Array.from({ length: page === 1 ? 100 : 7 }, () => ({})), meta: { total: 107 } };
  });
  assert.equal(rows.length, 107); assert.equal(pages.length, 2);
});
