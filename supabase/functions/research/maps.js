/*
 * maps.js: finds places and driving times, with HeiGIT's openrouteservice (OpenStreetMap data).
 *
 * Coordinates always come from here, never from Claude. A language model asked for coordinates
 * gives a confident answer that is sometimes in the sea.
 */
const HOST = 'https://api.heigit.org';
/** The service accepts at most this many origin x destination pairs in one request. */
const MAX_PAIRS = 3500;

/** @param {{ key: string, fetch?: Function }} options `fetch` can be replaced in tests. */
export function createMaps({ key, fetch = globalThis.fetch }) {
  async function get(url, init = {}) {
    for (let attempt = 1; ; attempt++) {
      const r = await fetch(url, { ...init, headers: { Authorization: key, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return r.json();
      // Too fast, or a hiccup on their side: wait a little and try again, twice.
      if (attempt < 3 && (r.status === 429 || r.status >= 500)) { await new Promise(done => setTimeout(done, 1500 * attempt)); continue; }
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
