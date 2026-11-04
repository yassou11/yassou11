/**
 * Lecture d'un export CSV/TSV téléchargé depuis Google Ads (aucune connexion au compte).
 * Tolère : lignes de titre avant l'en-tête, séparateurs tab / ; / ,, nombres « 1 234,56 » ou « 1,234.56 »,
 * dates ISO, JJ/MM/AAAA, « Nov 4, 2026 », « 4 nov. 2026 », lignes de total, une ligne par campagne et par jour.
 */
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^["'\s ]+|["'\s ]+$/g, '');

const MONTHS = {
  jan: 1, janv: 1, january: 1, janvier: 1, feb: 2, fev: 2, febr: 2, fevr: 2, february: 2, fevrier: 2,
  mar: 3, mars: 3, march: 3, apr: 4, avr: 4, april: 4, avril: 4, may: 5, mai: 5,
  jun: 6, juin: 6, june: 6, jul: 7, juil: 7, july: 7, juillet: 7, aug: 8, aout: 8, august: 8,
  sep: 9, sept: 9, september: 9, septembre: 9, oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11, dec: 12, december: 12, decembre: 12,
};

function splitLine(line, delim) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

const mk = (y, m, d) => {
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 ? t.toISOString().slice(0, 10) : null;
};

function parseDate(raw, order) {
  const s = norm(raw).replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return mk(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(s);
  if (m) return order === 'mdy' ? mk(+m[3], +m[1], +m[2]) : mk(+m[3], +m[2], +m[1]);
  let month = null, day = null, year = null;
  for (const t of s.split(' ').map((x) => x.replace(/\.$/, ''))) {
    if (/^\d{4}$/.test(t)) year = +t; else if (/^\d{1,2}$/.test(t)) day = +t; else if (MONTHS[t]) month = MONTHS[t];
  }
  return month && day && year ? mk(year, month, day) : null;
}

function detectDateOrder(rawDates) {
  for (const r of rawDates) {
    const m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-]\d{4}$/.exec(norm(r));
    if (m && +m[1] > 12) return 'dmy';
    if (m && +m[2] > 12) return 'mdy';
  }
  return 'dmy';
}

function detectDecimal(values) {
  let comma = 0, dot = 0;
  for (const v of values) {
    const t = String(v).replace(/[^\d.,]/g, '');
    if (/,\d{1,2}$/.test(t)) comma++; else if (/\.\d{1,2}$/.test(t)) dot++;
  }
  return comma > dot ? ',' : '.';
}

function toMoney(v, dec) {
  let t = String(v ?? '').trim();
  if (!t || /^[-–—\s]*$/.test(t)) return 0;
  t = t.replace(/[^\d.,-]/g, '');
  t = dec === ',' ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : NaN;
}
const toInt = (v) => parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10) || 0;

const isDateCol = (c) => ['day', 'jour', 'date'].includes(c);
const isCostCol = (c) => /^(cost|cout|spend|depenses?)(\s*\(.*\))?$/.test(c);
const isImprCol = (c) => /^(impr\.?|impressions?)$/.test(c);
const isClickCol = (c) => /^(clicks?|clics?)$/.test(c);

function parseAdsCsv(text, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const lines = String(text).replace(/^﻿/, '').split(/\r\n|\n|\r/);
  let header = null, delim = null, hi = -1;
  for (let i = 0; i < Math.min(lines.length, 40) && !header; i++) {
    for (const d of ['\t', ';', ',']) {
      const cells = splitLine(lines[i], d).map(norm);
      if (cells.length >= 2 && cells.some(isDateCol) && cells.some(isCostCol)) { header = cells; delim = d; hi = i; break; }
    }
  }
  if (!header && lines.slice(0, 40).some((l) => /jour de la semaine|day of the week/.test(norm(l)))) {
    throw new Error('Ton fichier est segmenté par « Jour de la semaine » (lundi, mardi…) : il n\'y a donc pas de dates. Dans Google Ads : Segmenter → Heure → « Jour » (et non « Jour de la semaine »), puis télécharge à nouveau.');
  }
  if (!header) throw new Error('Colonnes introuvables : l\'export doit contenir au minimum « Jour » (ou Day / Date) et « Coût » (ou Cost). Pense à segmenter par Jour avant de télécharger.');
  const di = header.findIndex(isDateCol), ci = header.findIndex(isCostCol);
  const ii = header.findIndex(isImprCol), ki = header.findIndex(isClickCol);

  const rows = lines.slice(hi + 1).map((l) => (l.trim() ? splitLine(l, delim) : null)).filter((c) => c && c.length > Math.max(di, ci));
  const order = detectDateOrder(rows.map((c) => c[di]));
  const dec = detectDecimal(rows.map((c) => c[ci]));
  const maxDate = new Date(Date.parse(today) + 2 * 864e5).toISOString().slice(0, 10);

  const byDate = new Map();
  let skipped = 0;
  for (const c of rows) {
    const date = parseDate(c[di], order), cost = toMoney(c[ci], dec);
    if (!date || date > maxDate || Number.isNaN(cost)) { skipped++; continue; }   // lignes de total, titres, etc.
    const d = byDate.get(date) || { date, cost: 0, clicks: 0, impressions: 0 };
    d.cost += cost; d.clicks += ki >= 0 ? toInt(c[ki]) : 0; d.impressions += ii >= 0 ? toInt(c[ii]) : 0;
    byDate.set(date, d);
  }
  const list = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((d) => ({ ...d, cost: Math.round(d.cost * 100) / 100 }));
  if (!list.length) throw new Error('Aucune ligne avec une date lisible dans ce fichier.');
  return {
    rows: list, skipped, from: list[0].date, to: list[list.length - 1].date,
    totals: list.reduce((t, d) => ({ cost: Math.round((t.cost + d.cost) * 100) / 100, clicks: t.clicks + d.clicks, impressions: t.impressions + d.impressions }), { cost: 0, clicks: 0, impressions: 0 }),
    hasClicks: ki >= 0, hasImpressions: ii >= 0,
  };
}

module.exports = { parseAdsCsv };
