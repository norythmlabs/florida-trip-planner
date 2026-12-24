/*
 * map.js: the trip's region, with a pin for every activity in it.
 *
 * Draws the map on the Choose and Compare pages, and highlights the pin of the activity you point at.
 * Each page decides what the pin colours mean: one person's votes, or the average.
 *
 * Leaflet (js/vendor/leaflet) does the hard work. It is an old-school script that creates a
 * global called L, so index.html loads it before our modules. The map pictures come from
 * OpenStreetMap, whose rules we follow here: https only, visible credit, and no downloading of
 * areas that nobody is looking at.
 */

/** Map pictures. The policy asks for exactly this address. */
export const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
/** The credit that OpenStreetMap's licence requires. It must stay visible, so never hide it. */
export const CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Pin size in pixels. Must match .pin in css/style.css, or pins will point at the neighbours. */
const PIN = [22, 26];

/**
 * Draw the map with a pin for every activity.
 *
 * @param {HTMLElement} element     The box to draw in. It must be visible, because Leaflet measures it.
 * @param {object[]} activities     Each needs an id, a name, and its lat and lng.
 * @param {(id: string) => void} onPick Called with the activity's id when its pin is clicked or tapped.
 * @returns {{ highlight: (id: string) => void, clear: () => void, showVotes: (votes: object) => void } | null}
 *   Null if Leaflet did not load. The page must then carry on without a map, as people did for centuries.
 */
export function createMap(element, activities, onPick) {
  const L = window.L;
  if (!L) return null;

  // On a touch screen, dragging with one finger must scroll the page. If the map grabbed the finger
  // instead, this strip across the phone would become a trap. Pinching still zooms and moves it.
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const map = L.map(element, {
    dragging: !touch,
    scrollWheelZoom: false, // same reason: the wheel belongs to the page
    zoomSnap: 0.5,          // half steps, so that all of Florida fits snugly on a small screen
  });
  L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT }).addTo(map);

  // The view must be set before the pins are added, because Leaflet needs it to place them.
  // Dry Tortugas is far out to sea and drags the view west. It is worth it: there is a fort.
  // The larger margin at the bottom keeps the Keys and their names clear of the credit line.
  map.fitBounds(activities.map(a => [a.lat, a.lng]), { paddingTopLeft: [24, 30], paddingBottomRight: [24, 36], maxZoom: 13 });

  const pins = new Map(activities.map(a => {
    // Leaflet treats text as HTML, so give it an element holding plain text instead.
    const label = document.createElement('span');
    label.textContent = a.name;
    const pin = L.marker([a.lat, a.lng], {
      // An icon made of CSS: no image files to load. Leaflet moves the outer box around, so the
      // drawing sits in an inner <span> that can grow without upsetting it.
      icon: L.divIcon({ className: 'pin', html: '<span></span>', iconSize: PIN, iconAnchor: [PIN[0] / 2, PIN[1]] }),
      // Keep the pins out of the Tab order. The cards say everything the pins do, and 36 extra
      // stops before the first card would be the longest queue in Florida.
      keyboard: false,
    });
    // "auto" puts the name on the side with more room, so it is not cut off at the edge.
    // The offset clears the highlighted pin, which is wider than a normal one.
    pin.bindTooltip(label, { direction: 'auto', offset: [20, -16], className: 'pin-name' });
    pin.on('click', () => onPick(a.id));
    return [a.id, pin.addTo(map)];
  }));

  // Tell Leaflet when the box changes size, for example when a phone is turned. Otherwise it
  // leaves grey areas where it thinks there is no map.
  new ResizeObserver(() => map.invalidateSize({ animate: false })).observe(element);

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let current = null;

  /** Return the highlighted pin to normal. Does nothing if there is none. */
  function clear() {
    if (!current) return;
    current.getElement().classList.remove('on');
    current.setZIndexOffset(0);
    current.closeTooltip();
    current = null;
  }

  /** Make one pin stand out and show its name. An unknown id only clears the previous one. */
  function highlight(id) {
    const pin = pins.get(id);
    // Moving the mouse within one card fires many events. Ignore the repeats.
    if (pin === current && pin) return;
    clear();
    if (!pin) return;
    current = pin;
    pin.getElement().classList.add('on');
    // Bring it to the front. Pins stack by latitude, and Miami is a very tall pile.
    pin.setZIndexOffset(10000);
    // Moves the map only if the pin is outside the view. The extra room is for the pin itself,
    // which stands above its own location, and for the credit line at the bottom.
    map.panInside(pin.getLatLng(), {
      paddingTopLeft: [26, 48], paddingBottomRight: [26, 32], animate: !calm.matches,
    });
    pin.openTooltip();
  }

  /**
   * Colour every pin by its level: green for yes, orange for "Don't mind", red for no,
   * and white for no vote yet. The colours themselves are in css/style.css.
   *
   * @param {Object<string, number|undefined>} votes Activity id to level, from -2 to 2. No entry, or
   *   undefined, means no vote.
   */
  function showVotes(votes) {
    for (const [id, pin] of pins) {
      const { classList } = pin.getElement();
      const v = votes[id];
      // Comparing undefined with a number is always false, so a pin without a vote gets no class
      // and stays white, like a tourist on the first day.
      classList.toggle('yes', v > 0);
      classList.toggle('maybe', v === 0);
      classList.toggle('no', v < 0);
    }
  }

  return { highlight, clear, showVotes, destroy: () => map.remove() };
}

