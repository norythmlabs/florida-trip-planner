/*
 * map.test.mjs: checks that every pin on the map lands in the right part of Florida.
 *
 * Only the coordinates in data/activities.json are tested here. Drawing, scrolling and hovering
 * (js/map.js and js/choose.js) need a real browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const activities = JSON.parse(readFileSync(new URL('../data/activities.json', import.meta.url)));

test('every activity has its own location in south or central Florida', () => {
  for (const a of activities) {
    // From just south of Key West to just north of Blue Spring, and from Dry Tortugas to the Atlantic.
    // Swapping lat and lng by mistake would land a pin near Antarctica, where the steak is poor.
    assert.ok(a.lat > 24.4 && a.lat < 29.1, `${a.id} lat ${a.lat}`);
    assert.ok(a.lng > -83 && a.lng < -80, `${a.id} lng ${a.lng}`);
  }
  // Two pins on the same spot would hide each other.
  assert.equal(new Set(activities.map(a => `${a.lat},${a.lng}`)).size, activities.length);
});

test('activities that share a driving place are close together', () => {
  // Dry Tortugas is the exception: you drive to Key West, then sit on a ferry for two hours.
  const near = activities.filter(a => a.id !== 'dry-tortugas');
  for (const a of near) for (const b of near) {
    // 0.5 degrees is roughly 55 km, about an hour's drive. Zoo Miami is 30 minutes from the Miami
    // point, so tighter limits would be wrong. A swapped latitude and longitude lands far further out.
    if (a.place === b.place) assert.ok(Math.hypot(a.lat - b.lat, a.lng - b.lng) < 0.5, `${a.id} and ${b.id}`);
  }
});
