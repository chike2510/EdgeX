import assert from 'node:assert/strict';
import { LEAGUES, SOURCE, normalizeMatch, normalizeDataset } from './import-openfootball.mjs';

assert.equal(Object.keys(LEAGUES).length, 8);
assert.equal(SOURCE, 'openfootball/football.json');

const finished = normalizeMatch({
  round: 'Matchday 1', date: '2025-08-15', time: '20:00',
  team1: 'Liverpool FC', team2: 'AFC Bournemouth',
  score: { ft: [4, 2], ht: [1, 0] }
}, 'E0', '2025-26', 0);
assert.equal(finished.homeScore, 4);
assert.equal(finished.awayScore, 2);
assert.equal(finished.status, 'finished');
assert.equal(finished.metadata.halfTimeHomeScore, 1);
assert.equal(finished.metadata.sourceTimezone, 'Europe/London');
assert.equal(finished.metadata.license, 'CC0-1.0');
assert.equal(finished.kickoffAt, '2025-08-15T19:00:00.000Z');

const scheduled = normalizeMatch({
  date: '2025-08-16', time: '15:00',
  team1: 'Aston Villa FC', team2: 'Newcastle United FC',
  score: [0, 0]
}, 'E0', '2025-26', 1);
assert.equal(scheduled.homeScore, 0);
assert.equal(scheduled.awayScore, 0);
assert.equal(scheduled.status, 'finished');

const unplayed = normalizeMatch({
  date: '2025-12-20', time: '15:00',
  team1: 'Team A', team2: 'Team B'
}, 'B1', '2025-26', 2);
assert.equal(unplayed.status, 'scheduled_or_unplayed');
assert.equal(unplayed.homeScore, null);

const rows = normalizeDataset({
  name: 'Test', matches: [
    { date: '2025-08-15', time: '20:00', team1: 'A', team2: 'B', score: { ft: [1, 0] } },
    { date: 'invalid', team1: 'C', team2: 'D' }
  ]
}, 'SP1', '2025-26');
assert.equal(rows.length, 1);
assert.equal(rows[0].competitionKey, 'SP1');
assert.throws(() => normalizeMatch({ date: '2025-08-15', team1: 'A', team2: 'B' }, 'XX', '2025-26', 0));
console.log('EdgeX OpenFootball importer checks passed.');
