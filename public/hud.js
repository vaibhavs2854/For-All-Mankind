// The "heads-up display" around the board:
//   - player bar (below the board): your resource cards, espionage cards and
//     nukes, the action buttons, and End turn
//   - sidebar (right): every player's score and card counts, the Bank, the log
//
// client.js calls renderHud(game) with this player's view from the server
// (getPlayerView in src/mankindrules.js). Only YOUR resources and espionage
// cards are in it; other players come with counts (cardCount, espionageCount).
// The only wired button is End turn (client.js listens for clicks on it).

import { RESOURCES, COLONIES, ESPIONAGE_CARDS, ESPIONAGE_PRICE, COLONY_BASE_COST, researchInfo, BONUSES } from '/shared/board-data.js';
import { resourceIcon, shipIcon, showRoute, clearRoute, clearMeasure, resetPreview } from './board.js';
import { bankTradeProblem } from '/shared/trade.js';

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

// Radiation trefoil: three 60-degree blades around a dot, in a 20x20 box.
// Used on Secret Nuclear Facilities (the nuke card back is a missile).
function trefoil() {
  const blade = (deg) => {
    const p = (r, a) => {
      const rad = ((deg + a) * Math.PI) / 180;
      return `${(r * Math.cos(rad)).toFixed(2)},${(r * Math.sin(rad)).toFixed(2)}`;
    };
    return svg('path', { d: `M${p(3.2, -30)} L${p(9, -30)} A9,9 0 0 1 ${p(9, 30)} L${p(3.2, 30)} A3.2,3.2 0 0 0 ${p(3.2, -30)} Z` });
  };
  return [blade(-90), blade(30), blade(150), svg('circle', { r: 2 })];
}

// Nuke card back: a streamlined bomb. Drawn nose-down in a 20x20 box (nose
// at +y), then turned to point up and to the right. A long grey body with a
// rounded nose and tapered tail, a shine down one side, a gold band behind the
// nose, a dark trefoil, and swept tail fins in dark grey edged in gold.
const NUKE_GOLD = '#f2c12e';
const NUKE_DARK = '#2a2a2e';
function nukeIcon() {
  const finStyle = { fill: '#3b3b41', stroke: NUKE_GOLD, 'stroke-width': 0.45, 'stroke-linejoin': 'round' };
  return svg('svg', { viewBox: '-10 -10 20 20', class: 'card-icon' },
    svg('g', { transform: 'translate(0.8 -1.3) rotate(-135) translate(0 0.4)' }, // nose up-right, clear of the count badge
      // Tail cone and swept fins, with the strap that joins the fin tips.
      svg('rect', { x: -1, y: -8.4, width: 2, height: 3, fill: '#55595f' }),
      svg('path', { d: 'M-1.2,-4.6 L-4,-8.9 L-4,-9.8 L-0.9,-8 Z', ...finStyle }),
      svg('path', { d: 'M1.2,-4.6 L4,-8.9 L4,-9.8 L0.9,-8 Z', ...finStyle }),
      svg('rect', { x: -0.35, y: -9.8, width: 0.7, height: 4.6, fill: '#3b3b41' }),
      svg('path', { d: 'M-4,-9.35 H4', stroke: NUKE_GOLD, 'stroke-width': 0.5 }),
      // Body: rounded nose, straight sides, tapering to the tail.
      svg('path', { d: 'M0,9.2 C2.3,9.2 2.9,6.8 2.9,4.4 L2.9,-1 C2.9,-3.1 2.1,-4.9 1.2,-6 L-1.2,-6 C-2.1,-4.9 -2.9,-3.1 -2.9,-1 L-2.9,4.4 C-2.9,6.8 -2.3,9.2 0,9.2 Z', fill: '#8e949c' }),
      // Shine down the side that ends up upper-left.
      svg('path', { d: 'M1.5,6.6 C2.1,5.6 2.2,4.6 2.2,3.6 L2.2,-1.2 C2.2,-2.4 1.9,-3.4 1.4,-4.2', fill: 'none', stroke: '#c9ced4', 'stroke-width': 0.9, 'stroke-linecap': 'round' }),
      // Gold band behind the nose, between two dark rings.
      svg('rect', { x: -2.9, y: 4.0, width: 5.8, height: 0.4, fill: NUKE_DARK }),
      svg('rect', { x: -2.9, y: 4.4, width: 5.8, height: 1.1, fill: NUKE_GOLD }),
      svg('rect', { x: -2.9, y: 5.5, width: 5.8, height: 0.4, fill: NUKE_DARK }),
      // Dark trefoil mid-body.
      svg('g', { transform: 'translate(0 0.9) scale(0.22)', fill: NUKE_DARK }, ...trefoil())));
}

// A card. `kind` is a resource id, or a card back: 'resource-back', 'espionage',
// 'discard' (a greyed-out espionage back: used cards), 'nuke'.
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
    if (kind === 'discard') classes.push('back-espionage'); // same back, greyed out (style.css)
    if (kind === 'nuke') face = nukeIcon();
  }
  const style = RESOURCES[kind] ? `--res: ${RESOURCES[kind].color}` : '';
  return html('div', { class: classes.join(' '), style, title: `${title ?? kind}: ${count}`, 'data-kind': kind },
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
    svg('g', { transform: 'scale(1.15)', fill: 'currentColor' }, ...trefoil()),
  ],
};

// One face-up espionage card. `card` is { type, roundGiven } from the state.
// card.cost (your own cards) is what it costs YOU to activate, after research
// discounts like Ganymede Station; without it (e.g. the Superspy choice) it
// falls back to the printed cost. A discounted badge is green; a free card
// says "Free".
function espionageCard(card) {
  const info = ESPIONAGE_CARDS[card.type] ?? { name: card.type, cost: null, text: null, accent: '#ccc' };
  const icon = svg('svg', { viewBox: '-20 -20 40 40', class: 'spy-icon', color: info.accent }, ...(SPY_ICONS[card.type]?.() ?? []));
  const price = card.cost ?? info.cost;
  const discounted = Boolean(card.discounts?.length);
  const free = price && Object.keys(price).length === 0;
  const cost = price
    ? html('div', { class: `spy-cost${discounted ? ' discounted' : ''}` },
      ...(free ? [html('span', {}, 'Free')] : Object.entries(price).flatMap(([r, n]) => [html('span', {}, String(n)), resourceIcon(r, 12)])))
    : '';
  const tooltip = [
    info.name,
    price ? `Activation cost: ${free ? 'free' : formatResources(price)}${discounted ? ' (after research discounts)' : ''}` : '',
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
  const faces = cards.map((card, index) => {
    const el = espionageCard(card);
    el.removeAttribute('title'); // the bubble shows the same details
    el.classList.toggle('ready', card.activation?.ok === true);
    el.classList.toggle('arrived', index >= arrivedFrom);
    // Got it this round (usable next round, or now with Executive Privilege).
    if (card.roundGiven === currentGame?.round) el.append(html('span', { class: 'spy-new' }, 'New'));
    el.addEventListener('click', (event) => {
      event.stopPropagation(); // don't let the "click outside closes it" handler see this
      openSpyPopover(el, card, index, me);
    });
    return el;
  });
  if (cards.length <= SPY_FAN_MAX) {
    spyTrayOpen = false;
    return html('div', { class: 'spy-stack' }, ...faces);
  }
  return spyPile(cards, faces, arrivedFrom < cards.length);
}

// More than SPY_FAN_MAX cards don't fit in the bar: they collapse into a pile
// (a card back with the count). Clicking it opens a tray above the bar with
// every card, each clickable as usual; click the pile again, click outside,
// or press Esc to collapse it. The pile glows green if any card is usable and
// says "New" if you got one this round.
const SPY_FAN_MAX = 4;
let spyTrayOpen = false;

function spyPile(cards, faces, justArrived) {
  const pile = html('div', { class: `card back-espionage spy-pile${spyTrayOpen ? ' open' : ''}`, title: `${cards.length} espionage cards: click to ${spyTrayOpen ? 'collapse' : 'view'}` },
    html('span', { class: 'spy-pile-label' }, spyTrayOpen ? '▾ Hide' : '▴ View'),
    html('span', { class: 'count' }, String(cards.length)));
  pile.classList.toggle('ready', cards.some((c) => c.activation?.ok === true));
  pile.classList.toggle('arrived', justArrived);
  if (cards.some((c) => c.roundGiven === currentGame?.round)) pile.append(html('span', { class: 'spy-new' }, 'New'));
  pile.addEventListener('click', (event) => {
    event.stopPropagation();
    spyTrayOpen = !spyTrayOpen;
    if (spyTrayOpen) discardTrayOpen = false; // one tray at a time
    closeSpyPopover();
    drawPlayerBar(currentGame);
  });
  if (spyTrayOpen) {
    // Drawn after the bar is in the page, so it can sit right above the pile.
    queueMicrotask(() => {
      if (!pile.isConnected) return;
      const tray = html('div', { id: 'spy-tray', class: 'spy-tray' },
        html('div', { class: 'bar-label' }, `Your espionage cards (${cards.length})`),
        html('div', { class: 'spy-tray-cards' }, ...faces));
      tray.addEventListener('click', (event) => event.stopPropagation());
      document.body.append(tray);
      const p = pile.getBoundingClientRect();
      const t = tray.getBoundingClientRect();
      tray.style.left = `${Math.max(8, Math.min(p.left, innerWidth - t.width - 8))}px`;
      tray.style.top = `${Math.max(8, p.top - t.height - 10)}px`;
    });
  }
  return pile;
}

function closeSpyTray() {
  if (!spyTrayOpen) return false;
  spyTrayOpen = false;
  closeSpyPopover();
  if (currentGame) drawPlayerBar(currentGame);
  return true;
}

// Click outside the tray (and outside any bubble) collapses it. Capture phase,
// so this runs before the bubble's own "click outside" handler: the first
// outside click closes an open bubble, the next one collapses the tray.
document.addEventListener('click', (event) => {
  if (!spyTrayOpen || openBubble) return;
  if (event.target.closest('#spy-tray, .spy-pile')) return;
  closeSpyTray();
}, true);

// ---------------------------------------------------------------------------
// Discard pile: the espionage cards you've used (the server keeps them in
// players[seat].discard, with roundUsed). Shows the last card you used, dimmed,
// with the count; click it to see every used card in a tray above the bar.
// Read-only: used cards can't be activated again.
// ---------------------------------------------------------------------------

let discardTrayOpen = false;
let lastDiscardCount = null; // so a card you just used flashes onto the pile once

function discardPile(discard = []) {
  const justUsed = lastDiscardCount !== null && discard.length > lastDiscardCount;
  lastDiscardCount = discard.length;
  if (!discard.length) {
    discardTrayOpen = false;
    return html('div', { class: 'card spy-empty discard-empty', title: 'Espionage cards you use go here' }, 'Discard');
  }
  const top = espionageCard(discard[discard.length - 1]);
  top.removeAttribute('title');
  top.classList.add('discard-pile');
  top.classList.toggle('open', discardTrayOpen);
  top.classList.toggle('arrived', justUsed);
  top.title = `Discard pile: ${discard.length} used espionage card${discard.length === 1 ? '' : 's'}. Click to ${discardTrayOpen ? 'collapse' : 'view'}`;
  top.append(html('span', { class: 'spy-pile-label' }, discardTrayOpen ? '▾ Hide' : 'Discard'),
    html('span', { class: 'count' }, String(discard.length)));
  top.addEventListener('click', (event) => {
    event.stopPropagation();
    discardTrayOpen = !discardTrayOpen;
    if (discardTrayOpen) spyTrayOpen = false; // one tray at a time
    closeSpyPopover();
    drawPlayerBar(currentGame);
  });
  if (discardTrayOpen) {
    queueMicrotask(() => {
      if (!top.isConnected) return;
      // Most recent first, each labelled with the round you used it.
      const faces = [...discard].reverse().map((card) => html('div', { class: 'discard-item' },
        espionageCard(card),
        html('div', { class: 'discard-round' }, card.roundUsed ? `Round ${card.roundUsed}` : '')));
      const tray = html('div', { id: 'discard-tray', class: 'spy-tray discard-tray' },
        html('div', { class: 'bar-label' }, `Your discard pile (${discard.length})`),
        html('div', { class: 'spy-tray-cards' }, ...faces));
      tray.addEventListener('click', (event) => event.stopPropagation());
      document.body.append(tray);
      const p = top.getBoundingClientRect();
      const t = tray.getBoundingClientRect();
      tray.style.left = `${Math.max(8, Math.min(p.left, innerWidth - t.width - 8))}px`;
      tray.style.top = `${Math.max(8, p.top - t.height - 10)}px`;
    });
  }
  return top;
}

function closeDiscardTray() {
  if (!discardTrayOpen) return false;
  discardTrayOpen = false;
  if (currentGame) drawPlayerBar(currentGame);
  return true;
}

document.addEventListener('click', (event) => {
  if (!discardTrayOpen) return;
  if (event.target.closest('#discard-tray, .discard-pile')) return;
  closeDiscardTray();
}, true);

// ---------------------------------------------------------------------------
// Card bubble: details of one of your espionage cards + an Activate button.
// Whether you can activate comes from the server (card.activation), so the
// rules live in one place.
// ---------------------------------------------------------------------------

let sendMove = () => {}; // set by renderHud
let currentGame = null; // the last view renderHud drew (for names in the bubble)
let openBubble = null; // { el, anchor }
let buildMode = null; // null, or what you're picking a slot for: 'colony' or 'research'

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
      const picker = resourcePicker(game.bank.resources, (r, n) => `The Bank only has ${n} ${RESOURCES[r].label}`);
      return {
        el: html('div', {}, html('div', { class: 'spy-choice' }, html('span', {}, 'Take')), picker.el),
        params: () => ({ take: picker.chosen() }),
        bind: picker.bind,
      };
    }
    case 'doubleAgents': {
      const sel = select(options.targets.map((seat) => ({
        value: seat,
        label: `${game.players[seat].name} (${game.players[seat].espionageCount} card${game.players[seat].espionageCount === 1 ? '' : 's'})`,
      })));
      return { el: row('Steal from', sel), params: () => ({ target: selected(sel) }) };
    }
    case 'hackThePlanet':
      // No choice to make; just say what you'd get.
      return {
        el: html('div', { class: 'spy-popover-note' }, 'You\'d borrow: ', options.borrow.map((id) => researchInfo(id)?.name ?? id).join(', ')),
        params: () => ({}),
      };
    case 'stowawayDrones': {
      const sel = select(options.slots.map((slot) => ({ value: slot, label: slotName(slot) })));
      return { el: row('Build on', sel), params: () => ({ slot: selected(sel) }) };
    }
    case 'reverseEngineering': {
      // Pick the card to copy; that card's own choices appear underneath.
      const sel = select(options.copies.map((c) => ({ value: c.type, label: ESPIONAGE_CARDS[c.type].name })));
      const sub = html('div', { class: 'spy-subchoice' });
      let inner = null;
      let button = null; // the Activate button, passed on to the copied card's controls
      const update = () => {
        const copy = options.copies.find((c) => c.type === selected(sel));
        inner = choiceControls(copy.type, copy);
        sub.replaceChildren(html('p', {}, ESPIONAGE_CARDS[copy.type].text), inner.el);
        if (button) {
          button.disabled = false;
          inner.bind?.(button);
        }
      };
      sel.addEventListener('change', update);
      update();
      return {
        el: html('div', {}, row('Copy', sel), sub),
        params: () => ({ copy: selected(sel), ...inner.params() }),
        bind: (b) => { button = b; inner.bind?.(b); },
      };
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
  const price = card.cost ?? info.cost; // after discounts (Ganymede Station)
  const costLine = Object.keys(price).length
    ? Object.entries(price).map(([r, n]) =>
      html('span', { class: me.resources[r] >= n ? 'enough' : 'short' },
        `${n} ${RESOURCES[r].label} (you have ${me.resources[r]})`))
    : [html('span', { class: 'enough' }, 'Free')];
  const button = html('button', { type: 'button', class: 'activate' }, 'Activate');
  button.disabled = !ok;
  choices.bind?.(button); // e.g. the resource picker disables it on a bad pick
  button.addEventListener('click', () => {
    sendMove({ type: 'activateEspionage', index, ...choices.params() });
    closeSpyPopover();
  });

  const el = html('div', { class: 'spy-popover', style: `--accent: ${info.accent}`, role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, info.name),
    html('div', { class: 'spy-popover-cost' }, 'Cost: ', ...costLine),
    ...discountLines({ base: info.cost, discounts: card.discounts }).map((line) => {
      line.classList.add('spy-discount');
      return line;
    }),
    html('p', {}, info.text),
    card.type === 'stowawayDrones' ? html('p', { class: 'spy-popover-note' }, `You also pay the colony cost: ${formatResources(COLONY_BASE_COST)}.`) : '',
    choices.el,
    ok ? '' : html('div', { class: 'spy-popover-reason' }, reason),
    button);
  showBubble(el, anchor);
}

