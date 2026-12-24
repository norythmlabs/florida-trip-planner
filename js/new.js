/*
 * new.js: the "New project" form.
 *
 * Collects the answers in one object, `draft`, checks it with validateProject() and sends it to the
 * server function, which checks it again. Nothing is saved before every answer is valid.
 *
 * Fields with a list of matches (destination, airports) only accept a choice from that list,
 * because the trip needs exact coordinates. "Somewhere warm" is a mood, not a location.
 */
import { CRITERIA, LIMITS, TRIP_TYPES, criteriaFor, distance, validateProject } from './project-form.js';
import { el } from './store.js';
import { CREDIT, TILES } from './map.js';
import { research } from './trip.js';
import { readyFor } from './gate.js';

const $ = id => document.getElementById(id);

/**
 * The project's id is chosen here, once. If the connection drops after "Create project" and the
 * family presses it again, the server recognises the id and does not start a second, paid research.
 */
const id = crypto.randomUUID();

const draft = {
  name: '', region: null, start: '', end: '', arrival: null, departure: null, sameAirport: true,
  terminals: { arrival: '', departure: '' }, tripType: '', voters: ['', ''], adults: 2, children: [],
  criteria: criteriaFor('family'), extraRatio: LIMITS.ratio,
};
let touched = false;   // true once somebody moved a criterion, so that a preset does not undo it
let airports = [];     // [code, name, city, country, lat, lng]
let map = null, pin = null, circle = null;

/** Today in the visitor's own time zone. toISOString() alone would be a day off in the evening in America. */
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/* ===== Building blocks ===== */

/** A field with room for an error message. `name` is the key used by validateProject(). */
const field = (name, ...children) => el('div', { className: 'field', id: `field-${name}` }, children, el('p', { className: 'error', id: `error-${name}`, hidden: true }));

/** Show or clear the message of one field. Screen readers get it through aria-describedby. */
function setError(name, message) {
  const box = $(`field-${name}`), line = $(`error-${name}`);
  box.classList.toggle('wrong', Boolean(message));
  line.hidden = !message;
  line.textContent = message ?? '';
  for (const input of box.querySelectorAll('input, select')) {
    if (message) input.setAttribute('aria-describedby', line.id); else input.removeAttribute('aria-describedby');
    input.setAttribute('aria-invalid', String(Boolean(message)));
  }
}

const textInput = (value, maxLength, onchange, props = {}) => el('input', { type: 'text', value, maxLength, oninput: e => onchange(e.target.value), ...props });

/** Pressing Enter in a search box must search, not send a half-filled form. */
const onEnter = action => e => { if (e.key === 'Enter') { e.preventDefault(); action(); } };

/* ===== Destination and region ===== */

function destinationField() {
  const matches = el('ul', { className: 'matches' });
  const status = el('p', { className: 'small', role: 'status' });
  const input = el('input', { type: 'text', id: 'destination', maxLength: 100, placeholder: 'For example: Sardinia', autocomplete: 'off', onkeydown: onEnter(() => search()) });
  const button = el('button', { type: 'button', onclick: () => search() }, 'Search');

  async function search() {
    const text = input.value.trim();
    if (!text) { setError('destination', 'Type a place first.'); return; }
    button.disabled = true;
    status.textContent = 'Searching…';
    matches.replaceChildren();
    try {
      const found = await research('geocode', { text });
      status.textContent = found.length ? 'Choose the right one:' : 'Nothing found. Check the spelling, or try a larger place nearby.';
      matches.replaceChildren(...found.map(m => el('li', {}, el('button', { type: 'button', onclick: () => {
        input.value = m.label;
        status.textContent = '';
        matches.replaceChildren();
        chooseRegion(m);
      } }, m.label))));
    } catch (error) {
      console.error(error);
      status.textContent = '';
      setError('destination', error.friendly ? error.message : 'The search did not work. Check your connection and try again.');
    } finally { button.disabled = false; }
  }

  const out = el('output', {}, `${LIMITS.radius} km`);
  return field('destination',
    el('label', { htmlFor: 'destination' }, 'Destination'),
    el('div', { className: 'row' }, input, button),
    status, matches,
    el('div', { id: 'region-box', hidden: true },
      el('p', {}, 'Drag the pin to move the region. Activities are searched inside the circle.'),
      el('div', { id: 'region', role: 'region', 'aria-label': 'Map of the region' }),
      el('label', { className: 'slider' }, 'Distance from the pin: ', out,
        el('input', { type: 'range', id: 'radius', min: LIMITS.minRadius, max: LIMITS.maxRadius, step: 25, value: LIMITS.radius, oninput: e => {
          draft.region.radius = +e.target.value;
          out.textContent = `${e.target.value} km`;
          drawRegion(true);
        } }))));
}