/**
 * Show the map and connect it to the cards, so that pointing at an activity highlights its pin.
 * Used by the Choose and Compare pages, which share the ids "map", "browse" and "cards".
 *
 * @param {object[]} activities See createMap.
 * @returns {object|null} The result of createMap, or null if the map could not be drawn. It is then
 *   hidden, and the rest of the page works without it.
 */
let stop = null; // switches off the listeners of the previous map, when the page draws a new one
export function startMap(activities) {
  stop?.abort();
  stop = new AbortController();
  const { signal } = stop;
  // A trip whose activities were all removed has nothing to put on a map.
  if (!activities.length) { document.getElementById('map').hidden = true; return null; }
  const $ = id => document.getElementById(id);
  let map = null;
  /** Scroll to the card of the pin that was clicked, and mark it so that it is easy to spot. */
  const goTo = id => {
    const find = () => document.getElementById(`a-${id}`);
    if (!find()) {
      // A filter is hiding the card. Reset them all, because a click that does nothing looks broken.
      // The "change" event makes the page redraw its list. Compare has no "Not voted yet" box.
      for (const name of ['f-area', 'f-type']) $(name).value = '';
      if ($('f-todo')) $('f-todo').checked = false;
      $('f-area').dispatchEvent(new Event('change'));
    }
    document.querySelector('.card.picked')?.classList.remove('picked');
    const card = find();
    card.classList.add('picked');
    // The space for the sticky strip and map comes from scroll-margin-top in css/style.css.
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    // Last, because redrawing the list clears the highlight.
    map.highlight(id);
  };
  const box = $('map'), browse = $('browse'), cards = $('cards');
  try {
    // Leaflet measures the box, so it must have its final size before the map is created.
    box.hidden = false;
    browse.classList.add('with-map');
    map = createMap(box, activities, goTo);
  } catch (e) {
    console.error(e);
  }
  if (!map) {
    box.hidden = true;
    browse.classList.remove('with-map');
    return null;
  }

  // The map sticks just below the voter strip. The strip grows when long names wrap onto a second
  // line, so measure it instead of guessing. Guessing is for how long the drive to Key West takes.
  const strip = document.querySelector('.voter');
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--voter-height', `${strip.offsetHeight}px`);
  }).observe(strip);

  // One set of listeners on the whole list, not one per card: they survive every redraw.
  const show = e => {
    // Both pages give each card the id "a-" followed by the activity's own id.
    const node = e.target.closest('.card');
    // In the gap between two cards, keep the last pin. Clearing it would make the map flicker.
    if (node) map.highlight(node.id.slice(2));
  };
  // Fingers also fire pointerover, when they are only trying to scroll. They use click instead.
  cards.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') show(e); }, { signal });
  cards.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') map.clear(); }, { signal });
  cards.addEventListener('click', show, { signal });
  // The same help for people who travel by Tab key.
  cards.addEventListener('focusin', show, { signal });
  cards.addEventListener('focusout', e => {
    if (e.relatedTarget && !cards.contains(e.relatedTarget)) map.clear();
  }, { signal });
  return map;
}