// Pick 3 resource cards by clicking: three icons, each click moves that one
// to the next resource (Iron → Oxygen → Water → Fuel → Iron). Used by
// Y.E.T.I. (pay any 3 from your hand) and Insider Trading (take any 3 from
// the Bank). `limits` is what's available, e.g. your hand; the icons start
// on whatever there's most of. `tooMany(r, n)` is the message when you've
// picked more of `r` than the `n` available.
// Returns { el, chosen() -> { fuel: 2, water: 1 }, bind(button) }: the bound
// button is disabled while the pick isn't possible.
function resourcePicker(limits, tooMany) {
  const most = RESOURCE_ORDER.reduce((best, r) => (limits[r] > limits[best] ? r : best), RESOURCE_ORDER[0]);
  const left = { ...limits };
  const picks = [0, 1, 2].map(() => {
    const r = left[most] > 0 ? most : RESOURCE_ORDER.reduce((best, x) => (left[x] > left[best] ? x : best), RESOURCE_ORDER[0]);
    left[r] -= 1;
    return r;
  });
  const chosen = () => {
    const counts = {};
    for (const r of picks) counts[r] = (counts[r] ?? 0) + 1;
    return counts;
  };
  const reason = html('div', { class: 'spy-popover-reason' });
  let bound = null;
  const check = () => {
    const over = Object.entries(chosen()).find(([r, n]) => limits[r] < n);
    reason.textContent = over ? tooMany(over[0], limits[over[0]]) : '';
    if (bound) bound.disabled = Boolean(over);
  };
  const buttons = picks.map((_, i) => {
    const button = html('button', { type: 'button', class: 'res-pick' });
    const draw = () => {
      button.replaceChildren(resourceIcon(picks[i], 30));
      button.title = `${RESOURCES[picks[i]].label} (click to change)`;
    };
    button.addEventListener('click', () => {
      picks[i] = RESOURCE_ORDER[(RESOURCE_ORDER.indexOf(picks[i]) + 1) % RESOURCE_ORDER.length];
      draw();
      check();
    });
    draw();
    return button;
  });
  check();
  return {
    el: html('div', { class: 'res-picker' },
      html('div', { class: 'res-picks' }, ...buttons),
      html('div', { class: 'spy-popover-note' }, 'Click a card to change it.'),
      reason),
    chosen,
    bind: (button) => { bound = button; check(); },
  };
}

