import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEpg } from '../src/epg.js';

function attributes(xml) {
  return [...xml.matchAll(/<programme ([^>]+)>/g)].map((m) => Object.fromEntries(
    [...m[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]]),
  ));
}

function parseXmltvDate(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2}) ([+-]\d{4})$/.exec(s);
  assert.ok(m, `bad xmltv date: ${s}`);
  return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
}

test('buildEpg emits xmltv with channels and programmes', () => {
  const chs = [{ id: 'a', title: 'Race A', scheduleStart: '2026-11-22T06:00:00.000Z', scheduleEnd: '2026-11-22T09:00:00.000Z' }];
  const out = buildEpg(chs, 'http://localhost:9080');
  assert.match(out, /<tv /);
  assert.match(out, /<channel id="a">/);
  assert.match(out, /<programme/);
  assert.match(out, /Race A/);
  assert.doesNotMatch(out, /null|Invalid Date/);
});

test('buildEpg covers the current time slot with an aligned programme', () => {
  const before = new Date();
  const out = buildEpg([{ id: 'a', title: 'Race A' }], 'http://localhost:9080');
  const after = new Date();
  const slots = attributes(out).map((a) => ({ start: parseXmltvDate(a.start), stop: parseXmltvDate(a.stop) }));

  assert.ok(slots.length >= 5, 'guide should contain several time blocks');
  assert.ok(slots[0].start <= before, 'first programme must start before or at now');
  assert.ok(slots[0].stop > after, 'first programme must still be running now');
  assert.equal(slots[0].start.getUTCHours() % 3, 0, 'start must be on a 3-hour boundary');
  assert.equal(slots[0].start.getUTCMinutes(), 0);
  for (const s of slots) assert.ok(s.stop > s.start);
});

test('buildEpg includes a real future schedule', () => {
  const start = new Date(Date.now() + 60 * 60 * 1000);
  const stop = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const out = buildEpg([{ id: 'a', title: 'Race A', scheduleStart: start.toISOString(), scheduleEnd: stop.toISOString() }], 'http://localhost');
  const slots = attributes(out).map((a) => ({ start: parseXmltvDate(a.start), stop: parseXmltvDate(a.stop) }));
  assert.ok(slots.some((s) => s.start.getTime() === Math.floor(start.getTime() / 1000) * 1000));
});