/** A place was chosen: remember it, show it on the map, and offer the airports nearby. */
function chooseRegion({ label, country, lat, lng }) {
  draft.region = { label, country, lat, lng, radius: draft.region?.radius ?? LIMITS.radius };
  setError('destination', null);
  $('region-box').hidden = false;
  drawRegion(true);
  for (const way of ['arrival', 'departure']) document.dispatchEvent(new CustomEvent('region', { detail: way }));
}

/** Draw the pin and the circle, and move the view to them if asked. Without Leaflet, the slider still works. */
function drawRegion(fit) {
  const L = window.L;
  if (!L) { $('region').hidden = true; return; }
  const { lat, lng, radius } = draft.region;
  if (!map) {
    map = L.map('region', { scrollWheelZoom: false });
    map.setView([lat, lng], 7);
    L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT }).addTo(map);
    pin = L.marker([lat, lng], {
      draggable: true, title: 'Centre of the region',
      icon: L.divIcon({ className: 'pin on', html: '<span></span>', iconSize: [22, 26], iconAnchor: [11, 26] }),
    }).addTo(map);
    circle = L.circle([lat, lng], { radius: radius * 1000, color: '#00697a', fillOpacity: 0.1 }).addTo(map);
    pin.on('drag', () => circle.setLatLng(pin.getLatLng()));
    pin.on('dragend', () => {
      // wrap(): dragging past the edge of the world map gives longitudes like 370.
      const p = pin.getLatLng().wrap();
      Object.assign(draft.region, { lat: p.lat, lng: p.lng });
      drawRegion(false);
    });
  }
  pin.setLatLng([lat, lng]);
  circle.setLatLng([lat, lng]).setRadius(radius * 1000);
  if (fit) map.fitBounds(circle.getBounds(), { padding: [10, 10] });
}

/* ===== Airports ===== */

const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const airportName = a => `${a[0]} · ${a[2] || a[1]}${a[2] && !a[1].includes(a[2]) ? `, ${a[1]}` : a[2] ? ` (${a[1]})` : ''}, ${a[3]}`;

/** The best matches for what was typed. With nothing typed: the airports closest to the region. */
function findAirports(typed) {
  const near = a => (draft.region ? distance({ lat: a[4], lng: a[5] }, draft.region) : 0);
  const q = plain(typed.trim());
  if (!q) return draft.region ? [...airports].sort((a, b) => near(a) - near(b)).slice(0, 5) : [];
  // An exact code first, then names starting with the text, then the rest. Closest first within each group.
  const rank = a => (a[0].toLowerCase() === q ? 0 : plain(a[2]).startsWith(q) || plain(a[1]).startsWith(q) ? 1 : plain(`${a[2]} ${a[1]}`).includes(q) ? 2 : 9);
  return airports.map(a => [rank(a), near(a), a]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 8).map(x => x[2]);
}

function airportField(way, title) {
  const list = el('ul', { className: 'matches' });
  const status = el('p', { className: 'small', role: 'status' });
  const input = el('input', { type: 'text', id: way, maxLength: 60, placeholder: 'City or code, for example MIA', autocomplete: 'off',
    oninput: () => { draft[way] = null; show(); }, onfocus: () => { if (!draft[way]) show(); }, onkeydown: onEnter(() => list.querySelector('button')?.click()) });
  function show() {
    const found = findAirports(input.value);
    status.textContent = input.value.trim() ? (found.length ? '' : 'No airport found.') : found.length ? 'Closest to the destination:' : '';
    list.replaceChildren(...found.map(a => el('li', {}, el('button', { type: 'button', onclick: () => {
      draft[way] = { code: a[0], name: a[1], city: a[2], lat: a[4], lng: a[5] };
      input.value = airportName(a);
      status.textContent = '';
      list.replaceChildren();
      setError(way, null);
    } }, airportName(a)))));
  }
  // A new destination brings new suggestions, unless an airport was already chosen.
  document.addEventListener('region', e => { if (e.detail === way && !draft[way] && !input.value) show(); });
  return el('div', { id: `airport-${way}` },
    field(way, el('label', { htmlFor: way }, title), input, status, list),
    el('div', { className: 'field' }, el('label', { htmlFor: `${way}-terminal` }, 'Terminal (optional)'),
      textInput('', LIMITS.terminal, v => { draft.terminals[way] = v; }, { id: `${way}-terminal` })));
}

