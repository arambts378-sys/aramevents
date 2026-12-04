/*
 * Reserved seating, shared by the seat picker and the server.
 *
 * events.seat_map lists each ticket tier's block of seats, front (nearest the stage) to back.
 * A seat is "<code>-<row>-<seat>": T5-3-12 is Tier 5, row C, seat 12. The database checks the
 * same rules (seat_section in the seat_selection migration).
 */

export interface SeatSection {
  /** Short code used in seat keys: letters and digits only, e.g. "T5" */
  code: string;
  ticketTypeId: string;
  /** Shown to buyers, e.g. "Tier 5" */
  name: string;
  rows: number;
  seatsPerRow: number;
  /** A walkway after this seat number (e.g. 50 splits a row of 100 into two blocks) */
  aisleAfter?: number | null;
}

export interface SeatMap {
  sections: SeatSection[];
  /** The sound and light desk sits behind the section with this code */
  fohAfter?: string | null;
  stageLabel?: string | null;
}

/** A sanity bound on seat keys read from a request, far above any real booking */
const MAX_SEAT_KEYS = 5000;

const CODE = /^[A-Za-z0-9]{1,8}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The seat map from the database, or null if it is missing or malformed. */
export function parseSeatMap(value: unknown): SeatMap | null {
  if (!value || typeof value !== 'object') return null;
  const raw = (value as { sections?: unknown }).sections;
  if (!Array.isArray(raw)) return null;
  const sections: SeatSection[] = [];
  for (const s of raw) {
    const section = s as Partial<SeatSection>;
    const rows = Number(section.rows);
    const seatsPerRow = Number(section.seatsPerRow);
    if (
      typeof section.code !== 'string' || !CODE.test(section.code) ||
      typeof section.ticketTypeId !== 'string' || !UUID.test(section.ticketTypeId) ||
      !Number.isInteger(rows) || rows < 1 || rows > 200 ||
      !Number.isInteger(seatsPerRow) || seatsPerRow < 1 || seatsPerRow > 500
    ) {
      return null;
    }
    const aisle = Number(section.aisleAfter);
    sections.push({
      code: section.code,
      ticketTypeId: section.ticketTypeId,
      name: typeof section.name === 'string' && section.name.trim() ? section.name.trim() : section.code,
      rows,
      seatsPerRow,
      aisleAfter: Number.isInteger(aisle) && aisle > 0 && aisle < seatsPerRow ? aisle : null,
    });
  }
  if (!sections.length) return null;
  const map = value as { fohAfter?: unknown; stageLabel?: unknown };
  return {
    sections,
    fohAfter: typeof map.fohAfter === 'string' ? map.fohAfter : null,
    stageLabel: typeof map.stageLabel === 'string' && map.stageLabel.trim() ? map.stageLabel.trim() : null,
  };
}

/** Row number to letters: 1 = A, 26 = Z, 27 = AA (same as seat_row_label in the database). */
export function rowLabel(row: number): string {
  if (row <= 26) return String.fromCharCode(64 + row);
  return String.fromCharCode(64 + Math.floor((row - 1) / 26)) + String.fromCharCode(65 + ((row - 1) % 26));
}

export function seatKey(section: Pick<SeatSection, 'code'>, row: number, seat: number) {
  return `${section.code}-${row}-${seat}`;
}

export interface ParsedSeat {
  section: SeatSection;
  row: number;
  seat: number;
}

/** The seat a key names on this map, or null if there is no such seat. */
export function parseSeatKey(map: SeatMap, key: string): ParsedSeat | null {
  const parts = key.split('-');
  if (parts.length !== 3 || !/^\d{1,3}$/.test(parts[1]) || !/^\d{1,4}$/.test(parts[2])) return null;
  const section = map.sections.find((s) => s.code === parts[0]);
  const row = Number(parts[1]);
  const seat = Number(parts[2]);
  if (!section || row < 1 || row > section.rows || seat < 1 || seat > section.seatsPerRow) return null;
  return { section, row, seat };
}

/** "Tier 5 · Row C · Seat 12" */
export function seatLabel(map: SeatMap, key: string): string {
  const seat = parseSeatKey(map, key);
  return seat ? `${seat.section.name} · Row ${rowLabel(seat.row)} · Seat ${seat.seat}` : key;
}

/** Seat keys from a request or a saved checkout (an array, or a comma-separated string). */
export function seatKeysFrom(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const keys = list.map((k) => (typeof k === 'string' ? k.trim() : '')).filter((k) => /^[A-Za-z0-9]{1,8}-\d{1,3}-\d{1,4}$/.test(k));
  return Array.from(new Set(keys)).slice(0, MAX_SEAT_KEYS);
}

/**
 * A seat map that matches the event's tiers, or null. Sections whose ticket no longer exists are
 * dropped, so a deleted tier never shows seats nobody can buy.
 */
export function seatMapForTickets(value: unknown, ticketIds: string[]): SeatMap | null {
  const map = parseSeatMap(value);
  if (!map) return null;
  const known = new Set(ticketIds);
  const sections = map.sections.filter((s) => known.has(s.ticketTypeId));
  return sections.length ? { ...map, sections } : null;
}

/**
 * Picks `quantity` free seats in a tier for a buyer who only chooses how many tickets they want.
 * Seats next to each other in one row are preferred (the first row that has room); otherwise the
 * first free seats from the front. Returns null when the tier has fewer free seats than asked.
 */
export function pickSeats(section: SeatSection, taken: ReadonlySet<string>, quantity: number): string[] | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  const free: string[] = [];
  if (quantity <= section.seatsPerRow) {
    for (let row = 1; row <= section.rows; row++) {
      let run: string[] = [];
      for (let seat = 1; seat <= section.seatsPerRow; seat++) {
        const key = seatKey(section, row, seat);
        if (taken.has(key)) {
          run = [];
          continue;
        }
        run.push(key);
        if (run.length === quantity) return run;
      }
    }
  }
  for (let row = 1; row <= section.rows && free.length < quantity; row++) {
    for (let seat = 1; seat <= section.seatsPerRow && free.length < quantity; seat++) {
      const key = seatKey(section, row, seat);
      if (!taken.has(key)) free.push(key);
    }
  }
  return free.length === quantity ? free : null;
}
