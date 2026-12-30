import wasm from './rook.wasm';
import { createEngine } from './engine.mjs';
import { createBoard } from './board.mjs';
import { createStrip, setPicker } from './strip.mjs';
import { sets } from './pieces.mjs';
import { downloads } from './downloads.mjs';
import { desktopPlatform } from './platform.mjs';

const help = document.querySelector('#instructions');
const download = document.querySelector('#download');
const downloadDialog = document.querySelector('#downloads');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const preferences = { set: 'Graphite', hints: true, coordinates: true, animate: true };
const announcement = document.querySelector('#announce');
const restart = document.querySelector('#new');
const instructions = document.querySelector('#help');
const gameDialog = document.querySelector('#open-game');
const gameFile = document.querySelector('#game-file');
const gameFileLabel = document.querySelector('#game-file-label');
const gameFileError = document.querySelector('#game-file-error');
const loadGame = document.querySelector('#load-game');
const gameSlot = 'rook.game';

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
      if (key === 'set') {
        if (typeof saved?.set === 'string' && Object.hasOwn(sets, saved.set)) preferences.set = saved.set;
      } else if (typeof saved?.[key] === 'boolean') preferences[key] = saved[key];
    }
  } catch {
    // Local files and private tabs can disallow storage. Play still works.
  }
}

function readGameSlot() {
  if (location.protocol === 'file:') return undefined;
  try {
    return localStorage.getItem(gameSlot);
  } catch {
    return undefined;
  }
}

function encodeGame(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 4096) {
    text += String.fromCharCode(...bytes.subarray(i, i + 4096));
  }
  return btoa(text);
}