/* ===== People ===== */

/** Name fields for the voters, with buttons to add and remove. Redrawn as a whole after each change. */
function drawVoters(focus) {
  $('voters').replaceChildren(...draft.voters.map((name, i) => el('div', { className: 'row' },
    textInput(name, LIMITS.voterName, v => { draft.voters[i] = v; }, { 'aria-label': `Name of voter ${i + 1}`, placeholder: `Voter ${i + 1}` }),
    draft.voters.length > 1 && el('button', { type: 'button', className: 'link', 'aria-label': `Remove voter ${i + 1}`, onclick: () => { draft.voters.splice(i, 1); drawVoters(true); } }, 'Remove'))),
  draft.voters.length < LIMITS.voters && el('button', { type: 'button', onclick: () => { draft.voters.push(''); drawVoters(true); } }, 'Add a voter') || '');
  if (focus) [...$('voters').querySelectorAll('input')].at(-1).focus();
}

function drawChildren(focus) {
  $('children').replaceChildren(...draft.children.map((age, i) => el('div', { className: 'row' },
    el('label', {}, `Age of child ${i + 1} `, el('input', { type: 'number', min: 0, max: 17, value: age ?? '', oninput: e => { draft.children[i] = e.target.value === '' ? null : Number(e.target.value); } })),
    el('button', { type: 'button', className: 'link', 'aria-label': `Remove child ${i + 1}`, onclick: () => { draft.children.splice(i, 1); drawChildren(); } }, 'Remove'))),
  draft.children.length < LIMITS.children && el('button', { type: 'button', onclick: () => { draft.children.push(null); drawChildren(true); } }, 'Add a child') || '');
  if (focus) [...$('children').querySelectorAll('input')].at(-1).focus();
}

/* ===== Criteria ===== */

const select = (label, options, value, onchange) => el('label', {}, `${label} `, el('select', { onchange: e => onchange(e.target.value) },
  Object.entries(options).map(([v, t]) => el('option', { value: v, selected: v === value }, t))));

function drawCriteria() {
  const c = draft.criteria;
  const slider = (label, value, onchange, extra) => {
    const out = el('output', {}, String(value));
    return el('div', { className: 'slider' }, el('label', {}, el('span', {}, `${label} `, out),
      el('input', { type: 'range', min: 0, max: 5, step: 1, value, oninput: e => { out.textContent = e.target.value; touched = true; onchange(+e.target.value); } })), extra);
  };
  const add = () => {
    const label = own.value.trim();
    if (!label || c.custom.length >= 10) return;
    c.custom.push({ label, weight: 3 });
    touched = true;
    drawCriteria();
  };
  const own = el('input', { type: 'text', maxLength: 60, placeholder: 'For example: dolphins', 'aria-label': 'Your own criterion', onkeydown: onEnter(add) });
  $('criteria').replaceChildren(
    el('p', {}, '0 means ignore, 5 means very important. You can change this later.'),
    el('div', { className: 'sliders' },
      Object.entries(c.weights).map(([k, v]) => slider(CRITERIA[k], v, x => { c.weights[k] = x; })),
      c.custom.map((x, i) => slider(x.label, x.weight, v => { x.weight = v; },
        el('button', { type: 'button', className: 'link', 'aria-label': `Remove ${x.label}`, onclick: () => { c.custom.splice(i, 1); drawCriteria(); } }, 'Remove')))),
    el('div', { className: 'row' }, own, el('button', { type: 'button', onclick: add }, 'Add criterion')),
    el('div', { className: 'row' },
      select('Queues we accept', { low: 'Short only', medium: 'Up to about 30 min', high: 'Long is fine' }, c.maxQueue, v => { c.maxQueue = v; touched = true; }),
      select('Thrills we accept', { none: 'None', mild: 'Mild, nothing sensational', high: 'Intense is fine' }, c.maxThrill, v => { c.maxThrill = v; touched = true; })));
}

/* ===== The form ===== */