// Y.E.T.I. Institute: the Buy espionage bubble. Two ways to pay:
// the normal price, or any 3 resource cards picked from your hand
// (three clickable resource icons).
function openBuySpyPopover(anchor, canBuy, me) {
  const wasOpen = openBubble?.anchor === anchor;
  closeSpyPopover();
  if (wasOpen) return;
  const buy = (pay) => {
    sendMove(pay ? { type: 'buyEspionage', pay } : { type: 'buyEspionage' });
    closeSpyPopover();
  };

  // Option 1: the normal price.
  const priceLine = RESOURCE_ORDER.filter((r) => ESPIONAGE_PRICE[r]).map((r) =>
    html('div', { class: me.resources[r] >= ESPIONAGE_PRICE[r] ? 'enough' : 'short' },
      `${ESPIONAGE_PRICE[r]} ${RESOURCES[r].label} (you have ${me.resources[r]})`));
  const payPrice = html('button', { type: 'button', class: 'activate' }, 'Pay the price');
  payPrice.disabled = !canBuy.priceOk;
  payPrice.addEventListener('click', () => buy(null));

  // Option 2: any 3 cards from your hand. Nothing is sent until you press the button.
  const picker = resourcePicker(me.resources, (r, n) => `You only have ${n} ${RESOURCES[r].label}`);
  const payAny = html('button', { type: 'button', class: 'activate' }, 'Pay these 3');
  picker.bind(payAny);
  payAny.addEventListener('click', () => buy(picker.chosen()));

  const el = html('div', { class: 'spy-popover buy-spy-popover', role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, 'Buy espionage'),
    html('p', {}, 'Draw the top card of the espionage deck.'),
    html('div', { class: 'pay-option' },
      html('div', { class: 'spy-popover-cost' }, 'Price: ', ...priceLine),
      payPrice),
    html('div', { class: 'pay-option' },
      html('div', { class: 'spy-choice' }, html('span', {}, 'Y.E.T.I.: any 3')),
      picker.el,
      payAny));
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
// Build mode (Buy colony, Buy research)
// ---------------------------------------------------------------------------
// Press Buy colony or Buy research: every free slot of that kind lights up.
// Gold glow = you can afford it, dashed ring = you can't (yet), everything
// else dims. Click a lit slot for the price and a Build/Buy button. For
// colonies, hovering also shows the fuel route on the board. Esc, Cancel, or
// a successful purchase leaves build mode.
// All prices come from the server: game.actions.buildColony (colonyOptions)
// and game.actions.buyResearch (researchOptions), which have the same shape.

const BUILD_ACTIONS = { colony: 'buildColony', research: 'buyResearch', nuke: 'launchNuke', earth: 'chooseEarth' };
const planetName = (id) => id[0].toUpperCase() + id.slice(1);
const choicesFor = (mode) => currentGame?.actions?.[BUILD_ACTIONS[mode]] ?? { ok: false, reason: 'Unknown', slots: [] };
// Can you open this build mode? Usually only when the server says you can buy
// (ok). Colonies are the exception: on your turn you can always open the mode
// to look at the prices, even when you can't afford any of them yet. Those
// slots get the dashed ring and their bubble's Build button stays disabled.
// (Still not with no ships left or no free colonies: nothing to look at.)
function canOpen(mode) {
  const choices = choicesFor(mode);
  if (choices.ok) return true;
  if (mode !== 'colony' || !currentGame) return false;
  const game = currentGame;
  return game.phase === 'play' && game.currentSeat === game.you
    && game.players[game.you].shipsLeft > 0 && choices.slots.length > 0;
}
const choiceFor = (slotId) => (buildMode ? choicesFor(buildMode).slots.find((o) => o.slot === slotId) : undefined);

// "Earth → Mars: 3 × 1 = 3 Fuel", or "no Fuel" when you're already there.
function fuelLine(option) {
  if (option.distance === 0) return `You already have a colony on ${planetName(option.planet)}: no Fuel`;
  return `${planetName(option.from)} → ${planetName(option.planet)}: ${option.distance} unit${option.distance === 1 ? '' : 's'} × ${option.rate} = ${option.fuel} Fuel`;
}

// mode: 'colony', 'research', or null to leave build mode.
// The label on the dashed route: "3 × 1 = 3 Fuel", or with Lunar Outpost
// "3 × 1 − 1 = 2 Fuel".
function routeLabel(option) {
  const paid = option.cost.fuel ?? 0;
  const off = option.fuel - paid;
  return `${option.distance} × ${option.rate}${off ? ` − ${off}` : ''} = ${paid} Fuel`;
}

function setBuildMode(mode) {
  // Picking your starting colony isn't optional: Esc/Cancel just closes the bubble.
  if (!mode && choicesFor('earth').ok) mode = 'earth';
  buildMode = mode && canOpen(mode) ? mode : null;
  if (buildMode) resetPreview(); // build mode's routes and prices are for the real board
  closeSpyPopover();
  clearRoute();
  markSlots();
  if (currentGame) drawPlayerBar(currentGame);
}

// Put the build-mode classes on the board's slots (or take them off).
function markSlots() {
  document.body.classList.toggle('build-mode', Boolean(buildMode));
  document.body.classList.toggle('nuke-mode', buildMode === 'nuke'); // red targets instead of gold
  for (const el of document.querySelectorAll('.slot.can-build, .slot.cant-build')) {
    el.classList.remove('can-build', 'cant-build');
    el.removeAttribute('title');
  }
  if (!buildMode) return;
  for (const option of choicesFor(buildMode).slots) {
    const el = document.querySelector(`[data-slot="${option.slot}"]`);
    if (!el) continue;
    el.classList.add(option.affordable ? 'can-build' : 'cant-build');
    el.title = buildMode === 'nuke'
      ? `Nuke ${currentGame.players[option.owner].name}'s ${slotName(option.slot)}`
      : buildMode === 'earth'
        ? `${slotName(option.slot)} · start with ${formatResources(option.gained)}`
        : `${slotName(option.slot)} · ${formatResources(option.cost)}${option.affordable ? '' : ` · ${option.reason}`}`;
  }
}

// The bottom half of a build bubble: the total cost against your hand (short
// resources in red), why not if you can't afford it, then Cancel + confirm.
function priceAndButtons(option, label, move) {
  const me = currentGame.players[currentGame.you];
  const costLine = RESOURCE_ORDER.filter((r) => option.cost[r]).map((r) =>
    html('div', { class: me.resources[r] >= option.cost[r] ? 'enough' : 'short' },
      `${option.cost[r]} ${RESOURCES[r].label} (you have ${me.resources[r]})`));
  const button = html('button', { type: 'button', class: 'activate' }, label);
  button.disabled = !option.affordable;
  button.addEventListener('click', () => {
    sendMove(move);
    setBuildMode(null);
  });
  const cancel = html('button', { type: 'button', class: 'cancel' }, 'Cancel');
  cancel.addEventListener('click', () => setBuildMode(null));
  return [
    html('div', { class: 'spy-popover-cost' }, 'Total: ', ...costLine),
    option.affordable ? '' : html('div', { class: 'spy-popover-reason' }, option.reason),
    html('div', { class: 'popover-buttons' }, cancel, button),
  ];
}

// Opens the bubble for whichever kind of slot was clicked; clicking the same
// slot again closes it.
function openBuildPopover(anchor, option) {
  const wasOpen = openBubble?.anchor === anchor;
  closeSpyPopover();
  if (wasOpen) return;
  const bubble = { research: researchBubble, nuke: nukeTargetBubble, earth: earthBubble }[buildMode] ?? colonyBubble;
  showBubble(bubble(option), anchor);
}

// ---------------------------------------------------------------------------
// Tactical nukes
// ---------------------------------------------------------------------------
// Click your nuke card: a bubble with Use. Use switches on nuke mode (build
// mode 'nuke'): every colony and research you can hit glows red, the rest
// dims. Click one for a bubble saying what happens, then Launch nuke.
// The targets come from the server (game.actions.launchNuke, nukeOptions).

function openNukePopover(anchor) {
  const wasOpen = openBubble?.anchor === anchor;
  closeSpyPopover();
  if (wasOpen) return;
  const me = currentGame.players[currentGame.you];
  const { ok, reason } = choicesFor('nuke');
  const use = html('button', { type: 'button', class: 'activate nuke-launch' }, 'Use');
  use.disabled = !ok;
  use.addEventListener('click', () => setBuildMode('nuke'));
  showBubble(html('div', { class: 'spy-popover nuke-popover', role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, 'Tactical nuke'),
    html('div', { class: 'research-tier' }, `You have ${me.nukes} · free to launch`),
    html('p', {}, 'Destroy another player\'s colony or research. Their ship goes back to them and they lose 1 VP. Starting Earth bases are protected by treaty.'),
    ok ? '' : html('div', { class: 'spy-popover-reason' }, reason),
    use), anchor);
}

// The bubble on a target in nuke mode.
function nukeTargetBubble(option) {
  const owner = currentGame.players[option.owner];
  const what = option.slot.startsWith('research:') ? 'research' : 'colony';
  const launch = html('button', { type: 'button', class: 'activate nuke-launch' }, 'Launch nuke');
  launch.addEventListener('click', () => {
    sendMove({ type: 'launchNuke', slot: option.slot });
    setBuildMode(null);
  });
  const cancel = html('button', { type: 'button', class: 'cancel' }, 'Cancel');
  cancel.addEventListener('click', () => setBuildMode(null));
  return html('div', { class: 'spy-popover nuke-popover', role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, `Nuke ${slotName(option.slot)}`),
    html('div', { class: 'research-tier' }, playerName(currentGame, option.owner), `'s ${what}`),
    html('p', {}, `${owner.name} loses it and 1 VP; their ship goes back to them`,
      what === 'research' ? ', and they lose its power. ' : '. ',
      'Anyone can take the slot again.'),
    option.canBlock ? html('div', { class: 'spy-popover-reason' },
      `${owner.name} has International Friendship Station and a nuke: they can block this. Your nuke is used either way.`) : '',
    html('div', { class: 'popover-buttons' }, cancel, launch));
}

// Setup phase: the bubble on a free Earth colony. Colonize sends chooseEarth.
function earthBubble(option) {
  const colonize = html('button', { type: 'button', class: 'activate' }, 'Colonize');
  colonize.addEventListener('click', () => {
    sendMove({ type: 'chooseEarth', slot: option.slot });
    closeSpyPopover();
  });
  const cancel = html('button', { type: 'button', class: 'cancel' }, 'Cancel');
  cancel.addEventListener('click', () => closeSpyPopover());
  return html('div', { class: 'spy-popover colony-popover', style: `--accent: ${RESOURCES[option.resource].color}`, role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, `Start on ${slotName(option.slot)}`),
    html('p', {}, `Your Earth base: +1 VP, and it produces 1 of each resource plus a 2nd ${RESOURCES[option.resource].label} every turn. Nukes can't touch it.`),
    html('div', { class: 'colony-breakdown' }, html('div', {}, `Starting hand: ${formatResources(option.gained)}`)),
    html('div', { class: 'popover-buttons' }, cancel, colonize));
}

function colonyBubble(option) {
  const resource = COLONIES[option.planet][Number(option.slot.split(':')[2])];
  return html('div', { class: 'spy-popover colony-popover', style: `--accent: ${RESOURCES[resource].color}`, role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, `Colony: ${slotName(option.slot)}`),
    html('p', {}, `+1 VP. Produces 1 ${RESOURCES[resource].label} every turn.`),
    html('div', { class: 'colony-breakdown' },
      html('div', {}, `Base: ${formatResources(COLONY_BASE_COST)}`),
      html('div', {}, `Fuel: ${fuelLine(option)}`),
      ...discountLines(option)),
    ...priceAndButtons(option, 'Build', { type: 'buildColony', slot: option.slot }));
}

// Name, tier and what it does: the top of the Buy bubble, and the whole of
// the "?" bubble.
function researchDescription(id) {
  const info = researchInfo(id);
  return [
    html('div', { class: 'spy-popover-name' }, info.name),
    html('div', { class: 'research-tier' }, `Tier ${info.tier} research · +1 VP`),
    html('p', {}, info.text),
  ];
}

function researchBubble(option) {
  return html('div', { class: 'spy-popover research-popover', role: 'dialog' },
    ...researchDescription(option.id),
    discountBreakdown(option),
    ...priceAndButtons(option, 'Buy', { type: 'buyResearch', id: option.id }));
}

// One green line per research discount that actually saves you something,
// e.g. "X-Large Hadron Collider: −1 Water". (Lunar Outpost saves nothing on a
// colony with no Fuel cost, so it isn't listed there.)
function discountLines(option) {
  return (option.discounts ?? [])
    .filter((d) => Object.keys(d.amounts).some((r) => (option.base[r] ?? 0) > 0))
    .map((d) => html('div', { class: 'discount' }, `${researchInfo(d.research).name}: −${formatResources(d.amounts)}`));
}

// Research bubble: "Base: …" plus the discount lines, only when you have one.
function discountBreakdown(option) {
  const lines = discountLines(option);
  if (!lines.length) return '';
  return html('div', { class: 'colony-breakdown' }, html('div', {}, `Base: ${formatResources(option.base)}`), ...lines);
}

// Board slots are drawn once by board.js, so listen on their container.
const boardPanels = document.getElementById('board-panels');
boardPanels.addEventListener('mouseover', (event) => {
  const slot = event.target.closest('.can-build, .cant-build');
  if (!slot) return;
  const option = choiceFor(slot.dataset.slot);
  if (option && buildMode === 'colony') showRoute(currentGame.planets, option.from, option.planet, routeLabel(option));
});
boardPanels.addEventListener('mouseout', (event) => {
  if (event.target.closest('.can-build, .cant-build')) clearRoute();
});
// The "?" next to each research and bonus: a read-only description bubble,
// for anyone at any time. Clicking the same "?" again closes it.
function infoBubble(info) {
  const [kind, id] = info.split(':');
  if (kind === 'research') {
    return html('div', { class: 'spy-popover research-popover', role: 'dialog' }, ...researchDescription(id), researchCostLines(id));
  }
  const bonus = BONUSES.find((b) => b.id === id);
  return html('div', { class: 'spy-popover research-popover', role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, bonus.name),
    html('div', { class: 'research-tier' }, 'Bonus token · +1 VP'),
    html('p', {}, bonus.text.replace(/\.? \+1 VP$/, '.'), ' On a tie, whoever holds it keeps it.'));
}
// One icon per card, like the board's research rows: 2 Water = 2 water icons.
const costIcons = (amounts) => html('span', { class: 'cost-line-icons' },
  ...RESOURCE_ORDER.flatMap((r) => Array.from({ length: amounts[r] ?? 0 }, () => resourceIcon(r, 16))));

// The "?" bubble's price, as resource icons: the printed cost, then a red line
// per research discount you have (X-Large Hadron Collider: − water icon) and
// what you'd actually pay. Discounts come from the server (actions.buyResearch.discounts).
function researchCostLines(id) {
  const base = researchInfo(id).cost;
  const discounts = (currentGame?.actions?.buyResearch?.discounts ?? [])
    .filter((d) => Object.keys(d.amounts).some((r) => base[r] > 0));
  const pay = { ...base };
  for (const { amounts } of discounts) {
    for (const [r, n] of Object.entries(amounts)) pay[r] = Math.max(0, (pay[r] ?? 0) - n);
  }
  return html('div', { class: 'colony-breakdown' },
    html('div', { class: 'cost-line' }, 'Cost: ', costIcons(base)),
    ...discounts.map((d) => html('div', { class: 'cost-line discount-off' }, `${researchInfo(d.research).name}: −`, costIcons(d.amounts))),
    discounts.length ? html('div', { class: 'cost-line' }, 'You\'d pay: ', costIcons(pay)) : '');
}
boardPanels.addEventListener('click', (event) => {
  const button = event.target.closest('.info-btn');
  if (!button) return;
  event.stopPropagation(); // keep the document listener from closing it straight away
  const wasOpen = openBubble?.anchor === button;
  closeSpyPopover();
  if (!wasOpen) showBubble(infoBubble(button.dataset.info), button);
});
boardPanels.addEventListener('click', (event) => {
  const slot = event.target.closest('.can-build, .cant-build');
  if (!slot) return;
  event.stopPropagation(); // or the document listener would close the bubble straight away
  const option = choiceFor(slot.dataset.slot);
  if (option) openBuildPopover(slot, option);
});

document.addEventListener('click', closeSpyPopover);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (tradeOpen && !currentGame?.trade) closeTradeWindow();
  else if (openBubble) closeSpyPopover();
  else if (closeSpyTray()) { /* collapsed the card tray */ }
  else if (closeDiscardTray()) { /* collapsed the discard tray */ }
  else if (buildMode) setBuildMode(null);
  else if (!clearMeasure()) resetPreview(); // the measuring tool, then the round preview (board.js)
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
  if (kind === 'research') return researchInfo(planet)?.name ?? slot; // 'research:lunar' -> "Lunar Outpost"
  if (kind !== 'colony') return slot;
  const resource = RESOURCES[COLONIES[planet][Number(index)]].label;
  return `${planet[0].toUpperCase()}${planet.slice(1)} (${resource})`;
}

const cardName = (type) => ESPIONAGE_CARDS[type]?.name ?? type;

// The hover text on a rating badge: someone's lifetime record. `career` is
// { games, wins, vp, colonies, research, bonusTokens, acquired, used, spied,
// nukes } from the server (users.js), totals over every rated game.
export function careerText(name, elo, career) {
  const lines = [`${name} · rating ${elo}`];
  const games = career?.games ?? 0;
  if (!games) return [...lines, 'No rated games yet'].join('\n');
  const sum = (counts) => Object.values(counts ?? {}).reduce((a, b) => a + b, 0);
  const pct = (part, whole) => `${Math.round((100 * part) / whole)}%`;
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const spied = career.spied ?? {};
  const favourite = Object.entries(spied).sort((a, b) => b[1] - a[1])[0];
  const launched = career.nukes?.launched ?? 0;
  const landed = career.nukes?.landed ?? 0;
  lines.push(
    `${count(games, 'game')} · ${count(career.wins, 'win')} (${pct(career.wins, games)})`,
    `Average ${(career.vp / games).toFixed(1)} VP a game`,
    `Held at game end, all games: ${count(career.colonies, 'colony', 'colonies')} · ${career.research} research · ${count(career.bonusTokens, 'bonus token')}`,
    `Resources: ${sum(career.acquired)} acquired · ${sum(career.used)} used`,
    `Espionage cards used: ${sum(spied)}${favourite ? ` (favourite: ${cardName(favourite[0])})` : ''}`,
    `Nukes: ${launched} fired${launched ? `, ${landed} hit (${pct(landed, launched)})` : ''}`,
  );
  return lines.join('\n');
}

