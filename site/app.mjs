import wasm from './rook.wasm';
import { createEngine } from './engine.mjs';
import { createBoard } from './board.mjs';
import { createStrip } from './strip.mjs';

const help = document.querySelector('dialog');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const preferences = { hints: true, coordinates: true, animate: true };
const announcement = document.querySelector('#announce');
const restart = document.querySelector('#new');
const instructions = document.querySelector('#help');

function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem('rook.display'));
    for (const key of Object.keys(preferences)) {
      if (typeof saved?.[key] === 'boolean') preferences[key] = saved[key];
    }
  } catch {
    // Local files and private tabs can disallow storage. Play still works.
  }
}

function start(engine) {
  const board = createBoard(document.querySelector('#board'), play);
  const strip = createStrip(document.querySelector('#strip'), action, preview);
  let flipped = false;
  let state;
  let frame;

  function preview(settings) {
    board.render(state, { ...settings, flipped, animate: false });
  }

  function render({ dragged = false } = {}) {
    const previous = state;
    state = engine.state();
    const moved = previous && state.moves.length > previous.moves.length;
    const animate = !!moved && !dragged && preferences.animate && !reduced.matches;
    board.render(state, { ...preferences, flipped, animate });
    strip.render(state, { ...preferences, flipped });
    restart.hidden = state.over;
    if (!previous || state.status !== previous.status || previous.moves.length !== state.moves.length ||
        state.offered !== previous.offered) {
      const status = state.offered ? `Draw offered. ${state.status}` : state.status;
      announcement.textContent = moved ? `${state.moves.at(-1)}. ${status}` : status;
    }
    schedule(animate ? 110 : 0);
  }

  // Only one frame can be pending. Menus, undo and restart all cancel it
  // synchronously, even when the replacement game reaches the same ply.
  function schedule(delay) {
    cancelAnimationFrame(frame);
    if (!state.bot || state.panel !== 'Closed' || help.open || document.hidden) return;
    const after = performance.now() + delay;
    function think(now) {
      if (now >= after && engine.step()) render();
      else frame = requestAnimationFrame(think);
    }
    frame = requestAnimationFrame(think);
  }

  function play(from, to, gesture) {
    if (engine.move(from, to)) render(gesture);
  }

  function action(name, arg) {
    switch (name) {
      case 'command': engine.command(arg); break;
      case 'choose': engine.choose(arg); break;
      case 'undo': engine.undo(); break;
      case 'flip':
        flipped = !flipped;
        engine.command('Cancel');
        break;
      case 'save':
        Object.assign(preferences, arg);
        try {
          localStorage.setItem('rook.display', JSON.stringify(preferences));
        } catch {
          // Retain the preference for this page when storage is disabled.
        }
        engine.command('Cancel');
        break;
      default: throw Error(`Unknown action: ${name}`);
    }
    render();
  }

  restart.disabled = instructions.disabled = false;
  restart.addEventListener('click', () => {
    board.cancel();
    action('command', 'New');
  });
  instructions.addEventListener('click', () => {
    help.showModal();
    schedule(0);
  });
  help.addEventListener('close', () => schedule(0));
  help.addEventListener('click', event => {
    if (event.target !== help) return;
    const bounds = help.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) help.close();
  });
  document.addEventListener('visibilitychange', () => schedule(0));
  window.addEventListener('pagehide', event => {
    if (!event.persisted) {
      cancelAnimationFrame(frame);
      engine.dispose();
    }
  });
  render();
}

const expand = document.querySelector('#expand');
if (document.fullscreenEnabled) {
  expand.hidden = false;
  expand.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      announcement.textContent = 'Full screen is unavailable in this browser.';
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const full = !!document.fullscreenElement;
    expand.title = full ? 'Exit full screen' : 'Full screen';
    expand.setAttribute('aria-label', expand.title);
    expand.querySelector('path').setAttribute('d', full
      ? 'M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4'
      : 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5');
  });
}
if (location.protocol === 'file:') document.querySelector('#save').hidden = true;
loadPreferences();
createEngine(wasm.buffer).then(start).catch(error => {
  document.querySelector('#problem').hidden = false;
  console.error('Could not start Rook', error);
});
