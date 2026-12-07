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
import { resourceIcon, shipIcon, showRoute, clearRoute } from './board.js';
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
    // Borrow the blades from the nuke card's icon, recoloured to the accent.
    svg('g', { transform: 'scale(1.15)', fill: 'currentColor' }, ...Array.from(nukeIcon().firstChild.childNodes)),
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

const BUILD_ACTIONS = { colony: 'buildColony', research: 'buyResearch', nuke: 'launchNuke' };
const planetName = (id) => id[0].toUpperCase() + id.slice(1);
const choicesFor = (mode) => currentGame?.actions?.[BUILD_ACTIONS[mode]] ?? { ok: false, reason: 'Unknown', slots: [] };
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
  buildMode = mode && choicesFor(mode).ok ? mode : null;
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
  const bubble = { research: researchBubble, nuke: nukeTargetBubble }[buildMode] ?? colonyBubble;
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

function researchBubble(option) {
  const info = researchInfo(option.id);
  return html('div', { class: 'spy-popover research-popover', role: 'dialog' },
    html('div', { class: 'spy-popover-name' }, info.name),
    html('div', { class: 'research-tier' }, `Tier ${info.tier} research · +1 VP`),
    html('p', {}, info.text),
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
  else if (buildMode) setBuildMode(null);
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

// The extra words after "activated X": what the card actually did.
function effectDetails(game, entry) {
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
  document.getElementById('spy-tray')?.remove(); // espionageStack redraws it if it's open
  const section = (label, ...children) =>
    html('div', { class: 'bar-section' }, html('div', { class: 'bar-label' }, label), ...children);
  const actionsSection = (label, ...children) => {
    const el = section(label, ...children);
    el.classList.add('actions'); // style.css: the button grid fills this section's height
    return el;
  };

  const me = game.players[game.you];
  const myTurn = game.phase === 'play' && game.currentSeat === game.you;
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

  // Buy colony / Buy research: each toggles its build mode. Enabled by the
  // server's check (game.actions.buildColony.ok / buyResearch.ok); the
  // reason is the tooltip when it isn't. While one is active it reads Cancel.
  const buildButton = (mode, label, noun) => {
    const active = buildMode === mode;
    const { ok, reason } = choicesFor(mode);
    const button = html('button', { type: 'button', class: `build-button${active ? ' active' : ''}`, 'data-mode': mode },
      active ? 'Cancel' : label);
    button.disabled = !ok && !active;
    button.title = active ? `Pick a glowing ${noun} on the board (Esc to cancel)` : (ok ? `Pick a ${noun}` : reason);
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

  document.getElementById('player-bar').replaceChildren(
    section('Your resources',
      html('div', { class: 'cards' }, ...RESOURCE_ORDER.map((r) => card(r, me.resources[r])))),
    section('Espionage & nukes',
      html('div', { class: 'cards' },
        espionageStack(me.espionage, me),
        nukeCard(me))),
    actionsSection(myTurn ? 'Actions: your turn' : `Waiting for ${game.players[game.currentSeat].name}`,
      html('div', { class: 'action-buttons' },
        buildButton('colony', 'Buy colony', 'colony'), buildButton('research', 'Buy research', 'research'),
        buySpy, tradeButton(game))),
    endTurn,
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

// game: this player's view from the server.
// options.sendMove(move): how the HUD's buttons send moves (client.js).
export function renderHud(game, options = {}) {
  if (options.sendMove) sendMove = options.sendMove;
  currentGame = game;
  closeSpyPopover(); // the cards it pointed at are about to be redrawn
  if (buildMode && !choicesFor(buildMode).ok) buildMode = null; // e.g. your turn ended
  clearRoute();
  markSlots(); // the prices may have changed (planets moved, resources spent)
  drawTurnBanner(game);
  drawPlayerBar(game);
  drawSidebar(game);
  drawSuperspyChoice(game);
  drawTradeWindow(game);
  drawNukeAttack(game);
  playLogAnimations(game);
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
    if (entry.type === 'collect' && Object.values(entry.gained ?? {}).some((n) => n > 0)) {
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
// The draft lives here (not in the game state) so it survives redraws.

let tradeOpen = false;
let tradeDraft = null; // { give, get, to: [seats], bank: bool }
let tradePick = null; // offer mode: the accepted player you've clicked
let tradeClock = null; // countdown interval
let lastOfferId = null;

const noResources = () => Object.fromEntries(RESOURCE_ORDER.map((r) => [r, 0]));

function tradeButton(game) {
  const can = game.actions?.trade ?? { ok: false, reason: 'Unknown' };
  const button = html('button', { type: 'button', class: 'trade-button' }, 'Trade');
  button.disabled = !can.ok;
  button.title = can.ok ? `Trade with the Bank (${can.rate}:1) or other players` : can.reason;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    tradeOpen = true;
    tradeDraft = { give: noResources(), get: noResources(), to: [], bank: false };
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

// "2 Iron for 1 Water", "2 Fuel (a gift)", "nothing for 1 Water"
function tradeTerms({ give, get }) {
  const has = (x) => Object.values(x ?? {}).some((n) => n > 0);
  if (!has(get)) return `${formatResources(give)} (a gift)`;
  return `${formatResources(give)} for ${formatResources(get)}`;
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
  if (!tradeDraft) tradeDraft = { give: noResources(), get: noResources(), to: [], bank: false };
  const body = offer ? offerView(game, offer) : draftView(game);
  document.body.append(html('div', { id: 'trade-window', class: 'trade-overlay' },
    html('div', { class: 'trade-dialog', role: 'dialog' }, ...body)));
}

// One column of resources. counts: { iron: 2, ... }. With `change`, each row
// gets − / + and a clickable icon; without, it's read-only.
function resourceColumn(title, counts, change, cap) {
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
  return html('div', { class: 'trade-column' }, html('div', { class: 'trade-heading' }, title), ...rows);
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
  const give = resourceColumn('Resources to give', d.give, change('give'), (r) => me.resources[r]);
  const get = resourceColumn('Resources to receive', d.get, change('get'), (r) => (d.bank ? game.bank.resources[r] : 99));

  const targets = [
    targetButton(`Bank (${rate}:1)`, '#8d9196', {
      selected: d.bank,
      title: `Trade ${rate} of one resource for 1 of your choice; happens at once`,
      onClick: () => { d.bank = !d.bank; d.to = []; redraw(); },
    }),
    ...partners.map((seat) => targetButton(game.players[seat].name, game.players[seat].color, {
      selected: d.to.includes(seat),
      title: 'Send the offer to this player',
      onClick: () => {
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
  if (d.bank) problem = bankTradeProblem({ give: d.give, get: d.get, rate, hand: me.resources, bank: game.bank.resources });
  else if (!d.to.length) problem = 'Pick the Bank or who to send the offer to';
  else if (!RESOURCE_ORDER.some((r) => d.give[r] || d.get[r])) problem = 'Pick something to give or receive';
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
      sendMove({ type: 'offerTrade', to: d.to, give: d.give, get: d.get });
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
      resourceColumn('You give', offer.give),
      html('div', { class: 'trade-column trade-targets' }, html('div', { class: 'trade-heading' }, 'Sent to'), ...targets),
      resourceColumn('You receive', offer.get)),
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
    const accept = html('button', { type: 'button', class: 'activate' }, 'Accept');
    accept.disabled = !answer.canAccept;
    accept.addEventListener('click', () => sendMove({ type: 'respondTrade', accept: true }));
    const reject = html('button', { type: 'button', class: 'reject' }, 'Reject');
    reject.addEventListener('click', () => sendMove({ type: 'respondTrade', accept: false }));
    document.body.append(html('div', { id: 'trade-window', class: 'trade-overlay' },
      html('div', { class: 'trade-dialog incoming', role: 'dialog', style: `--accent: ${from.color}` },
        html('div', { class: 'spy-popover-name' }, `${from.name} offers you a trade`),
        html('div', { class: 'trade-grid' },
          resourceColumn('You receive', offer.give),
          html('div', { class: 'trade-column trade-targets' }, html('div', { class: 'trade-heading' }, 'Sent to'), ...targets),
          resourceColumn('You give', offer.get)),
        answer.canAccept
          ? html('div', { class: 'trade-status' }, `If you accept, ${from.name} picks who to trade with.`)
          : html('div', { class: 'trade-status bad' }, answer.reason),
        html('div', { class: 'popover-buttons' }, reject, tradeCountdown(game, 'span'), accept))));
    return;
  }

  // The corner panel: the terms in words + icons, answers, countdown.
  const terms = (amounts) => {
    const parts = RESOURCE_ORDER.filter((r) => amounts?.[r]).map((r) =>
      html('span', { class: 'trade-chip' }, String(amounts[r]), resourceIcon(r, 16)));
    return parts.length ? parts : [html('span', { class: 'trade-chip none' }, 'nothing')];
  };
  const mine = responses[game.you];
  const note = forMe
    ? `You ${mine === 'accept' ? 'accepted' : 'rejected'}. ${mine === 'accept' ? `Waiting for ${from.name} to choose.` : ''}`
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
