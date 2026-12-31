import wasm from './rook.wasm';
import { createEngine } from './engine.mjs';
import { createBoard } from './board.mjs';
import { createStrip, scoreMoves, setPicker } from './strip.mjs';
import { createHistory, createStudy } from './study.mjs';
import { sets } from './pieces.mjs';
import { downloads } from './downloads.mjs';
import { desktopPlatform } from './platform.mjs';

const help = document.querySelector('#instructions');
const download = document.querySelector('#download');
const downloadDialog = document.querySelector('#downloads');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const preferences = { set: 'Graphite', hints: true, coordinates: true, animate: true, sounds: false };
const announcement = document.querySelector('#announce');
const restart = document.querySelector('#new');
const instructions = document.querySelector('#help');
const gameDialog = document.querySelector('#open-game');
const gameFile = document.querySelector('#game-file');
const gameText = document.querySelector('#game-text');
const gameFileError = document.querySelector('#game-file-error');
const loadGame = document.querySelector('#load-game');
const games = document.querySelector('#games');
const library = document.querySelector('#library');
const copyDialog = document.querySelector('#copy-position');
const review = document.querySelector('#review');
const finish = document.querySelector('#finish');
const advice = document.querySelector('#advice');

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

function miniature(board) {
  const grid = document.createElement('span');
  grid.className = 'miniature';
  grid.dataset.set = preferences.set;
  grid.setAttribute('aria-hidden', 'true');
  for (const [index, piece] of [...board].entries()) {
    if (piece === '.') continue;
    const image = new Image();
    image.alt = '';
    image.src = sets[preferences.set][piece];
    image.style.gridArea = `${1 + Math.floor(index / 8)} / ${1 + index % 8}`;
    grid.append(image);
  }
  return grid;
}

