import assert from 'node:assert/strict';
import { chunkIds, dateInPeriod, lessonInCurrentView, scheduleInCurrentView } from '../src/data/queries.ts';

assert.equal(dateInPeriod('2026-12-20', '2026-12-15', '2027-01-15'), true);
assert.equal(dateInPeriod('2026-12-14', '2026-12-15', '2027-01-15'), false);
assert.equal(dateInPeriod('2027-01-15', '2026-12-15', '2027-01-15'), true);

assert.equal(lessonInCurrentView({ date: '2026-08-20', status: 'approved', type: 'formal' }, '2026-12-15', '2027-01-15', false), false);
assert.equal(lessonInCurrentView({ date: '2026-08-20', status: 'pending', type: 'formal' }, '2026-12-15', '2027-01-15', false), true);
assert.equal(lessonInCurrentView({ date: '2026-08-20', status: 'rejected', type: 'formal', revokedAt: 1 }, '2026-12-15', '2027-01-15', false), true);
assert.equal(lessonInCurrentView({ date: '2026-08-20', status: 'rejected', type: 'formal', revocationId: 'rv1' }, '2026-12-15', '2027-01-15', false), true);
assert.equal(lessonInCurrentView({ date: '2026-08-20', status: 'approved', type: 'half' }, '2026-12-15', '2027-01-15', false), true);
assert.equal(lessonInCurrentView({ date: '2026-08-20', status: 'approved', type: 'formal' }, '2026-12-15', '2027-01-15', true), true);

assert.equal(scheduleInCurrentView({ date: '2026-08-20' }, '2026-12-15', '2027-01-15', false), false);
assert.equal(scheduleInCurrentView({ date: '2026-12-20' }, '2026-12-15', '2027-01-15', false), true);

assert.deepEqual(chunkIds(['a', 'b', 'a', 'c'], 2), [['a', 'b'], ['c']]);

console.log('load scope checks passed');
