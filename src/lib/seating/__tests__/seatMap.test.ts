/** Seat map rules shared by the seat picker and the server. Run: npm run test:whatsapp */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseSeatKey, parseSeatMap, rowLabel, seatKeysFrom, seatLabel, seatMapForTickets } from '../seatMap';

const T5 = 'a7269fd5-7b42-4c09-958d-191186e69aba';
const T1 = 'c7922feb-47ac-4624-8279-a089244704f5';
const raw = {
  fohAfter: 'T5',
  sections: [
    { code: 'T5', name: 'Tier 5', ticketTypeId: T5, rows: 10, seatsPerRow: 50, aisleAfter: 25 },
    { code: 'T1', name: 'Tier 1', ticketTypeId: T1, rows: 20, seatsPerRow: 100, aisleAfter: 50 },
  ],
};

describe('seat map', () => {
  test('parses a valid map and rejects malformed ones', () => {
    const map = parseSeatMap(raw)!;
    assert.equal(map.sections.length, 2);
    assert.equal(map.sections[1].aisleAfter, 50);
    assert.equal(parseSeatMap(null), null);
    assert.equal(parseSeatMap({ sections: [] }), null);
    assert.equal(parseSeatMap({ sections: [{ ...raw.sections[0], code: 'T-5' }] }), null);
    assert.equal(parseSeatMap({ sections: [{ ...raw.sections[0], rows: 0 }] }), null);
    assert.equal(parseSeatMap({ sections: [{ ...raw.sections[0], ticketTypeId: 'nope' }] }), null);
  });

  test('row letters match the database (A..Z, then AA)', () => {
    assert.equal(rowLabel(1), 'A');
    assert.equal(rowLabel(3), 'C');
    assert.equal(rowLabel(26), 'Z');
    assert.equal(rowLabel(27), 'AA');
    assert.equal(rowLabel(52), 'AZ');
    assert.equal(rowLabel(53), 'BA');
  });

  test('seat keys only name seats that exist', () => {
    const map = parseSeatMap(raw)!;
    assert.equal(parseSeatKey(map, 'T5-10-50')?.section.code, 'T5');
    assert.equal(parseSeatKey(map, 'T5-11-1'), null);
    assert.equal(parseSeatKey(map, 'T5-1-51'), null);
    assert.equal(parseSeatKey(map, 'T9-1-1'), null);
    assert.equal(parseSeatKey(map, 'T5-0-1'), null);
    assert.equal(seatLabel(map, 'T5-3-12'), 'Tier 5 · Row C · Seat 12');
  });

  test('seat keys from a request are cleaned and de-duplicated', () => {
    assert.deepEqual(seatKeysFrom(['T5-1-1', 'T5-1-1', ' T5-1-2 ', 'bad', 7]), ['T5-1-1', 'T5-1-2']);
    assert.deepEqual(seatKeysFrom('T1-2-3,T1-2-4'), ['T1-2-3', 'T1-2-4']);
    assert.deepEqual(seatKeysFrom(undefined), []);
  });

  test('sections for deleted tickets are dropped', () => {
    assert.equal(seatMapForTickets(raw, [T1])?.sections.length, 1);
    assert.equal(seatMapForTickets(raw, []), null);
  });
});