function drawForm() {
  const date = (name, label) => field(name, el('label', { htmlFor: name }, label),
    el('input', { type: 'date', id: name, min: today(), onchange: e => {
      draft[name] = e.target.value;
      // Most date pickers open on "min", so this saves clicking through half a year.
      if (name === 'start' && e.target.value) $('end').min = e.target.value;
    } }));
  const ratio = el('output', {}, `${draft.extraRatio}%`);
  $('form').append(
    el('fieldset', {}, el('legend', {}, 'The trip'),
      field('name', el('label', { htmlFor: 'name' }, 'Project name'), textInput('', LIMITS.name, v => { draft.name = v; }, { id: 'name', placeholder: 'For example: Sardinia 2027' })),
      field('tripType', el('div', { className: 'choices', role: 'radiogroup', 'aria-label': 'Type of trip' }, Object.entries(TRIP_TYPES).map(([key, t]) =>
        el('label', {}, el('input', { type: 'radio', name: 'tripType', value: key, onchange: () => {
          draft.tripType = key;
          setError('tripType', null);
          if (!touched) { draft.criteria = criteriaFor(key); drawCriteria(); }
        } }), t.label))))),
    el('fieldset', {}, el('legend', {}, 'Where'), destinationField()),
    el('fieldset', {}, el('legend', {}, 'When'), el('div', { className: 'row' }, date('start', 'Start date'), date('end', 'End date')),
      el('p', { className: 'small' }, `From ${LIMITS.minNights} to ${LIMITS.maxNights} nights.`)),
    el('fieldset', {}, el('legend', {}, 'Airports'), airportField('arrival', 'Arrival airport'),
      el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: true, onchange: e => {
        draft.sameAirport = e.target.checked;
        $('airport-departure').hidden = e.target.checked;
      } }), 'We leave from the same airport'),
      airportField('departure', 'Departure airport')),
    el('fieldset', {}, el('legend', {}, 'Who'),
      field('voters', el('p', {}, 'Who votes on the activities? One to six people. Claude also gives its opinion.'), el('div', { id: 'voters' })),
      field('travellers', el('p', {}, 'Who travels? Used for prices and age limits.'),
        el('label', {}, 'Adults ', el('input', { type: 'number', min: 1, max: LIMITS.adults, value: draft.adults, oninput: e => { draft.adults = Number(e.target.value); } })),
        el('div', { id: 'children' }))),
    el('details', { className: 'panel' }, el('summary', {}, 'What matters to you ', el('span', {}, '· filled in from the type of trip')),
      field('criteria', el('div', { id: 'criteria' }))),
    field('extraRatio', el('label', { className: 'slider' }, 'Extra ideas to choose from: ', ratio,
      el('input', { type: 'range', min: 0, max: LIMITS.maxRatio, step: 25, value: draft.extraRatio, oninput: e => { draft.extraRatio = +e.target.value; ratio.textContent = `${e.target.value}%`; } })),
    el('p', { className: 'small' }, '100% means about twice as many ideas as fit in the trip.')),
    el('button', { className: 'primary', id: 'create' }, 'Create project'),
    el('p', { className: 'small' }, 'The research starts straight away. It is billed to your Anthropic API key.'));
  $('airport-departure').hidden = true;
  drawVoters();
  drawChildren();
  drawCriteria();
  $('form').addEventListener('submit', submit);
}

/** Put every message next to its field, clear the others, and move to the first problem. */
function showErrors(errors) {
  for (const box of document.querySelectorAll('.field[id]')) { const name = box.id.slice(6); setError(name, errors[name]); }
  const first = document.querySelector('.field.wrong');
  if (!first) return;
  // An error inside a closed panel would be invisible.
  const panel = first.closest('details');
  if (panel) panel.open = true;
  (first.querySelector('input, select, button') ?? first).focus();
  first.scrollIntoView({ block: 'center' });
}

async function submit(e) {
  e.preventDefault();
  $('notice').replaceChildren();
  const { sameAirport, ...input } = draft;
  if (sameAirport) { input.departure = input.arrival; input.terminals = { ...input.terminals, departure: input.terminals.departure || input.terminals.arrival }; }
  const { errors } = validateProject(input, today());
  // With one airport for both ways, the second field is hidden. One message is enough.
  if (sameAirport) delete errors.departure;
  showErrors(errors);
  if (Object.keys(errors).length) return;

  const button = $('create');
  button.disabled = true;
  button.textContent = 'Creating…';
  try {
    await research('create', { id, project: input });
    location.href = 'projects.html';
  } catch (error) {
    console.error(error);
    if (error.errors) showErrors(error.errors);
    $('notice').replaceChildren(el('p', { className: 'note bad' }, error.friendly ? error.message
      : 'The project could not be created. Check your connection and press the button again.'));
    button.disabled = false;
    button.textContent = 'Create project';
  }
}

try {
  if (await readyFor(null)) {
    const r = await fetch('data/airports.json');
    if (!r.ok) throw new Error('No airport list.');
    airports = await r.json();
    drawForm();
  }
} catch (error) {
  console.error(error);
  $('notice').replaceChildren(el('p', { className: 'note bad' }, 'The form could not be loaded. Check your connection and reload the page.'));
}
