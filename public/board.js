// Draws the For All Mankind board.
//
// Two parts:
//   1. The orbit disc: an <svg> built from ORBITS (circles, pegs, planets).
//   2. The side panels: plain HTML for Bonuses, Research, and Colonies.
//
// Drawing is split the same way the server will split state:
//   initBoard()           draws everything printed on the board (once)
//   renderBoardState(s)   draws what moves: planet positions and ships
// client.js calls renderBoardState with the game state the server sends.

import {
  RESOURCES, ORBITS, ASTEROID_BELT, DISC_RADIUS, SUN_RADIUS, SPOKES,
  COLONIES, RESEARCH, BONUSES, PLAYER_COLORS, pegPoint, rulerDistance, fuelRate, planetsAfter,
} from '/shared/board-data.js';

const NS = 'http://www.w3.org/2000/svg';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// Build an element in one call: el('circle', { r: 5 }, child1, child2).
function el(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function html(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// Polar -> SVG coordinates. Angles are degrees counter-clockwise from 3 o'clock
// (the usual math convention). SVG's y axis points DOWN, hence the minus sign.
function polar(r, deg) {
  const a = (deg * Math.PI) / 180;
  return [r * Math.cos(a), -r * Math.sin(a)];
}

const pegAngle = (orbit, i) => orbit.offset + (i * 360) / orbit.pegs;

// Deterministic random numbers, so the stars are in the same place on every load.
function seededRandom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII',
  'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV'];

// ---------------------------------------------------------------------------
// 1. The orbit disc
// ---------------------------------------------------------------------------

function drawDisc(svg) {
  const rand = seededRandom(42);

  svg.append(
    el('defs', {},
      // White highlight laid over each planet to make it look round.
      el('radialGradient', { id: 'shine', cx: '35%', cy: '30%', r: '70%' },
        el('stop', { offset: '0%', 'stop-color': '#fff', 'stop-opacity': '0.75' }),
        el('stop', { offset: '45%', 'stop-color': '#fff', 'stop-opacity': '0' }),
        el('stop', { offset: '100%', 'stop-color': '#000', 'stop-opacity': '0.35' })),
      el('marker', { id: 'arrowhead', viewBox: '0 0 10 10', refX: '5', refY: '5', markerWidth: '5', markerHeight: '5', orient: 'auto-start-reverse' },
        el('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#5d6b73' }))),
  );

  // Paper, the cream ring, and the dark disc.
  svg.append(
    el('rect', { class: 'board-paper', x: -800, y: -800, width: 1600, height: 1600, fill: '#dfe5e8' }),
    el('circle', { class: 'board-rim', r: 770, fill: '#f3ede0', stroke: '#c8c0ad', 'stroke-width': 3 }),
    el('circle', { r: DISC_RADIUS, fill: '#1f2534' }),
  );

  // Roman numerals I-XXIV around the rim. XIX sits at 3 o'clock and the
  // numbers increase clockwise, matching the photo.
  const numerals = el('g', { class: 'numerals' });
  ROMAN.forEach((label, i) => {
    const deg = (19 - (i + 1)) * 15;
    const [x, y] = polar(722, deg);
    numerals.append(el('text', { x, y, transform: `rotate(${90 - deg} ${x} ${y})` }, label));
  });
  svg.append(numerals);

  // Counter-clockwise arrows in the four corners (the direction of play and rotation).
  for (const centre of [45, 135, 225, 315]) {
    const [x1, y1] = polar(860, centre - 12);
    const [x2, y2] = polar(860, centre + 12);
    svg.append(el('path', {
      d: `M${x1},${y1} A860,860 0 0 0 ${x2},${y2}`,
      fill: 'none', stroke: '#5d6b73', 'stroke-width': 6, 'marker-end': 'url(#arrowhead)',
    }));
  }

  // Background stars, then the dense asteroid belt.
  const stars = el('g', { fill: '#fff' });
  for (let i = 0; i < 260; i++) {
    const [x, y] = polar(SUN_RADIUS + 10 + rand() * (DISC_RADIUS - SUN_RADIUS - 16), rand() * 360);
    stars.append(el('circle', { cx: x, cy: y, r: 0.8 + rand() * 1.6, opacity: 0.35 + rand() * 0.5 }));
  }
  for (let i = 0; i < 1100; i++) {
    const { rIn, rOut } = ASTEROID_BELT;
    const r = rIn + 4 + (rand() + rand()) / 2 * (rOut - rIn - 8); // bunch towards the middle
    const [x, y] = polar(r, rand() * 360);
    stars.append(el('circle', { cx: x, cy: y, r: 0.6 + rand() * 1.5, opacity: 0.5 + rand() * 0.5 }));
  }
  svg.append(stars);

  // White guide lines: 24 straight spokes and one circle per orbit.
  const lines = el('g', { stroke: '#e8ecf2', 'stroke-opacity': 0.8, fill: 'none', 'stroke-width': 1.6 });
  for (let i = 0; i < SPOKES; i++) {
    const [x1, y1] = polar(SUN_RADIUS, (i * 360) / SPOKES);
    const [x2, y2] = polar(DISC_RADIUS, (i * 360) / SPOKES);
    lines.append(el('line', { x1, y1, x2, y2 }));
  }
  for (const orbit of ORBITS) lines.append(el('circle', { r: orbit.r }));

  // Peg holes sit on the orbit circles.
  const pegs = el('g', { class: 'pegs' });
  for (const orbit of ORBITS) {
    for (let i = 0; i < orbit.pegs; i++) {
      const [x, y] = polar(orbit.r, pegAngle(orbit, i));
      pegs.append(el('circle', { cx: x, cy: y, r: 7.5, class: 'peg', 'data-orbit': orbit.id, 'data-peg': i }));
    }
  }
  svg.append(lines, pegs);

  drawOrbitLabels(svg);

  // The sun: a pale disc with rays.
  const sun = el('g', {}, el('circle', { r: SUN_RADIUS, fill: '#f3e4b5' }));
  for (let deg = 0; deg < 360; deg += 15) {
    const [x1, y1] = polar(7, deg);
    const [x2, y2] = polar(SUN_RADIUS - 2, deg);
    sun.append(el('line', { x1, y1, x2, y2, stroke: '#b9a874', 'stroke-width': 1.2 }));
  }
  svg.append(sun);

  // Build mode's dashed fuel line (showRoute), under the planets.
  svg.append(el('g', { id: 'route-layer' }));
  // The measuring tool's line (click two planets), also under the planets.
  svg.append(el('g', { id: 'measure-layer' }));
  // Planets and ships get drawn into this layer by renderBoardState.
  svg.append(el('g', { id: 'planet-layer' }));
  // The measuring tool's label goes over the planets so none can hide it.
  svg.append(el('g', { id: 'measure-label-layer' }));
}

