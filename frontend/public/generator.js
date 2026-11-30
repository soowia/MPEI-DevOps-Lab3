// Вся генерация выполняется клиентом через неизменённый API преподавателя.
export function validateOptions(input) {
  const options = { ...input };
  for (const key of ['artists', 'venues', 'events']) {
    const value = Number(input[key]);
    if (String(input[key]).trim() === '' || !Number.isInteger(value) || value < 0 || value > 10000) {
      throw new Error('Количество записей должно быть целым числом от 0 до 10 000.');
    }
    options[key] = value;
  }
  if (!options.artists && !options.venues && !options.events) throw new Error('Укажите хотя бы одну запись.');
  for (const key of ['priceMin', 'priceMax']) {
    const value = Number(input[key]);
    if (String(input[key]).trim() === '' || !Number.isInteger(value) || value < 0 || value > 2147483647) throw new Error('Цена должна быть целым числом от 0 до 2 147 483 647 ₽.');
    options[key] = value;
  }
  if (options.priceMin > options.priceMax) throw new Error('Минимальная цена больше максимальной.');
  for (const key of ['dateFrom', 'dateTo']) {
    const value = input[key];
    const parsed = Date.parse(value + 'T12:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || !Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
      throw new Error('Задайте корректные даты начала и окончания.');
    }
  }
  options.from = Date.parse(input.dateFrom + 'T00:00:00+03:00');
  options.until = Date.parse(input.dateTo + 'T00:00:00+03:00') + 86400000;
  if (options.from >= options.until) throw new Error('Дата начала позже даты окончания.');
  return options;
}

export async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error(method === 'POST'
      ? 'Связь с API потеряна. Результат последнего запроса неизвестен: проверьте счётчики базы перед новым запуском. Автоповтора нет.'
      : 'API недоступен. Проверьте Docker и нажмите «Обновить».');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.error?.message || data?.detail || data?.message;
    throw new Error(`API: HTTP ${response.status}${detail ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
  }
  if (!data) throw new Error('API вернул неожиданный ответ. Проверьте состояние контейнеров.');
  return data;
}

export async function listAll(path, api = request, isStopped = () => false) {
  const result = [];
  for (let page = 1; ; page++) {
    if (isStopped()) break;
    const response = await api(`${path}?page=${page}&page_size=100`);
    if (!Array.isArray(response.data) || !Number.isInteger(response.meta?.total)) throw new Error('Некорректный ответ списка API.');
    result.push(...response.data);
    if (result.length >= response.meta.total || response.data.length === 0) break;
  }
  return result;
}

const pick = items => items[Math.floor(Math.random() * items.length)];
const integer = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
const adjectives = ['Тихий', 'Лунный', 'Новый', 'Северный', 'Звёздный', 'Яркий', 'Летний', 'Вечерний'];
const nouns = ['ритм', 'квартет', 'голос', 'маршрут', 'свет', 'горизонт', 'аккорд', 'пульс'];

export async function generate(input, {
  api = request,
  isStopped = () => false,
  onProgress = () => {},
  onCreated = () => {},
} = {}) {
  const options = validateOptions(input);
  const counts = { artists: 0, venues: 0, events: 0 };
  const total = options.artists + options.venues + options.events;
  const session = crypto.randomUUID().slice(0, 8);
  const report = phase => onProgress({ phase, counts: { ...counts }, total, done: counts.artists + counts.venues + counts.events });
  report('Подготовка');
  try {
    const genres = (await api('/api/v1/meta/genres')).data;
    const districts = (await api('/api/v1/meta/districts')).data;
    if (!genres?.length || !districts?.length) throw new Error('Справочники API пусты.');
    let artists = [], venues = [];
    // При нуле новых сущностей используем весь существующий каталог, с пагинацией.
    if (options.events && !options.artists) artists = await listAll('/api/v1/artists', api, isStopped);
    if (options.events && !options.venues) venues = await listAll('/api/v1/venues', api, isStopped);
    if (isStopped()) return { counts, stopped: true };
    if (options.events && !options.artists && !artists.length) throw new Error('В базе нет артистов. Укажите количество новых артистов больше нуля.');
    if (options.events && !options.venues && !venues.length) throw new Error('В базе нет площадок. Укажите количество новых площадок больше нуля.');

    const save = async (kind, payload) => {
      const result = await api(`/api/v1/${kind}`, { method: 'POST', body: payload });
      if (!result?.id) throw new Error('API не подтвердил создание записи: отсутствует UUID. Проверьте базу перед повтором.');
      counts[kind]++;
      onCreated({ kind, record: result });
      report({ artists: 'Создание артистов', venues: 'Создание площадок', events: 'Создание событий' }[kind]);
      return result;
    };

    for (let i = 0; i < options.artists && !isStopped(); i++) {
      const artist = await save('artists', {
        name: `${pick(adjectives)} ${pick(nouns)} · ${session}-${i + 1}`,
        description: 'Синтетический артист для лабораторной работы №3.',
        primary_genre_code: pick(genres).code,
      });
      artists.push(artist);
    }
    for (let i = 0; i < options.venues && !isStopped(); i++) {
      // Учебные адреса вымышлены. Координаты намеренно не приписываем адресу.
      const street = `Учебная улица ${integer(1, 100)}`;
      const house = String(integer(1, 150));
      const venue = await save('venues', {
        name: `${pick(['Сцена', 'Арт-пространство', 'Зал', 'Клуб'])} «${pick(adjectives)} ${pick(nouns)}» · ${session}-${i + 1}`,
        city: 'Москва', district_code: pick(districts).code, street, house,
        formatted_address: `Москва, ${street}, д. ${house}`,
        capacity: integer(50, 1500),
        description: 'Синтетическая площадка; адрес вымышленный, координаты не заданы.',
      });
      venues.push(venue);
    }
    for (let i = 0; i < options.events && !isStopped(); i++) {
      const artist = pick(artists), venue = pick(venues);
      const duration = integer(1, 3) * 3600000;
      const start = integer(options.from, options.until - duration - 1);
      await save('events', {
        title: `${pick(['Вечер', 'Встреча', 'Выступление', 'Программа'])}: ${artist.name} · ${i + 1}`,
        description: 'Синтетическое событие, созданное генератором лабораторной работы №3.',
        artist_id: artist.id, venue_id: venue.id,
        genre_code: artist.primary_genre_code || pick(genres).code,
        starts_at: new Date(start).toISOString(), ends_at: new Date(start + duration).toISOString(),
        price_rub: integer(options.priceMin, options.priceMax),
        age_rating: pick([0, 6, 12, 16, 18]), ticket_quota: integer(1, venue.capacity),
        status: 'published', tags: ['lab3', 'synthetic', session],
      });
    }
    return { counts, stopped: isStopped() && counts.artists + counts.venues + counts.events < total };
  } catch (error) {
    error.counts = { ...counts };
    throw error;
  }
}