function start(engine) {
  const board = createBoard(document.querySelector('#board'), play);
  const strip = createStrip(document.querySelector('#strip'), action, preview);
  const openings = document.querySelector('#openings');
  const moveHistory = document.querySelector('#history');
  const scrub = review.querySelector('#scrub');
  const ribbon = review.querySelector('#ribbon');
  const gallery = document.querySelector('#sets');
  const picker = gallery && setPicker(set => {
    if (state.panel !== 'Closed') return;
    action('save', { set });
  });
  if (gallery) {
    const materials = { Graphite: 'Ivory & matte ink', Prism: 'Tinted resin', Atelier: 'Porcelain & walnut' };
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
  const history = createHistory(engine);
  const study = createStudy(engine);
  const initial = engine.fen();
  let fileRequest = 0;
  let tip = null;
  let insight = null;
  let originalFlip = false;

  function preview(settings) {
    board.render(state, { ...settings, flipped, animate: false, moved: false, tip });
    picker?.select(settings.set);
  }

  function renderSidebar(moves) {
    openings.hidden = study.active || state.human === 'black' || state.over || state.moves.length > 0 || engine.fen() !== initial;
    moveHistory.hidden = !openings.hidden;
    document.querySelector('#side-review').hidden = !moves.length || study.active || state.over;
    const scoresheet = moveHistory.querySelector('ol');
    scoreMoves(scoresheet, moves, state.moves.length, action);
    const selected = scoresheet.querySelector('[aria-current]');
    if (selected) scoresheet.scrollTop = selected.offsetTop - scoresheet.clientHeight / 2;
  }

  function renderTimeline(moves) {
    review.hidden = !study.active;
    if (!study.active) return;
    const ply = state.moves.length;
    const end = moves.length;
    document.querySelector('#line-name').textContent = study.practice ? 'Practice' : study.variation ? 'Variation' : 'Review';
    document.querySelector('#progress').textContent = `${ply} / ${end}`;
    for (const button of review.querySelectorAll('[data-action="first"], [data-action="previous"]')) button.disabled = !ply;
    for (const button of review.querySelectorAll('[data-action="last"], [data-action="next"]')) button.disabled = ply === end;
    review.querySelector('[data-action="main"]').hidden = !study.variation;
    review.querySelector('[data-action="practice"]').hidden = study.practice || state.over;
    scrub.max = end;
    scrub.disabled = !end;
    scrub.value = ply;
    scrub.setAttribute('aria-valuetext', moves[ply - 1] || 'Starting position');
    scrub.style.setProperty('--played', `${end ? 100 * ply / end : 0}%`);
    scoreMoves(ribbon, moves, ply, action);
    const current = ribbon.querySelector('[aria-current]');
    ribbon.scrollLeft = current ? current.offsetLeft + (current.offsetWidth - ribbon.clientWidth) / 2 : 0;
  }

  function renderResult() {
    const count = Math.ceil(state.moves.length / 2);
    const length = `${count} ${count === 1 ? 'move' : 'moves'}`;
    const detail = finish.querySelector('#insight');
    detail.textContent = [count && length, insight?.detail].filter(Boolean).join('  ·  ');
    detail.hidden = !detail.textContent;
    const explore = finish.querySelector('[data-action="turning"]');
    explore.hidden = !insight;
    if (insight) {
      const number = state.moves[insight.ply].split('.')[0];
      explore.textContent = `Explore ${number}`;
      explore.setAttribute('aria-label', `Explore move ${number}: ${insight.title}`);
    }
  }

  function render({ dragged = false, replaced = false, fresh = false } = {}) {
    const previous = state;
    state = engine.state();
    const changedSeat = state.human !== previous?.human;
    if (fresh) {
      history.reset();
      study.reset();
    }
    if (!previous || (!replaced && changedSeat) || fresh) flipped = state.human === 'black';
    const moved = !replaced && !!previous && state.moves.length > previous.moves.length;
    const animate = moved && !dragged && preferences.animate && !reduced.matches;
    const changed = !previous || replaced || fresh || changedSeat || state.moves.length !== previous.moves.length ||
      state.over !== previous.over || state.level !== previous.level || state.offered !== previous.offered;
    if (changed) {
      advice.hidden = true;
      tip = null;
      if (study.active && !replaced) study.advance();
      if (!study.active && !replaced && (state.moves.length || state.over || history.current)) history.save(state);
      if (!study.active) insight = state.over ? engine.advice(true) : null;
    }
    const moves = study.moves ?? state.moves;
    if (state.panel === 'More') {
      // The portable v1 format replays from the standard opening only.
      const canSave = !!engine.save() && !engine.pgn().includes('[SetUp "1"]');
      strip.renderGameSave({ canSave, message: history.message });
    }
    board.render(state, { ...preferences, flipped, animate, moved, tip });
    strip.render(state, { ...preferences, flipped, moves, study: study.active, practice: study.practice });
    picker?.select(preferences.set);
    if (openings && changed) renderSidebar(moves);
    restart.hidden = state.over || study.active;
    finish.hidden = !state.over || study.active;
    if (!finish.hidden) renderResult();
    renderTimeline(moves);
    if (replaced || !previous || state.status !== previous.status || previous.moves.length !== state.moves.length ||
        state.offered !== previous.offered) {
      const status = state.offered ? `Draw offered. ${state.status}` : state.status;
      announcement.textContent = replaced && study.active ? `${state.moves.at(-1) || 'Starting position'}. ${status}`
        : replaced ? `Game restored. ${status}`
        : moved ? `${state.moves.at(-1)}. ${status}` : status;
    }
    schedule(animate ? 110 : 0);
  }

  function cancelReply() {
    replyGeneration++;
    cancelAnimationFrame(frame);
  }

  function suspendReply() {
    cancelReply();
    engine.suspend();
  }

  function schedule(delay) {
    cancelReply();
    if (!state.bot || state.panel !== 'Closed' || document.querySelector('dialog[open]') || document.hidden) {
      engine.suspend();
      return;
    }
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

  function replaceGame(imported) {
    board.cancel();
    study.reset();
    if (imported) {
      history.reset();
      history.save(engine.state());
    }
    flipped = engine.state().human === 'black';
    if (library.open) library.close();
    if (gameDialog.open) gameDialog.close();
    render({ replaced: true });
    board.focus();
  }

  function showGameDialog() {
    suspendReply();
    fileRequest++;
    gameFile.value = gameText.value = '';
    gameFile.disabled = gameText.disabled = loadGame.disabled = false;
    gameFileError.textContent = '';
    gameDialog.showModal();
    gameText.focus();
  }

  function showHistory() {
    suspendReply();
    const records = document.querySelector('#records');
    const note = document.querySelector('#library-note');
    const entries = history.entries();
    records.replaceChildren();
    note.textContent = history.message || (entries.length ? '' : 'Your games will appear here after your first move.');
    let shown = 0;
    function showMore() {
      const batch = entries.slice(shown, shown + 20);
      for (const entry of batch) records.append(historyButton(entry, note));
      shown += batch.length;
      older.hidden = shown === entries.length;
    }
    const older = document.querySelector('#older');
    older.onclick = showMore;
    showMore();
    library.showModal();
    records.scrollTop = 0;
  }

  function historyButton(entry, note) {
    const item = document.createElement('button');
    item.className = 'tool record';
    const title = document.createElement('strong');
    title.textContent = entry.players;
    const summary = document.createElement('span');
    const count = Math.ceil(entry.ply / 2);
    summary.textContent = `${entry.over ? entry.status : 'In progress'} · ${count} ${count === 1 ? 'move' : 'moves'}`;
    const date = document.createElement('time');
    date.textContent = new Date(entry.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    if (history.current?.key === entry.key) {
      item.setAttribute('aria-current', 'true');
      title.append(' · Current');
    }
    item.append(miniature(entry.board), title, summary, date);
    item.addEventListener('click', () => {
      if (history.load(entry)) replaceGame(false);
      else note.textContent = 'This game could not be opened. Your board is unchanged.';
    });
    return item;
  }

  function downloadGame(pgn) {
    const data = pgn ? engine.pgn() : engine.save();
    if (!data) return;
    const type = pgn ? 'application/x-chess-pgn' : 'application/octet-stream';
    const url = URL.createObjectURL(new Blob([data], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = pgn ? 'Rook.pgn' : 'Rook.rook';
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyFen() {
    suspendReply();
    const text = copyDialog.querySelector('textarea');
    const note = copyDialog.querySelector('p');
    text.value = engine.fen();
    note.textContent = 'Select the text and copy it to your clipboard.';
    if (!copyDialog.open) copyDialog.showModal();
    text.select();
    try {
      await navigator.clipboard.writeText(text.value);
      note.textContent = 'FEN copied to clipboard.';
    } catch {
      note.textContent = 'Clipboard access is unavailable. Copy the selected text manually.';
    }
  }

  document.querySelector('#copy-fen').addEventListener('click', copyFen);
  gameFile.addEventListener('change', () => { if (gameFile.files.length) gameText.value = ''; });
  gameText.addEventListener('input', () => { if (gameText.value) gameFile.value = ''; });
  loadGame.addEventListener('click', async () => {
    const file = gameFile.files[0];
    const binary = /\.rook$/i.test(file?.name);
    if (!file && !gameText.value.trim()) {
      gameFileError.textContent = 'Choose a file or paste PGN or FEN.';
      gameText.focus();
      return;
    }
    if (file && file.size > (binary ? engine.maxSaveBytes : gameText.maxLength)) {
      gameFileError.textContent = 'This file is too large for a Rook game.';
      return;
    }
    const request = ++fileRequest;
    gameFile.disabled = gameText.disabled = loadGame.disabled = true;
    gameFileError.textContent = '';
    let data = null;
    try {
      data = binary ? new Uint8Array(await file.arrayBuffer()) : file ? await file.text() : gameText.value;
    } catch {
      // The file may have been deleted or made unavailable after selection.
    }
    if (request !== fileRequest || !gameDialog.open) return;
    gameFile.disabled = gameText.disabled = loadGame.disabled = false;
    const loaded = data && (binary ? engine.restore(data) : engine.importGame(data));
    if (loaded) return replaceGame(true);
    gameFileError.textContent = data === null ? 'This file couldn’t be read. Choose it again or try another file.'
      : 'Couldn’t open this game. Check the file, PGN moves or FEN position.';
    (file ? gameFile : gameText).focus();
  });

  function seek(ply, main = false) {
    const entering = !study.active;
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (!study.active) originalFlip = flipped;
    if (!study.seek(ply, main)) {
      render();
      announcement.textContent = 'This position is unavailable.';
      return;
    }
    board.cancel();
    render({ replaced: true });
    const step = review.querySelector('.steps button:enabled');
    if (step && !review.contains(document.activeElement)) step.focus({ preventScroll: true });
    if (entering) document.querySelector('#game').scrollIntoView({ block: 'nearest' });
    return true;
  }

  function suggest(turning) {
    if (!turning && (state.bot || state.over)) return;
    if (state.panel !== 'Closed') engine.command('Cancel');
    const result = turning && !study.active && state.over ? insight : engine.advice(turning);
    if (turning && result && !seek(result.ply)) return;
    tip = result;
    render();
    advice.querySelector('strong').textContent = result
      ? (turning ? `Turning point · ${result.title}` : result.title)
      : (turning ? 'No clear turning point' : 'No hint available');
    advice.querySelector('span').textContent = result?.detail || 'Try another position.';
    advice.hidden = false;
    board.focus();
    advice.scrollIntoView({ block: 'nearest' });
  }

  function action(name, arg) {
    switch (name) {
      case 'new':
        board.cancel();
        action('command', 'New');
        board.focus();
        return;
      case 'command':
        engine.command(arg);
        if (arg === 'New' && engine.state().panel === 'Closed') return render({ fresh: true });
        break;
      case 'choose': {
        const choice = state.choices[arg];
        engine.choose(arg);
        const after = engine.state();
        if (after.panel === 'Closed' && (choice === 'New game' || choice === 'Random side…' ||
          (state.panel === 'ConfirmMode' && arg === 1) ||
          (state.panel === 'Options' && (after.human !== state.human || (after.level === 'Local') !== (state.level === 'Local'))))) {
          return render({ fresh: true });
        }
        break;
      }
      case 'undo':
        if (study.active && !study.practice) return seek(state.moves.length - 1);
        engine.undo();
        break;
      case 'save-game': return downloadGame(false);
      case 'pgn': return downloadGame(true);
      case 'fen': return copyFen();
      case 'open-game': return showGameDialog();
      case 'history': return showHistory();
      case 'hint': return suggest(false);
      case 'turning': return suggest(true);
      case 'dismiss':
        advice.hidden = true;
        tip = null;
        render();
        board.focus();
        return;
      case 'seek': return seek(arg);
      case 'first': return seek(0);
      case 'last': return seek(study.moves.length);
      case 'previous': return seek(state.moves.length - 1);
      case 'next': return seek(state.moves.length + 1);
      case 'main': return seek(study.fork, true);
      case 'review': return seek(Math.max(0, state.moves.length - 1));
      case 'practice':
        if (state.panel !== 'Closed') engine.command('Cancel');
        if (!study.active) originalFlip = flipped;
        if (!study.play()) return render();
        flipped = engine.state().human === 'black';
        board.cancel();
        render({ replaced: true });
        board.focus();
        return;
      case 'return':
        if (!study.leave()) return;
        flipped = originalFlip;
        board.cancel();
        render({ replaced: true });
        board.focus();
        return;
      case 'rematch':
        if (engine.rematch()) render({ fresh: true });
        board.focus();
        return;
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

  restart.disabled = instructions.disabled = games.disabled = false;
  scrub.addEventListener('input', () => seek(scrub.valueAsNumber));
  games.addEventListener('click', showHistory);
  document.querySelector('#library-import').addEventListener('click', () => {
    library.close();
    showGameDialog();
  });
  for (const control of document.querySelectorAll('[data-action]')) {
    control.addEventListener('click', () => action(control.dataset.action));
  }
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || state.panel !== 'Closed' || event.isComposing || event.altKey ||
        event.metaKey || event.ctrlKey || event.target.closest('dialog, input, textarea, select, [role="radio"]')) return;
    if (event.key === 'Escape' && !advice.hidden) {
      action('dismiss');
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.target.closest('#history ol, #ribbon') || (event.target.closest('#board') && !event.shiftKey && !state.over)) return;
    const ply = state.moves.length + (event.key === 'ArrowLeft' ? -1 : 1);
    if (ply < 0 || ply > (study.moves ?? state.moves).length || (!study.active && !state.moves.length)) return;
    event.preventDefault();
    event.stopPropagation();
    seek(ply);
  }, true);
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
    window.addEventListener('hashchange', () => {
      if (location.hash === '#play') board.focus();
    });
  }
  restart.addEventListener('click', () => {
    board.cancel();
    action('command', 'New');
  });
  for (const button of [instructions, download]) button.addEventListener('click', suspendReply);
  for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', () => schedule(0));
  document.addEventListener('visibilitychange', () => schedule(0));
  window.addEventListener('pageshow', event => {
    if (event.persisted) schedule(0);
  });
  window.addEventListener('pagehide', event => {
    suspendReply();
    if (!event.persisted) {
      fileRequest++;
      engine.dispose();
    }
  });
  history.resume();
  render({ replaced: !!history.current });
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