// Orbit names, each just outside its circle, twice: upper-left and lower-right
// like the board. Text follows an arc via <textPath>. Pluto's sits out on the
// cream rim, so it's drawn dark.
function drawOrbitLabels(svg) {
  const labels = el('g', { class: 'orbit-labels' });
  const defs = svg.querySelector('defs');
  for (const orbit of ORBITS) {
    // Smaller text on Mercury so the name fits along its short arc.
    const size = Math.min(20, orbit.r * 0.24);
    // Upper copy: arc runs clockwise on screen, so letters stand upright with
    // their feet on the path. Put the path just outside the circle.
    // Lower copy: arc runs counter-clockwise, so letters hang towards the
    // centre. Put the path a letter-height further out.
    // If the label wouldn't fit inside the dark disc (Pluto), move it out onto the rim.
    const base = orbit.r + 9 + size > DISC_RADIUS ? DISC_RADIUS + 7 : orbit.r + 9;
    for (const [suffix, centre, sweep, gap] of [['up', 128, 1, 0], ['down', 308, 0, size * 0.75]]) {
      const r = base + gap;
      const span = 70;
      const from = sweep ? centre + span : centre - span;
      const to = sweep ? centre - span : centre + span;
      const [x1, y1] = polar(r, from);
      const [x2, y2] = polar(r, to);
      const id = `orbit-path-${orbit.id}-${suffix}`;
      defs.append(el('path', { id, d: `M${x1},${y1} A${r},${r} 0 0 ${sweep} ${x2},${y2}` }));
      labels.append(el('text', { 'font-size': size, class: r > DISC_RADIUS ? 'on-rim' : '' },
        el('textPath', { href: `#${id}`, startOffset: '50%', 'text-anchor': 'middle' }, orbit.name.toUpperCase())));
    }
  }
  svg.append(labels);
}

