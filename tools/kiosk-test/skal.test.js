'use strict';
// Enhetstester för kioskskalets rena logik. Körs av tools/check.sh: node --test tools/kiosk-test
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.join(__dirname, '..', '..', 'files', 'usr', 'local', 'bin', 'electron-kiosk');
const { parseEnv, parseApps, buildSettings, Scope, Field, MAX_APPS } = require(path.join(dir, 'config.js'));
const { InfoFeed, clean, STALE_MS } = require(path.join(dir, 'info.js'));
const { UrlPolicy, normalize } = require(path.join(dir, 'policy.js'));
const { idleState } = require(path.join(dir, 'idle.js'));
const { stringsFor, pick, startLabelFor } = require(path.join(dir, 'strings.js'));

test('parseEnv: som load_config, inget körs och citattecken tas bort', () => {
  const env = parseEnv('A="x y"\nB=\'z\'\n# c\nC=$(rm -rf /)\n1X=no\nexport D=no\nE=ok\r\nF="en|två"\n');
  assert.equal(env.A, 'x y');
  assert.equal(env.B, 'z');
  assert.equal(env.C, '$(rm -rf /)'); // ordagrant, körs aldrig
  assert.equal(env['1X'], undefined);
  assert.equal(env['export D'], undefined);
  assert.equal(env.E, 'ok');
  assert.equal(env.F, 'en|två');
});

test('parseApps: radform med alla sju delar', () => {
  const [a] = parseApps('Sök böcker|https://primo.example.se/x/|search|primo.example.se/x/|Hitta böcker.|Search books|Find books.');
  assert.equal(a.label, 'Sök böcker');
  assert.equal(a.icon, 'search');
  assert.equal(a.nameFor(true), 'Search books');
  assert.equal(a.descFor(true), 'Find books.');
  assert.equal(a.descFor(false), 'Hitta böcker.');
  assert.ok(a.scope.contains('https://primo.example.se/x/y'));
  assert.ok(!a.scope.contains('https://primo.example.se/annat'));
});

test('parseApps: engelsk adress, värden tillåts och båda räknas som inne i tjänsten', () => {
  const { UrlPolicy } = require(path.join(dir, 'policy.js'));
  const [a] = parseApps('Karta|https://karta.example.se/|map||b|Map|d|https://map.example.se/?lang=en');
  assert.equal(a.urlFor(true), 'https://map.example.se/?lang=en');
  assert.equal(a.urlFor(false), 'https://karta.example.se/');
  assert.ok(a.inScope('https://karta.example.se/x') && a.inScope('https://map.example.se/x'));
  assert.ok(new UrlPolicy([a], []).allows('https://map.example.se/y'));
  const [j] = parseApps(JSON.stringify([{ name: 'K', url: 'https://k.example.se/', urlEn: 'http://k.example.se/en' }]));
  assert.equal(j.urlFor(true), 'https://k.example.se/', 'http är ogiltigt, den vanliga används');
});

test('parseApps: engelska faller tillbaka på svenska, och bara namn och adress krävs', () => {
  const [a] = parseApps('Karta|https://karta.example.se/');
  assert.equal(a.nameFor(true), 'Karta');
  assert.equal(a.descFor(true), '');
});

test('parseApps: JSON-form med tecken som annars förstör raderna', () => {
  const apps = parseApps(JSON.stringify([{ name: 'A | B', url: 'https://a.example.se/', desc: 'rad 1\nrad 2', nameEn: 'A and B' }]));
  assert.equal(apps.length, 1);
  assert.equal(apps[0].label, 'A | B');
  assert.equal(apps[0].desc, 'rad 1\nrad 2');
  assert.equal(apps[0].nameFor(true), 'A and B');
});

test('parseApps: ogiltiga poster hoppas över, http är ogiltigt, tak på 36', () => {
  const raw = ['Ok|https://ok.example.se/', 'Http|http://nej.example.se/', 'Utan adress', '|https://tomt.example.se/'].join('\n');
  assert.deepEqual(parseApps(raw).map((a) => a.label), ['Ok']);
  const many = Array.from({ length: 40 }, (_, i) => `T${i}|https://t${i}.example.se/`).join('\n');
  assert.equal(parseApps(many).length, MAX_APPS);
});

test('buildSettings: LAUNCHER_PER_PAGE är ett jämnt tal 2-12 (4 som standard), och i appläget högst sex tjänster', () => {
  const apps = Array.from({ length: 10 }, (_, i) => `T${i}|https://t${i}.example.se/`).join('\n');
  const pp = (v) => buildSettings({ APPS: apps, LAUNCHER_PER_PAGE: v }, '').perPage;
  assert.equal(pp(undefined), 4);
  assert.equal(pp('6'), 6);
  assert.equal(pp('7'), 6, 'udda avrundas nedåt');
  assert.equal(pp('1'), 2);
  assert.equal(pp('40'), 12);
  assert.equal(pp('x'), 4);
  assert.equal(buildSettings({ APPS: apps }, '').apps.length, 10);
  assert.equal(buildSettings({ APPS: apps, HOME_MODE: 'app' }, '').apps.length, 6);
});

