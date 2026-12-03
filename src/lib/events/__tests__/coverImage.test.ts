/** Which picture an event card shows. Run: npm run test:whatsapp */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { eventCoverImage, eventListingDescription } from '../coverImage';

const FLYER = 'https://cdn.example.com/original-flyer.jpg';
const NEW_HERO = 'https://cdn.example.com/new-flyer.jpg';
const site = (published: unknown[] | null, draft: unknown[] | null = null) => ({
  ...(published ? { published: { sections: published } } : {}),
  ...(draft ? { draft: { sections: draft } } : {}),
});

describe('eventCoverImage', () => {
  test('the published website flyer wins over the flyer uploaded at creation', () => {
    assert.equal(eventCoverImage(FLYER, site([{ type: 'hero', content: { image: NEW_HERO } }])), NEW_HERO);
  });

  test('an unpublished draft change does not reach public cards', () => {
    assert.equal(eventCoverImage(FLYER, site([{ type: 'hero', content: {} }], [{ type: 'hero', content: { image: NEW_HERO } }])), FLYER);
  });

  test('falls back to the flyer, then other website images', () => {
    assert.equal(eventCoverImage(FLYER, null), FLYER);
    assert.equal(eventCoverImage(null, site([{ type: 'venue', content: { image: NEW_HERO } }])), NEW_HERO);
    assert.equal(eventCoverImage(null, site(null, [{ type: 'hero', content: { image: NEW_HERO } }])), NEW_HERO);
    assert.equal(eventCoverImage(null, null), null);
    assert.equal(eventCoverImage('not a url', null), null);
  });
});

describe('eventListingDescription', () => {
  const about = (description: string) => ({ published: { sections: [{ type: 'about', content: { description } }] } });

  test('uses the first paragraph of the published About text', () => {
    assert.equal(eventListingDescription('Old text', about('New intro\nsecond line.\n\nMore detail.')), 'New intro second line.');
  });

  test('falls back to the saved description', () => {
    assert.equal(eventListingDescription('Saved text', null), 'Saved text');
    assert.equal(eventListingDescription('Saved text', about('   ')), 'Saved text');
    assert.equal(eventListingDescription(null, null), null);
  });

  test('ignores an unpublished draft', () => {
    assert.equal(eventListingDescription('Saved text', { draft: { sections: [{ type: 'about', content: { description: 'Draft' } }] } }), 'Saved text');
  });
});
