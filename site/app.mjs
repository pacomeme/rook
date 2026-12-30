import wasm from './rook.wasm';
import { createEngine } from './engine.mjs';
import { createBoard } from './board.mjs';
import { createStrip } from './strip.mjs';
import { downloads } from './downloads.mjs';
import { desktopPlatform } from './platform.mjs';

const help = document.querySelector('#instructions');
const download = document.querySelector('#download');
const downloadDialog = document.querySelector('#downloads');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const preferences = { hints: true, coordinates: true, animate: true };
const announcement = document.querySelector('#announce');
const restart = document.querySelector('#new');
const instructions = document.querySelector('#help');

function suggestDownload() {
  const button = document.querySelector('#get-rook');
  if (!button) return;
  const platform = desktopPlatform(navigator);
  if (!platform) return;
  const row = document.querySelector(`#desktop [data-platform="${platform}"]`);
  button.href = row.querySelector('a').href;
  button.querySelector('span').textContent = `Download for ${row.querySelector('dt').textContent}`;
  document.querySelector('.actions .primary').classList.remove('primary');
  button.classList.add('primary');
  document.querySelector('.download-info span').textContent = row.querySelector('dd').textContent;
  document.querySelector('.download-info a').hidden = false;
}

function releaseLink(name, { platform, format, arch, url, bytes, version }) {
  const link = document.createElement('a');
  link.className = 'tool release';
  link.href = url;
  // Cross-origin hosts control whether a file downloads or opens in a tab.
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const kind = { exe: 'Installer', zip: 'Portable', deb: 'Debian package', AppImage: 'Portable' };
  const label = platform === 'macos'
    ? `${arch === 'arm64' ? 'Apple silicon' : 'Intel'} · .${format}`
    : `${kind[format]} · ${arch} · .${format}`;
  const size = bytes < 1e6 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
  const details = document.createElement('span');
  details.textContent = `${version} · ${size}`;
  link.setAttribute('aria-label', `Download Rook for ${name}, ${label}, ${details.textContent}`);
  link.append(label, details, download.querySelector('svg').cloneNode(true));
  return link;
}

function prepareDownloads() {
  const current = desktopPlatform(navigator);
  const platforms = { macos: 'macOS 15+', windows: 'Windows', linux: 'Linux' };
  const order = Object.keys(platforms).filter(platform => platform !== current);
  if (current) order.unshift(current);
  for (const platform of order) {
    const name = platforms[platform];
    const releases = downloads.filter(file => file.platform === platform);
    if (!releases.length) continue;
    if (platform === 'windows') releases.sort((a, b) => Number(b.format === 'exe') - Number(a.format === 'exe'));
    const section = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = platform === current ? `${name} · Your platform` : name;
    section.append(title, ...releases.map(file => releaseLink(name, file)));
    downloadDialog.append(section);
  }
  const desktop = document.querySelector('#desktop');
  if (desktop) {
    desktop.querySelector('#build-note').hidden = true;
    desktop.querySelector('dl').after(download);
  }
  download.hidden = false;
}

function connectDialog(button, dialog) {
  button.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
}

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
  const openings = document.querySelector('#openings');
  const moveHistory = document.querySelector('#history');
  const undo = document.querySelector('#undo');
  let flipped = false;
  let state;
  let frame;

  function preview(settings) {
    board.render(state, { ...settings, flipped, animate: false });
  }

  function renderSidebar() {
    openings.hidden = state.over || state.moves.length > 0;
    moveHistory.hidden = !openings.hidden;
    undo.disabled = !state.moves.length;
    // Moves append during play; undo and restart only shorten the list.
    const scoresheet = moveHistory.querySelector('ol');
    for (let i = scoresheet.childElementCount; i > state.moves.length; i--) scoresheet.lastChild.remove();
    for (let i = scoresheet.childElementCount; i < state.moves.length; i++) {
      const item = document.createElement('li');
      item.textContent = state.moves[i];
      scoresheet.append(item);
    }
    scoresheet.scrollTop = scoresheet.scrollHeight;
  }

  function render({ dragged = false } = {}) {
    const previous = state;
    state = engine.state();
    const moved = previous && state.moves.length > previous.moves.length;
    const animate = !!moved && !dragged && preferences.animate && !reduced.matches;
    board.render(state, { ...preferences, flipped, animate });
    strip.render(state, { ...preferences, flipped });
    if (openings && (!previous || previous.moves.length !== state.moves.length || previous.over !== state.over)) {
      renderSidebar();
    }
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
    if (!state.bot || state.panel !== 'Closed' || help.open || downloadDialog.open || document.hidden) return;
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
  if (openings) {
    for (const button of openings.querySelectorAll('button')) {
      button.disabled = false;
      button.addEventListener('click', () => {
        if (state.moves.length || state.over || state.panel !== 'Closed') return;
        board.cancel();
        play(Number(button.dataset.from), Number(button.dataset.to));
        board.focus();
        document.querySelector('main').scrollIntoView({ block: 'nearest' });
      });
    }
    undo.addEventListener('click', () => {
      action('undo');
      if (!state.moves.length) board.focus();
    });
    window.addEventListener('hashchange', () => {
      if (location.hash === '#play') board.focus();
    });
  }
  restart.addEventListener('click', () => {
    board.cancel();
    action('command', 'New');
  });
  for (const button of [instructions, download]) button.addEventListener('click', () => cancelAnimationFrame(frame));
  for (const dialog of [help, downloadDialog]) dialog.addEventListener('close', () => schedule(0));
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
connectDialog(instructions, help);
connectDialog(download, downloadDialog);
loadPreferences();
createEngine(wasm.buffer).then(start).catch(error => {
  document.querySelector('#problem').hidden = false;
  console.error('Could not start Rook', error);
});
if (location.protocol !== 'file:' && downloads.length) prepareDownloads();
else suggestDownload();