test('buildSettings: fotrad som webbsida och attract loop, https krävs och gränserna hålls', () => {
  const d = buildSettings({}, '');
  assert.deepEqual(d.htmlFooter, { url: '', urlEn: '', height: 100, js: false, touch: false, native: false });
  assert.deepEqual(d.attract, { url: '', afterSec: 120, refreshMin: 10, js: false });
  const e = buildSettings({ LAUNCHER_HTML_URL: 'https://a.kth.se/f', LAUNCHER_HTML_URL_EN: 'https://a.kth.se/f/en', LAUNCHER_HTML_HEIGHT: '9999', LAUNCHER_HTML_JS: 'true', LAUNCHER_HTML_TOUCH: 'true', LAUNCHER_HTML_NATIVE: 'true',
    ATTRACT_URL: 'https://a.kth.se/l', ATTRACT_AFTER: '0', ATTRACT_REFRESH: '5000', ATTRACT_JS: 'true' }, '');
  assert.deepEqual(e.htmlFooter, { url: 'https://a.kth.se/f', urlEn: 'https://a.kth.se/f/en', height: 400, js: true, touch: true, native: true });
  assert.deepEqual(e.attract, { url: 'https://a.kth.se/l', afterSec: 0, refreshMin: 1440, js: true });
  assert.equal(buildSettings({ LAUNCHER_HTML_URL: 'http://a.kth.se/f', ATTRACT_URL: 'javascript:alert(1)' }, '').htmlFooter.url, '', 'bara https');
  assert.equal(buildSettings({ ATTRACT_URL: 'http://a.kth.se/l' }, '').attract.url, '');
  assert.equal(buildSettings({ LAUNCHER_HTML_HEIGHT: '10' }, '').htmlFooter.height, 40);
});

test('strings: ramen och dialogerna på två språk, START_LABEL på en rad', () => {
  const { bothStrings, startLabels } = require(path.join(dir, 'strings.js'));
  const b = bothStrings(8);
  assert.equal(b.sv.idleTitle, 'Är du kvar?');
  assert.equal(b.en.idleTitle, 'Are you still there?');
  assert.ok(b.sv.idleText.includes('Om 8 sekunder') && b.en.idleText.includes('In 8 seconds'));
  assert.deepEqual(startLabels('launcher', ''), { sv: 'Startsida', en: 'Home page' });
  assert.deepEqual(startLabels('app', ''), { sv: 'Hem', en: 'Home' });
  assert.deepEqual(startLabels('app', ' Till start '), { sv: 'Till start', en: '' });
  assert.deepEqual(startLabels('app', 'Till start', 'To start'), { sv: 'Till start', en: 'To start' });
  assert.deepEqual(startLabels('launcher', '', 'Main page'), { sv: 'Startsida', en: 'Main page' });
});

test('usage: byte av tjänst skrivs som rader, samma tjänst två gånger bara en gång, bara adress och namn', () => {
  const fs = require('fs'); const os = require('os');
  const { UsageLog } = require(path.join(dir, 'usage.js'));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'usage-')), 'u');
  let now = 1000;
  const u = new UsageLog(file, () => now);
  u.record('', ''); now = 1010; u.record('https://a.example.se/', 'A'); now = 1020; u.record('https://a.example.se/', 'A');
  now = 1030; u.record('', 'ignoreras');
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows, [{ t: 1000, url: '', name: '' }, { t: 1010, url: 'https://a.example.se/', name: 'A' }, { t: 1030, url: '', name: '' }]);
});

test('ikoner: hela Lucide 1.48.0 med alias, okänt namn ger info, ikoner i skalet finns', () => {
  const { ICONS, iconSvg } = require(path.join(dir, 'icons.js'));
  assert.equal(Object.keys(ICONS).length, 2118);
  for (const n of ['circle-help', 'building-2', 'book-marked', 'circle-user', 'house', 'globe', 'chevron-left', 'wifi-off', 'info']) assert.ok(ICONS[n], n);
  assert.ok(iconSvg('Circle-Help', 26).includes('<circle'), 'versaler och alias, med cirkel-element');
  assert.equal(iconSvg('finns-inte', 26), iconSvg('info', 26));
  assert.equal(iconSvg('', 26), iconSvg('info', 26));
});