// Planets are drawn once and then moved, so a change of peg can glide along
// the orbit instead of jumping. pegPoint() takes fractional pegs, so halfway
// between peg 3 and 4 is pegPoint(id, 3.5): the planet follows its circle.
const PLANET_GLIDE_MS = 1500;
const MAX_GLIDE_PEGS = 3; // further than this (a new game, a reload) just jumps
const planetEls = new Map(); // orbit id -> { g, title, shown (fractional peg), frame }
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

function drawPlanets(planets, glideMs = PLANET_GLIDE_MS) {
  const layer = document.getElementById('planet-layer');
  for (const orbit of ORBITS) {
    const peg = planets[orbit.id];
    let p = planetEls.get(orbit.id);
    if (peg === undefined) {
      p?.g.remove();
      planetEls.delete(orbit.id);
      continue;
    }
    if (!p) {
      p = makePlanet(orbit);
      layer.append(p.g);
      planetEls.set(orbit.id, p);
      placePlanet(orbit, p, peg);
    } else {
      glidePlanet(orbit, p, peg, glideMs);
    }
    p.title.textContent = `${orbit.name} (peg ${peg})`;
  }
}

function makePlanet(orbit) {
  const r = orbit.id === 'mercury' ? 17 : 22;
  const title = el('title');
  const g = el('g', { class: 'planet', 'data-planet': orbit.id }, title,
    el('circle', { r: r + 9, class: 'measure-ring' })); // shown while measuring
  if (orbit.rings) {
    g.append(el('ellipse', { rx: r * 1.7, ry: r * 0.55, fill: 'none', stroke: '#c99a1d', 'stroke-width': 5, transform: 'rotate(-20)' }));
  }
  g.append(el('circle', { r, fill: orbit.color }), el('circle', { r, fill: 'url(#shine)' }));
  return { g, title, shown: null, target: null, frame: 0 };
}

function placePlanet(orbit, p, peg) {
  const [x, y] = pegPoint(orbit.id, peg);
  p.g.setAttribute('transform', `translate(${x} ${y})`);
  p.shown = peg;
}

// Slide from wherever the planet is drawn now (maybe mid-glide) to `peg`,
// the short way round the orbit, easing in and out.
function glidePlanet(orbit, p, peg, glideMs = PLANET_GLIDE_MS) {
  if (p.target === peg || (p.target === null && p.shown === peg)) return;
  cancelAnimationFrame(p.frame);
  p.target = peg;
  let steps = (peg - p.shown) % orbit.pegs;
  if (steps > orbit.pegs / 2) steps -= orbit.pegs;
  if (steps < -orbit.pegs / 2) steps += orbit.pegs;
  if (Math.abs(steps) > MAX_GLIDE_PEGS || reduceMotion.matches || document.hidden) {
    placePlanet(orbit, p, peg);
    p.target = null;
    return;
  }
  const from = p.shown;
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / glideMs);
    const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    placePlanet(orbit, p, t === 1 ? peg : from + steps * eased);
    if (measure.includes(orbit.id)) drawMeasure(); // the line follows the planet
    if (t < 1) p.frame = requestAnimationFrame(tick);
    else p.target = null;
  };
  p.frame = requestAnimationFrame(tick);
}

// ---------------------------------------------------------------------------
// 2. Side panels (HTML)
// ---------------------------------------------------------------------------

