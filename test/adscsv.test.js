const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
const { parseAdsCsv } = require('../lib/adscsv');

const opts = { today: '2026-11-04' };

test('export français : titres, point-virgule, virgule décimale, espaces, ligne de total', () => {
  const csv = [
    'Rapport sur les campagnes',
    '1 octobre 2026 - 4 novembre 2026',
    'Jour;Coût;Impr.;Clics;Conversions',
    '2026-10-23;13,41;3 180;100;0,00',
    '2026-10-24;1 234,50;12 000;400;3,00',
    'Total : Compte;1 247,91;15 180;500;3,00',
  ].join('\n');
  const p = parseAdsCsv(csv, opts);
  assert.equal(p.rows.length, 2);
  assert.deepEqual(p.rows[0], { date: '2026-10-23', cost: 13.41, clicks: 100, impressions: 3180 });
  assert.equal(p.rows[1].cost, 1234.5);
  assert.equal(p.skipped, 1);                                  // la ligne de total est ignorée
  assert.equal(p.totals.cost, 1247.91);
  assert.equal(p.from, '2026-10-23'); assert.equal(p.to, '2026-10-24');
});

test('export anglais : tabulations, point décimal, dates « Nov 4, 2026 », symbole monétaire', () => {
  const csv = ['Day\tCost\tImpr.\tClicks', '"Nov 3, 2026"\t€1,234.56\t10,000\t321', '"Nov 4, 2026"\t€10.00\t500\t12'].join('\n');
  const p = parseAdsCsv(csv, opts);
  assert.equal(p.rows[0].date, '2026-11-03'); assert.equal(p.rows[0].cost, 1234.56); assert.equal(p.rows[0].impressions, 10000);
  assert.equal(p.rows[1].cost, 10);
});

test('plusieurs campagnes par jour : les lignes d\'un même jour sont additionnées', () => {
  const csv = ['Campagne,Jour,Coût,Clics,Impr.', 'A,2026-11-02,5.50,10,100', 'B,2026-11-02,4.50,5,50', 'A,2026-11-03,1.00,1,10'].join('\n');
  const p = parseAdsCsv(csv, opts);
  assert.equal(p.rows.length, 2);
  assert.deepEqual(p.rows[0], { date: '2026-11-02', cost: 10, clicks: 15, impressions: 150 });
});

test('dates JJ/MM/AAAA, colonnes « Coût / conv. » et « Coût moy. » non confondues avec le coût', () => {
  const csv = ['Jour;Coût / conv.;Coût;Clics', '04/11/2026;2,00;7,25;9', '31/10/2026;--;3,00;1'].join('\n');
  const p = parseAdsCsv(csv, opts);
  assert.deepEqual(p.rows.map((r) => [r.date, r.cost]), [['2026-10-31', 3], ['2026-11-04', 7.25]]);
});

test('fichier sans la colonne Jour ou Coût : message clair', () => {
  assert.throws(() => parseAdsCsv('Campagne;Clics\nA;3', opts), /Colonnes introuvables/);
  assert.throws(() => parseAdsCsv('Jour;Coût\nTotal;12', opts), /Aucune ligne/);
});

test('dates futures lointaines ignorées', () => {
  const p = parseAdsCsv('Jour;Coût\n2026-11-03;5\n2027-05-01;9', opts);
  assert.equal(p.rows.length, 1); assert.equal(p.skipped, 1);
});

test('export segmenté par « Jour de la semaine » (sans dates) : message qui explique quoi corriger', () => {
  const csv = ['Rapport sur les performances des campagnes', 'Toute la période',
    'Jour de la semaine,État de la campagne,Campagne,Impr.,Clics,CTR,Coût',
    'Dimanche,Activée,PERF MAX FR,"16 913","253","1,50%","52,65"',
    'Lundi,Activée,PERF MAX FR,"13 378","225","1,68%","29,22"'].join('\n');
  assert.throws(() => parseAdsCsv(csv, opts), /Jour de la semaine.*« Jour »/);
});

test('le vrai export du jour (segmenté par Jour, virgule, devise EUR) est bien lu', () => {
  const csv = ['Rapport sur les performances des campagnes', '15 octobre 2026 - 3 novembre 2026',
    'Jour,Campagne,Code de la devise,Impr.,Clics,CTR,Coût',
    '2026-10-26,PERF MAX FR,EUR,"16 913","253","1,50%","52,65"',
    '2026-10-27,PERF MAX FR,EUR,"13 378","225","1,68%","29,22"',
    'Total : Campagnes, --, --,"30 291","478","1,58%","81,87"'].join('\n');
  const p = parseAdsCsv(csv, opts);
  assert.equal(p.rows.length, 2);
  assert.deepEqual(p.rows[0], { date: '2026-10-26', cost: 52.65, clicks: 253, impressions: 16913 });
  assert.equal(p.totals.cost, 81.87);
});