test('skylt: SIGN_PAGES som JSON eller rader, https, sekunder, reserv och tillåtna värdar', () => {
  const { parseSignPages, nextIndex } = require(path.join(dir, 'signage.js'));
  assert.deepEqual(parseSignPages('[{"url":"https://a.example.se/x","s":10},{"url":"http://nej.example.se/"},{"url":"https://b.example.se/"}]', 30),
    [{ url: 'https://a.example.se/x', seconds: 10 }, { url: 'https://b.example.se/', seconds: 30 }]);
  assert.deepEqual(parseSignPages('https://a.example.se/|20\\nhttps://b.example.se/?x=1|7\\nhttp://nej', 45),
    [{ url: 'https://a.example.se/', seconds: 20 }, { url: 'https://b.example.se/?x=1', seconds: 7 }]);
  assert.deepEqual(parseSignPages('https://a.example.se/|1', 30), [{ url: 'https://a.example.se/', seconds: 5 }], 'minst 5 s');
  assert.deepEqual(parseSignPages('', 30, 'https://k.example.se/'), [{ url: 'https://k.example.se/', seconds: 30 }]);
  assert.deepEqual(parseSignPages('', 30, 'http://k.example.se/'), []);
  assert.equal(nextIndex(2, 3), 0);
  assert.equal(nextIndex(0, 1), 0);
  const env = { COMPUTER_TYPE: 'signage', SIGN_PAGES: '[{"url":"https://a.example.se/s","s":12}]', WHITE_LIST: 'kth.se' };
  const st = buildSettings(env, '');
  assert.equal(st.signage.pages.length, 1);
  assert.ok(st.allowedHosts.includes('https://a.example.se/s'), 'sidans värd tillåts');
  assert.deepEqual(buildSettings({ SIGN_PAGES: '[{"url":"https://a.example.se/"}]' }, '').signage.pages, [], 'bara på skyltar');
});

test('skylt: schema (SIGN_SCHEDULE): lista efter veckodag, tid och datum, datum vinner, off och reserv', () => {
  const { parseSchedule, activeList } = require(path.join(dir, 'signage.js'));
  const raw = JSON.stringify({
    lists: { Dag: [{ url: 'https://a.example.se/d', s: 20 }], Kväll: [{ url: 'https://a.example.se/k' }], Bokrea: [{ url: 'https://a.example.se/b', s: 9 }], Tom: [] },
    slots: [
      { list: 'Dag', days: [1, 2, 3, 4, 5], from: '08:00', to: '19:00' },
      { list: 'Kväll', days: [1, 2, 3, 4, 5], from: '19:00', to: '24:00' },
      { list: 'Bokrea', dates: ['2026-10-20', '2026-10-31'] },
      { list: 'Finns inte', from: '00:00' },
      { list: 'Dag', from: '20:00', to: '10:00' },
      { list: 'Tom', days: [7] },
    ],
    off: true,
  });
  const sc = parseSchedule(raw, 30);
  assert.equal(sc.slots.length, 4, 'okänd lista och från > till hoppas över');
  const at = (y, m, d, h, mi) => new Date(y, m - 1, d, h, mi);
  // 2026-10-14 är en onsdag, 2026-10-17 en lördag, 2026-10-18 en söndag
  assert.equal(activeList(sc, at(2026, 10, 14, 8, 0)).name, 'Dag', 'from ingår');
  assert.equal(activeList(sc, at(2026, 10, 14, 18, 59)).name, 'Dag');
  assert.equal(activeList(sc, at(2026, 10, 14, 19, 0)).name, 'Kväll', 'to ingår inte');
  assert.equal(activeList(sc, at(2026, 10, 14, 23, 59)).name, 'Kväll', '24:00 är midnatt');
  assert.equal(activeList(sc, at(2026, 10, 20, 12, 0)).name, 'Bokrea', 'datum vinner över veckodag och tid');
  assert.equal(activeList(sc, at(2026, 10, 31, 23, 0)).name, 'Bokrea', 'sista datumet ingår');
  assert.equal(activeList(sc, at(2026, 11, 1, 12, 0)).pages, null, 'söndag med tom lista: ingen lista (reserv)');
  const none = activeList(sc, at(2026, 10, 17, 12, 0));
  assert.deepEqual([none.pages, none.off], [null, true], 'ingen rad gäller och off: svart skärm');
  assert.equal(activeList(sc, at(2026, 10, 14, 7, 0)).off, true);
  assert.equal(activeList(sc, at(2026, 10, 14, 8, 0)).pages[0].seconds, 20);
  assert.equal(activeList(sc, at(2026, 10, 14, 19, 0)).pages[0].seconds, 30, 's saknas: Tid per sida');
  assert.equal(parseSchedule('inte json', 30), null);
  assert.equal(parseSchedule('[]', 30), null);
  assert.deepEqual(activeList(null, new Date()), { name: '', pages: null, off: false });
  assert.equal(buildSettings({ COMPUTER_TYPE: 'signage', SIGN_SCHEDULE: raw }, '').signage.schedule.slots.length, 4);
  assert.equal(buildSettings({ SIGN_SCHEDULE: raw }, '').signage.schedule, null, 'bara på skyltar');
  assert.ok(buildSettings({ COMPUTER_TYPE: 'signage', SIGN_SCHEDULE: raw }, '').allowedHosts.includes('https://a.example.se/k'), 'listornas värdar tillåts');
});