// What each bot die roll does (RULES.md §14.2), for the log and the banner.
const BOT_ROLL_NAMES = { 1: 'Espionage', 2: 'Research', 3: 'Colony', 4: 'Espionage + Research', 5: 'Espionage + Colony', 6: 'Espionage + roll again' };

// The extra words after "activated X": what the card actually did.
function effectDetails(game, entry) {
  // Bot effects (§14.4) first: their entries can also carry target/slot.
  if (entry.copiedFrom !== undefined && !entry.copyDone) {
    return [' from ', playerName(game, entry.copiedFrom), '\'s discard pile', ...effectDetails(game, { ...entry, copiedFrom: undefined, copyDone: true })];
  }
  if (entry.nuke === 'stockpiled') return [' and stockpiled a nuke'];
  if (entry.nuke === 'none') return [' but the Bank has no nukes left'];
  if (entry.nuke === 'noTarget') return [' but ', playerName(game, entry.target), ' had nothing to hit'];
  if (entry.nuke === 'fired') return [' and fired a nuke at ', playerName(game, entry.target), `'s ${slotName(entry.slot)}`];
  if (entry.drew !== undefined && entry.card === 'hackThePlanet') return [` and drew ${entry.drew} card${entry.drew === 1 ? '' : 's'}, using the second`];
  if (entry.drew !== undefined) return [entry.drew ? ' but had nothing to do, so drew a card' : ' but had nothing to do, and the deck is empty'];
  if (entry.took) return [` and took ${formatResources(entry.took)} from the Bank`];
  if (entry.borrowed) return [` and borrowed ${entry.borrowed.map((id) => researchInfo(id)?.name ?? id).join(', ')} for the rest of the turn`];
  if (entry.from) {
    const names = (seats) => seats.flatMap((seat, i) => [i ? ', ' : '', playerName(game, seat)]);
    const blocked = entry.shielded?.length ? ['. Silver Shield protected ', ...names(entry.shielded)] : [];
    if (!entry.from.length) return [' but nobody had a card to steal', ...blocked];
    return [' and took a card from ', ...names(entry.from), ...blocked];
  }
  if (entry.target !== undefined) return [' on ', playerName(game, entry.target)];
  if (entry.slot) return [` and built a colony on ${slotName(entry.slot)}`];
  return [];
}

// In the log, resource names become their symbols: "collected 2 Iron" ->
// "collected 2 ⬡", "Earth (Water)" -> "Earth (△)". Done as a last pass over
// the finished line's text, so every entry type gets it, including ones
// built from formatResources, slotName and tradeTerms. Player names are
// skipped (someone could be called "Iron"). The icon's tooltip and
// aria-label still say the word.
const RESOURCE_WORD = new RegExp(`\\b(${RESOURCE_ORDER.map((r) => RESOURCES[r].label).join('|')})\\b`, 'g');
const RESOURCE_BY_LABEL = Object.fromEntries(RESOURCE_ORDER.map((r) => [RESOURCES[r].label, r]));

function resourceSymbols(node) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
    acceptNode: (text) => (text.parentElement.closest('.player-name') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const text of texts) {
    const parts = text.data.split(RESOURCE_WORD); // odd indexes are the matched words
    if (parts.length === 1) continue;
    text.replaceWith(...parts.map((part, i) => (i % 2 ? logIcon(RESOURCE_BY_LABEL[part]) : part)));
  }
  return node;
}

function logIcon(type) {
  const icon = resourceIcon(type, 15);
  icon.classList.add('log-res');
  return icon;
}

function logItem(game, entry) {
  return resourceSymbols(logLine(game, entry));
}

function logLine(game, entry) {
  const who = () => playerName(game, entry.seat);
  switch (entry.type) {
    case 'gameStart': return html('li', { class: 'log-round' }, 'Game started');
    case 'roundStart': return html('li', { class: 'log-round' }, `Round ${entry.round}`);
    case 'setupDone': return html('li', { class: 'log-round' }, 'Everyone has landed · Round 1 begins');
    case 'earth': return html('li', {}, who(), ` starts on ${slotName(entry.slot)}`);
    case 'collect': return html('li', {}, who(), ` collected ${formatResources(entry.gained)}`);
    case 'botReturned': return html('li', {}, who(), ` returned ${formatResources(entry.returned)} to the Bank (bots keep at most ${entry.cap} of each)`);
    case 'activate': return html('li', {}, who(), ` activated ${cardName(entry.card)}`,
      entry.copy ? `, copying ${cardName(entry.copy)}` : '',
      entry.bot ? '' : ` (paid ${formatResources(entry.paid)})`, ...effectDetails(game, entry));
    case 'botRoll': return html('li', { class: 'log-bot' }, who(), ` rolled 🎲 ${entry.roll}: ${BOT_ROLL_NAMES[entry.roll]}`);
    case 'botColony': return html('li', {}, who(), ` built a colony on ${slotName(entry.slot)}`,
      Object.values(entry.gained ?? {}).some((n) => n) ? ` (+${formatResources(entry.gained)})` : '');
    case 'botResearch': return html('li', {}, who(), ` took ${researchInfo(entry.research)?.name ?? entry.research}`);
    case 'botDrew': return html('li', {}, who(), entry.empty ? ' tried to draw an espionage card, but the deck is empty' : ' drew an espionage card');
    case 'stoleResource': return entry.seat === game.you
      ? html('li', { class: 'log-private' }, `You took 1 ${RESOURCES[entry.resource].label} from `, playerName(game, entry.victim))
      : html('li', { class: 'log-private' }, who(), ` took 1 ${RESOURCES[entry.resource].label} from you`);
    case 'stoleCard': return entry.seat === game.you
      ? html('li', { class: 'log-private' }, `You took ${cardName(entry.card)} from `, playerName(game, entry.victim))
      : html('li', { class: 'log-private' }, who(), ` took your ${cardName(entry.card)}`);
    case 'buildColony': return html('li', {}, who(), ` built a colony on ${slotName(entry.slot)}`,
      entry.distance ? ` from ${planetName(entry.from)} (${entry.distance} unit${entry.distance === 1 ? '' : 's'})` : '',
      ` (paid ${formatResources(entry.paid)})`);
    case 'buyResearch': return html('li', {}, who(), ` bought ${researchInfo(entry.research)?.name ?? entry.research}`,
      ` (paid ${formatResources(entry.paid)})`);
    case 'buyEspionage': return html('li', {}, who(), ` bought an espionage card (paid ${formatResources(entry.paid)})`);
    case 'nuke': return html('li', { class: 'log-nuke' }, '☢ ', who(), ' nuked ', playerName(game, entry.victim), `'s ${slotName(entry.slot)}`);
    case 'nukeIncoming': return html('li', { class: 'log-nuke' }, '☢ ', who(), ' launched a nuke at ', playerName(game, entry.victim), `'s ${slotName(entry.slot)}`);
    case 'monopoly': return html('li', { class: 'log-bonus' }, '⭑ ', who(), ` has a monopoly on ${planetName(entry.planet)}: those colonies pay 2 each`);
    case 'monopolyLost': return html('li', {}, who(), ` lost the monopoly on ${planetName(entry.planet)}`);
    case 'bonus': {
      const name = BONUSES.find((b) => b.id === entry.token)?.name ?? entry.token;
      return html('li', { class: 'log-bonus' }, '✦ ', who(), ...(entry.from === null
        ? [` earned ${name} (+1 VP)`]
        : [` took ${name} from `, playerName(game, entry.from)]));
    }
    case 'bonusLost': {
      const name = BONUSES.find((b) => b.id === entry.token)?.name ?? entry.token;
      return html('li', {}, who(), ` lost ${name}; nobody qualifies, so it's back on the board`);
    }
    case 'nukeBlocked': return html('li', { class: 'log-blocked' }, '🛡 ', playerName(game, entry.victim), ` blocked `, who(), `'s nuke on ${slotName(entry.slot)} (International Friendship Station)`);
    case 'bankTrade': return html('li', {}, who(), ` traded ${formatResources(entry.give)} with the Bank for ${formatResources(entry.get)}`);
    case 'tradeOffer': return html('li', {}, who(), ' offered ', ...seatList(game, entry.offeredTo), ` ${tradeTerms(entry)}`);
    case 'tradeResponse': return html('li', {}, who(), entry.accept ? ' accepted ' : ' rejected ', playerName(game, entry.offerer), '\'s offer');
    case 'trade': return html('li', {}, who(), ' traded with ', playerName(game, entry.with), `: ${tradeTerms(entry)}`);
    case 'tradeCards': return entry.seat === game.you
      ? html('li', { class: 'log-private' }, `You gave ${entry.cards.map(cardName).join(', ')} to `, playerName(game, entry.with))
      : html('li', { class: 'log-private' }, `You got ${entry.cards.map(cardName).join(', ')} from `, playerName(game, entry.seat));
    case 'tradeClosed': return html('li', {}, who(), `'s trade offer ${{ rejected: 'was rejected by everyone', cancelled: 'was cancelled', expired: 'expired' }[entry.reason] ?? 'closed'}`);
    case 'drewCard': return html('li', { class: 'log-private' }, entry.bottom
      ? `You kept ${cardName(entry.card)}; ${cardName(entry.bottom)} went to the bottom of the deck`
      : `You drew ${cardName(entry.card)}`);
    case 'superspyKeep': return html('li', {}, who(), ' looked at the top 2 espionage cards (Superspy Academy), kept one and put the other at the bottom');
    case 'win': return html('li', { class: 'log-round' }, `${game.players[entry.seat].name} wins!`);
    default: return html('li', {}, `(${entry.type})`); // a type this client doesn't know yet
  }
}

// ---------------------------------------------------------------------------
// Player bar
// ---------------------------------------------------------------------------

