/*
 * maps.js: finds places and driving times, with HeiGIT's openrouteservice (OpenStreetMap data).
 *
 * Coordinates always come from here, never from Claude. A language model asked for coordinates
 * gives a confident answer that is sometimes in the sea.
 */
const HOST = 'https://api.heigit.org';
/** The service accepts at most this many origin x destination pairs in one request. */
const MAX_PAIRS = 3500;

/**
 * Time between two requests. The service refuses keys that ask too much in a minute (error 429): 75
 * places at full speed got about 85 answers and then a closed door.
 */
const GAP_MS = 750;
/** How long everyone waits after a 429, and how often one request may be told to wait. */
const PAUSE_MS = 15_000, MAX_PAUSES = 5;
const sleep = ms => new Promise(done => setTimeout(done, ms));

/** @param {{ key: string, fetch?: Function, gap?: number, pause?: number }} options Tests replace `fetch` and shorten the waits. */
export function createMaps({ key, fetch = globalThis.fetch, gap = GAP_MS, pause = PAUSE_MS }) {
  let free = 0; // when the next request may leave, shared by all of them, like a ticket queue
  async function turn() {
    const at = Math.max(free, Date.now());
    free = at + gap;
    await sleep(at - Date.now());
  }
  async function get(url, init = {}) {
    let pauses = 0;
    for (let attempt = 1; ; attempt++) {
      await turn();
      const r = await fetch(url, { ...init, headers: { Authorization: key, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return r.json();
      // Too fast: everybody waits, not only this request, or the others would keep the door closed.
      if (r.status === 429 && pauses < MAX_PAUSES) { pauses++; attempt--; free = Math.max(free, Date.now() + pause); continue; }
      // A hiccup on their side: try again, twice.
      if (r.status >= 500 && attempt < 3) { await sleep(1500 * attempt); continue; }
      throw Object.assign(new Error(`The map service answered ${r.status}`), { map: true, status: r.status });
    }
  }

  return {
    /**
     * Look up places by name.
     *
     * @param {string} text
     * @param {{ near?: object, layers?: string[], limit?: number }} [options] `near` favours results
     *   around a point. `layers` limits the kind of result, such as "city" or "country".
     * @returns {Promise<{ name: string, label: string, country: string, lat: number, lng: number, kind: string }[]>}
     */
    async search(text, { near, layers = [], limit = 5 } = {}) {
      const q = new URLSearchParams({ q: text, limit: String(limit), lang: 'en' });
      if (near) { q.set('lat', near.lat); q.set('lon', near.lng); }
      for (const l of layers) q.append('layer', l);
      const { features = [] } = await get(`${HOST}/photon/v1/api?${q}`);
      return features.map(({ geometry, properties: p }) => ({
        name: p.name ?? '', country: p.country ?? '', kind: p.osm_key ?? '',
        label: [...new Set([p.name, p.state ?? p.county, p.country].filter(Boolean))].join(', '),
        lng: geometry.coordinates[0], lat: geometry.coordinates[1],
      }));
    },

    /**
     * Driving minutes between all points, as a table. null means there is no road.
     *
     * @param {{ lat: number, lng: number }[]} points
     */
    async matrix(points) {
      const locations = points.map(p => [p.lng, p.lat]);
      const rows = [];
      const size = Math.max(1, Math.floor(MAX_PAIRS / points.length));
      for (let i = 0; i < points.length; i += size) {
        const sources = points.slice(i, i + size).map((_, k) => String(i + k));
        const { durations } = await get(`${HOST}/openrouteservice/v2/matrix/driving-car`, { method: 'POST', body: JSON.stringify({ locations, sources, metrics: ['duration'] }) });
        rows.push(...durations);
      }
      return rows.map(row => row.map(s => (s === null ? null : s / 60)));
    },
  };
}