test('skylt: datum på sidor (start/end) och perioder för spellistor', () => {
  const { parseSignPages, parseSchedule, activeList, standardPages } = require(path.join(dir, 'signage.js'));
  const at = (y, m, d, h = 12, mi = 0) => new Date(y, m - 1, d, h, mi);
  // Sidor: dagen före, första, sista, dagen efter; saknade fält = ingen gräns; ogiltigt datum ignoreras
  const pages = parseSignPages('[{"url":"https://a.example.se/x","start":"2026-10-20","end":"2026-10-31"},{"url":"https://a.example.se/y","start":"2026-10-20"},{"url":"https://a.example.se/z","end":"nonsens"}]', 30, '');
  const urls = (list) => list.map((p) => p.url.slice(-1)).join('');
  const std = (now) => urls(standardPages(pages, [], now));
  assert.equal(std(at(2026, 10, 19, 23, 59)), 'z', 'dagen före: bara z');
  assert.equal(std(at(2026, 10, 20, 0, 0)), 'xyz', 'första dagen ingår (midnatt)');
  assert.equal(std(at(2026, 10, 31, 23, 59)), 'xyz', 'sista dagen ingår');
  assert.equal(std(at(2026, 11, 1, 0, 0)), 'yz', 'dagen efter: x har gått ut');
  // Standardlistan där alla sidor gått ut: reservsidan
  const only = parseSignPages('[{"url":"https://a.example.se/x","end":"2026-10-31"}]', 30, '');
  const fb = parseSignPages('', 30, 'https://a.example.se/start');
  assert.equal(standardPages(only, fb, at(2026, 11, 1))[0].url, 'https://a.example.se/start');
  assert.deepEqual(standardPages(only, [], at(2026, 11, 1)), []);
  // Spellista med period över årsskiftet, och sidor med datum i en lista
  const sc = parseSchedule(JSON.stringify({
    lists: {
      Dag: [{ url: 'https://a.example.se/d' }],
      Jul: [{ url: 'https://a.example.se/j' }],
      Kort: [{ url: 'https://a.example.se/k', start: '2026-10-20', end: '2026-10-31' }],
    },
    periods: { Jul: ['2026-12-01', '2027-01-06'], Trasig: ['2026-12-01'], Bak: ['2027-01-06', '2026-12-01'] },
    slots: [
      { list: 'Jul', from: '08:00', to: '20:00', dates: ['2026-12-01', '2027-01-06'] },
      { list: 'Jul', days: [1, 2, 3, 4, 5, 6, 7] },
      { list: 'Kort', days: [3] },
      { list: 'Dag' },
    ],
  }), 30);
  assert.deepEqual(Object.keys(sc.periods), ['Jul'], 'ogiltiga perioder ignoreras');
  assert.equal(activeList(sc, at(2026, 11, 30)).name, 'Dag', 'dagen före perioden: raden hoppas över, nästa matchande får chansen');
  assert.equal(activeList(sc, at(2026, 12, 1)).name, 'Jul', 'första dagen');
  assert.equal(activeList(sc, at(2026, 12, 31, 23, 59)).name, 'Jul', 'före årsskiftet');
  assert.equal(activeList(sc, at(2027, 1, 1, 0, 0)).name, 'Jul', 'efter årsskiftet');
  assert.equal(activeList(sc, at(2027, 1, 6, 23, 59)).name, 'Jul', 'sista dagen');
  assert.equal(activeList(sc, at(2027, 1, 7, 0, 0)).name, 'Dag', 'dagen efter');
  // Lista där alla sidor gått ut: som en tom lista (ingen lista, så standardlistan eller svart skärm)
  const sc2 = parseSchedule(JSON.stringify({ lists: { Kort: [{ url: 'https://a.example.se/k', start: '2026-10-20', end: '2026-10-31' }] }, slots: [{ list: 'Kort' }], off: true }), 30);
  assert.equal(activeList(sc2, at(2026, 10, 19)).pages, null, 'dagen före: inga sidor gäller');
  assert.equal(activeList(sc2, at(2026, 10, 19)).off, false, 'raden gällde, så off gäller inte (som en tom lista)');
  assert.equal(activeList(sc2, at(2026, 10, 20)).name, 'Kort');
  assert.equal(activeList(sc2, at(2026, 10, 31)).name, 'Kort');
  assert.equal(activeList(sc2, at(2026, 11, 1)).pages, null, 'dagen efter');
  // Äldre schema utan periods fungerar som förut
  assert.deepEqual(parseSchedule('{"lists":{},"slots":[]}', 30).periods, {});
});

test('skylt: SIGN_RELOAD, omladdning av en ensam sida (standard 10 minuter, 0 = aldrig, 0–1440)', () => {
  const rel = (v) => buildSettings(Object.assign({ COMPUTER_TYPE: 'signage' }, v === undefined ? {} : { SIGN_RELOAD: v }), '').signage.reloadMin;
  assert.equal(rel(), 10, 'saknas: 10');
  assert.equal(rel('0'), 0);
  assert.equal(rel('30'), 30);
  assert.equal(rel('5000'), 1440);
  assert.equal(rel('-3'), 10, 'negativt: standard');
  assert.equal(rel('x'), 10, 'ogiltigt: standard');
  assert.equal(buildSettings({ COMPUTER_TYPE: 'signage', SESSION_IDLE: '3' }, '').signage.reloadMin, 10, 'SESSION_IDLE styr inte längre');
});