function start(engine) {
  const board = createBoard(document.querySelector('#board'), play);
  const strip = createStrip(document.querySelector('#strip'), action, preview);
  const openings = document.querySelector('#openings');
  const moveHistory = document.querySelector('#history');
  const undo = document.querySelector('#undo');
  const gallery = document.querySelector('#sets');
  const picker = gallery && setPicker(set => {
    if (state.panel !== 'Closed') return;
    action('save', { set });
  });
  if (gallery) {
    const materials = { Graphite: 'Anodized aluminum', Prism: 'Tinted resin', Atelier: 'Porcelain & walnut' };
    for (const radio of picker.group.children) {
      const material = document.createElement('span');
      material.className = 'material';
      material.textContent = materials[radio.dataset.set];
      radio.append(material);
    }
    gallery.append(picker.group);
    gallery.hidden = false;
  }
  let flipped = false;
  let state;
  let frame;
  let replyGeneration = 0;
  let expectedSlot = readGameSlot();
  let observedSlot;
  let savedGame = null;
  let gameSave = null;
  let saveMessage = '';
  let slotRevision = 0;
  const slotWriter = crypto.getRandomValues(new Uint32Array(2)).join('-');
  let continueRequest = null;
  let fileRequest = 0;

  function observeSlot(raw) {
    if (raw === observedSlot) return;
    observedSlot = raw;
    savedGame = null;
    const limit = 4 * Math.ceil(engine.maxSaveBytes / 3);
    if (typeof raw !== 'string' || raw.length > limit + 64) return;
    const divider = raw.indexOf(':');
    const encoded = raw.slice(divider + 1);
    if (divider < 0 || !encoded || encoded.length > limit) return;
    let data;
    try {
      data = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    } catch {
      return;
    }
    if (engine.canRestore(data)) savedGame = { raw, encoded, data };
  }

  function renderGameSave() {
    strip.renderGameSave({
      canContinue: savedGame !== null && savedGame.encoded !== gameSave,
      canSave: gameSave !== null,
      message: saveMessage,
    });
  }

  function autosave() {
    const data = engine.save();
    const encoded = data ? encodeGame(data) : null;
    if (encoded === gameSave) return;
    gameSave = encoded;
    if (location.protocol === 'file:') return;

    const current = readGameSlot();
    observeSlot(current);
    if (current === undefined) {
      saveMessage = 'Browser storage is unavailable. Use Save game to keep a copy.';
      return;
    }
    // Compare the revision as well as the game. A tab that is playing an
    // older board can still export it, but must not replace the newer slot.
    if (current !== expectedSlot) {
      saveMessage = 'The saved game changed in another tab. Use Save game to keep this one.';
      return;
    }
    const raw = data ? `${slotWriter}/${++slotRevision}:${encoded}` : null;
    try {
      if (raw === null) localStorage.removeItem(gameSlot);
      else localStorage.setItem(gameSlot, raw);
    } catch {
      saveMessage = 'Browser storage couldn’t save this game. Use Save game to keep a copy.';
      return;
    }
    expectedSlot = observedSlot = raw;
    savedGame = data ? { raw, encoded, data } : null;
    saveMessage = '';
  }

  function preview(settings) {
    board.render(state, { ...settings, flipped, animate: false });
    picker?.select(settings.set);
  }

  function renderSidebar(replaced) {
    openings.hidden = state.human === 'black' || state.over || state.moves.length > 0;
    moveHistory.hidden = !state.over && !state.moves.length;
    undo.disabled = !state.undo;
    const scoresheet = moveHistory.querySelector('ol');
    // Continuing or opening a file can replace even a same-length scoresheet.
    if (replaced) scoresheet.replaceChildren();
    for (let i = scoresheet.childElementCount; i > state.moves.length; i--) scoresheet.lastChild.remove();
    for (let i = scoresheet.childElementCount; i < state.moves.length; i++) {
      const item = document.createElement('li');
      item.textContent = state.moves[i];
      scoresheet.append(item);
    }
    scoresheet.scrollTop = scoresheet.scrollHeight;
  }

  function render({ dragged = false, replaced = false } = {}) {
    const previous = state;
    state = engine.state();
    const changedSeat = state.human !== previous?.human;
    if (changedSeat) flipped = state.human === 'black';
    const moved = !replaced && previous && state.moves.length > previous.moves.length;
    const animate = !!moved && !dragged && preferences.animate && !reduced.matches;
    // A declined offer always clears offered. Panels and display settings
    // cannot change the saved game.
    if (previous && (replaced || changedSeat || state.moves.length !== previous.moves.length ||
        state.level !== previous.level || state.offered !== previous.offered || state.over !== previous.over)) {
      autosave();
    }
    renderGameSave();
    board.render(state, { ...preferences, flipped, animate });
    strip.render(state, { ...preferences, flipped });
    picker?.select(preferences.set);
    if (openings && (!previous || replaced || changedSeat || previous.moves.length !== state.moves.length ||
        previous.over !== state.over)) {
      renderSidebar(replaced);
    }
    restart.hidden = state.over;
    if (replaced || !previous || state.status !== previous.status || previous.moves.length !== state.moves.length ||
        state.offered !== previous.offered) {
      const status = state.offered ? `Draw offered. ${state.status}` : state.status;
      announcement.textContent = replaced ? `Game restored. ${status}`
        : moved ? `${state.moves.at(-1)}. ${status}` : status;
    }
    schedule(animate ? 110 : 0);
  }

  function cancelReply() {
    replyGeneration++;
    cancelAnimationFrame(frame);
  }

  function schedule(delay) {
    cancelReply();
    if (!state.bot || state.panel !== 'Closed' || help.open || downloadDialog.open ||
        gameDialog.open || document.hidden) return;
    const generation = replyGeneration;
    const after = performance.now() + delay;
    function think(now) {
      if (generation !== replyGeneration) return;
      if (now >= after && engine.step()) render();
      else frame = requestAnimationFrame(think);
    }
    frame = requestAnimationFrame(think);
  }

  function play(from, to, gesture) {
    if (engine.move(from, to)) render(gesture);
  }

  function restoreGame(data, candidate = null) {
    cancelReply();
    if (!engine.restore(data)) {
      schedule(0);
      return false;
    }
    if (candidate) {
      expectedSlot = candidate.raw;
      gameSave = candidate.encoded;
      saveMessage = '';
    }
    board.cancel();
    if (gameDialog.open) gameDialog.close();
    render({ replaced: true });
    board.focus();
    return true;
  }

  function showGameDialog(opener, candidate = null) {
    cancelReply();
    fileRequest++;
    continueRequest = candidate;
    const title = candidate ? 'Continue game' : 'Open game';
    gameDialog.querySelector('h2').textContent = title;
    gameDialog.querySelector('#open-game-note').textContent = candidate
      ? 'Continue the saved game and replace the current board?'
      : 'Choose a .rook file. Opening it replaces the current board.';
    gameFileLabel.hidden = candidate !== null;
    gameFile.value = '';
    gameFile.disabled = loadGame.disabled = false;
    gameFileError.textContent = '';
    loadGame.textContent = title;
    opener.focus({ preventScroll: true });
    gameDialog.showModal();
    if (!candidate) gameFile.focus();
  }

  function continueGame(opener) {
    const displayed = savedGame;
    observeSlot(readGameSlot());
    if (!displayed || displayed.raw !== savedGame?.raw) {
      saveMessage = 'The saved game changed. Choose Continue game again if it’s available.';
    } else if (state.moves.length && !state.over) {
      showGameDialog(opener, displayed);
    } else if (!restoreGame(displayed.data, displayed)) {
      saveMessage = 'The saved game couldn’t be opened.';
    }
    renderGameSave();
  }

  function downloadGame(opener) {
    const data = engine.save();
    if (!data) {
      saveMessage = 'There’s no unfinished game to save.';
      renderGameSave();
      return;
    }
    const url = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Rook.rook';
    link.hidden = true;
    opener.after(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  loadGame.addEventListener('click', async () => {
    if (continueRequest) {
      const raw = readGameSlot();
      if (raw === continueRequest.raw && restoreGame(continueRequest.data, continueRequest)) return;
      observeSlot(raw);
      renderGameSave();
      gameFileError.textContent = 'The saved game couldn’t be opened. Close this dialog and try again.';
      return;
    }
    const file = gameFile.files[0];
    if (!file) {
      gameFileError.textContent = 'Choose a .rook game file.';
      gameFile.focus();
      return;
    }
    if (file.size > engine.maxSaveBytes) {
      gameFileError.textContent = 'This file is too large for a Rook game.';
      return;
    }
    const request = ++fileRequest;
    gameFile.disabled = loadGame.disabled = true;
    gameFileError.textContent = '';
    let data = null;
    try {
      data = new Uint8Array(await file.arrayBuffer());
    } catch {
      // The file may have been deleted or made unavailable after selection.
    }
    if (request !== fileRequest || !gameDialog.open) return;
    gameFile.disabled = loadGame.disabled = false;
    if (data && restoreGame(data)) return;
    gameFileError.textContent = data ? 'This isn’t a supported Rook game file.'
      : 'This file couldn’t be read. Choose it again or try another file.';
    gameFile.focus();
  });

  function action(name, arg) {
    switch (name) {
      case 'command': engine.command(arg); break;
      case 'choose': engine.choose(arg); break;
      case 'undo': engine.undo(); break;
      case 'continue-game': return continueGame(arg);
      case 'save-game': return downloadGame(arg);
      case 'open-game': return showGameDialog(arg);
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
        if (state.panel !== 'Closed') engine.command('Cancel');
        break;
      default: throw Error(`Unknown action: ${name}`);
    }
    render();
  }

  restart.disabled = instructions.disabled = false;
  observeSlot(expectedSlot);
  window.addEventListener('storage', event => {
    if (event.key === gameSlot || event.key === null) {
      observeSlot(readGameSlot());
      renderGameSave();
    }
  });
  if (openings) {
    for (const button of openings.querySelectorAll('button')) {
      button.disabled = false;
      button.addEventListener('click', () => {
        if (state.human === 'black' || state.moves.length || state.over || state.panel !== 'Closed') return;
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
  for (const button of [instructions, download]) button.addEventListener('click', cancelReply);
  for (const dialog of [help, downloadDialog, gameDialog]) dialog.addEventListener('close', () => schedule(0));
  document.addEventListener('visibilitychange', () => schedule(0));
  window.addEventListener('pageshow', event => {
    if (event.persisted) schedule(0);
  });
  window.addEventListener('pagehide', event => {
    cancelReply();
    if (!event.persisted) {
      fileRequest++;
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