// A resource symbol: coloured disc with a white outline shape, as on the chart.
export function resourceIcon(type, px = 30) {
  const { color, shape, label } = RESOURCES[type];
  const shapes = {
    circle: el('circle', { r: 5 }),
    square: el('rect', { x: -4.6, y: -4.6, width: 9.2, height: 9.2 }),
    triangle: el('path', { d: 'M0,-5.8 L5.2,3.6 L-5.2,3.6 Z' }),
    hexagon: el('path', { d: 'M5.4,0 L2.7,4.7 L-2.7,4.7 L-5.4,0 L-2.7,-4.7 L2.7,-4.7 Z' }),
  };
  return el('svg', { viewBox: '-10 -10 20 20', width: px, height: px, class: 'res-icon', role: 'img', 'aria-label': label },
    el('title', {}, label),
    el('circle', { r: 9.5, fill: color }),
    el('g', { fill: 'none', stroke: '#fff', 'stroke-width': 1.4 }, shapes[shape]));
}

// A slot that a ship can sit on. `inner` is what's printed underneath it.
function slot(id, inner = '') {
  return html('span', { class: 'slot', 'data-slot': id }, inner);
}

// Panels and their sub-groups get a --rows count, which CSS uses as the
// flex-grow value. Every row then ends up the same height, and the three
// panels together exactly fill the board's height.
function panel(className, label, rows, ...children) {
  return html('div', { class: `panel ${className}`, style: `--rows: ${rows}` },
    html('div', { class: 'panel-label' }, label),
    html('div', { class: 'panel-body' }, ...children));
}

function subgroup(label, rows) {
  return html('div', { class: 'subgroup', style: `--rows: ${rows.length}` },
    html('div', { class: 'sub-label' }, label),
    html('div', { class: 'subgroup-rows' }, ...rows));
}

// What each research costs YOU, on its row: one small resource icon per
// card (2 Water = 2 water icons), in Iron, Oxygen, Water, Fuel order.
// Prices come from the server (game.actions.buyResearch), so discounts like
// the X-Large Hadron Collider show up. Owned research has no price.
const COST_ORDER = ['iron', 'oxygen', 'water', 'fuel'];
function drawResearchCosts(options) {
  const prices = Object.fromEntries((options?.slots ?? []).map((o) => [o.id, o.cost]));
  for (const box of document.querySelectorAll('.cost-icons[data-research]')) {
    const cost = prices[box.dataset.research];
    if (!cost) {
      box.replaceChildren();
      box.removeAttribute('title');
      continue;
    }
    const label = COST_ORDER.filter((r) => cost[r]).map((r) => `${cost[r]} ${RESOURCES[r].label}`).join(', ');
    box.title = `Costs you: ${label || 'nothing'}`;
    box.replaceChildren(...COST_ORDER.flatMap((r) => Array.from({ length: cost[r] ?? 0 }, () => resourceIcon(r, 16))));
  }
}

// The little "?" after a research or bonus name. hud.js opens the description
// bubble when it's clicked (it reads data-info, e.g. 'research:lunar').
const infoButton = (info, name) =>
  html('button', { type: 'button', class: 'info-btn', 'data-info': info, 'aria-label': `What does ${name} do?` }, '?');