test('skylt: SIGN_RESOURCES, delresurser från vilken https-adress som helst, huvudramen följer policyn', () => {
  const { UrlPolicy, requestAllowed } = require(path.join(dir, 'policy.js'));
  const pol = new UrlPolicy([], ['a.example.se']);
  assert.equal(requestAllowed(pol, 'https://cdn.annat.se/x.js', 'script', true), true, 'all: delresurs från annan https-värd');
  assert.equal(requestAllowed(pol, 'https://cdn.annat.se/x.js', 'script', false), false, 'allowed: bara tillåtna värdar');
  assert.equal(requestAllowed(pol, 'http://cdn.annat.se/x.js', 'script', true), false, 'http nekas alltid');
  assert.equal(requestAllowed(pol, 'https://annat.se/', 'mainFrame', true), false, 'huvudramen följer policyn');
  assert.equal(requestAllowed(pol, 'https://a.example.se/', 'mainFrame', true), true);
  assert.equal(requestAllowed(pol, 'data:image/png;base64,AA', 'image', false), true);
  assert.equal(requestAllowed(pol, 'blob:https://a.example.se/x', 'media', false), true);
  assert.equal(buildSettings({ COMPUTER_TYPE: 'signage' }, '').signage.resources, 'all');
  assert.equal(buildSettings({ COMPUTER_TYPE: 'signage', SIGN_RESOURCES: 'allowed' }, '').signage.resources, 'allowed');
  assert.equal(buildSettings({ COMPUTER_TYPE: 'signage', SIGN_RESOURCES: 'x' }, '').signage.resources, 'all');
});

test('inputidle: sekunder sedan senaste riktiga inmatning ur filen, null om den saknas eller är orimlig', () => {
  const fs = require('fs'); const os = require('os');
  const { inputIdleSeconds, parse } = require(path.join(dir, 'inputidle.js'));
  assert.equal(parse('1000\n', 1042), 42);
  assert.equal(parse('1000', 1000), 0);
  assert.equal(parse('abc', 1000), null);
  assert.equal(parse('0', 1000), null);
  assert.equal(parse('5000', 1000), null, 'orimlig framtid ignoreras');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inp-')), 'last-input');
  assert.equal(inputIdleSeconds(f, 5000), null, 'saknas: X:s räknare används');
  fs.writeFileSync(f, '4970\n');
  assert.equal(inputIdleSeconds(f, 5000 * 1000), 30);
});

test('parseApps: bokstavlig \\n och komma fungerar när värdet står på en rad i .config', () => {
  assert.equal(parseApps('A|https://a.example.se/\\nB|https://b.example.se/').length, 2);
  assert.equal(parseApps('A|https://a.example.se/,B|https://b.example.se/').length, 2);
});

test('parseApps: trasig JSON tolkas som rader', () => {
  assert.deepEqual(parseApps('[Sök|https://a.example.se/').map((a) => a.label), ['[Sök']);
  assert.deepEqual(parseApps('[{"name":').map((a) => a.label), []);
});

test('Scope: katalog av adressen, filnamn räknas inte som katalog', () => {
  assert.equal(Scope.fromStartUrl('https://x.se/kiosk').prefix, '/kiosk/');
  assert.equal(Scope.fromStartUrl('https://x.se/app/index.html').prefix, '/app/');
  assert.equal(Scope.parse('x.se/a/b').prefix, '/a/b/');
  assert.equal(Scope.parse(''), null);
});

test('UrlPolicy: https mot tillåtna värdar och deras underdomäner, annars blockerat', () => {
  const apps = parseApps('P|https://primo.example.se/');
  const p = new UrlPolicy(apps, ['kth.se', '*.exlibris.com', 'https://libris.kb.se/x', 'ogiltigt']);
  assert.ok(p.allows('https://primo.example.se/a'));
  assert.ok(p.allows('https://www.kth.se/'));
  assert.ok(p.allows('https://x.exlibris.com/'));
  assert.ok(p.allows('https://libris.kb.se/'));
  assert.ok(!p.allows('https://notkth.se/'));
  assert.ok(!p.allows('https://kth.se.evil.com/'));
  assert.ok(!p.allows('http://www.kth.se/'));
  for (const bad of ['file:///etc/passwd', 'data:text/html,x', 'javascript:alert(1)', 'intent://x', 'about:blank', '', null, 'inte en adress']) {
    assert.ok(!p.allows(bad), String(bad));
  }
});

test('UrlPolicy: http uppgraderas bara till tillåten värd', () => {
  const p = new UrlPolicy([], ['kth.se']);
  assert.equal(p.httpsUpgrade('http://www.kth.se/a?b=1'), 'https://www.kth.se/a?b=1');
  assert.equal(p.httpsUpgrade('http://annan.se/'), null);
  assert.equal(p.httpsUpgrade('https://www.kth.se/'), null);
});

test('normalize', () => {
  assert.equal(normalize('https://www.kth.se/x'), 'www.kth.se');
  assert.equal(normalize('*.kth.se'), 'kth.se');
  assert.equal(normalize('kth.se:443/x'), 'kth.se');
  assert.equal(normalize('localhost'), null);
});

