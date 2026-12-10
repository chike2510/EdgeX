import assert from 'node:assert/strict';
import { LEAGUES, parseCsv, normalizeFootballDataRow } from './import-football-data.mjs';

assert.equal(Object.keys(LEAGUES).length, 8);
const parsed = parseCsv('Date,HomeTeam,AwayTeam,Notes\r\n01/08/25,"Team, United",Away,"said ""hello"""\r\n');
assert.equal(parsed[0].HomeTeam, 'Team, United');
assert.equal(parsed[0].Notes, 'said "hello"');

const mapped = normalizeFootballDataRow({
  Date: '10/08/25', Time: '17:30', HomeTeam: 'Home FC', AwayTeam: 'Away FC',
  FTHG: '2', FTAG: '1', FTR: 'H', HS: '14', AS: '8', HST: '6',
  AST: '2', HC: '7', AC: '3', B365H: '1.91', B365D: '3.40', B365A: '4.20'
}, 'E0', '2526', 0);
assert.ok(mapped);
assert.equal(mapped.fixture.competitionKey, 'E0');
assert.equal(mapped.fixture.season, '2025/26');
assert.equal(mapped.fixture.homeScore, 2);
assert.equal(mapped.fixture.metadata.odds.B365H, 1.91);
assert.ok(mapped.teamStats.some(s => s.teamName === 'Home FC' && s.statKey === 'shots' && s.statValue === 14));
assert.ok(mapped.teamStats.some(s => s.teamName === 'Away FC' && s.statKey === 'corners' && s.statValue === 3));
assert.equal(normalizeFootballDataRow({
  Date: 'bad-date', HomeTeam: 'Home FC', AwayTeam: 'Away FC'
}, 'E0', '2526', 1), null);
console.log('EdgeX historical football importer checks passed.');
