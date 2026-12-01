// Self-check for the roommate validation/ops. Run: node server/state.check.js
import assert from 'node:assert/strict';
import { apply, clean, MAX_ROOMMATES } from './state.js';

assert.deepEqual(clean({ name: '  Ana  Lee ', link: 'https://x.dev' }), { name: 'Ana Lee', link: 'https://x.dev/' });
assert.deepEqual(clean({ name: 'Bo', link: '' }), { name: 'Bo', link: '' });
assert.throws(() => clean({ name: '', link: '' }));
assert.throws(() => clean({ name: 'x'.repeat(31) }));
assert.throws(() => clean({ name: 'Eve', link: 'javascript:alert(1)' }));
assert.throws(() => clean({ name: 'Eve', link: 'not a url' }));

let list = apply([], { action: 'add', name: 'Ana Lee', link: '' });
assert.equal(list.length, 1);
assert.match(list[0].id, /^ana-lee-[a-z0-9]{1,4}$/);
list = apply(list, { action: 'update', id: list[0].id, name: 'Ana', link: 'http://a.io' });
assert.deepEqual([list[0].name, list[0].link], ['Ana', 'http://a.io/']);
assert.throws(() => apply(list, { action: 'update', id: 'nope', name: 'x' }));
for (let i = 1; i < MAX_ROOMMATES; i++) list = apply(list, { action: 'add', name: `M${i}` });
assert.throws(() => apply(list, { action: 'add', name: 'Too many' }));
list = apply(list, { action: 'remove', id: list[0].id });
assert.equal(list.length, MAX_ROOMMATES - 1);
assert.throws(() => apply(list, { action: 'explode', id: list[0].id }));
console.log('state checks passed');