test('idleState: aktiv, varning, återställd, och 0 betyder aldrig', () => {
  assert.equal(idleState(10, 0, 60).state, 'active');
  assert.equal(idleState(100, 300, 60).state, 'active');
  assert.deepEqual(idleState(240, 300, 60), { state: 'warning', secondsLeft: 60 });
  assert.equal(idleState(299, 300, 60).secondsLeft, 1);
  assert.equal(idleState(300, 300, 60).state, 'expired');
  assert.equal(idleState(5, 30, 60).state, 'warning'); // varningstiden längre än sessionen
  assert.equal(idleState(250, 300, 0).state, 'active');
});

test('buildSettings: standardvärden, WEBSITES som reserv och värdlistan', () => {
  const s = buildSettings({ WEBSITES: 'https://www.primo.example.se/a https://b.example.se/', WHITE_LIST: 'kth.se,exlibris.com', SESSION_IDLE: '3' }, 'jstor.org\n# c\n\nwiley.com\n');
  assert.deepEqual(s.apps.map((a) => a.label), ['primo.example.se', 'b.example.se']);
  assert.equal(s.homeMode, 'launcher');
  assert.equal(s.sessionSec, 180);
  assert.equal(s.warnSec, 60);
  assert.equal(s.printing, false);
  assert.equal(s.downloads, false);
  assert.deepEqual(s.allowedHosts, ['kth.se', 'exlibris.com', 'jstor.org', 'wiley.com']);
  const s2 = buildSettings({ HOME_MODE: 'app', LANGUAGE: 'en', NAVIGATION: 'false', PRINTER: 'true', DOWNLOADS: 'true' }, '');
  assert.equal(s2.homeMode, 'app');
  assert.equal(s2.language, 'en');
  assert.equal(s2.navigation, false);
  assert.equal(s2.printing, true);
  assert.equal(s2.downloads, true);
});

test('strings: pick och språk', () => {
  assert.equal(pick('sv', 'Hej', 'Hello', 'x'), 'Hej');
  assert.equal(pick('en', 'Hej', 'Hello', 'x'), 'Hello');
  assert.equal(pick('en', 'Hej', '', 'x'), 'Hej');
  assert.equal(pick('sv', '', '', 'standard'), 'standard');
  assert.match(stringsFor('en', 12).idleText, /In 12 seconds/);
  assert.equal(stringsFor('sv').back, 'Tillbaka');
});

test('Field.parse: text, url och clock; ogiltiga rader ignoreras', () => {
  const t = Field.parse('Öppet idag|text|8–19|Open today');
  assert.equal(t.type, 'text');
  assert.equal(t.value, '8–19');
  assert.equal(t.labelFor(true), 'Open today');
  assert.equal(t.labelFor(false), 'Öppet idag');
  assert.equal(Field.parse('Besökare|url|https://a.example.se/x|Visitors').type, 'url');
  assert.equal(Field.parse('|clock').type, 'clock');
  assert.equal(Field.parse('Klockan|CLOCK|').type, 'clock');
  assert.equal(Field.labelFor, undefined);
  for (const bad of ['', '   ', null, 'Etikett|okänd|x', 'Tom|text|', 'Http|url|http://a.example.se/', 'Fel|url|inte en adress', 'Bara etikett']) {
    assert.equal(Field.parse(bad), null, String(bad));
  }
  assert.equal(Field.parse('Etikett|text|a|').labelFor(true), 'Etikett'); // engelska faller tillbaka på svenska
});

test('buildSettings: fält, meddelande och uppdateringsintervall', () => {
  const s = buildSettings({
    LAUNCHER_FIELD_1: 'A|text|1|', LAUNCHER_FIELD_2: 'Trasig|okänd|x', LAUNCHER_FIELD_3: '|clock', LAUNCHER_FIELD_4: 'D|text|4|',
    LAUNCHER_MESSAGE: 'Stängt', LAUNCHER_MESSAGE_STYLE: 'alert', LAUNCHER_REFRESH: '5',
  }, '');
  assert.deepEqual(s.fields.map((f) => f.type), ['text', 'clock', 'text']);
  assert.equal(s.message.text, 'Stängt');
  assert.equal(s.message.style, 'alert');
  assert.equal(s.refreshMin, 5);
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_STYLE: 'info' }, '').message.style, 'info');
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_STYLE: 'warning' }, '').message.style, 'warning');
  const d = buildSettings({ LAUNCHER_MESSAGE_STYLE: 'blå', LAUNCHER_REFRESH: '999' }, '');
  assert.equal(d.message.style, 'warning');
  assert.equal(d.refreshMin, 60);
  assert.equal(buildSettings({ LAUNCHER_REFRESH: '0' }, '').refreshMin, 1);
  assert.equal(buildSettings({ LAUNCHER_REFRESH: 'x' }, '').refreshMin, 1);
  assert.equal(buildSettings({}, '').fields.length, 0);
});