function drawPanels(container) {
  const bonuses = panel('bonuses', 'Bonuses', BONUSES.length,
    ...BONUSES.map((b) => html('div', { class: 'panel-row' },
      slot(`bonus:${b.id}`), html('span', { class: 'row-name' }, b.name), infoButton(`bonus:${b.id}`, b.name))));

  const research = panel('research', 'Research', RESEARCH.flatMap((t) => t.items).length,
    ...RESEARCH.map(({ tier, items }) =>
      subgroup(`Tier ${tier}`, items.map((r) =>
        html('div', { class: 'panel-row' }, slot(`research:${r.id}`), html('span', { class: 'row-name' }, r.name),
          infoButton(`research:${r.id}`, r.name), html('span', { class: 'cost-icons', 'data-research': r.id }))))));

  const colonyRow = (orbit) => {
    const slots = COLONIES[orbit.id].map((res, i) => {
      const s = slot(`colony:${orbit.id}:${i}`, resourceIcon(res));
      if (orbit.id === 'earth') {
        s.classList.add('earth');
        s.title = `Earth ${RESOURCES[res].label}: 2 ${RESOURCES[res].label} + 1 of each other resource`;
      }
      return s;
    });
    return html('div', { class: 'panel-row', 'data-planet': orbit.id },
      html('span', { class: 'row-name planet-name' }, orbit.name), html('span', { class: 'slots' }, ...slots),
      html('span', { class: 'monopoly-tag' }, 'Monopoly ×2'));
  };
  const colonies = panel('colonies', 'Colonies', ORBITS.length,
    subgroup('Inner colonies', ORBITS.filter((o) => o.group === 'inner').map(colonyRow)),
    subgroup('Outer colonies', ORBITS.filter((o) => o.group === 'outer').map(colonyRow)));

  container.replaceChildren(bonuses, research, colonies);
}

// A little ship silhouette, nose pointing up-right.
export function shipIcon(color) {
  return el('svg', { viewBox: '-12 -12 24 24', class: 'ship' },
    el('g', { transform: 'rotate(45)', fill: color, stroke: '#111', 'stroke-width': 0.9, 'stroke-linejoin': 'round' },
      el('path', { d: 'M0,-11 C3,-7 3.5,-2 3.2,4 L7.5,8 L7.5,10 L2.5,8.5 L0,10.5 L-2.5,8.5 L-7.5,10 L-7.5,8 L-3.2,4 C-3.5,-2 -3,-7 0,-11 Z' })));
}

// slots: slot id -> owning seat (game.slots). Ship colour = that player's colour.
function drawShips(slots, players) {
  for (const old of document.querySelectorAll('.board-panels .ship')) old.remove();
  for (const [slotId, seat] of Object.entries(slots)) {
    const color = players[seat]?.color ?? PLAYER_COLORS[seat];
    document.querySelector(`[data-slot="${slotId}"]`)?.append(shipIcon(color));
  }
}

// Research and bonus names stay on one line (style.css). If any name in a
// panel doesn't fit its row, shrink that panel's names by the same factor so
// the longest one just fits. Text width scales with font size (letter-spacing
// is in em too), so one measurement is enough. Bonuses and Research are
// separate: Research rows also carry cost icons, so they get tighter. Not
// below MIN_NAME_SCALE; past that a name ends in "…".
const MIN_NAME_SCALE = 0.6;

