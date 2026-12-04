// Загрузка данных Upptime из репозитория sctoolstech/status
const REPO = 'sctoolstech/status';
const RAW = `https://raw.githubusercontent.com/${REPO}/master`;
const API = `https://api.github.com/repos/${REPO}`;
const DAYS = 90;

const MONTHS = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];

function dayKey(d) { return d.toISOString().slice(0, 10); }
function fmtDay(d) { return `${d.getDate()} ${MONTHS[d.getMonth()]}`; }
function fmtPct(s) {
  const n = parseFloat(s);
  if (isNaN(n)) return '—';
  if (n >= 100) return '100%';
  return n.toFixed(2).replace('.', ',') + '%';
}
function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}
function fmtAgo(date) {
  const min = Math.round((Date.now() - date) / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} ${plural(min, 'минуту', 'минуты', 'минут')} назад`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ${plural(h, 'час', 'часа', 'часов')} назад`;
  const d = Math.round(h / 24);
  return `${d} ${plural(d, 'день', 'дня', 'дней')} назад`;
}
function fmtDuration(min) {
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}
function fmtDateTime(d) {
  return `${fmtDay(d)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

// Последние проверки сайта из сообщений коммитов: «🟩 Аукцион is up (200 in 529 ms)»
async function loadChecks(slug) {
  try {
    const commits = await getJSON(`${API}/commits?path=history/${slug}.yml&per_page=100`);
    return commits.map(c => {
      const m = c.commit.message.match(/is (up|down|degraded).*?\((\d+) in (\d+) ms\)/);
      return m ? { at: new Date(c.commit.committer.date), status: m[1], ms: +m[3] } : null;
    }).filter(Boolean).reverse();
  } catch { return []; }
}

async function loadIncidents() {
  try {
    const issues = await getJSON(`${API}/issues?state=all&labels=status&per_page=30`);
    return issues.map(i => {
      const degraded = /degraded/i.test(i.title);
      const name = i.title.replace(/^[^\p{L}]+/u, '').replace(/\s+(is down|has degraded performance).*$/i, '');
      const opened = new Date(i.created_at);
      const closed = i.closed_at ? new Date(i.closed_at) : null;
      return { name, degraded, opened, closed, url: i.html_url };
    });
  } catch { return []; }
}

function buildDays(dailyMinutesDown, startTime) {
  const out = [];
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const start = startTime ? new Date(startTime) : null;
  if (start) start.setHours(0, 0, 0, 0);
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    const key = dayKey(d);
    const noData = start && d < start;
    const down = dailyMinutesDown[key] || 0;
    out.push({ date: d, down, level: noData ? 'none' : down === 0 ? 'ok' : down < 30 ? 'warn' : 'bad' });
  }
  return out;
}

async function loadHistoryStart(slug) {
  try {
    const r = await fetch(`${RAW}/history/${slug}.yml`);
    const t = await r.text();
    const m = t.match(/startTime:\s*(\S+)/);
    return m ? m[1] : null;
  } catch { return null; }
}

async function loadAll() {
  if (new URLSearchParams(location.search).has('demo')) return demoData();
  const summary = await getJSON(`${RAW}/history/summary.json`);
  const [incidents, ...perSite] = await Promise.all([
    loadIncidents(),
    ...summary.map(async s => {
      const [checks, start] = await Promise.all([loadChecks(s.slug), loadHistoryStart(s.slug)]);
      return { checks, start };
    }),
  ]);
  const sites = summary.map((s, i) => ({
    name: s.name,
    url: s.url,
    host: s.url.replace(/^https?:\/\//, ''),
    status: s.status,
    uptimeMonth: s.uptimeMonth,
    timeMonth: s.timeMonth,
    days: buildDays(s.dailyMinutesDown || {}, perSite[i].start),
    checks: perSite[i].checks,
  }));
  // Upptime коммитит только при смене состояния, поэтому время проверки берём из последнего запуска
  const lastRun = await getJSON(`${API}/actions/workflows/uptime.yml/runs?status=success&per_page=1`)
    .then(r => r.workflow_runs[0] && new Date(r.workflow_runs[0].updated_at)).catch(() => null);
  const last = lastRun || sites.flatMap(s => s.checks.map(c => c.at)).sort((a, b) => b - a)[0] || null;
  return { sites, incidents, lastCheck: last };
}

// Данные для просмотра вида со сбоями: ?demo
function demoData() {
  const now = Date.now();
  const mkChecks = (base, spikes) => Array.from({ length: 100 }, (_, i) => ({
    at: new Date(now - (100 - i) * 300000),
    status: spikes.includes(i) ? 'down' : 'up',
    ms: Math.round(base + Math.sin(i / 6) * base * 0.15 + (i % 7) * 12 + (spikes.includes(i) ? base * 2 : 0)),
  }));
  const dmd = (pairs) => Object.fromEntries(pairs.map(([ago, min]) => [dayKey(new Date(now - ago * 864e5)), min]));
  return {
    lastCheck: new Date(now - 3 * 60000),
    sites: [
      { name: 'Сайт', url: 'https://sctools.tech', host: 'sctools.tech', status: 'up', uptimeMonth: '99.97%', timeMonth: 612,
        days: buildDays(dmd([[12, 8], [41, 3]]), new Date(now - 70 * 864e5).toISOString()), checks: mkChecks(600, []) },
      { name: 'Аукцион', url: 'https://auction.sctools.tech', host: 'auction.sctools.tech', status: 'down', uptimeMonth: '98.41%', timeMonth: 534,
        days: buildDays(dmd([[0, 47], [3, 12], [27, 95], [28, 15]]), new Date(now - 70 * 864e5).toISOString()), checks: mkChecks(520, [96, 97, 98, 99]) },
    ],
    incidents: [
      { name: 'Аукцион', degraded: false, opened: new Date(now - 22 * 60000), closed: null, url: '#' },
      { name: 'Аукцион', degraded: false, opened: new Date(now - 3 * 864e5), closed: new Date(now - 3 * 864e5 + 12 * 60000), url: '#' },
      { name: 'Сайт', degraded: true, opened: new Date(now - 12 * 864e5), closed: new Date(now - 12 * 864e5 + 8 * 60000), url: '#' },
    ],
  };
}

const STATUS_TEXT = { up: 'Работает', down: 'Не отвечает', degraded: 'Медленно' };

function headline(sites) {
  const down = sites.filter(s => s.status === 'down').map(s => s.name);
  const slow = sites.filter(s => s.status === 'degraded').map(s => s.name);
  const join = a => a.length === 1 ? a[0] : a.slice(0, -1).join(', ') + ' и ' + a[a.length - 1];
  if (down.length === sites.length) return { level: 'bad', text: 'Сервисы не отвечают' };
  if (down.length) return { level: 'bad', text: `${join(down)} ${down.length === 1 ? 'не отвечает' : 'не отвечают'}` };
  if (slow.length) return { level: 'warn', text: `${join(slow)} ${slow.length === 1 ? 'работает медленно' : 'работают медленно'}` };
  return { level: 'ok', text: 'Все сервисы работают' };
}

function dayTip(d) {
  if (d.level === 'none') return `${fmtDay(d.date)} · нет данных`;
  if (d.level === 'ok') return `${fmtDay(d.date)} · без сбоев`;
  return `${fmtDay(d.date)} · недоступен ${fmtDuration(d.down)}`;
}

function sparkPath(checks, w, h) {
  if (checks.length < 2) return '';
  const ms = checks.map(c => c.ms);
  const max = Math.max(...ms) * 1.1, min = Math.min(...ms) * 0.9;
  const x = i => (i / (checks.length - 1)) * w;
  const y = v => h - ((v - min) / (max - min || 1)) * h;
  return checks.map((c, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(c.ms).toFixed(1)}`).join(' ');
}

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
