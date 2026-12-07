// The "heads-up display" around the board:
//   - player bar (below the board): your resource cards, espionage cards and
//     nukes, the action buttons, and End turn
//   - sidebar (right): every player's score and card counts, the Bank, the log
//
// client.js calls renderHud(game) with this player's view from the server
// (getPlayerView in src/mankindrules.js). Only YOUR resources and espionage
// cards are in it; other players come with counts (cardCount, espionageCount).
// The only wired button is End turn (client.js listens for clicks on it).

import { RESOURCES, COLONIES, ESPIONAGE_CARDS, ESPIONAGE_PRICE, COLONY_BASE_COST } from '/shared/board-data.js';
import { resourceIcon, shipIcon, showRoute, clearRoute } from './board.js';

const RESOURCE_ORDER = ['iron', 'oxygen', 'water', 'fuel'];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function html(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// Radiation trefoil: three 60-degree blades around a dot.
function nukeIcon() {
  const blade = (deg) => {
    const p = (r, a) => {
      const rad = ((deg + a) * Math.PI) / 180;
      return `${(r * Math.cos(rad)).toFixed(2)},${(r * Math.sin(rad)).toFixed(2)}`;
    };
    return svg('path', { d: `M${p(3.2, -30)} L${p(9, -30)} A9,9 0 0 1 ${p(9, 30)} L${p(3.2, 30)} A3.2,3.2 0 0 0 ${p(3.2, -30)} Z` });
  };
  return svg('svg', { viewBox: '-10 -10 20 20', class: 'card-icon' },
    svg('g', { fill: '#f2c12e' }, blade(-90), blade(30), blade(150), svg('circle', { r: 2 })));
}

// A card. `kind` is a resource id, or a card back: 'resource-back', 'espionage', 'nuke'.
function card(kind, count, { mini = false, title } = {}) {
  const classes = ['card'];
  if (mini) classes.push('mini');
  let face = '';
  if (RESOURCES[kind]) {
    classes.push('res');
    face = resourceIcon(kind);
    face.classList.add('card-icon');
    title ??= RESOURCES[kind].label;
  } else {
    classes.push(`back-${kind}`);
    if (kind === 'nuke') face = nukeIcon();
  }
  const style = RESOURCES[kind] ? `--res: ${RESOURCES[kind].color}` : '';
  return html('div', { class: classes.join(' '), style, title: `${title ?? kind}: ${count}` },
    face, html('span', { class: 'count' }, String(count)));
}

// ---------------------------------------------------------------------------
// Espionage card faces. Each card type has its own icon, drawn in its accent
// colour on a dark purple face. Icons use a 40x40 box centred on 0,0.
// ---------------------------------------------------------------------------

const SPY_INK = '#2d1450'; // the face's dark purple, for "holes" cut into icons

const SPY_ICONS = {
  // Two hat-and-mask spies, one behind the other.
  doubleAgents: () => {
    const spy = (cx, opacity) => svg('g', { opacity },
      svg('circle', { cx, cy: 5, r: 7.5, fill: 'currentColor' }),
      svg('rect', { x: cx - 6, y: -12, width: 12, height: 9, rx: 2.5, fill: 'currentColor' }),
      svg('rect', { x: cx - 11, y: -4.5, width: 22, height: 2.6, rx: 1.3, fill: 'currentColor' }),
      svg('rect', { x: cx - 6.5, y: 1.5, width: 13, height: 4.2, rx: 2, fill: SPY_INK }),
      svg('circle', { cx: cx - 3, cy: 3.6, r: 1.1, fill: 'currentColor' }),
      svg('circle', { cx: cx + 3, cy: 3.6, r: 1.1, fill: 'currentColor' }));
    return [spy(7, 0.5), spy(-5, 1)];
  },
  // A gear inside a "rewind" arrow.
  reverseEngineering: () => {
    const teeth = Array.from({ length: 8 }, (_, k) =>
      svg('rect', { x: -2.2, y: -11, width: 4.4, height: 5, rx: 1, fill: 'currentColor', transform: `rotate(${k * 45})` }));
    return [
      ...teeth,
      svg('circle', { r: 7.5, fill: 'currentColor' }),
      svg('circle', { r: 3, fill: SPY_INK }),
      svg('path', { d: 'M12.6 -8.2 A15 15 0 1 0 15 2', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round' }),
      svg('path', { d: 'M8.2 -11.5 L13.4 -7.6 L15.6 -13.6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    ];
  },
  // A ringed planet with code brackets on it.
  hackThePlanet: () => [
    svg('circle', { r: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4 }),
    svg('ellipse', { rx: 18, ry: 5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, transform: 'rotate(-22)', 'stroke-dasharray': '22 6' }),
    svg('path', { d: 'M-3.5 -4.5 L-7.5 0 L-3.5 4.5 M3.5 -4.5 L7.5 0 L3.5 4.5 M1.4 -6 L-1.4 6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  ],
  // A quadcopter drone.
  stowawayDrones: () => [
    svg('path', { d: 'M-4 -2 L-11 -9 M4 -2 L11 -9 M-4 2 L-11 9 M4 2 L11 9', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round' }),
    ...[[-11, -9], [11, -9], [-11, 9], [11, 9]].map(([cx, cy]) =>
      svg('ellipse', { cx, cy, rx: 6.5, ry: 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 })),
    svg('rect', { x: -6, y: -4.5, width: 12, height: 9, rx: 3, fill: 'currentColor' }),
    svg('circle', { r: 2, fill: SPY_INK }),
  ],
  // A chart line shooting up, with a keyhole: trading on secret information.
  insiderTrading: () => [
    svg('path', { d: 'M-15 -15 V14 H15', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.6 }),
    svg('path', { d: 'M-11 9 L-4 1 L1 5 L12 -8', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    svg('path', { d: 'M5.5 -8.5 L12.5 -8.5 L12.5 -1.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    svg('circle', { cx: -7, cy: -9, r: 3, fill: 'currentColor' }),
    svg('path', { d: 'M-8.5 -8 L-9.5 -2 L-4.5 -2 L-5.5 -8 Z', fill: 'currentColor' }),
  ],
  // A tilted cargo crate with a question mark.
  misplacedShipments: () => [
    svg('g', { transform: 'rotate(-10)' },
      svg('rect', { x: -12, y: -9, width: 24, height: 20, rx: 1.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4 }),
      svg('path', { d: 'M-12 -3 H12', stroke: 'currentColor', 'stroke-width': 1.6, opacity: 0.6 }),
      svg('text', { y: 8.5, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 800, 'font-family': 'system-ui, sans-serif', fill: 'currentColor' }, '?')),
    svg('path', { d: 'M-16 15 h5 M-7 15 h4', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.6 }),
  ],
  // A radiation trefoil inside a hexagonal bunker.
  secretNuclear: () => [
    svg('path', { d: 'M0 -17 L14.7 -8.5 L14.7 8.5 L0 17 L-14.7 8.5 L-14.7 -8.5 Z', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linejoin': 'round' }),
    // Borrow the blades from the nuke card's icon, recoloured to the accent.
    svg('g', { transform: 'scale(1.15)', fill: 'currentColor' }, ...Array.from(nukeIcon().firstChild.childNodes)),
  ],
};

// One face-up espionage card. `card` is { type, roundGiven } from the state.
function espionageCard(card) {
  const info = ESPIONAGE_CARDS[card.type] ?? { name: card.type, cost: null, text: null, accent: '#ccc' };
  const icon = svg('svg', { viewBox: '-20 -20 40 40', class: 'spy-icon', color: info.accent }, ...(SPY_ICONS[card.type]?.() ?? []));
  const cost = info.cost
    ? html('div', { class: 'spy-cost' }, ...Object.entries(info.cost).flatMap(([r, n]) => [html('span', {}, String(n)), resourceIcon(r, 12)]))
    : '';
  const tooltip = [
    info.name,
    info.cost ? `Activation cost: ${Object.entries(info.cost).map(([r, n]) => `${n} ${RESOURCES[r].label}`).join(', ')}` : '',
    info.text ?? 'Effect: printed on the card (not in our rules source yet).',
    card.roundGiven ? `Received in round ${card.roundGiven}.` : '',
  ].filter(Boolean).join('\n');
  return html('div', { class: 'card spy', style: `--accent: ${info.accent}`, title: tooltip },
    cost, icon, html('div', { class: 'spy-name' }, info.name));
}

// Your espionage cards, fanned: each card sits on top of the previous one,
// shifted right, so every card shows but the stack stays compact.
// Clicking a card opens its bubble (openSpyPopover).
// How many espionage cards you had last time the bar was drawn, so a card that
// just arrived (bought or stolen) can play its "dealt" animation once.
let lastSpyCount = null;

function espionageStack(cards, me) {
  const arrivedFrom = lastSpyCount !== null && cards.length > lastSpyCount ? lastSpyCount : cards.length;
  lastSpyCount = cards.length;
  if (!cards.length) return html('div', { class: 'card spy-empty', title: 'No espionage cards' }, 'None');
  return html('div', { class: 'spy-stack' }, ...cards.map((card, index) => {
    const el = espionageCard(card);
    el.removeAttribute('title'); // the bubble shows the same details
    el.classList.toggle('ready', card.activation?.ok === true);
    el.classList.toggle('arrived', index >= arrivedFrom);
    // Got it this round, so it can't be used until next round.
    if (card.roundGiven === currentGame?.round) el.append(html('span', { class: 'spy-new' }, 'New'));
    el.addEventListener('click', (event) => {
      event.stopPropagation(); // don't let the "click outside closes it" handler see this
      openSpyPopover(el, card, index, me);
    });
    return el;
  }));
}

// ---------------------------------------------------------------------------
// Card bubble: details of one of your espionage cards + an Activate button.
// Whether you can activate comes from the server (card.activation), so the
// rules live in one place.
// ---------------------------------------------------------------------------

let sendMove = () => {}; // set by renderHud
let currentGame = null; // the last view renderHud drew (for names in the bubble)
let openBubble = null; // { el, anchor }
let buildMode = false; // picking a colony to build (Buy colony was pressed)

// A <select> from [{ value, label }]. Values are kept as JSON so numbers
// (seats) come back as numbers.
function select(options) {
  return html('select', {}, ...options.map(({ value, label }) => html('option', { value: JSON.stringify(value) }, label)));
}
const selected = (sel) => JSON.parse(sel.value);

// The choices a card needs before it can be activated, built from what the
// server said is allowed (card.activation: targets / slots / copies).
// Returns { el, params() } where params() is merged into the move.
function choiceControls(type, options) {
  const game = currentGame;
  const row = (label, ...controls) => html('label', { class: 'spy-choice' }, html('span', {}, label), ...controls);
  switch (type) {
    case 'insiderTrading': {
      const resources = RESOURCE_ORDER.map((r) => ({ value: r, label: RESOURCES[r].label }));
      const picks = [0, 1, 2].map((i) => {
        const sel = select(resources);
        sel.value = JSON.stringify(RESOURCE_ORDER[i]);
        return sel;
      });
      return {
        el: row('Take', ...picks),
        params: () => {
          const take = {};
          for (const sel of picks) take[selected(sel)] = (take[selected(sel)] ?? 0) + 1;
          return { take };
        },
      };
    }
    case 'doubleAgents': {
      const sel = select(options.targets.map((seat) => ({
        value: seat,
        label: `${game.players[seat].name} (${game.players[seat].espionageCount} card${game.players[seat].espionageCount === 1 ? '' : 's'})`,
      })));
      return { el: row('Steal from', sel), params: () => ({ target: selected(sel) }) };
    }
    case 'stowawayDrones': {
      const sel = select(options.slots.map((slot) => ({ value: slot, label: slotName(slot) })));
      return { el: row('Build on', sel), params: () => ({ slot: selected(sel) }) };
    }
    case 'reverseEngineering': {
      // Pick the card to copy; that card's own choices appear underneath.
      const sel = select(options.copies.map((c) => ({ value: c.type, label: ESPIONAGE_CARDS[c.type].name })));
      const sub = html('div', { class: 'spy-subchoice' });
      let inner = null;
      const update = () => {
        const copy = options.copies.find((c) => c.type === selected(sel));
        inner = choiceControls(copy.type, copy);
        sub.replaceChildren(html('p', {}, ESPIONAGE_CARDS[copy.type].text), inner.el);
      };
      sel.addEventListener('change', update);
      update();
      return { el: html('div', {}, row('Copy', sel), sub), params: () => ({ copy: selected(sel), ...inner.params() }) };
    }
    default:
      return { el: '', params: () => ({}) }; // no choice needed
  }
}

function closeSpyPopover() {
  if (!openBubble) return;
  openBubble.el.remove();
  openBubble.anchor.classList.remove('selected');
  openBubble = null;
}

function openSpyPopover(anchor, card, index, me) {
  const wasOpen = openBubble?.anchor === anchor;
  closeSpyPopover();
  if (wasOpen) return; // clicking the same card again closes it

  const info = ESPIONAGE_CARDS[card.type];
  const activation = card.activation ?? { ok: false, reason: 'Unknown' };
  const { ok, reason } = activation;
  const choices = ok ? choiceControls(card.type, activation) : { el: '', params: () => ({}) };
  const costLine = Object.entries(info.cost).map(([r, n]) =>
    html('span', { class: me.resources[r] >= n ? 'enough' : 'short' },
      `${n} ${RESOURCES[r].label} (you have ${me.resources[r]})`));
  const button = html('button', { type: 'button', class: 'activate' }, 'Activate');
  button.disabled = !ok;
  button.addEventListener('click', () => {
    sendMove({ type: 'activateEspionage', index, ...choices.params() });
    closeSpyPopover();
  });

  const el = html('div', { class: 'spy-popover', style: `--accent: ${info.accent}`, role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, info.name),
    html('div', { class: 'spy-popover-cost' }, 'Cost: ', ...costLine),
    html('p', {}, info.text),
    card.type === 'stowawayDrones' ? html('p', { class: 'spy-popover-note' }, `You also pay the colony cost: ${formatResources(COLONY_BASE_COST)}.`) : '',
    choices.el,
    ok ? '' : html('div', { class: 'spy-popover-reason' }, reason),
    button);
  showBubble(el, anchor);
}

// Put bubble `el` just above `anchor`, centred on it, kept inside the window.
// Only one bubble is open at a time; clicking outside or Esc closes it.
function showBubble(el, anchor) {
  el.addEventListener('click', (event) => event.stopPropagation());
  document.body.append(el);
  const a = anchor.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  const left = Math.min(Math.max(8, a.left + a.width / 2 - b.width / 2), innerWidth - b.width - 8);
  el.style.left = `${left}px`;
  el.style.top = `${Math.max(8, a.top - b.height - 12)}px`;
  el.style.setProperty('--arrow-x', `${a.left + a.width / 2 - left}px`);
  anchor.classList.add('selected');
  openBubble = { el, anchor };
}

// ---------------------------------------------------------------------------
// Build mode (Buy colony)
// ---------------------------------------------------------------------------
// Press Buy colony: every free colony on the board lights up. Gold glow = you
// can afford it, dashed ring = you can't (yet), everything else dims. Hover a
// lit slot to see the fuel route on the board; click it for the price and a
// Build button. Esc, Cancel, or a successful build leaves build mode.
// All prices come from the server (game.actions.buildColony = colonyOptions).

const planetName = (id) => id[0].toUpperCase() + id.slice(1);
const colonyChoices = () => currentGame?.actions?.buildColony ?? { ok: false, reason: 'Unknown', slots: [] };
const choiceFor = (slotId) => colonyChoices().slots.find((o) => o.slot === slotId);

// "Earth → Mars: 3 × 1 = 3 Fuel", or "no Fuel" when you're already there.
function fuelLine(option) {
  if (option.distance === 0) return `You already have a colony on ${planetName(option.planet)}: no Fuel`;
  return `${planetName(option.from)} → ${planetName(option.planet)}: ${option.distance} unit${option.distance === 1 ? '' : 's'} × ${option.rate} = ${option.fuel} Fuel`;
}

function setBuildMode(on) {
  buildMode = on && colonyChoices().ok;
  closeSpyPopover();
  clearRoute();
  markSlots();
  if (currentGame) drawPlayerBar(currentGame);
}

// Put the build-mode classes on the board's colony slots (or take them off).
function markSlots() {
  document.body.classList.toggle('build-mode', buildMode);
  for (const el of document.querySelectorAll('.slot.can-build, .slot.cant-build')) {
    el.classList.remove('can-build', 'cant-build');
    el.removeAttribute('title');
  }
  if (!buildMode) return;
  for (const option of colonyChoices().slots) {
    const el = document.querySelector(`[data-slot="${option.slot}"]`);
    if (!el) continue;
    el.classList.add(option.affordable ? 'can-build' : 'cant-build');
    el.title = `${slotName(option.slot)} · ${formatResources(option.cost)}${option.affordable ? '' : ` · ${option.reason}`}`;
  }
}

function openColonyPopover(anchor, option) {
  const wasOpen = openBubble?.anchor === anchor;
  closeSpyPopover();
  if (wasOpen) return;

  const me = currentGame.players[currentGame.you];
  const resource = COLONIES[option.planet][Number(option.slot.split(':')[2])];
  const costLine = RESOURCE_ORDER.filter((r) => option.cost[r]).map((r) =>
    html('div', { class: me.resources[r] >= option.cost[r] ? 'enough' : 'short' },
      `${option.cost[r]} ${RESOURCES[r].label} (you have ${me.resources[r]})`));
  const button = html('button', { type: 'button', class: 'activate' }, 'Build');
  button.disabled = !option.affordable;
  button.addEventListener('click', () => {
    sendMove({ type: 'buildColony', slot: option.slot });
    setBuildMode(false);
  });
  const cancel = html('button', { type: 'button', class: 'cancel' }, 'Cancel');
  cancel.addEventListener('click', () => setBuildMode(false));

  const el = html('div', { class: 'spy-popover colony-popover', style: `--accent: ${RESOURCES[resource].color}`, role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, `Colony: ${slotName(option.slot)}`),
    html('p', {}, `+1 VP. Produces 1 ${RESOURCES[resource].label} every turn.`),
    html('div', { class: 'colony-breakdown' },
      html('div', {}, `Base: ${formatResources(COLONY_BASE_COST)}`),
      html('div', {}, `Fuel: ${fuelLine(option)}`)),
    html('div', { class: 'spy-popover-cost' }, 'Total: ', ...costLine),
    option.affordable ? '' : html('div', { class: 'spy-popover-reason' }, option.reason),
    html('div', { class: 'popover-buttons' }, cancel, button));
  showBubble(el, anchor);
}

// Board slots are drawn once by board.js, so listen on their container.
const boardPanels = document.getElementById('board-panels');
boardPanels.addEventListener('mouseover', (event) => {
  const slot = event.target.closest('.can-build, .cant-build');
  if (!slot) return;
  const option = choiceFor(slot.dataset.slot);
  if (option) showRoute(currentGame.planets, option.from, option.planet, `${option.distance} × ${option.rate} = ${option.fuel} Fuel`);
});
boardPanels.addEventListener('mouseout', (event) => {
  if (event.target.closest('.can-build, .cant-build')) clearRoute();
});
boardPanels.addEventListener('click', (event) => {
  const slot = event.target.closest('.can-build, .cant-build');
  if (!slot) return;
  event.stopPropagation(); // or the document listener would close the bubble straight away
  const option = choiceFor(slot.dataset.slot);
  if (option) openColonyPopover(slot, option);
});

document.addEventListener('click', closeSpyPopover);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (openBubble) closeSpyPopover();
  else if (buildMode) setBuildMode(false);
});

function box(title, ...children) {
  return html('div', { class: 'hud-box' }, html('div', { class: 'hud-title' }, title), ...children);
}

const playerName = (game, seat) =>
  html('span', { class: 'player-name', style: `--player: ${game.players[seat].color}` }, game.players[seat].name);

// ---------------------------------------------------------------------------
// Log: entries are data from the server ({ round, type, seat, ... });
// this is the one place that turns them into words.
// ---------------------------------------------------------------------------

// { iron: 2, fuel: 1, water: 0 } -> "2 Iron, 1 Fuel"
function formatResources(amounts) {
  const parts = RESOURCE_ORDER.filter((r) => amounts[r] > 0).map((r) => `${amounts[r]} ${RESOURCES[r].label}`);
  return parts.length ? parts.join(', ') : 'nothing';
}

// 'colony:earth:2' -> "Earth (Water)"
function slotName(slot) {
  const [kind, planet, index] = slot.split(':');
  if (kind !== 'colony') return slot;
  const resource = RESOURCES[COLONIES[planet][Number(index)]].label;
  return `${planet[0].toUpperCase()}${planet.slice(1)} (${resource})`;
}

const cardName = (type) => ESPIONAGE_CARDS[type]?.name ?? type;

// The extra words after "activated X": what the card actually did.
function effectDetails(game, entry) {
  if (entry.took) return [` and took ${formatResources(entry.took)} from the Bank`];
  if (entry.from) {
    if (!entry.from.length) return [' but nobody had a card to steal'];
    return [' and took a card from ', ...entry.from.flatMap((seat, i) => [i ? ', ' : '', playerName(game, seat)])];
  }
  if (entry.target !== undefined) return [' on ', playerName(game, entry.target)];
  if (entry.slot) return [` and built a colony on ${slotName(entry.slot)}`];
  return [];
}

function logItem(game, entry) {
  const who = () => playerName(game, entry.seat);
  switch (entry.type) {
    case 'gameStart': return html('li', { class: 'log-round' }, 'Game started · Round 1');
    case 'roundStart': return html('li', { class: 'log-round' }, `Round ${entry.round}`);
    case 'earth': return html('li', {}, who(), ` starts on ${slotName(entry.slot)}`);
    case 'collect': return html('li', {}, who(), ` collected ${formatResources(entry.gained)}`);
    case 'activate': return html('li', {}, who(), ` activated ${cardName(entry.card)}`,
      entry.copy ? `, copying ${cardName(entry.copy)}` : '',
      ` (paid ${formatResources(entry.paid)})`, ...effectDetails(game, entry));
    case 'stoleResource': return entry.seat === game.you
      ? html('li', { class: 'log-private' }, `You took 1 ${RESOURCES[entry.resource].label} from `, playerName(game, entry.victim))
      : html('li', { class: 'log-private' }, who(), ` took 1 ${RESOURCES[entry.resource].label} from you`);
    case 'stoleCard': return entry.seat === game.you
      ? html('li', { class: 'log-private' }, `You took ${cardName(entry.card)} from `, playerName(game, entry.victim))
      : html('li', { class: 'log-private' }, who(), ` took your ${cardName(entry.card)}`);
    case 'buildColony': return html('li', {}, who(), ` built a colony on ${slotName(entry.slot)}`,
      entry.distance ? ` from ${planetName(entry.from)} (${entry.distance} unit${entry.distance === 1 ? '' : 's'})` : '',
      ` (paid ${formatResources(entry.paid)})`);
    case 'buyEspionage': return html('li', {}, who(), ` bought an espionage card (paid ${formatResources(entry.paid)})`);
    case 'drewCard': return html('li', { class: 'log-private' }, `You drew ${cardName(entry.card)}`);
    case 'win': return html('li', { class: 'log-round' }, `${game.players[entry.seat].name} wins!`);
    default: return html('li', {}, `(${entry.type})`); // a type this client doesn't know yet
  }
}

// ---------------------------------------------------------------------------
// Player bar
// ---------------------------------------------------------------------------

function drawPlayerBar(game) {
  const section = (label, ...children) =>
    html('div', { class: 'bar-section' }, html('div', { class: 'bar-label' }, label), ...children);

  const me = game.players[game.you];
  const myTurn = game.phase === 'play' && game.currentSeat === game.you;
  // Not built yet: disabled so nobody thinks they're broken.
  const comingSoon = (label) => html('button', { type: 'button', disabled: '', title: 'Coming soon' }, label);

  // Buy espionage: the price is on the button. Whether it's enabled comes
  // straight from the server's check (game.actions.buyEspionage); any
  // resource you're short of is shown in red.
  const canBuy = game.actions?.buyEspionage ?? { ok: false, reason: 'Unknown' };
  const buySpy = html('button', { type: 'button', class: 'buy-spy' },
    html('span', {}, 'Buy espionage'),
    html('span', { class: 'price' }, ...RESOURCE_ORDER.filter((r) => ESPIONAGE_PRICE[r]).map((r) =>
      html('span', { class: me.resources[r] >= ESPIONAGE_PRICE[r] ? 'chip' : 'chip short' },
        String(ESPIONAGE_PRICE[r]), resourceIcon(r, 14)))));
  buySpy.disabled = !canBuy.ok;
  buySpy.title = canBuy.ok
    ? `Pay ${formatResources(ESPIONAGE_PRICE)}; draw the top espionage card. Usable next round.`
    : canBuy.reason;
  buySpy.addEventListener('click', () => sendMove({ type: 'buyEspionage' }));

  // Buy colony: toggles build mode. Enabled by the server's check
  // (game.actions.buildColony.ok); the reason is the tooltip when it isn't.
  const colonies = game.actions?.buildColony ?? { ok: false, reason: 'Unknown' };
  const buyColony = html('button', { type: 'button', class: buildMode ? 'buy-colony active' : 'buy-colony' },
    buildMode ? 'Cancel build' : 'Buy colony');
  buyColony.disabled = !colonies.ok && !buildMode;
  buyColony.title = buildMode ? 'Pick a glowing colony on the board (Esc to cancel)' : (colonies.ok ? 'Pick where to build' : colonies.reason);
  buyColony.addEventListener('click', (event) => {
    event.stopPropagation();
    setBuildMode(!buildMode);
  });

  const endTurn = html('button', { type: 'button', id: 'end-turn', class: 'end-turn' }, 'End turn');
  endTurn.disabled = !myTurn;

  document.getElementById('player-bar').replaceChildren(
    section('Your resources',
      html('div', { class: 'cards' }, ...RESOURCE_ORDER.map((r) => card(r, me.resources[r])))),
    section('Espionage & nukes',
      html('div', { class: 'cards' },
        espionageStack(me.espionage, me),
        card('nuke', me.nukes, { title: 'Tactical nukes' }))),
    section(myTurn ? 'Actions: your turn' : `Waiting for ${game.players[game.currentSeat].name}`,
      html('div', { class: 'action-buttons' },
        buyColony, comingSoon('Buy research'), buySpy, comingSoon('Trade'))),
    endTurn,
  );
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

function drawSidebar(game) {
  const players = box(`Players · Round ${game.round}`,
    ...game.players.map((p, seat) => {
      const row = html('div', { class: 'player-row' },
        html('span', { class: 'player-ship' }, shipIcon(p.color)),
        html('div', { class: 'player-info' },
          html('div', {}, playerName(game, seat), seat === game.you ? ' (you)' : '', p.is_bot ? ' 🤖' : ''),
          html('div', { class: 'vp' }, `${p.vp} VP · ${p.shipsLeft} ships left`)),
        html('div', { class: 'cards' },
          card('resource-back', p.cardCount, { mini: true, title: 'Resource cards' }),
          card('espionage', p.espionageCount, { mini: true, title: 'Espionage cards' }),
          card('nuke', p.nukes, { mini: true, title: 'Tactical nukes' })));
      row.classList.toggle('current', seat === game.currentSeat);
      return row;
    }));

  // Resources on the left, espionage + nukes on the right (CSS pushes them apart).
  const bank = box('Bank',
    html('div', { class: 'bank-cards' },
      html('div', { class: 'cards' }, ...RESOURCE_ORDER.map((r) => card(r, game.bank.resources[r], { mini: true }))),
      html('div', { class: 'cards' },
        card('espionage', game.bank.espionageCount, { mini: true, title: 'Espionage cards' }),
        card('nuke', game.bank.nukes, { mini: true, title: 'Tactical nukes' }))));

  const list = html('ol', { class: 'log' }, ...game.log.map((entry) => logItem(game, entry)));
  const log = box('Log', list);
  log.classList.add('log-box');

  document.getElementById('sidebar').replaceChildren(players, bank, log);
  list.scrollTop = list.scrollHeight; // newest entries are at the bottom
}

// ---------------------------------------------------------------------------
// Turn banner (in the page header)
// ---------------------------------------------------------------------------

function drawTurnBanner(game) {
  const banner = document.getElementById('turn-banner');
  if (game.winner !== null) {
    const winner = game.players[game.winner];
    banner.textContent = game.winner === game.you ? 'You win!' : `${winner.name} wins!`;
    banner.style.setProperty('--player', winner.color);
    banner.classList.toggle('mine', game.winner === game.you);
    return;
  }
  const current = game.players[game.currentSeat];
  const mine = game.currentSeat === game.you;
  banner.textContent = `Round ${game.round} · ${mine ? 'Your turn' : `${current.name}'s turn`}`;
  banner.style.setProperty('--player', current.color);
  banner.classList.toggle('mine', mine);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

// DESIGN PREVIEW: all espionage card designs in a row at the bottom of the
// game screen. Nothing to do with the game state, so it's drawn once.
function drawSpyGallery() {
  const gallery = document.getElementById('spy-gallery');
  if (!gallery) return;
  gallery.replaceChildren(
    html('div', { class: 'hud-title' }, 'Espionage card designs (preview)'),
    html('div', { class: 'spy-gallery-cards' },
      ...Object.keys(ESPIONAGE_CARDS).map((type) => espionageCard({ type, roundGiven: null }))));
}
drawSpyGallery();

// game: this player's view from the server.
// options.sendMove(move): how the HUD's buttons send moves (client.js).
export function renderHud(game, options = {}) {
  if (options.sendMove) sendMove = options.sendMove;
  currentGame = game;
  closeSpyPopover(); // the cards it pointed at are about to be redrawn
  buildMode = buildMode && colonyChoices().ok; // e.g. your turn ended
  clearRoute();
  markSlots(); // the prices may have changed (planets moved, resources spent)
  drawTurnBanner(game);
  drawPlayerBar(game);
  drawSidebar(game);
}