test('clean: ren text, kontrolltecken bort, radbrytningar som blanksteg, högst 300 tecken', () => {
  assert.equal(clean('  rad 1\n\n  rad 2\r\n'), 'rad 1 rad 2');
  assert.equal(clean('a\u0000b\u0007c\u001bd'), 'abcd');
  assert.equal(clean('<b>fet</b> & mer'), '<b>fet</b> & mer'); // visas som text, aldrig som HTML
  assert.equal(clean('x'.repeat(500)).length, 300);
  assert.equal(clean(null), '');
});

test('InfoFeed: Polopoly-block (LAUNCHER_POLOPOLY_ID) hämtas från kth.se och tolkas till text och färg', async () => {
  const { parseAlert, htmlToText } = require(path.join(dir, 'info.js'));
  const page = '<html><body><article class="block teaser kthb-alert kthb-alert-warning" data-cid="1.111"><div class="lead"><p>&nbsp;Fel &amp; stängt <script>x()</script><span><a href="/x">Läs mer</a></span></p></div></article>' +
    '<article class="block kthb-alert kthb-alert-danger" data-cid="1.222"><p>Annat</p></article></body></html>';
  assert.deepEqual(parseAlert(page, '1.222'), { text: 'Annat', style: 'alert' }, 'danger är röd; blocket med rätt id, inte det första');
  assert.deepEqual(parseAlert(page, '1.111'), { text: 'Fel & stängt', style: 'warning' }, 'taggar, skript och entiteter; länken tas bort med sin text');
  assert.equal(parseAlert(page, '1.999'), null, 'okänt id');
  assert.equal(parseAlert(page), null, 'utan id hittas inget (LAUNCHER_MESSAGE_URL tolkar aldrig HTML)');
  assert.equal(parseAlert('<article class="kthb-alert kthb-alert-info" data-cid="1.1"><p>a</p></article>', '1.1').style, 'warning', 'KTH:s info är gul');
  assert.equal(parseAlert('<article class="kthb-alert kthb-alert-success" data-cid="1.1"><p>a</p></article>', '1.1').style, 'success');
  assert.equal(parseAlert('<article class="kthb-alert" data-cid="1.1"><p>a</p></article>', '1.1').style, null, 'ingen typ: inställningens färg');
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_STYLE: 'success' }, '').message.style, 'success');
  assert.equal(htmlToText('<b>a</b>&#228;&#x2013;&unknown;'), 'a\u00e4\u2013&unknown;');
  const s = buildSettings({ LAUNCHER_POLOPOLY_ID: '1.222', LAUNCHER_MESSAGE_URL: 'https://x.example.se/m', LAUNCHER_MESSAGE_STYLE: 'info', COMPUTER_TYPE: 'kiosk' }, '');
  assert.equal(s.message.url, 'https://www.kth.se/1.222', 'Polopoly går före adressen');
  assert.ok(s.allowedHosts.includes('https://www.kth.se/'), 'www.kth.se tillåts automatiskt');
  assert.equal(s.message.urlEn, 'https://www.kth.se/en/1.222', 'engelska adressen');
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_URL: 'https://x.example.se/m' }, '').message.urlEn, '', 'ingen engelsk adress utan Polopoly-id');
  assert.equal(buildSettings({ LAUNCHER_POLOPOLY_ID: 'abc' }, '').message.cid, '', 'ogiltigt id ignoreras');
  assert.equal(buildSettings({ LAUNCHER_POLOPOLY_ID: 'abc' }, '').allowedHosts.includes('https://www.kth.se/'), false);
  const feed = new InfoFeed(s, new UrlPolicy(s.apps, s.allowedHosts), async () => page);
  await feed.refresh();
  assert.deepEqual(feed.view(false).message, { text: 'Annat', style: 'alert', icon: 'info' }, 'blockets färg går före inställningen');
  // English: engelska adressen ger engelsk text, annars (inget block där) den svenska
  const pageEn = page.replace('Annat', 'Other');
  const answers = { 'https://www.kth.se/1.222': page, 'https://www.kth.se/en/1.222': pageEn };
  const feedEn = new InfoFeed(s, new UrlPolicy(s.apps, s.allowedHosts), async (u) => answers[u] || null);
  await feedEn.refresh();
  assert.equal(feedEn.view(true).message.text, 'Other', 'English: texten från /en/');
  assert.equal(feedEn.view(false).message.text, 'Annat', 'svenska: texten från svenska adressen');
  answers['https://www.kth.se/en/1.222'] = '<html><body>inget block</body></html>';
  await feedEn.refresh();
  assert.equal(feedEn.view(true).message.text, 'Annat', 'English utan block: den svenska texten');
  // LAUNCHER_MESSAGE_URL utan Polopoly-id är som förut: svaret visas som text, oavsett vad det innehåller
  const plain = buildSettings({ LAUNCHER_MESSAGE_URL: 'https://x.example.se/m', WHITE_LIST: 'x.example.se' }, '');
  const feedP = new InfoFeed(plain, new UrlPolicy(plain.apps, plain.allowedHosts), async () => 'Stängt i dag');
  await feedP.refresh();
  assert.equal(feedP.view(false).message.text, 'Stängt i dag', 'ren text som förut');
  const feed2 = new InfoFeed(s, new UrlPolicy(s.apps, s.allowedHosts), async () => '<html><body>ingen</body></html>');
  await feed2.refresh();
  assert.equal(feed2.view(false).message, null, 'sida utan blocket (t.ex. avpublicerat): ingen rad, aldrig rå HTML');
});

