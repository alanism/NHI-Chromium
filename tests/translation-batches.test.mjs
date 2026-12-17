import {test} from 'node:test';
import assert from 'node:assert/strict';
import {translationBatches} from '../extension/translation-batches.js';

test('translation keeps Reader runs in order across both batch limits', () => {
  const runs = Array.from({length:65}, (_, i) => String(i));
  runs.push('a'.repeat(5998), 'b'.repeat(6000), 'c');
  const {batches, join} = translationBatches(runs);
  assert.deepEqual(batches.map(b => b.length), [64, 2, 1, 1]);
  assert.deepEqual(join(batches.map(b => b.map(s => '  ' + s.toUpperCase() + '\n'))),
    runs.map(s => s.toUpperCase()));
});

test('translation rejoins long runs at sentence breaks with their exact spacing', () => {
  const first = 'Lunes '.repeat(900) + 'Martes.';
  const last = 'Miércoles '.repeat(100).trim();
  const {batches, join} = translationBatches(['Hoy', first + '\n\t  ' + last, 'Fin']);
  assert.deepEqual(batches, [['Hoy', first], [last, 'Fin']]);
  assert.deepEqual(join([['Today', 'Tuesday. '], [' Wednesday', 'End']]),
    ['Today', 'Tuesday.\n\t  Wednesday', 'End']);
});

test('long unbroken passages never split emoji or combining characters', () => {
  const run = '文'.repeat(5999) + '👩🏽‍💻' + '字'.repeat(5992) + 'e\u0301x';
  const {batches, join} = translationBatches([run]);
  assert.deepEqual(batches, [['文'.repeat(5999)], ['👩🏽‍💻' + '字'.repeat(5992)], ['e\u0301x']]);
  assert.deepEqual(join(batches), [run]);
});

test('translation rejects oversized articles and incomplete or malformed results', () => {
  for (const runs of [[], [' '], [null], ['文'.repeat(500001)], Array(8193).fill('x')]) {
    assert.throws(() => translationBatches(runs));
  }
  const {join} = translationBatches(['Hola', 'Mundo']);
  for (const replies of [null, [], ['ab'], [['hello']], [['hello',' ']], [['hello',1]], [['a','b','c']]]) {
    assert.throws(() => join(replies), /Incomplete translation/);
  }
});
