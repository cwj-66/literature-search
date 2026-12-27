import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';

const { outputText } = ts.transpileModule(readFileSync(new URL('../src/mapMotion.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } });
const { resting, fly, coast, pullOf, give, swing } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const node = (id, kind, ...papers) => ({ id, kind, papers });
const network = {
  nodes: [node('p', 'paper', 'p'), node('q', 'paper', 'q'), node('p1', 'work', 'p'), node('q1', 'work', 'q'), node('pq', 'work', 'p', 'q'), node('t', 'topic', 'p'), node('far', 'paper', 'far')],
  edges: [{ a: 0, b: 1, kind: 'link' }, { a: 0, b: 2, kind: 'cite' }, { a: 1, b: 3, kind: 'cite' }, { a: 0, b: 4, kind: 'cite' }, { a: 1, b: 4, kind: 'cite' }, { a: 0, b: 5, kind: 'topic' }],
  index: new Map(['p', 'q', 'p1', 'q1', 'pq', 't', 'far'].map((id, i) => [id, i])),
};

test('the camera arrives without passing its goal, whatever the frame rate', () => {
  for (const dt of [1 / 144, 1 / 60, 1 / 20]) {
    const flight = resting({ x: 0, y: 0, k: 1 });
    flight.aim = { x: 300, y: -200, k: 2 };
    let steps = 0;
    while (fly(flight, dt)) { assert.ok(flight.at.x <= 300 && flight.at.y >= -200 && flight.at.k <= 2); assert.ok(steps++ * dt < 3); }
    assert.deepEqual(flight.at, flight.aim);
  }
});

test('zooming keeps the point under the pointer in place all the way', () => {
  const flight = resting({ x: 40, y: 10, k: 1 }), mouse = 500, world = (mouse - 40) / 1;
  flight.aim = { x: mouse - world * 1.8, y: 10, k: 1.8 };
  for (let i = 0; i < 30; i++) { fly(flight, 1 / 60); assert.ok(Math.abs(world * flight.at.k + flight.at.x - mouse) < 0.5); }
});

test('a throw glides on in its direction and a wild one is held back', () => {
  const reach = pace => { const flight = resting({ x: 0, y: 0, k: 1 }); coast(flight, pace); while (fly(flight, 1 / 60)); return flight.at; };
  const calm = reach({ x: 400, y: 0 }), wild = reach({ x: 90000, y: 0 });
  assert.ok(calm.x > 50 && calm.x < 100 && Math.abs(calm.y) < 1e-6);
  assert.ok(wild.x < 300);
});

test('dragging a paper takes its own references along and tugs at what it is tied to', () => {
  const { own, pull } = pullOf(network, 0);
  assert.deepEqual([...own], [0, 2]);
  assert.ok(pull.get(5) > pull.get(1) && pull.get(4) > pull.get(1), 'light things follow more easily than papers');
  assert.ok(pull.get(3) > 0 && pull.get(3) < pull.get(1), 'references of a tugged paper stay with it');
  assert.equal(pull.has(6), false);
  assert.ok(Math.hypot(...Object.values(give(4000, 0, 0.36))) < 100);
});

test('released stars swing back and come to rest exactly at home', () => {
  const homes = [{ x: 0, y: 0 }, { x: 50, y: 0 }], springs = { points: homes.map(p => ({ ...p })), speed: homes.map(() => ({ x: 0, y: 0 })), homes, shift: new Map([[0, { x: 100, y: 0 }], [1, { x: 30, y: 0 }]]), held: 0 };
  swing(springs, 1 / 60);
  assert.equal(springs.points[0].x, 100, 'the one in the hand is where the hand is');
  assert.ok(springs.points[1].x > 50 && springs.points[1].x < 80, 'the other one trails');
  springs.shift = new Map(); springs.held = -1;
  let time = 0, past = 0;
  while (swing(springs, 1 / 60)) { past = Math.min(past, springs.points[0].x); time += 1 / 60; assert.ok(time < 4); }
  assert.ok(past < -2, 'it overshoots a little');
  assert.deepEqual(springs.points, homes);
});