function fitRowNames() {
  for (const panel of document.querySelectorAll('#board-panels .research, #board-panels .bonuses')) {
    panel.style.setProperty('--name-scale', 1);
    let scale = 1;
    for (const name of panel.querySelectorAll('.row-name')) {
      if (name.scrollWidth > name.clientWidth) scale = Math.min(scale, name.clientWidth / name.scrollWidth);
    }
    // A hair under, so rounding never leaves the last letter clipped.
    if (scale < 1) panel.style.setProperty('--name-scale', Math.max(MIN_NAME_SCALE, scale * 0.97).toFixed(3));
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function initBoard() {
  const svg = document.getElementById('board-svg');
  drawDisc(svg);
  const panels = document.getElementById('board-panels');
  drawPanels(panels);
  new ResizeObserver(fitRowNames).observe(panels);
  document.fonts?.ready.then(fitRowNames);
  svg.addEventListener('click', (event) => {
    pickPlanet(event.target.closest('[data-planet]')?.dataset.planet ?? null);
  });
  initPreview();
}

// game: the view from the server (planets = orbit id -> peg, slots, players,
// actions = what you can buy and for how much).
export function renderBoardState({ planets = {}, round = null, slots = {}, players = [], actions = {}, hacked = null, monopolies = {} }) {
  realPlanets = planets;
  realRound = round;
  if (previewRound === round || round === null) previewRound = null; // the game caught up with the preview
  if (measure.some((id) => planets[id] === undefined)) measure = []; // no game (yet)
  showPlanets(PLANET_GLIDE_MS);
  drawShips(slots, players);
  drawResearchCosts(actions.buyResearch);
  fitRowNames(); // the cost icons take room from the names
  markBorrowed(hacked, players);
  markMonopolies(monopolies, players);
}

// A planet whose colonies all belong to one player: the row is tinted in
// their colour with a "Monopoly ×2" tag (the online version of flipping the
// colony tokens, RULES.md §6.5). monopolies = { mars: seat, ... }.
function markMonopolies(monopolies, players) {
  for (const row of document.querySelectorAll('.panel-row[data-planet]')) {
    const seat = monopolies[row.dataset.planet];
    row.classList.toggle('monopoly', seat !== undefined);
    if (seat === undefined) {
      row.removeAttribute('title');
      continue;
    }
    const who = players[seat];
    row.style.setProperty('--owner', who?.color ?? PLAYER_COLORS[seat]);
    row.title = `${who?.name ?? 'A player'} has a monopoly: these colonies pay 2 each`;
  }
}

// Hack the Planet: the research rows someone is borrowing this turn get a
// glow in the hacker's colour. hacked = { seat, research: [ids] } or null.
function markBorrowed(hacked, players) {
  for (const row of document.querySelectorAll('.research .panel-row.borrowed')) {
    row.classList.remove('borrowed');
    row.removeAttribute('title');
  }
  if (!hacked) return;
  const who = players[hacked.seat];
  for (const id of hacked.research) {
    const row = document.querySelector(`.cost-icons[data-research="${id}"]`)?.closest('.panel-row');
    if (!row) continue;
    row.classList.add('borrowed');
    row.style.setProperty('--hacker', who?.color ?? '#7ee08f');
    row.title = `${who?.name ?? 'Someone'} is using this power this turn (Hack the Planet)`;
  }
}

// Build mode: a dashed line from the planet you'd launch from to the target,
// with the Ruler distance in the middle. planets = game.planets (id -> peg).
export function showRoute(planets, from, to, label) {
  clearMeasure(); // one dashed line at a time: build mode wins
  const layer = document.getElementById('route-layer');
  if (!from || from === to) return layer.replaceChildren();
  const [x1, y1] = pegPoint(from, planets[from]);
  const [x2, y2] = pegPoint(to, planets[to]);
  layer.replaceChildren(
    el('line', { x1, y1, x2, y2, class: 'route-line' }),
    el('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2, class: 'route-label', dy: -10 }, label));
}

export function clearRoute() {
  document.getElementById('route-layer')?.replaceChildren();
}

// ---------------------------------------------------------------------------
// Measuring tool: click any two planets to see the Ruler distance and Fuel
// cost between them, like holding the Ruler up to the board. Works any time
// (not just on your turn): it's only a calculation and changes nothing.
// Click a planet again, or empty space, or press Esc to clear.
// ---------------------------------------------------------------------------

let latestPlanets = {}; // orbit id -> peg, as DRAWN (the preview round, if previewing)
let measure = []; // the picked planet ids: none, one, or two

function pickPlanet(id) {
  if (!id || measure.includes(id)) measure = [];
  else if (measure.length === 1) measure = [measure[0], id];
  else measure = [id]; // first pick, or a third click starts a new pair
  if (measure.length) clearRoute();
  drawMeasure();
}

// Returns true if there was something to clear (so Esc can stop there).
export function clearMeasure() {
  const had = measure.length > 0;
  measure = [];
  drawMeasure();
  return had;
}

// "3 × 2 = 6 Fuel": the Ruler distance where the planets are now (after any
// move, even mid-glide), times the rate. Same functions the rules use.
function fuelLabel(planets, from, to) {
  const distance = rulerDistance(planets, from, to);
  const rate = fuelRate(from, to);
  return `${distance} × ${rate} = ${distance * rate} Fuel`;
}

function drawMeasure() {
  const layer = document.getElementById('measure-layer');
  const labelLayer = document.getElementById('measure-label-layer');
  if (!layer) return;
  for (const [id, p] of planetEls) p.g.classList.toggle('measuring', measure.includes(id));
  if (measure.length < 2) {
    layer.replaceChildren();
    labelLayer.replaceChildren();
    return;
  }
  const [from, to] = measure;
  // The line goes between where the planets are DRAWN (so it follows a glide);
  // the label uses where they really are. Line under the planets, label over.
  const [x1, y1] = pegPoint(from, planetEls.get(from).shown);
  const [x2, y2] = pegPoint(to, planetEls.get(to).shown);
  layer.replaceChildren(el('line', { x1, y1, x2, y2, class: 'measure-line' }));
  labelLayer.replaceChildren(el('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2, class: 'measure-label', dy: -12 },
    fuelLabel(latestPlanets, from, to)));
}

// ---------------------------------------------------------------------------
// Preview: step the planets forward/back a round to see where they'll be
// (or were), e.g. to measure distances for a future turn. A scratchpad in
// this browser only: the server never hears about it, every player has their
// own, and real costs (build mode, prices, the server's checks) always use
// the real board. The measuring tool uses whatever is drawn.
// We remember which ROUND is being previewed, not "+2", so when the real
// round ticks over the view stays put; once the game reaches that round the
// preview just becomes the real board.
// ---------------------------------------------------------------------------

const PREVIEW_GLIDE_MS = 500; // quicker than a real move, so clicking feels snappy
let realPlanets = {}; // orbit id -> peg, from the server
let realRound = null;
let previewRound = null; // null = showing the real board

const previewOffset = () => (previewRound === null || realRound === null ? 0 : previewRound - realRound);

// Draw the planets for the previewed round (or the real one), and refresh
// everything that depends on where they're drawn.
function showPlanets(glideMs) {
  latestPlanets = planetsAfter(realPlanets, previewOffset());
  drawPlanets(latestPlanets, glideMs);
  drawMeasure();
  drawPreviewControls();
}

function stepPreview(rounds) {
  if (realRound === null || document.body.classList.contains('build-mode')) return;
  const target = (previewRound ?? realRound) + rounds;
  if (target < 1) return; // nothing before the game started
  previewRound = target === realRound ? null : target;
  showPlanets(PREVIEW_GLIDE_MS);
}

// Back to the real board. Returns true if it was previewing (so Esc can stop there).
// hud.js calls it when you enter build mode, so you never buy off a hypothetical board.
export function resetPreview() {
  if (previewRound === null) return false;
  previewRound = null;
  showPlanets(PREVIEW_GLIDE_MS);
  return true;
}

function initPreview() {
  const box = document.createElement('div');
  box.id = 'board-preview';
  box.className = 'board-preview';
  box.innerHTML = `
    <button type="button" data-step="-1" title="Where the planets were a round earlier (←)" aria-label="Previous round">◀</button>
    <span class="preview-label"></span>
    <button type="button" data-step="1" title="Where the planets will be a round later (→)" aria-label="Next round">▶</button>
    <button type="button" class="preview-reset" title="Back to the real board (Esc)">⟲ Reset</button>`;
  box.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.classList.contains('preview-reset')) resetPreview();
    else stepPreview(Number(button.dataset.step));
  });
  document.getElementById('board-area').append(box);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (realRound === null || document.getElementById('board-area')?.closest('[hidden]')) return;
    stepPreview(event.key === 'ArrowRight' ? 1 : -1);
  });
  drawPreviewControls();
}

function drawPreviewControls() {
  const box = document.getElementById('board-preview');
  if (!box) return;
  const offset = previewOffset();
  box.hidden = realRound === null;
  document.getElementById('board-area').classList.toggle('previewing', offset !== 0);
  const shownRound = realRound + offset;
  box.querySelector('.preview-label').textContent = offset === 0
    ? `Round ${shownRound}`
    : `Round ${shownRound} (${offset > 0 ? '+' : '−'}${Math.abs(offset)})`;
  box.querySelector('[data-step="-1"]').disabled = shownRound <= 1;
  box.querySelector('.preview-reset').hidden = offset === 0;
}

initBoard(); // the printed board is the same in every game, so draw it once