function drawPlayerBar(game) {
  document.getElementById('spy-tray')?.remove(); // espionageStack / discardPile redraw these if open
  document.getElementById('discard-tray')?.remove();
  const section = (label, ...children) =>
    html('div', { class: 'bar-section' }, html('div', { class: 'bar-label' }, label), ...children);
  const actionsSection = (label, ...children) => {
    const el = section(label, ...children);
    el.classList.add('actions'); // style.css: the button grid fills this section's height
    return el;
  };

  const me = game.players[game.you];
  const myTurn = game.phase === 'play' && game.currentSeat === game.you;
  if (game.phase === 'setup' && !hasEarthBase(game, game.you)) return drawSetupPrompt(game);
  document.getElementById('player-bar').classList.remove('setup-prompt');
  // Not built yet: disabled so nobody thinks they're broken.

  // Buy espionage: the price is on the button. Whether it's enabled comes
  // straight from the server's check (game.actions.buyEspionage); any
  // resource you're short of is shown in red.
  const canBuy = game.actions?.buyEspionage ?? { ok: false, reason: 'Unknown' };
  const buySpy = html('button', { type: 'button', class: 'buy-spy' },
    html('span', {}, 'Buy espionage'),
    html('span', { class: 'price' }, ...RESOURCE_ORDER.filter((r) => ESPIONAGE_PRICE[r]).map((r) =>
      html('span', { class: me.resources[r] >= ESPIONAGE_PRICE[r] ? 'chip' : 'chip short' },
        String(ESPIONAGE_PRICE[r]), resourceIcon(r, 14)))));
  if (canBuy.yeti) buySpy.querySelector('.price').append(html('span', { class: 'yeti-note' }, 'or any 3'));
  buySpy.disabled = !canBuy.ok;
  buySpy.title = canBuy.ok
    ? `Pay ${formatResources(ESPIONAGE_PRICE)}${canBuy.yeti ? ' (or any 3 cards with Y.E.T.I.)' : ''}; draw the top espionage card.`
    : canBuy.reason;
  // With Y.E.T.I. you choose how to pay, so the button opens a bubble;
  // otherwise it buys straight away at the normal price.
  buySpy.addEventListener('click', (event) => {
    if (!canBuy.yeti) return sendMove({ type: 'buyEspionage' });
    event.stopPropagation();
    openBuySpyPopover(buySpy, canBuy, me);
  });

  // Buy colony / Buy research: each toggles its build mode. Enabled by
  // canOpen (the server's game.actions.buildColony.ok / buyResearch.ok, but
  // Buy colony also opens just to look at prices); the reason is the tooltip
  // when you can't buy. While one is active it reads Cancel.
  const buildButton = (mode, label, noun) => {
    const active = buildMode === mode;
    const { ok, reason } = choicesFor(mode);
    const open = canOpen(mode);
    const button = html('button', { type: 'button', class: `build-button${active ? ' active' : ''}`, 'data-mode': mode },
      active ? 'Cancel' : label);
    button.disabled = !open && !active;
    button.title = active ? `Pick a glowing ${noun} on the board (Esc to cancel)`
      : ok ? `Pick a ${noun}` : open ? `See the ${noun} prices (${reason[0].toLowerCase()}${reason.slice(1)})` : reason;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      setBuildMode(active ? null : mode);
    });
    return button;
  };

  // Your nukes: click for the Use bubble (only when you have one).
  const nukeCard = (me) => {
    const el = card('nuke', me.nukes, { title: 'Tactical nukes' });
    if (!me.nukes) return el;
    el.classList.add('clickable');
    el.classList.toggle('ready', game.actions?.launchNuke?.ok === true);
    el.classList.toggle('selected', buildMode === 'nuke');
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      if (buildMode === 'nuke') return setBuildMode(null); // click again to back out
      openNukePopover(el);
    });
    return el;
  };

  const endTurn = html('button', { type: 'button', id: 'end-turn', class: 'end-turn' }, 'End turn');
  endTurn.disabled = !myTurn || Boolean(game.superspy) || Boolean(game.trade) || Boolean(game.nukeAttack);
  if (game.superspy) endTurn.title = 'Pick which espionage card to keep first';
  if (game.trade) endTurn.title = 'Finish or cancel your trade offer first';
  if (game.nukeAttack) endTurn.title = 'Waiting for them to decide whether to block your nuke';

  // How many card widths the bar shows, for style.css's --card-fit: 4
  // resources, the nuke, the discard pile, and the espionage fan (each card
  // after the first only shows 40%; more than SPY_FAN_MAX become one pile).
  const spies = me.espionage.length;
  const fan = spies > 1 && spies <= SPY_FAN_MAX ? 1 + 0.4 * (spies - 1) : 1;
  document.getElementById('player-bar').style.setProperty('--card-units', 4 + fan + 2);
  document.getElementById('player-bar').replaceChildren(
    section('Your resources',
      html('div', { class: 'cards' }, ...RESOURCE_ORDER.map((r) => card(r, me.resources[r])))),
    section('Espionage & nukes',
      html('div', { class: 'cards' },
        espionageStack(me.espionage, me),
        nukeCard(me),
        discardPile(me.discard))),
    actionsSection(game.winner !== null ? 'Game over' : myTurn ? 'Actions: your turn' : `Waiting for ${game.players[game.currentSeat].name}`,
      // End turn sits beside the grid (not after the section) so it centres on the buttons, not the label.
      html('div', { class: 'action-row' },
        html('div', { class: 'action-buttons' },
          buildButton('colony', 'Buy colony', 'colony'), buildButton('research', 'Buy research', 'research'),
          buySpy, tradeButton(game)),
        endTurn)),
  );
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