test('InfoFeed: hämtar bara tillåtna adresser, behåller senaste text och går ut efter en timme', async () => {
  const settings = buildSettings({
    APPS: 'T|https://a.example.se/',
    LAUNCHER_FIELD_1: 'Besökare|url|https://a.example.se/n|Visitors',
    LAUNCHER_FIELD_2: 'Annan|url|https://otillaten.example.org/n|',
    LAUNCHER_FIELD_3: 'Öppet|text|8–19|Open',
    LAUNCHER_MESSAGE: 'Fast text', LAUNCHER_MESSAGE_EN: 'Fixed text', LAUNCHER_MESSAGE_URL: 'https://a.example.se/m',
  }, '');
  const policy = new UrlPolicy(settings.apps, settings.allowedHosts);
  const asked = [];
  let answers = { 'https://a.example.se/n': '42', 'https://a.example.se/m': 'Stängt i dag' };
  let t = 1000;
  const feed = new InfoFeed(settings, policy, async (u) => { asked.push(u); return u in answers ? answers[u] : null; }, () => t);

  let v = feed.view(false);
  assert.equal(v.fields[0].value, '–');                       // inget hämtat än
  assert.equal(v.message.text, 'Fast text');                  // reservtexten
  await feed.refresh();
  assert.ok(!asked.includes('https://otillaten.example.org/n')); // otillåten värd hämtas aldrig
  v = feed.view(false);
  assert.equal(v.fields[0].value, '42');
  assert.equal(v.fields[1].value, '–');
  assert.equal(v.fields[2].value, '8–19');
  assert.equal(v.message.text, 'Stängt i dag');
  assert.equal(feed.view(true).fields[0].label, 'Visitors');

  answers = {};                                               // nätet försvinner: senaste texten ligger kvar
  t += 30 * 60 * 1000;
  await feed.refresh();
  assert.equal(feed.view(false).fields[0].value, '42');
  t += STALE_MS;                                              // efter en timme: streck, och reservtexten på meddelandet
  assert.equal(feed.view(false).fields[0].value, '–');
  assert.equal(feed.view(false).message.text, 'Fast text');
  assert.equal(feed.view(true).message.text, 'Fixed text');

  answers = { 'https://a.example.se/m': '' };                 // tom text från adressen = ingen rad
  await feed.refresh();
  assert.equal(feed.view(false).message, null);
  assert.equal(feed.view(true).message, null);
});

test('meddelandets ikon: standard info, none = ingen, okänt namn ger info', () => {
  assert.equal(buildSettings({}, '').message.icon, 'info');
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_ICON: 'none' }, '').message.icon, '');
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_ICON: 'printer' }, '').message.icon, 'printer');
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_ICON: ' Map-Pin ' }, '').message.icon, 'map-pin');
  assert.equal(buildSettings({ LAUNCHER_MESSAGE_ICON: 'finns-inte' }, '').message.icon, 'info');
  const feed = new InfoFeed(buildSettings({ LAUNCHER_MESSAGE: 'Hej', LAUNCHER_MESSAGE_ICON: 'clock' }, ''), new UrlPolicy([], []));
  assert.equal(feed.view(false).message.icon, 'clock');
  const none = new InfoFeed(buildSettings({ LAUNCHER_MESSAGE: 'Hej', LAUNCHER_MESSAGE_ICON: 'none' }, ''), new UrlPolicy([], []));
  assert.equal(none.view(false).message.icon, '');
});

test('INITIAL_SCALE: procent, 10–500, standard 100', () => {
  assert.equal(buildSettings({}, '').initialScale, 100);
  assert.equal(buildSettings({ INITIAL_SCALE: '140' }, '').initialScale, 140);
  assert.equal(buildSettings({ INITIAL_SCALE: '5' }, '').initialScale, 10);
  assert.equal(buildSettings({ INITIAL_SCALE: '900' }, '').initialScale, 500);
  assert.equal(buildSettings({ INITIAL_SCALE: 'x' }, '').initialScale, 100);
  assert.equal(buildSettings({ INITIAL_SCALE: '' }, '').initialScale, 100);
});

test('startknappens text: Startsida med förstasida, Hem när första tjänsten är hem, en egen START_LABEL gäller båda språken', () => {
  assert.equal(startLabelFor('sv', 'launcher', ''), 'Startsida');
  assert.equal(startLabelFor('en', 'launcher', ''), 'Home page');
  assert.equal(startLabelFor('sv', 'app', ''), 'Hem');
  assert.equal(startLabelFor('en', 'app', ''), 'Home');
  assert.equal(startLabelFor('sv', 'launcher', 'Till början'), 'Till början');
  assert.equal(startLabelFor('sv', 'app', '  Tillbaka hem '), 'Tillbaka hem');
  assert.equal(startLabelFor('en', 'launcher', 'Boka rum'), 'Boka rum'); // den egna texten gäller även på engelska, som i Android
});
