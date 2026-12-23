/*
 * map.js: Florida, with 36 pins in it.
 *
 * Draws the map on the Choose page and highlights one pin at a time. js/choose.js decides which.
 *
 * Leaflet (js/vendor/leaflet) does the hard work. It is an old-school script that creates a
 * global called L, so index.html loads it before our modules. The map pictures come from
 * OpenStreetMap, whose rules we follow here: https only, visible credit, and no downloading of
 * areas that nobody is looking at.
 */

/** Map pictures. The policy asks for exactly this address. */
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
/** The credit that OpenStreetMap's licence requires. It must stay visible, so never hide it. */
const CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Pin size in pixels. Must match .pin in css/style.css, or pins will point at the neighbours. */
const PIN = [22, 26];

/**
 * Draw the map with a pin for every activity.
 *
 * @param {HTMLElement} element     The box to draw in. It must be visible, because Leaflet measures it.
 * @param {object[]} activities     Each needs an id, a name, and its lat and lng.
 * @returns {{ highlight: (id: string) => void, clear: () => void } | null}
 *   Null if Leaflet did not load. The page must then carry on without a map, as people did for centuries.
 */
export function createMap(element, activities) {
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
  map.fitBounds(activities.map(a => [a.lat, a.lng]), { paddingTopLeft: [24, 30], paddingBottomRight: [24, 36] });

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
      paddingTopLeft: [16, 40], paddingBottomRight: [16, 32], animate: !calm.matches,
    });
    pin.openTooltip();
  }

  return { highlight, clear };
}