function drawSidebar(game) {
  const players = box(`Players · Round ${game.round}`,
    ...game.players.map((p, seat) => {
      const row = html('div', { class: 'player-row', 'data-seat': seat },
        html('span', { class: 'player-ship' }, shipIcon(p.color)),
        html('div', { class: 'player-info' },
          html('div', {}, playerName(game, seat), seat === game.you ? ' (you)' : '', p.is_bot ? ' 🤖' : '',
            roomInfo.ratings[p.id] !== undefined
              ? html('span', { class: 'elo', title: careerText(p.name, roomInfo.ratings[p.id], roomInfo.careers[p.id]) }, String(roomInfo.ratings[p.id]))
              : ''),
          html('div', { class: 'vp' }, `${p.vp} VP · ${p.shipsLeft} ships left`)),
        html('div', { class: 'cards' },
          card('resource-back', p.cardCount, { mini: true, title: 'Resource cards' }),
          card('espionage', p.espionageCount, { mini: true, title: 'Espionage cards' }),
          // Discard piles are public (Reverse Engineering, Central Intelligence).
          card('discard', p.discard.length, { mini: true, title: 'Used espionage cards (discard pile)' }),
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

// ---------------------------------------------------------------------------
// Setup phase: everyone picks an Earth base, Player 4 first. Until you've
// picked, the player bar is just a message; once you have, it shows your
// starting hand (dealt from the Bank) while the others pick.
// ---------------------------------------------------------------------------

const hasEarthBase = (game, seat) =>
  Object.entries(game.slots).some(([slot, owner]) => owner === seat && slot.startsWith('colony:earth:'));

function drawSetupPrompt(game) {
  const bar = document.getElementById('player-bar');
  bar.classList.add('setup-prompt');
  const mine = game.currentSeat === game.you;
  // Humans still to pick before you: the picks go down from Player 4, so
  // that's the seats from you+1 up to the current picker. Bots pick
  // instantly, so they don't count.
  const ahead = game.players.slice(game.you + 1, game.currentSeat + 1).filter((p) => !p.is_bot).length;
  bar.replaceChildren(html('div', { class: 'setup-message' },
    html('div', { class: 'setup-title' }, mine ? 'Pick a starting colony' : html('span', {}, 'Waiting for ', playerName(game, game.currentSeat), ' to pick a starting colony')),
    html('div', { class: 'setup-sub' }, mine
      ? 'Click one of the glowing Earth colonies, then Colonize. It\'s your Earth base and your starting hand.'
      : `You pick ${ahead === 1 ? 'next' : `after ${ahead} more players`}.`)));
}

// The current bot's most recent roll this turn (since the last collection):
// { roll, at } (at = its log index), or null.
function lastBotRoll(game) {
  for (let i = game.log.length - 1; i >= 0; i--) {
    const e = game.log[i];
    if (e.type === 'collect' || e.type === 'roundStart' || e.type === 'setupDone') return null;
    if (e.type === 'botRoll' && e.seat === game.currentSeat) return { roll: e.roll, at: i };
  }
  return null;
}
let lastRollShown = null; // log index of the roll the banner last showed (spin only new ones)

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
  banner.textContent = game.phase === 'setup'
    ? `Setup · ${mine ? 'Pick a starting colony' : `${current.name} is picking`}`
    : `Round ${game.round} · ${mine ? 'Your turn' : `${current.name}'s turn`}`;
  // A bot mid-turn: its latest die roll, e.g. "🎲 4 · Espionage + Research".
  const roll = current.is_bot && game.botTurn ? lastBotRoll(game) : null;
  if (roll) {
    banner.append(html('span', { class: `bot-roll${roll.at !== lastRollShown ? ' fresh' : ''}`, title: BOT_ROLL_NAMES[roll.roll] }, `🎲 ${roll.roll}`));
    lastRollShown = roll.at;
  }
  banner.style.setProperty('--player', current.color);
  banner.classList.toggle('mine', mine);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

// game: this player's view from the server.
// options.sendMove(move): how the HUD's buttons send moves (client.js).
export function renderHud(game, options = {}) {
  if (options.sendMove) sendMove = options.sendMove;
  roomInfo = {
    host: options.host ?? { isYou: false, name: 'the host' },
    playAgain: options.playAgain ?? null,
    ratings: options.ratings ?? {}, // player id -> rating (people only)
    gameRating: options.gameRating ?? null, // [{ id, before, after, change }] once the game is over
    careers: options.careers ?? {}, // player id -> lifetime record, for the badge's hover text
  };
  currentGame = game;
  closeSpyPopover(); // the cards it pointed at are about to be redrawn
  if (buildMode && !canOpen(buildMode)) buildMode = null; // e.g. your turn ended
  if (choicesFor('earth').ok) buildMode = 'earth'; // setup: your pick, the Earth slots light up
  clearRoute();
  markSlots(); // the prices may have changed (planets moved, resources spent)
  drawTurnBanner(game);
  drawPlayerBar(game);
  drawSidebar(game);
  drawSuperspyChoice(game);
  drawTradeWindow(game);
  drawNukeAttack(game);
  playLogAnimations(game);
  drawGameOver(game);
}

// ---------------------------------------------------------------------------
// Game over screen
// ---------------------------------------------------------------------------
// When someone wins: the winner (with confetti), final scores for everyone,
// and Play again (host only; it's the same start_game the lobby uses, which
// the server allows once a game is over). "View board" hides it to look at
// the final board; a small button brings it back.

let roomInfo = { host: { isYou: false, name: 'the host' }, playAgain: null, ratings: {}, gameRating: null, careers: {} };
let resultsHidden = false;
let confettiShown = false;

function drawGameOver(game) {
  document.getElementById('game-over')?.remove();
  if (game.winner === null) { // a game in progress (or a new one): reset
    resultsHidden = false;
    confettiShown = false;
    return;
  }
  if (resultsHidden) {
    const show = html('button', { type: 'button', id: 'game-over', class: 'show-results' }, '🏆 Show results');
    show.addEventListener('click', () => { resultsHidden = false; drawGameOver(currentGame); });
    document.body.append(show);
    return;
  }
  const winner = game.players[game.winner];
  const scores = finalScores(game); // both tables list players in this order
  // No rating column for games that ended before ratings existed, or
  // unrated games (gameRating = { unrated: reason }, e.g. only one person).
  const rated = Array.isArray(roomInfo.gameRating);
  const rowClass = (row) => (row.seat === game.winner ? 'winner' : '');
  const who = (row) => html('td', { class: 'who' }, html('span', { class: 'player-ship' }, shipIcon(game.players[row.seat].color)),
    playerName(game, row.seat), row.seat === game.you ? ' (you)' : '', game.players[row.seat].is_bot ? ' 🤖' : '');
  const table = (headings, rows) => html('table', { class: 'final-scores' },
    html('thead', {}, html('tr', {}, ...headings.map((h) => html('th', {}, h)))),
    html('tbody', {}, ...rows));

  const scoreRows = scores.map((row, rank) => html('tr', { class: rowClass(row) },
    html('td', { class: 'rank' }, rank === 0 ? '🏆' : String(rank + 1)),
    who(row),
    html('td', { class: 'num vp' }, String(row.vp)),
    html('td', { class: 'num' }, String(row.colonies)),
    html('td', { class: 'num' }, String(row.research)),
    html('td', { class: 'tokens' }, row.tokens.length ? row.tokens.join(', ') : '–'),
    rated ? ratingCell(game.players[row.seat]) : ''));
  const statRows = scores.map((row) => html('tr', { class: rowClass(row) },
    html('td', { class: 'rank' }),
    who(row),
    statCell(row.acquired, ACQUIRED_LABELS),
    statCell(row.used, USED_LABELS),
    statCell(row.spied, row.spiedLabels),
    statCell({ hit: row.nukes.landed ?? 0, blocked: (row.nukes.launched ?? 0) - (row.nukes.landed ?? 0) }, NUKE_LABELS),
    nukeRateCell(row.nukes)));

  const viewBoard = html('button', { type: 'button', class: 'cancel' }, 'View board');
  viewBoard.addEventListener('click', () => { resultsHidden = true; drawGameOver(currentGame); });
  let again;
  if (roomInfo.host.isYou && roomInfo.playAgain) {
    again = html('button', { type: 'button', class: 'activate' }, 'Play again');
    again.addEventListener('click', () => roomInfo.playAgain());
  } else {
    again = html('div', { class: 'game-over-wait' }, `Waiting for ${roomInfo.host.name} to start a new game…`);
  }

  const overlay = html('div', { id: 'game-over', class: 'trade-overlay game-over' },
    html('div', { class: 'trade-dialog game-over-dialog', role: 'dialog', style: `--accent: ${winner.color}` },
      html('div', { class: 'game-over-title' }, '🏆 ', game.winner === game.you ? 'You win!' : `${winner.name} wins!`),
      html('div', { class: 'game-over-sub' }, `${winner.name} reached ${winner.vp} VP in round ${game.round}`),
      table(['', 'Player', 'VP', 'Colonies', 'Research', 'Bonus tokens', ...(rated ? ['Rating'] : [])], scoreRows),
      roomInfo.gameRating?.unrated ? html('div', { class: 'game-over-unrated' }, roomInfo.gameRating.unrated) : '',
      html('div', { class: 'game-over-section' }, 'Stats'),
      table(['', 'Player', 'Resources acquired', 'Resources used', 'Espionage cards used', 'Nukes used', 'Nuke success rate'], statRows),
      html('div', { class: 'popover-buttons' }, viewBoard, again)));
  document.body.append(overlay);
  if (!confettiShown) {
    confettiShown = true;
    confetti(overlay, winner.color);
  }
}

// Everyone's final tally from the board, highest VP first (ties: turn order).
// "1000 → 1016 +16" for a person (green up, red down); a dash for a bot.
function ratingCell(player) {
  const r = roomInfo.gameRating.find((x) => x.id === player.id);
  if (!r) return html('td', { class: 'rating' }, '–');
  const sign = r.change > 0 ? 'up' : r.change < 0 ? 'down' : 'same';
  const delta = r.change > 0 ? `+${r.change}` : r.change < 0 ? `−${-r.change}` : '±0';
  return html('td', { class: 'rating' }, `${r.before} → ${r.after} `, html('span', { class: `rating-change ${sign}` }, delta));
}

function finalScores(game) {
  return game.players.map((p, seat) => {
    const mine = Object.entries(game.slots).filter(([, owner]) => owner === seat).map(([slot]) => slot);
    return {
      seat,
      vp: p.vp,
      colonies: mine.filter((s) => s.startsWith('colony:')).length,
      research: mine.filter((s) => s.startsWith('research:')).length,
      tokens: mine.filter((s) => s.startsWith('bonus:')).map((s) => BONUSES.find((b) => b.id === s.slice(6))?.name ?? s),
      // Espionage cards used, by card type, e.g. { misplacedShipments: 2 }.
      spied: countBy(p.discard ?? [], (card) => card.type),
      spiedLabels: Object.fromEntries((p.discard ?? []).map((card) => [card.type, cardName(card.type)])),
      acquired: p.stats?.acquired ?? {},
      used: p.stats?.used ?? {},
      nukes: p.stats?.nukes ?? {},
    };
  }).sort((a, b) => b.vp - a.vp || a.seat - b.seat);
}

// Stats the server counted by source, e.g. acquired { start: 5, collected: 40 }.
// The cell shows the total; hovering shows the breakdown.
const ACQUIRED_LABELS = { start: 'Starting hand', collected: 'Collected', stolen: 'Stolen', insider: 'Insider Trading', traded: 'Traded for', botBonus: 'Colony bonus (bot)' };
const USED_LABELS = { colonies: 'Colonies', research: 'Research', buyEspionage: 'Buying espionage', activate: 'Activating espionage', traded: 'Traded away' };

const NUKE_LABELS = { hit: 'Hit', blocked: 'Blocked' };

// "2 / 3 (67%)": nukes that hit out of nukes launched; "–" if none launched.
function nukeRateCell({ launched = 0, landed = 0 }) {
  if (!launched) return html('td', { class: 'num stat' }, '–');
  return html('td', { class: 'num stat', title: `${landed} of ${launched} nuke${launched === 1 ? '' : 's'} hit${landed < launched ? `; ${launched - landed} blocked by Friendship Station` : ''}` },
    `${landed} / ${launched} (${Math.round((100 * landed) / launched)}%)`);
}

const countBy = (list, key) => list.reduce((counts, item) => {
  counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  return counts;
}, {});

function statCell(counts, labels) {
  const parts = Object.entries(labels).filter(([key]) => counts[key]).map(([key, label]) => `${label}: ${counts[key]}`);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return html('td', { class: `num stat${parts.length ? ' has-breakdown' : ''}`, title: parts.join('\n') }, String(total));
}

// Paper confetti falling over the results, in the winner's colour and gold.
function confetti(container, color) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = [color, '#f2c12e', '#ffffff', '#ff8787', '#74c0fc'];
  for (let i = 0; i < 70; i++) {
    const piece = html('span', { class: 'confetti' });
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[i % colors.length];
    piece.style.width = `${6 + Math.random() * 6}px`;
    piece.style.height = `${8 + Math.random() * 8}px`;
    container.append(piece);
    piece.animate([
      { transform: `translate(0, -10vh) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${(Math.random() - 0.5) * 200}px, 105vh) rotate(${Math.random() * 720 - 360}deg)`, opacity: 0.9 },
    ], { duration: 2200 + Math.random() * 1800, delay: Math.random() * 600, easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)', fill: 'forwards' })
      .onfinish = () => piece.remove();
  }
}

// Friendship Station: a nuke is heading for someone who can block it.
//   The target: a box with Let it hit / Block, and the countdown.
//   Everyone else (attacker included): a corner panel saying who's deciding.
// The targeted slot pulses red on everyone's board until it's decided.
function drawNukeAttack(game) {
  document.getElementById('nuke-attack')?.remove();
  for (const el of document.querySelectorAll('.slot.nuke-targeted')) el.classList.remove('nuke-targeted');
  const attack = game.nukeAttack;
  if (!attack) return;
  document.querySelector(`[data-slot="${attack.slot}"]`)?.classList.add('nuke-targeted');
  const attacker = game.players[attack.seat];
  const defend = game.actions?.defendNuke;
  if (defend) {
    const letIt = html('button', { type: 'button', class: 'cancel' }, 'Let it hit');
    letIt.addEventListener('click', () => sendMove({ type: 'defendNuke', block: false }));
    const block = html('button', { type: 'button', class: 'activate nuke-block' }, 'Block (use 1 nuke)');
    block.disabled = !defend.canBlock;
    block.addEventListener('click', () => sendMove({ type: 'defendNuke', block: true }));
    document.body.append(html('div', { id: 'nuke-attack', class: 'trade-overlay' },
      html('div', { class: 'trade-dialog nuke-defense', role: 'dialog' },
        html('div', { class: 'spy-popover-name' }, '☢ Incoming nuke!'),
        html('p', {}, playerName(game, attack.seat), ` launched a nuke at your ${slotName(attack.slot)}.`),
        html('p', {}, 'International Friendship Station lets you block it with one of your nukes. Both nukes go back to the Bank. ',
          `You have ${game.players[game.you].nukes}.`),
        html('div', { class: 'popover-buttons' }, letIt, tradeCountdown(game, 'span'), block))));
    return;
  }
  document.body.append(html('div', { id: 'nuke-attack', class: 'trade-panel nuke-panel' },
    html('div', { class: 'trade-panel-head' }, html('span', {}, '☢ Nuke in the air'), tradeCountdown(game, 'span')),
    html('div', {}, playerName(game, attack.seat), ' → ', playerName(game, attack.victim), `'s ${slotName(attack.slot)}`),
    html('div', { class: 'trade-panel-note' },
      `${game.players[attack.victim].name} has International Friendship Station and can block it with a nuke.`,
      attack.seat === game.you ? ' Your turn continues once they decide.' : ` (${attacker.name}'s turn continues once they decide.)`)));
}

// ---------------------------------------------------------------------------
// Animations driven by new log lines, on everyone's screen: resource cards
// dealt at the end of a turn, nuke explosions / blocks, bonus token sparkles.
// The first render (joining, refreshing) only remembers where the log is, so
// nothing old replays.
// ---------------------------------------------------------------------------
let seenLogLength = null;

function playLogAnimations(game) {
  const fresh = seenLogLength === null ? [] : game.log.slice(seenLogLength);
  seenLogLength = game.log.length;
  let wait = 0; // each player's collection flies after the previous one
  for (const entry of fresh) {
    if (['collect', 'earth', 'botColony'].includes(entry.type) && Object.values(entry.gained ?? {}).some((n) => n > 0)) {
      dealResources(game, entry.seat, entry.gained, wait);
      wait += 550;
    }
    if (entry.type === 'nuke') explodeAt(entry.slot);
    if (entry.type === 'nukeBlocked') explodeAt(entry.slot, { variant: 'blocked' });
    if (entry.type === 'bonus') explodeAt(`bonus:${entry.token}`, { variant: 'award' });
  }
}

// End of turn: the collected resource cards fly from the Bank to the player:
// to your own hand (each card lands on its resource), or to another player's
// row in the Players list. `delay` (ms) lets several players go in turn.
// Skipped for anyone whose computer asks for reduced motion.
function dealResources(game, seat, gained, delay) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const mine = seat === game.you;
  let k = 0;
  for (const r of RESOURCE_ORDER) {
    const from = document.querySelector(`#sidebar .bank-cards [data-kind="${r}"]`);
    const to = mine
      ? document.querySelector(`#player-bar [data-kind="${r}"]`)
      : document.querySelector(`#sidebar .player-row[data-seat="${seat}"] [data-kind="resource-back"]`);
    if (!from || !to) continue;
    for (let i = 0; i < Math.min(gained[r] ?? 0, 6); i++) flyCard(r, from, to, delay + k++ * 110);
  }
}

function flyCard(resource, fromEl, toEl, delay) {
  const from = fromEl.getBoundingClientRect();
  const to = toEl.getBoundingClientRect();
  const face = resourceIcon(resource);
  face.classList.add('card-icon');
  const el = html('div', {
    class: 'card mini res flying-card',
    style: `--res: ${RESOURCES[resource].color}; left: ${from.left}px; top: ${from.top}px; width: ${from.width}px; height: ${from.height}px`,
  }, face);
  document.body.append(el);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const scale = Math.min(2, to.height / from.height); // grows to the size of the card it lands on
  const lift = -Math.max(40, Math.abs(dx) * 0.15); // a little arc
  const flight = el.animate([
    { transform: 'translate(0, 0) scale(1) rotate(0deg)', opacity: 0 },
    { transform: 'translate(0, 0) scale(1.1) rotate(-4deg)', opacity: 1, offset: 0.1 },
    { transform: `translate(${dx / 2}px, ${dy / 2 + lift}px) scale(${(1 + scale) / 2}) rotate(6deg)`, opacity: 1, offset: 0.55 },
    { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(0deg)`, opacity: 0.2 },
  ], { duration: 700, delay, easing: 'cubic-bezier(0.3, 0.6, 0.4, 1)', fill: 'both' });
  flight.onfinish = () => {
    el.remove();
    // The card it landed on gives a little bump (it may have been redrawn: look it up again).
    const target = toEl.isConnected ? toEl : null;
    target?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 220 });
  };
}

// variant 'award': a gold sparkle with a ✦ when someone earns a bonus token.
// variant 'blocked': the two nukes meet above the slot: a blue-white burst with a
// shield, and no shake (nothing was hit).
function explodeAt(slotId, { variant = null } = {}) {
  const blocked = variant !== null; // no shake: nothing was destroyed
  const slot = document.querySelector(`[data-slot="${slotId}"]`);
  if (!slot) return;
  const box = slot.getBoundingClientRect();
  const sparks = Array.from({ length: 12 }, (_, i) => {
    const angle = (i / 12) * 2 * Math.PI + Math.random() * 0.4;
    const dist = 45 + Math.random() * 35;
    return html('span', {
      class: 'boom-spark',
      style: `--dx: ${Math.cos(angle) * dist}px; --dy: ${Math.sin(angle) * dist}px; animation-delay: ${Math.random() * 80}ms`,
    });
  });
  const boom = html('div', { class: `nuke-boom${variant ? ` ${variant}` : ''}`, style: `left: ${box.left + box.width / 2}px; top: ${box.top + box.height / 2}px` },
    html('span', { class: 'boom-ring' }),
    html('span', { class: 'boom-ring late' }),
    html('span', { class: 'boom-fireball' }),
    html('span', { class: 'boom-flash' }),
    ...sparks,
    html('span', { class: 'boom-symbol' }, { blocked: '🛡', award: '✦' }[variant] ?? '☢'));
  document.body.append(boom);
  if (blocked) return setTimeout(() => boom.remove(), 1600);
  const panels = document.getElementById('board-panels');
  panels?.classList.remove('nuke-shake');
  void panels?.offsetWidth; // restart the shake if two nukes land in a row
  panels?.classList.add('nuke-shake');
  setTimeout(() => {
    boom.remove();
    panels?.classList.remove('nuke-shake');
  }, 1600);
}

// Superspy Academy: you've paid for an espionage card and see the top 2.
// Click one to keep it; the other goes to the bottom of the deck. There's no
// Cancel: the card is already paid for, so the overlay stays until you pick.
// (game.superspy.cards is only sent to the player choosing.)
function drawSuperspyChoice(game) {
  document.getElementById('superspy-choice')?.remove();
  const cards = game.superspy?.seat === game.you ? game.superspy.cards : null;
  if (!cards) return;
  const choices = cards.map((type, keep) => {
    const el = espionageCard({ type, roundGiven: null });
    el.removeAttribute('title');
    const info = ESPIONAGE_CARDS[type];
    const choice = html('button', { type: 'button', class: 'superspy-option', title: `Keep ${info?.name ?? type}` },
      el, html('div', { class: 'superspy-text' }, info?.text ?? ''));
    choice.addEventListener('click', () => sendMove({ type: 'keepEspionage', keep }));
    return choice;
  });
  document.body.append(html('div', { id: 'superspy-choice', class: 'superspy-overlay' },
    html('div', { class: 'superspy-dialog', role: 'dialog' },
      html('div', { class: 'spy-popover-name' }, 'Superspy Academy'),
      html('p', {}, 'Keep one card. The other goes to the bottom of the deck.'),
      html('div', { class: 'superspy-options' }, ...choices))));
}

// ---------------------------------------------------------------------------
// Trade window
// ---------------------------------------------------------------------------
// Press Trade: Give on the left, Receive on the right (− / + per resource;
// clicking the icon also adds one), and who to trade with in the middle: the
// Bank, or one or more human players (not both: the Bank answers at once).
//   Bank:    a live ✓ / reason (bankTradeProblem, the same check the server
//            uses); "Trade with Bank" happens immediately.
//   Players: "Send offer" opens game.trade. The window then shows the offer:
//            ✓ / ✗ / … next to each player, a countdown, Cancel, and you
//            click a player who accepted to complete the trade with them.
// Besides resources (§12): colonies & research, espionage cards and nukes,
// in sections under each column (players only; the Bank takes resources).
// Asking for a player's colony/research sends the offer to just them.
// The draft lives here (not in the game state) so it survives redraws.

let tradeOpen = false;
// { give, get, to: [seats], bank: bool }. give/get: resources plus
// slots: [...], nukes: n; give.cards: indexes into your espionage hand;
// get.espionage: how many cards you want (they pick which).
let tradeDraft = null;
let tradeCardPick = { offer: null, picked: [] }; // incoming offer: which of your cards you'd give
let tradePick = null; // offer mode: the accepted player you've clicked
let tradeClock = null; // countdown interval
let lastOfferId = null;

const noResources = () => Object.fromEntries(RESOURCE_ORDER.map((r) => [r, 0]));
const newDraft = () => ({
  give: { ...noResources(), slots: [], cards: [], nukes: 0 },
  get: { ...noResources(), slots: [], espionage: 0, nukes: 0 },
  to: [], bank: false,
});
const draftHasExtras = (d) => Boolean(d.give.slots.length || d.give.cards.length || d.give.nukes || d.get.slots.length || d.get.espionage || d.get.nukes);

// A bundle's non-resource parts as short phrases, e.g. ["Mars (Water) colony",
// "Lunar Outpost", "Double Agents", "2 espionage cards (their choice)", "1 nuke"].
function extrasText(bundle) {
  const parts = (bundle.slots ?? []).map((slot) => (slot.startsWith('colony:') ? `${slotName(slot)} colony` : slotName(slot)));
  if (Array.isArray(bundle.espionage)) parts.push(...bundle.espionage.map(cardName));
  else if (bundle.espionage) parts.push(`${bundle.espionage} espionage card${bundle.espionage === 1 ? '' : 's'} (their choice)`);
  // Someone else's trade: the server only says how many cards, not which.
  if (bundle.hiddenEspionage) parts.push(`${bundle.hiddenEspionage} espionage card${bundle.hiddenEspionage === 1 ? '' : 's'}`);
  if (bundle.nukes) parts.push(`${bundle.nukes} nuke${bundle.nukes === 1 ? '' : 's'}`);
  return parts;
}

// "2 Iron, Mars (Water) colony": resources and everything else, in words.
function bundleText(bundle) {
  const resources = RESOURCE_ORDER.some((r) => bundle[r]) ? [formatResources(bundle)] : [];
  return [...resources, ...extrasText(bundle)].join(', ') || 'nothing';
}

function tradeButton(game) {
  const can = game.actions?.trade ?? { ok: false, reason: 'Unknown' };
  const button = html('button', { type: 'button', class: 'trade-button' }, 'Trade');
  button.disabled = !can.ok;
  button.title = can.ok ? `Trade with the Bank (${can.rate}:1) or other players` : can.reason;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    tradeOpen = true;
    tradeDraft = newDraft();
    drawTradeWindow(currentGame);
  });
  return button;
}

function closeTradeWindow() {
  tradeOpen = false;
  tradeDraft = null;
  tradePick = null;
  drawTradeWindow(currentGame);
}

// "2 Iron for 1 Water", "2 Fuel (a gift)", "nothing for 1 Water",
// "Mars (Water) colony for 1 nuke"
function tradeTerms({ give, get }) {
  if (bundleText(get ?? {}) === 'nothing') return `${bundleText(give)} (a gift)`;
  return `${bundleText(give)} for ${bundleText(get)}`;
}

const seatList = (game, seats) => seats.flatMap((seat, i) => [i ? ', ' : '', playerName(game, seat)]);

function drawTradeWindow(game) {
  clearInterval(tradeClock);
  document.getElementById('trade-window')?.remove();
  if (!game) return;
  if (game.trade && game.trade.from !== game.you) return drawIncomingOffer(game, game.trade);
  const offer = game.trade?.from === game.you ? game.trade : null;
  if (offer) {
    lastOfferId = offer.id;
    tradeOpen = true;
  } else if (lastOfferId !== null) {
    // Your offer just closed (completed, cancelled, rejected or expired).
    lastOfferId = null;
    tradeOpen = false;
    tradePick = null;
  }
  if (!tradeOpen) return;
  if (!offer && !game.actions?.trade?.ok) { // e.g. your turn ended
    tradeOpen = false;
    return;
  }
  if (!tradeDraft) tradeDraft = newDraft();
  const body = offer ? offerView(game, offer) : draftView(game);
  document.body.append(html('div', { id: 'trade-window', class: 'trade-overlay' },
    html('div', { class: 'trade-dialog', role: 'dialog' }, ...body)));
}

// One column of resources. counts: { iron: 2, ... }. With `change`, each row
// gets − / + and a clickable icon; without, it's read-only.
function resourceColumn(title, counts, change, cap, ...extras) {
  const rows = RESOURCE_ORDER.map((r) => {
    const n = counts[r] ?? 0;
    const icon = html('button', { type: 'button', class: 'res-pick', title: RESOURCES[r].label }, resourceIcon(r, 30));
    const count = html('span', { class: 'trade-count' }, String(n));
    if (!change) {
      icon.disabled = true;
      return html('div', { class: `trade-row${n ? '' : ' zero'}` }, icon, count);
    }
    const minus = html('button', { type: 'button', class: 'step' }, '−');
    const plus = html('button', { type: 'button', class: 'step' }, '+');
    minus.disabled = n === 0;
    plus.disabled = n >= cap(r);
    minus.addEventListener('click', () => change(r, -1));
    plus.addEventListener('click', () => change(r, +1));
    icon.addEventListener('click', () => !plus.disabled && change(r, +1));
    return html('div', { class: 'trade-row' }, minus, plus, icon, count);
  });
  return html('div', { class: 'trade-column' }, html('div', { class: 'trade-heading' }, title), ...rows, ...extras.filter(Boolean));
}

// --- Colonies, research, espionage cards and nukes in the trade window ------

// A titled group of toggle chips under a column; nothing if there are none.
function extrasSection(title, chips) {
  if (!chips.length) return null;
  return html('div', { class: 'trade-extras' }, html('div', { class: 'trade-subheading' }, title), html('div', { class: 'trade-chips' }, ...chips));
}

// A toggle chip: a colony/research or an espionage card.
function itemChip(label, { selected = false, color = null, title = '', onClick = null, disabled = false } = {}) {
  const chip = html('button', { type: 'button', class: `trade-item${selected ? ' selected' : ''}`, title, ...(color ? { style: `--item: ${color}` } : {}) }, label);
  chip.disabled = disabled || !onClick;
  if (onClick) chip.addEventListener('click', onClick);
  return chip;
}

// − n + for a count (nukes, espionage cards).
function countStepper(label, n, cap, onChange, title = '') {
  const minus = html('button', { type: 'button', class: 'step' }, '−');
  const plus = html('button', { type: 'button', class: 'step' }, '+');
  minus.disabled = n === 0;
  plus.disabled = n >= cap;
  minus.addEventListener('click', () => onChange(-1));
  plus.addEventListener('click', () => onChange(+1));
  return html('div', { class: 'trade-row trade-stepper', title }, minus, plus, html('span', { class: 'trade-stepper-label' }, label), html('span', { class: 'trade-count' }, String(n)));
}

// Colonies/research a seat could trade: everything they own but Earth bases and bonus tokens.
const tradableSlots = (game, seat) => Object.entries(game.slots)
  .filter(([slot, owner]) => owner === seat && /^(colony|research):/.test(slot) && !slot.startsWith('colony:earth:'))
  .map(([slot]) => slot);

const slotColor = (slot) => (slot.startsWith('colony:')
  ? RESOURCES[COLONIES[slot.split(':')[1]][Number(slot.split(':')[2])]].color
  : '#b8962e');
const slotChipLabel = (slot) => (slot.startsWith('colony:') ? `${slotName(slot)} colony` : slotName(slot));

// Read-only list of a bundle's extras, for the offer views.
function extrasReadOnly(bundle) {
  const chips = [
    ...(bundle.slots ?? []).map((slot) => itemChip(slotChipLabel(slot), { selected: true, color: slotColor(slot) })),
    ...(Array.isArray(bundle.espionage) ? bundle.espionage.map((t) => itemChip(cardName(t), { selected: true, color: ESPIONAGE_CARDS[t]?.accent })) : []),
    ...(typeof bundle.espionage === 'number' && bundle.espionage ? [itemChip(`${bundle.espionage} espionage card${bundle.espionage === 1 ? '' : 's'} (their choice)`, { selected: true, color: '#7b4bd1' })] : []),
    ...(bundle.nukes ? [itemChip(`${bundle.nukes} nuke${bundle.nukes === 1 ? '' : 's'}`, { selected: true, color: '#f2c12e' })] : []),
  ];
  return extrasSection('Also', chips);
}

// A player (or the Bank) in the middle column.
function targetButton(label, color, { selected = false, mark = '', title = '', onClick = null } = {}) {
  const button = html('button', { type: 'button', class: `trade-target${selected ? ' selected' : ''}${mark ? ` ${mark}` : ''}`, title, style: `--player: ${color}` },
    html('span', { class: 'trade-dot' }), html('span', {}, label),
    mark === 'accepted' ? html('span', { class: 'trade-mark' }, '✓') : '',
    mark === 'rejected' ? html('span', { class: 'trade-mark' }, '✗') : '',
    mark === 'waiting' ? html('span', { class: 'trade-mark' }, '…') : '');
  if (onClick) button.addEventListener('click', onClick);
  else button.disabled = true;
  return button;
}

// Building an offer (or a Bank trade).
function draftView(game) {
  const d = tradeDraft;
  const me = game.players[game.you];
  const { rate, partners } = game.actions.trade;
  const redraw = () => drawTradeWindow(currentGame);
  const change = (side) => (r, delta) => {
    d[side][r] = Math.max(0, d[side][r] + delta);
    redraw();
  };
  const toggle = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  // Asking for a player's colony/research locks the offer to them.
  const askedFrom = d.get.slots.length ? game.slots[d.get.slots[0]] : null;
  const recipients = d.to.length ? d.to : partners;
  const giveExtras = d.bank ? [] : [
    extrasSection('Colonies & research', tradableSlots(game, game.you).map((slot) => itemChip(slotChipLabel(slot), {
      selected: d.give.slots.includes(slot), color: slotColor(slot),
      onClick: () => { d.give.slots = toggle(d.give.slots, slot); redraw(); },
    }))),
    extrasSection('Espionage cards', me.espionage.map((card, i) => itemChip(cardName(card.type), {
      selected: d.give.cards.includes(i), color: ESPIONAGE_CARDS[card.type]?.accent,
      onClick: () => { d.give.cards = toggle(d.give.cards, i); redraw(); },
    }))),
    me.nukes ? countStepper('Nukes', d.give.nukes, me.nukes, (delta) => { d.give.nukes += delta; redraw(); }) : null,
  ];
  const getExtras = d.bank ? [] : [
    ...partners.map((seat) => extrasSection(`${game.players[seat].name}'s colonies & research`, tradableSlots(game, seat).map((slot) => itemChip(slotChipLabel(slot), {
      selected: d.get.slots.includes(slot), color: slotColor(slot),
      disabled: askedFrom !== null && askedFrom !== seat,
      title: askedFrom !== null && askedFrom !== seat ? `Ask one player at a time (you're asking ${game.players[askedFrom].name})` : `Ask ${game.players[seat].name} for it (the offer goes to just them)`,
      onClick: () => {
        d.get.slots = toggle(d.get.slots, slot);
        if (d.get.slots.length) { d.to = [seat]; d.bank = false; }
        redraw();
      },
    })))),
    countStepper('Espionage cards', d.get.espionage, Math.max(0, ...recipients.map((s) => game.players[s].espionageCount ?? 0)),
      (delta) => { d.get.espionage += delta; redraw(); }, 'How many of their espionage cards you want: they pick which'),
    countStepper('Nukes', d.get.nukes, Math.max(0, ...recipients.map((s) => game.players[s].nukes ?? 0)),
      (delta) => { d.get.nukes += delta; redraw(); }),
  ];
  const give = resourceColumn('Resources to give', d.give, change('give'), (r) => me.resources[r], ...giveExtras);
  const get = resourceColumn('Resources to receive', d.get, change('get'), (r) => (d.bank ? game.bank.resources[r] : 99), ...getExtras);

  const targets = [
    targetButton(`Bank (${rate}:1)`, '#8d9196', {
      selected: d.bank,
      title: `Trade ${rate} of one resource for 1 of your choice; happens at once`,
      onClick: () => { d.bank = !d.bank; d.to = []; d.get.slots = []; redraw(); },
    }),
    ...partners.map((seat) => targetButton(game.players[seat].name, game.players[seat].color, {
      selected: d.to.includes(seat),
      title: askedFrom !== null && askedFrom !== seat ? `You're asking ${game.players[askedFrom].name} for a colony/research, so the offer goes to just them` : 'Send the offer to this player',
      onClick: askedFrom !== null && askedFrom !== seat ? null : () => {
        d.bank = false;
        d.to = d.to.includes(seat) ? d.to.filter((s) => s !== seat) : [...d.to, seat].sort();
        redraw();
      },
    })),
  ];
  if (!partners.length) targets.push(html('div', { class: 'spy-popover-note' }, 'No other human players to trade with'));

  // What's wrong, if anything. Bank: the shared check. Players: the basics
  // (the server checks the rest, and the other player checks their own hand).
  let problem;
  if (d.bank) problem = draftHasExtras(d) ? 'The Bank only trades resources' : bankTradeProblem({ give: d.give, get: d.get, rate, hand: me.resources, bank: game.bank.resources });
  else if (!d.to.length) problem = 'Pick the Bank or who to send the offer to';
  else if (!RESOURCE_ORDER.some((r) => d.give[r] || d.get[r]) && !draftHasExtras(d)) problem = 'Pick something to give or receive';
  else {
    const both = RESOURCE_ORDER.find((r) => d.give[r] && d.get[r]);
    if (both) problem = `You can't give and receive ${RESOURCES[both].label} in the same trade`;
  }
  const status = problem
    ? html('div', { class: 'trade-status bad' }, problem)
    : html('div', { class: 'trade-status good' }, d.bank ? `✓ ${rate}:1 trade with the Bank` : `✓ Ready to send to ${d.to.map((s) => game.players[s].name).join(', ')}`);

  const submit = html('button', { type: 'button', class: 'activate' }, d.bank ? 'Trade with Bank' : 'Send offer');
  submit.disabled = Boolean(problem);
  submit.addEventListener('click', () => {
    if (d.bank) {
      sendMove({ type: 'tradeBank', give: d.give, get: d.get });
      closeTradeWindow();
    } else {
      const { cards, ...give } = d.give;
      sendMove({ type: 'offerTrade', to: d.to, give: { ...give, espionage: cards.map((i) => me.espionage[i].type) }, get: d.get });
    }
  });
  const cancel = html('button', { type: 'button', class: 'cancel' }, 'Close');
  cancel.addEventListener('click', closeTradeWindow);

  return [
    html('div', { class: 'spy-popover-name' }, 'Trade'),
    html('div', { class: 'trade-grid' }, give,
      html('div', { class: 'trade-column trade-targets' }, html('div', { class: 'trade-heading' }, 'Trade with'), ...targets),
      get),
    status,
    html('div', { class: 'popover-buttons' }, cancel, submit),
  ];
}

// Your offer is out: who answered what, the countdown, Cancel, and Complete.
function offerView(game, offer) {
  const responses = offer.responses ?? {};
  if (tradePick !== null && responses[tradePick] !== 'accept') tradePick = null;
  const targets = offer.to.map((seat) => {
    const answer = responses[seat];
    const mark = answer === 'accept' ? 'accepted' : answer === 'reject' ? 'rejected' : 'waiting';
    return targetButton(game.players[seat].name, game.players[seat].color, {
      selected: tradePick === seat,
      mark,
      title: { accepted: 'Accepted: click to trade with them', rejected: 'Rejected', waiting: 'Hasn\'t answered yet' }[mark],
      onClick: mark === 'accepted' ? () => { tradePick = seat; drawTradeWindow(currentGame); } : null,
    });
  });

  const anyAccepted = offer.to.some((s) => responses[s] === 'accept');
  const status = html('div', { class: `trade-status ${anyAccepted ? 'good' : ''}` },
    tradePick !== null ? `Complete the trade with ${game.players[tradePick].name}?`
      : anyAccepted ? 'Click a player who accepted (✓) to trade with them'
        : 'Waiting for answers…');

  const clock = tradeCountdown(game, 'button');

  const cancel = html('button', { type: 'button', class: 'cancel' }, 'Cancel offer');
  cancel.addEventListener('click', () => sendMove({ type: 'cancelTrade' }));
  const complete = html('button', { type: 'button', class: 'activate' },
    tradePick !== null ? `Trade with ${game.players[tradePick].name}` : 'Trade');
  complete.disabled = tradePick === null;
  complete.addEventListener('click', () => sendMove({ type: 'confirmTrade', with: tradePick }));

  return [
    html('div', { class: 'spy-popover-name' }, 'Your trade offer'),
    html('div', { class: 'trade-grid' },
      resourceColumn('You give', offer.give, null, null, extrasReadOnly(offer.give)),
      html('div', { class: 'trade-column trade-targets' }, html('div', { class: 'trade-heading' }, 'Sent to'), ...targets),
      resourceColumn('You receive', offer.get, null, null, extrasReadOnly(offer.get))),
    status,
    html('div', { class: 'popover-buttons' }, cancel, tradePick !== null ? complete : clock),
  ];
}

// The countdown on an open offer ("0:27"), from the server's "time left"
// (game.timerEndsIn), so a wrong computer clock doesn't matter. `tag` is the
// element to use ('button' in the offerer's window, 'span' elsewhere).
function tradeCountdown(game, tag) {
  const deadline = Date.now() + (game.timerEndsIn ?? 0);
  const clock = html(tag, { class: 'trade-clock', ...(tag === 'button' ? { type: 'button', disabled: '' } : {}) });
  const tick = () => {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    clock.textContent = `0:${String(left).padStart(2, '0')}`;
  };
  tick();
  if (game.timerEndsIn !== undefined) tradeClock = setInterval(tick, 250);
  return clock;
}

// Someone else's offer is open. If it was sent to you and you haven't
// answered: a big box with Accept / Reject (Accept is off, with the reason,
// if you can't pay). Otherwise (you answered, or it wasn't for you): a small
// read-only panel in the corner with everyone's answers and the countdown.
function drawIncomingOffer(game, offer) {
  const from = game.players[offer.from];
  const answer = game.actions?.respondTrade; // null unless you still need to answer
  const responses = offer.responses ?? {};
  const forMe = offer.to.includes(game.you);

  const targets = offer.to.map((seat) => {
    const reply = responses[seat];
    const mark = reply === 'accept' ? 'accepted' : reply === 'reject' ? 'rejected' : 'waiting';
    return targetButton(`${game.players[seat].name}${seat === game.you ? ' (you)' : ''}`, game.players[seat].color, {
      mark, selected: seat === game.you,
      title: { accepted: 'Accepted', rejected: 'Rejected', waiting: 'Hasn\'t answered yet' }[mark],
    });
  });

  if (answer) {
    // Asked for N espionage cards: pick which of yours to hand over.
    if (tradeCardPick.offer !== offer.id) tradeCardPick = { offer: offer.id, picked: [] };
    const need = answer.pickCards ?? 0;
    const picked = tradeCardPick.picked;
    const picker = need && answer.canAccept ? html('div', { class: 'trade-card-picker' },
      html('div', { class: 'trade-subheading' }, `Pick ${need} of your espionage cards to give (${picked.length}/${need})`),
      html('div', { class: 'trade-chips' }, ...answer.cards.map((type, i) => itemChip(cardName(type), {
        selected: picked.includes(i), color: ESPIONAGE_CARDS[type]?.accent,
        onClick: () => {
          tradeCardPick.picked = picked.includes(i) ? picked.filter((x) => x !== i) : picked.length < need ? [...picked, i] : picked;
          drawTradeWindow(currentGame);
        },
      })))) : null;
    const accept = html('button', { type: 'button', class: 'activate' }, 'Accept');
    accept.disabled = !answer.canAccept || picked.length !== need;
    accept.addEventListener('click', () => sendMove({ type: 'respondTrade', accept: true, ...(need ? { cards: picked.map((i) => answer.cards[i]) } : {}) }));
    const reject = html('button', { type: 'button', class: 'reject' }, 'Reject');
    reject.addEventListener('click', () => sendMove({ type: 'respondTrade', accept: false }));
    document.body.append(html('div', { id: 'trade-window', class: 'trade-overlay' },
      html('div', { class: 'trade-dialog incoming', role: 'dialog', style: `--accent: ${from.color}` }, ...[
        html('div', { class: 'spy-popover-name' }, `${from.name} offers you a trade`),
        html('div', { class: 'trade-grid' },
          resourceColumn('You receive', offer.give, null, null, extrasReadOnly(offer.give)),
          html('div', { class: 'trade-column trade-targets' }, html('div', { class: 'trade-heading' }, 'Sent to'), ...targets),
          resourceColumn('You give', offer.get, null, null, extrasReadOnly(offer.get))),
        picker,
        answer.canAccept
          ? html('div', { class: 'trade-status' }, `If you accept, ${from.name} picks who to trade with.`)
          : html('div', { class: 'trade-status bad' }, answer.reason),
        html('div', { class: 'popover-buttons' }, reject, tradeCountdown(game, 'span'), accept)].filter(Boolean))));
    return;
  }

  // The corner panel: the terms in words + icons, answers, countdown.
  const terms = (amounts) => {
    const parts = [
      ...RESOURCE_ORDER.filter((r) => amounts?.[r]).map((r) => html('span', { class: 'trade-chip' }, String(amounts[r]), resourceIcon(r, 16))),
      ...extrasText(amounts ?? {}).map((text) => html('span', { class: 'trade-chip extra' }, text)),
    ];
    return parts.length ? parts : [html('span', { class: 'trade-chip none' }, 'nothing')];
  };
  const mine = responses[game.you];
  const note = forMe
    ? `You ${mine === 'accept' ? 'accepted' : 'rejected'}. ${mine === 'accept' ? `Waiting for ${from.name} to choose.` : ''}${offer.yourCards ? ` You'd give: ${offer.yourCards.map(cardName).join(', ')}.` : ''}`
    : 'Not sent to you.';
  document.body.append(html('div', { id: 'trade-window', class: 'trade-panel', style: `--accent: ${from.color}` },
    html('div', { class: 'trade-panel-head' },
      html('span', {}, playerName(game, offer.from), ' is trading'), tradeCountdown(game, 'span')),
    html('div', { class: 'trade-panel-terms' },
      html('div', {}, html('span', { class: 'trade-panel-label' }, 'Gives'), ...terms(offer.give)),
      html('div', {}, html('span', { class: 'trade-panel-label' }, 'Wants'), ...terms(offer.get))),
    html('div', { class: 'trade-panel-targets' }, ...targets),
    html('div', { class: 'trade-panel-note' }, note)));
}
