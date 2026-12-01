/** The ZIP writer behind "Download all tickets". Run: npm run test:whatsapp */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32, createZip } from '../zip';

describe('zip', () => {
  test('crc32 matches the standard check value', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  });

  const hasPython = (() => {
    try {
      execFileSync('python', ['-I', '-c', 'pass']);
      return true;
    } catch {
      return false;
    }
  })();

  test('produces an archive that a real unzip tool reads back exactly', { skip: !hasPython && 'python is not installed' }, () => {
    const files = Array.from({ length: 10 }, (_, i) => ({
      name: `Ticket-Tier-4-Row-C-Seat-${12 + i}-ARAM-REG-${i}.png`,
      bytes: Uint8Array.from({ length: 500 + i * 37 }, (_, j) => (j * 31 + i) & 255),
    }));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-test-'));
    const zipPath = path.join(dir, 'tickets.zip');
    fs.writeFileSync(zipPath, createZip(files));
    // Python's zipfile checks the headers and every CRC.
    const listing = execFileSync('python', [
      '-I',
      '-c',
      'import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({n:len(z.read(n)) for n in z.namelist()}))',
      zipPath,
    ]).toString();
    const sizes = JSON.parse(listing) as Record<string, number>;
    assert.equal(Object.keys(sizes).length, 10);
    for (const f of files) assert.equal(sizes[f.name], f.bytes.length);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
