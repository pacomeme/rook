import wasm from './rook.wasm.gz';
import { createEngine, threatPreviewFen, unpackEngine } from './engine.mjs';
import { createBoard } from './board.mjs';
import { createStrip, scoreMoves, setPicker } from './strip.mjs';
import { createHistory, createStudy, createDrills } from './study.mjs';
import { sets } from './pieces.mjs';
import { downloads } from './downloads.mjs';
import { desktopPlatform } from './platform.mjs';

const help = document.querySelector('#instructions');
const shortcutsDialog = document.querySelector('#shortcuts');
const shortcutsBtn = document.querySelector('#shortcuts-btn');
const download = document.querySelector('#download');
const downloadDialog = document.querySelector('#downloads');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const preferences = { set: 'Graphite', hints: true, coordinates: true, animate: true, sounds: true, blunderGuard: false };
let adaptiveRating = 500;
let blunderPrompted = false;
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
const drillsBtn = document.querySelector('#drills-btn');
const drillsBadge = document.querySelector('#drills-badge');
const drillsDialog = document.querySelector('#drills');
const copyDialog = document.querySelector('#copy-position');
const review = document.querySelector('#review');
const finish = document.querySelector('#finish');
const guardPrompt = document.querySelector('#guard-prompt');
const enableGuardBtn = document.querySelector('#enable-guard');
const dismissGuardBtn = document.querySelector('#dismiss-guard');
const advice = document.querySelector('#advice');

function linkDesktopRequirements(platform) {
  const link = document.querySelector('#get-rook');
  if (!link || !platform) return;
  const row = document.querySelector(`#desktop [data-platform="${platform}"]`);
  link.href = `#${row.id}`;
  link.querySelector('span').textContent = `${row.querySelector('dt').textContent} requirements`;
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

function prepareDownloads(current) {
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
    title.textContent = name;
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
    const rawAdaptive = Number(localStorage.getItem('rook.adaptive'));
    if (Number.isFinite(rawAdaptive) && rawAdaptive >= 0 && rawAdaptive <= 1000) {
      adaptiveRating = Math.round(rawAdaptive);
    }
    blunderPrompted = preferences.blunderGuard || localStorage.getItem('rook.blunderPrompted') === '1';
  } catch {
    // Local files and private tabs can disallow storage. Play still works.
  }
}

function saveBlunderPrompted() {
  blunderPrompted = true;
  try {
    localStorage.setItem('rook.blunderPrompted', '1');
  } catch {
    // Storage may be disabled in private tabs or local files.
  }
}

function saveAdaptive(next) {
  adaptiveRating = Math.max(0, Math.min(1000, Math.round(next)));
  try {
    localStorage.setItem('rook.adaptive', String(adaptiveRating));
  } catch {
    // Storage may be disabled in private tabs or local files.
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
  const openingBanner = review.querySelector('#opening-banner');
  const reviewOpening = review.querySelector('#review-opening');
  const reviewArc = review.querySelector('#review-arc');
  const gameArc = finish.querySelector('#game-arc');
  const sparkLine = review.querySelector('#spark-line');
  const sparkFill = review.querySelector('#spark-fill');
  const scanProgress = review.querySelector('#scan-progress');
  const reviewMomentsBtn = review.querySelector('#review-moments');
  const momentPips = review.querySelector('#moment-pips');
  const prevMomentBtn = advice.querySelector('#prev-moment');
  const saveDrillBtn = advice.querySelector('#save-drill');
  const nextMomentBtn = advice.querySelector('#next-moment');
  const nextDrillBtn = advice.querySelector('#next-drill');
  const practiceDrillBtn = advice.querySelector('#practice-drill');
  const previewLineBtn = advice.querySelector('#preview-line');
  const showThreatBtn = advice.querySelector('#show-threat');
  const showMoveBtn = advice.querySelector('#show-move');
  const playHintBtn = advice.querySelector('#play-hint');
  const showIdea = advice.querySelector('#show-idea');
  const takeBackBtn = advice.querySelector('#take-back');
  const playAnywayBtn = advice.querySelector('#play-anyway');
  const adviceReturn = advice.querySelector('[data-action="return"]');
  const adviceDismiss = advice.querySelector('[data-action="dismiss"]:not(#take-back)');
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
  let reviewFrame;
  let hintFrame;
  let replyGeneration = 0;
  const history = createHistory(engine);
  const study = createStudy(engine);
  const drills = createDrills(engine);
  const initial = engine.fen();
  let fileRequest = 0;
  let tip = null;
  let threatActive = false;
  let adviceContent;
  let adviceBeforeThreat = null;
  let insight = null;
  let originalFlip = false;
  let reviewRecord = null;
  let reviewMovesSnapshot = null;
  let reviewFocusSide = null;
  let reviewData = null;
  let harvestPending = false;
  let harvestedNotice = '';
  let drillSession = null;
  let renderedMomentsKey = '';
  let retryMoment = null;
  let retryRefutationLine = null;
  let storyIndex = null;
  const storySolved = new Set();
  let solvedBaseFen = null;
  let solvedLine = null;
  let previewTimer = null;
  let previewState = null;
  let savedAdviceDetail = '';
  let pendingPromotion = null;
  let pendingBlunder = null;
  let guardPromptVisible = false;
  engine.setAdaptive(adaptiveRating);

  function cancelHint() {
    cancelAnimationFrame(hintFrame);
    hintFrame = null;
    engine.hintCancel();
  }

  function cancelReview() {
    cancelAnimationFrame(reviewFrame);
    reviewFrame = null;
  }

  function stopPreview(restore = true) {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    if (!previewState) return;
    previewState = null;
    previewLineBtn.textContent = 'Preview';
    previewLineBtn.classList.toggle('primary', threatActive);
    previewLineBtn.setAttribute('aria-label', threatActive ? 'Preview threat line' : 'Preview tactical line');
    if (savedAdviceDetail) {
      advice.querySelector('span').textContent = savedAdviceDetail;
      savedAdviceDetail = '';
    }
    if (restore && state) {
      board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    }
  }

  function previewMovesForCurrent() {
    if (threatActive) return tip?.line ?? [];
    if (pendingBlunder) {
      if (Array.isArray(pendingBlunder.line) && pendingBlunder.line.length >= 2) {
        return pendingBlunder.line;
      }
      if (tip?.refutation) {
        return [
          { from: pendingBlunder.from, to: pendingBlunder.to, promotion: pendingBlunder.promotion || null },
          tip.refutation,
        ];
      }
    }
    if (retryRefutationLine && retryRefutationLine.length >= 2) {
      return retryRefutationLine;
    }
    if (tip && !tip.nudgeOnly && Array.isArray(tip.line) && tip.line.length >= 2) {
      return tip.line;
    }
    if (solvedLine && solvedLine.length >= 2) {
      return solvedLine;
    }
    return [];
  }

  function togglePreviewLine() {
    if (previewState) {
      stopPreview(true);
      return;
    }
    const moves = previewMovesForCurrent();
    const minLen = threatActive ? 1 : 2;
    if (moves.length < minLen || !state) return;
    const solved = moves === solvedLine;
    const baseFen = threatActive ? threatPreviewFen(engine.fen()) : (solved ? solvedBaseFen : engine.fen());
    const frames = engine.previewLine(moves, baseFen);
    if (!frames.length) return;
    savedAdviceDetail = advice.querySelector('span').textContent;
    previewState = { step: 0 };
    previewLineBtn.textContent = 'Stop';
    previewLineBtn.classList.remove('primary');
    previewLineBtn.setAttribute('aria-label', 'Stop preview');
    function advance() {
      if (!previewState) return;
      if (previewState.step === frames.length) return stopPreview(true);
      const frame = frames[previewState.step++];
      const step = previewState.step;
      const reply = !threatActive && step === 1 && (pendingBlunder || retryRefutationLine);
      board.render({ ...frame, moves: state.moves.concat(frame.moves) }, {
        ...preferences,
        flipped,
        animate: preferences.animate && !reduced.matches,
        moved: !solved || step > 1,
        preview: true,
        sounds: false,
        tip: reply ? { previewReply: frames[1].last } : null,
      });
      const notation = threatActive ? frame.moves.map(move => move.slice(move.indexOf(' ') + 1)) : frame.moves;
      advice.querySelector('span').textContent = `Preview · ${notation.join('  ')}`;
      previewTimer = setTimeout(advance, step === frames.length ? 950 : 650);
    }
    advance();
  }

  function updateDrillsBadge() {
    const { total, due } = drills.counts();
    drillsBadge.textContent = String(due);
    drillsBadge.hidden = due === 0;
    drillsBtn.title = due > 0 ? `Mistake notebook (${due} due) (D)` : 'Mistake notebook (D)';
    drillsBtn.setAttribute('aria-label', due > 0 ? `Mistake notebook, ${due} due` : `Mistake notebook, ${total} saved`);
  }

  function resetReview() {
    cancelReview();
    stopPreview(false);
    reviewRecord = null;
    reviewMovesSnapshot = null;
    reviewFocusSide = null;
    reviewData = null;
    harvestPending = false;
    harvestedNotice = '';
    storyIndex = null;
    storySolved.clear();
    solvedBaseFen = null;
    solvedLine = null;
    renderedMomentsKey = '';
    momentPips.replaceChildren();
    sparkLine.setAttribute('points', '');
    sparkFill.setAttribute('points', '');
    scanProgress.hidden = true;
    reviewMomentsBtn.hidden = true;
  }

  function scheduleReview() {
    cancelReview();
    if (!reviewRecord || reviewData?.finished || state?.bot ||
        document.querySelector('dialog[open]') || document.hidden) return;
    function step() {
      reviewFrame = null;
      if (!reviewRecord || reviewData?.finished || state?.bot ||
          document.querySelector('dialog[open]') || document.hidden) return;
      const status = engine.reviewStep(1, 8000);
      reviewData = engine.reviewData();
      if (reviewData?.finished && harvestPending) {
        harvestPending = false;
        if (reviewFocusSide) {
          const added = drills.harvest(reviewRecord, reviewMovesSnapshot, reviewData.moments, reviewFocusSide);
          if (added > 0) {
            harvestedNotice = added === 1 ? '1 mistake saved to notebook' : `${added} mistakes saved to notebook`;
            updateDrillsBadge();
          }
        }
      }
      if (study.active) renderTimeline(study.moves ?? state.moves);
      if (!finish.hidden) renderResult();
      if (status === 1) reviewFrame = requestAnimationFrame(step);
    }
    reviewFrame = requestAnimationFrame(step);
  }

  function ensureReviewStarted() {
    const rec = engine.record();
    if (!rec || reviewRecord === rec) return;
    if (engine.reviewStart()) {
      reviewRecord = rec;
      reviewMovesSnapshot = state?.moves ? state.moves.slice() : [];
      reviewFocusSide = state && state.level !== 'Local' ? state.human : null;
      reviewData = engine.reviewData();
      renderedMomentsKey = '';
      scheduleReview();
    }
  }

  function storyMoments() {
    return reviewData?.finished ? (reviewData.moments ?? []) : [];
  }

  function showAdviceBox(content) {
    adviceContent = content;
    const {
      title, detail, reveal, blunder, threat, nudge, playHint, canPreview, canSaveDrill,
      canPracticeDrill, hasPrev, hasNext, hasNextDrill, nextPrimary, donePrimary,
    } = content;
    stopPreview(false);
    advice.classList.toggle('blunder', !!blunder);
    advice.classList.toggle('threat', !!threat && canPreview);
    advice.querySelector('strong').textContent = title;
    advice.querySelector('span').textContent = detail;
    showIdea.hidden = !reveal;
    showThreatBtn.hidden = !nudge;
    showMoveBtn.hidden = !nudge;
    playHintBtn.hidden = !playHint;
    saveDrillBtn.hidden = !canSaveDrill;
    previewLineBtn.hidden = !canPreview;
    previewLineBtn.textContent = 'Preview';
    previewLineBtn.setAttribute('aria-label', threat ? 'Preview threat line' : 'Preview tactical line');
    previewLineBtn.classList.toggle('primary', !!threat);
    practiceDrillBtn.hidden = !canPracticeDrill;
    prevMomentBtn.hidden = !hasPrev;
    nextMomentBtn.hidden = !hasNext;
    nextMomentBtn.classList.toggle('primary', !!nextPrimary);
    nextDrillBtn.hidden = !hasNextDrill;
    takeBackBtn.hidden = !blunder;
    playAnywayBtn.hidden = !blunder;
    adviceReturn.classList.toggle('primary', !!donePrimary);
    adviceReturn.textContent = donePrimary ? 'Done' : 'Return';
    adviceReturn.hidden = !!threat;
    adviceDismiss.hidden = !!blunder;
    adviceDismiss.setAttribute('aria-label', threat ? 'Dismiss threat' : 'Dismiss tip');
    advice.hidden = false;
    advice.scrollIntoView({ block: 'nearest' });
  }

  function loadActiveDrill() {
    if (!drillSession || drillSession.index >= drillSession.queue.length) return false;
    const drill = drillSession.queue[drillSession.index];
    stopPreview(false);
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (!study.active) originalFlip = flipped;
    if (!study.enterDrill(drill.fen)) return false;
    drillSession.hadMiss = false;
    drillSession.completed = false;
    drillSession.lastInterval = '';
    retryMoment = drill;
    retryRefutationLine = null;
    storyIndex = null;
    solvedBaseFen = null;
    solvedLine = null;
    pendingPromotion = null;
    tip = null;
    flipped = drill.side === 'black';
    board.cancel();
    render({ replaced: true });
    const statusText = drill.box === 0 ? 'Due now' : `Box ${drill.box}`;
    showAdviceBox({
      title: `Drill ${drillSession.index + 1}/${drillSession.queue.length} · ${statusText}`,
      detail: drills.promptDetail(drill),
      reveal: true,
    });
    board.focus();
    return true;
  }

  function startDrills(startId = null) {
    const queue = [];
    if (startId) {
      const all = drills.entries();
      const first = all.find(d => d.id === startId);
      if (first) queue.push(first);
      for (const item of drills.practiceQueue(undefined, false)) {
        if (item.id !== startId) queue.push(item);
      }
    } else {
      queue.push(...drills.practiceQueue(undefined, true));
    }
    if (!queue.length) return;
    if (drillsDialog.open) drillsDialog.close();
    if (library.open) library.close();
    drillSession = { queue, index: 0, hadMiss: false, completed: false, cleanCount: 0, lastInterval: '' };
    if (!loadActiveDrill()) {
      drillSession = null;
      announcement.textContent = 'Could not open this drill.';
    }
  }

  function showDrills() {
    pauseForDialog();
    const listEl = document.querySelector('#drill-list');
    const summaryEl = document.querySelector('#drills-summary');
    const motifsEl = document.querySelector('#drills-motifs');
    const practiceBtn = document.querySelector('#practice-drills');
    const noteEl = document.querySelector('#drills-note');
    const items = drills.entries();
    const { total, due, mastered } = drills.counts();
    summaryEl.textContent = total
      ? `${due} due · ${total} saved${mastered ? ` · ${mastered} mastered` : ''}`
      : 'On this device · Spaced practice from your games';
    const motifs = drills.topMotifs(3);
    motifsEl.replaceChildren(...motifs.map(({ name, count }) => {
      const chip = document.createElement('span');
      chip.className = 'motif-chip';
      chip.textContent = `${name} · ${count}`;
      return chip;
    }));
    motifsEl.hidden = !motifs.length;
    practiceBtn.hidden = !total;
    practiceBtn.textContent = due > 0 ? `Practice ${due} due` : `Practice all (${total})`;
    noteEl.textContent = drills.message || (total ? '' : 'Missed tactics and blunders from games against Rook collect here for spaced practice.');
    listEl.replaceChildren(...items.map(drill => {
      const row = document.createElement('div');
      row.className = 'drill-row';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tool record';
      const title = document.createElement('strong');
      title.textContent = drill.motif;
      const summary = document.createElement('span');
      summary.textContent = drill.playedSan ? `Played ${drill.playedSan}` : `${drill.side === 'white' ? 'White' : 'Black'} to move`;
      const status = document.createElement('span');
      status.className = 'drill-status';
      const label = drills.statusLabel(drill);
      status.textContent = label;
      status.dataset.state = label === 'Due now' ? 'due' : label === 'Mastered' ? 'mastered' : 'scheduled';
      btn.append(miniature(drill.board), title, summary, status);
      btn.addEventListener('click', () => startDrills(drill.id));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'tool drill-remove';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${drill.motif} drill`);
      del.addEventListener('click', () => {
        drills.remove(drill.id);
        updateDrillsBadge();
        showDrills();
      });
      row.append(btn, del);
      return row;
    }));
    if (!drillsDialog.open) drillsDialog.showModal();
    listEl.scrollTop = 0;
  }

  function exploreMoment(moment, idx = null) {
    stopPreview(false);
    if (!seek(moment.ply, study.variation)) return;
    storyIndex = idx;
    solvedBaseFen = null;
    solvedLine = null;
    const moments = storyMoments();
    const hasStory = idx !== null && moments.length > 1;
    if (moment.kind === 'ResourcefulSave') {
      return revealMoment(moment, idx);
    }
    retryMoment = moment;
    retryRefutationLine = null;
    tip = null;
    board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    const moveLabel = (study.moves ?? state.moves)[moment.ply] ?? '';
    const moveNum = moveLabel ? moveLabel.split('.')[0] : String(Math.floor(moment.ply / 2) + 1);
    showAdviceBox({
      title: hasStory ? `Moment ${idx + 1}/${moments.length} · Move ${moveNum}` : `Explore move ${moveNum}`,
      detail: moment.nudge || 'Try another move on the board.',
      reveal: true,
      hasPrev: hasStory && idx > 0,
      hasNext: hasStory && idx + 1 < moments.length,
    });
    board.focus();
  }

  function revealMoment(moment, idx = storyIndex) {
    stopPreview(false);
    if (state.moves.length !== moment.ply || study.variation) {
      if (!seek(moment.ply, study.variation)) return;
    }
    storyIndex = idx;
    retryMoment = null;
    retryRefutationLine = null;
    solvedBaseFen = null;
    solvedLine = null;
    tip = { ...moment, nudgeOnly: false };
    const moments = storyMoments();
    const hasStory = idx !== null && moments.length > 1;
    const hasNext = hasStory && idx + 1 < moments.length;
    board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    showAdviceBox({
      title: hasStory
        ? `${idx + 1}/${moments.length} · ${moment.title}`
        : moment.kind === 'ResourcefulSave' ? moment.title : `Turning point · ${moment.title}`,
      detail: moment.detail,
      canPreview: Array.isArray(moment.line) && moment.line.length >= 2,
      canSaveDrill: (moment.kind === 'TurningPoint' || moment.kind === 'MissedChance') && !drills.has(engine.fen()),
      hasPrev: hasStory && idx > 0,
      hasNext,
      nextPrimary: hasNext,
      donePrimary: hasStory && !hasNext,
    });
    board.focus();
  }

  function handleRetryOutcome(outcome, priorFen = null, activeMoment = null, attempt = null) {
    if (drillSession) {
      const hasNextDrill = drillSession.index + 1 < drillSession.queue.length;
      if (outcome.accepted) {
        const clean = !drillSession.hadMiss;
        const res = drills.record(activeMoment.id, clean);
        updateDrillsBadge();
        drillSession.completed = true;
        if (clean) drillSession.cleanCount++;
        drillSession.lastInterval = res?.mastered
          ? 'Mastered'
          : clean && res ? `Next in ${res.interval}` : 'Due again soon';
        solvedBaseFen = priorFen;
        solvedLine = activeMoment?.line ?? null;
        retryMoment = null;
        retryRefutationLine = null;
        tip = null;
        showAdviceBox({
          title: !hasNextDrill
            ? `Session complete · ${drillSession.cleanCount}/${drillSession.queue.length} clean`
            : `Solved · ${drillSession.lastInterval}`,
          detail: outcome.detail,
          canPreview: Array.isArray(solvedLine) && solvedLine.length >= 2,
          canPracticeDrill: !state.over,
          hasNextDrill,
          donePrimary: !hasNextDrill,
        });
      } else {
        if (!drillSession.hadMiss) {
          drillSession.hadMiss = true;
          drills.record(activeMoment.id, false);
          updateDrillsBadge();
        }
        retryRefutationLine = attempt && outcome.refutation ? [attempt, outcome.refutation] : null;
        tip = null;
        board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
        showAdviceBox({
          title: outcome.title,
          detail: outcome.detail,
          reveal: true,
          canPreview: Boolean(retryRefutationLine),
        });
      }
      return;
    }
    const moments = storyMoments();
    const hasStory = storyIndex !== null && moments.length > 1;
    const hasNext = hasStory && storyIndex + 1 < moments.length;
    if (outcome.accepted) {
      if (storyIndex !== null) storySolved.add(storyIndex);
      solvedBaseFen = priorFen;
      solvedLine = activeMoment?.line ?? null;
      retryMoment = null;
      retryRefutationLine = null;
      tip = null;
      if (study.active) renderTimeline(study.moves ?? state.moves);
      const allDone = hasStory && storySolved.size >= moments.length;
      showAdviceBox({
        title: allDone
          ? `All ${moments.length} moments explored`
          : hasStory ? `${outcome.title} · ${storyIndex + 1}/${moments.length}` : outcome.title,
        detail: outcome.detail,
        canPreview: Array.isArray(solvedLine) && solvedLine.length >= 2,
        hasPrev: hasStory && storyIndex > 0,
        hasNext,
        nextPrimary: hasNext,
        donePrimary: hasStory && !hasNext,
      });
    } else {
      retryRefutationLine = attempt && outcome.refutation ? [attempt, outcome.refutation] : null;
      tip = null;
      board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
      showAdviceBox({
        title: outcome.title,
        detail: outcome.detail,
        reveal: true,
        canPreview: Boolean(retryRefutationLine),
        hasPrev: hasStory && storyIndex > 0,
        hasNext,
      });
    }
  }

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
    review.hidden = !study.active || Boolean(drillSession);
    if (review.hidden) return;
    const ply = state.moves.length;
    const end = moves.length;
    const openingText = state.opening ? `${state.opening.eco} · ${state.opening.name}` : '';
    const arcText = !study.variation && !study.practice && reviewData?.finished && reviewData.arc ? reviewData.arc : '';
    reviewOpening.textContent = openingText;
    reviewOpening.hidden = !openingText;
    reviewArc.textContent = arcText;
    reviewArc.hidden = !arcText;
    openingBanner.hidden = !openingText && !arcText;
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

    const winPct = !study.variation && !study.practice ? reviewData?.winPct : null;
    if (end > 0 && winPct?.length >= 2) {
      const pts = winPct.map((wp, i) => {
        const x = Math.min(100, (i / end) * 100);
        const y = 21 - (Math.max(0, Math.min(100, wp)) / 100) * 20;
        return [x, y];
      });
      const line = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
      const lastX = pts[pts.length - 1][0];
      sparkLine.setAttribute('points', line);
      sparkFill.setAttribute('points', `0,22 ${line} ${lastX.toFixed(2)},22`);
    } else {
      sparkLine.setAttribute('points', '');
      sparkFill.setAttribute('points', '');
    }

    const scanning = !study.variation && !study.practice && reviewData && !reviewData.finished && reviewData.total > 0;
    scanProgress.hidden = !scanning;
    if (scanning) {
      scanProgress.style.setProperty('--scanned', `${Math.min(100, (100 * reviewData.done) / reviewData.total)}%`);
    }

    const moments = !study.variation && !study.practice && end > 0 ? (reviewData?.moments ?? []) : [];
    reviewMomentsBtn.hidden = !reviewData?.finished || !moments.length || study.variation || study.practice;
    if (!reviewMomentsBtn.hidden) {
      reviewMomentsBtn.textContent = moments.length === 1 ? '1 moment' : `${moments.length} moments`;
    }
    const momentsKey = moments.map(m => `${m.ply}:${m.kind}`).join('|');
    if (momentsKey !== renderedMomentsKey) {
      renderedMomentsKey = momentsKey;
      momentPips.replaceChildren(...moments.map((moment, idx) => {
        const pip = document.createElement('button');
        pip.type = 'button';
        pip.className = 'moment-pip';
        pip.dataset.kind = moment.kind;
        pip.dataset.ply = String(moment.ply);
        pip.dataset.index = String(idx);
        pip.style.left = `${(moment.ply / end) * 100}%`;
        const label = moves[moment.ply] ? `${moves[moment.ply]} · ${moment.title}` : moment.title;
        pip.setAttribute('aria-label', `Key moment ${idx + 1} of ${moments.length}: ${label}`);
        pip.title = label;
        pip.addEventListener('click', () => {
          if (moment.kind === 'ResourcefulSave') revealMoment(moment, idx);
          else exploreMoment(moment, idx);
        });
        return pip;
      }));
    }
    for (const pip of momentPips.children) {
      pip.setAttribute('aria-current', String(Number(pip.dataset.ply) === ply));
      pip.dataset.solved = String(storySolved.has(Number(pip.dataset.index)));
    }

    scoreMoves(ribbon, moves, ply, action);
    ribbon.querySelector('.fork')?.classList.remove('fork');
    if (study.variation) ribbon.children[study.fork]?.classList.add('fork');
    const current = ribbon.querySelector('[aria-current]');
    ribbon.scrollLeft = current ? current.offsetLeft + (current.offsetWidth - ribbon.clientWidth) / 2 : 0;
  }

  function renderResult() {
    const count = Math.ceil(state.moves.length / 2);
    const length = `${count} ${count === 1 ? 'move' : 'moves'}`;
    const openingTag = state.opening ? `${state.opening.eco} · ${state.opening.name}` : '';
    const detail = finish.querySelector('#insight');
    detail.textContent = [count && length, harvestedNotice || openingTag].filter(Boolean).join('  ·  ');
    detail.hidden = !detail.textContent;
    const arcText = reviewData?.finished && reviewData.arc ? reviewData.arc : '';
    gameArc.textContent = arcText;
    gameArc.hidden = !arcText;
    const explore = finish.querySelector('[data-action="turning"]');
    const moments = storyMoments();
    if (moments.length >= 2) {
      explore.hidden = false;
      explore.textContent = `Explore ${moments.length} moments`;
      explore.setAttribute('aria-label', `Explore ${moments.length} key moments from this game`);
    } else if (insight) {
      explore.hidden = false;
      const number = state.moves[insight.ply].split('.')[0];
      explore.textContent = `Explore ${number}`;
      explore.setAttribute('aria-label', `Explore move ${number}: ${insight.title}`);
    } else if (moments.length === 1) {
      explore.hidden = false;
      const m = moments[0];
      const number = (state.moves[m.ply] ?? '').split('.')[0] || String(Math.floor(m.ply / 2) + 1);
      explore.textContent = `Explore ${number}`;
      explore.setAttribute('aria-label', `Explore move ${number}: ${m.title}`);
    } else {
      explore.hidden = true;
    }
  }

  function render({ dragged = false, replaced = false, fresh = false } = {}) {
    const previous = state;
    state = engine.state();
    const changedSeat = state.human !== previous?.human;
    if (fresh) {
      history.reset();
      study.reset();
      resetReview();
      retryMoment = null;
      pendingPromotion = null;
      pendingBlunder = null;
      guardPromptVisible = false;
      engine.setAdaptive(adaptiveRating);
    }
    if (!previous || (!replaced && changedSeat) || fresh) flipped = state.human === 'black';
    const moved = !replaced && !!previous && state.moves.length > previous.moves.length;
    const animate = moved && !dragged && preferences.animate && !reduced.matches;
    const changed = !previous || replaced || fresh || changedSeat || state.moves.length !== previous.moves.length ||
      state.over !== previous.over || state.level !== previous.level || state.style !== previous.style || state.offered !== previous.offered;
    if (changed || (threatActive && state.panel !== 'Closed')) {
      cancelHint();
      stopPreview(false);
      advice.hidden = true;
      advice.classList.remove('blunder', 'threat');
      retryRefutationLine = null;
      showIdea.hidden = true;
      showThreatBtn.hidden = true;
      showMoveBtn.hidden = true;
      playHintBtn.hidden = true;
      saveDrillBtn.hidden = true;
      previewLineBtn.hidden = true;
      practiceDrillBtn.hidden = true;
      prevMomentBtn.hidden = true;
      nextMomentBtn.hidden = true;
      nextDrillBtn.hidden = true;
      takeBackBtn.hidden = true;
      playAnywayBtn.hidden = true;
      adviceDismiss.hidden = false;
      pendingBlunder = null;
      adviceBeforeThreat = null;
      threatActive = false;
      tip = null;
    }
    if (changed) {
      if (study.active && !replaced) study.advance();
      if (!study.active && moved) resetReview();
      if (!study.active && !replaced && (state.moves.length || state.over || history.current)) history.save(state);
      if (!study.active) insight = state.over ? engine.advice(true) : null;
      if (!study.active && !state.over) guardPromptVisible = false;
      if (!study.active && !replaced && previous && !previous.over && state.over) {
        harvestPending = state.level !== 'Local' && state.moves.length >= 4;
        harvestedNotice = '';
        const isDraw = state.status.startsWith('Draw');
        const humanWon = !isDraw && state.status.toLowerCase().startsWith(state.human);
        if (state.level === 'Adaptive') {
          const delta = isDraw ? 15 : humanWon ? 85 : -75;
          saveAdaptive(adaptiveRating + delta);
          engine.setAdaptive(adaptiveRating);
        }
        if (state.level !== 'Local' && !isDraw && !humanWon &&
            !preferences.blunderGuard && !blunderPrompted && engine.hasGuardableBlunder()) {
          guardPromptVisible = true;
        }
      }
    }
    if (!study.active && state.over && state.moves.length) ensureReviewStarted();
    const moves = study.moves ?? state.moves;
    if (state.panel === 'More') {
      // The portable v1 format replays from the standard opening only.
      const canSave = !!engine.save() && !engine.pgn().includes('[SetUp "1"]');
      strip.renderGameSave({ canSave, message: history.message });
    }
    board.render(state, { ...preferences, flipped, animate, moved, tip, study: study.active });
    strip.render(state, {
      ...preferences, flipped, moves, study: study.active, practice: study.practice, replaced,
      drillsDue: drills.counts().due,
    });
    picker?.select(preferences.set);
    if (openings && changed) renderSidebar(moves);
    restart.hidden = state.over || study.active;
    finish.hidden = !state.over || study.active;
    if (!finish.hidden) renderResult();
    guardPrompt.hidden = !guardPromptVisible || !state.over || study.active;
    renderTimeline(moves);
    if (replaced || !previous || state.status !== previous.status || previous.moves.length !== state.moves.length ||
        state.offered !== previous.offered) {
      const status = state.offered ? `Draw offered. ${state.status}` : state.status;
      const moveText = state.spoken || state.moves.at(-1);
      announcement.textContent = replaced && study.active ? `${moveText || 'Starting position'}. ${status}`
        : replaced ? `Game restored. ${status}`
        : moved ? `${moveText}. ${status}` : status;
    }
    schedule(animate ? 110 : 0);
    scheduleReview();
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
      if (now >= after && engine.step()) {
        render();
        const pm = board.takePremove();
        if (pm && !state.over && !state.bot && state.panel === 'Closed' && !study.active) {
          if (state.legal.some(([a, b]) => a === pm.from && b === pm.to)) {
            play(pm.from, pm.to, { dragged: false });
          }
        }
      } else frame = requestAnimationFrame(think);
    }
    frame = requestAnimationFrame(think);
  }

  function play(from, to, gesture) {
    dismissThreat();
    stopPreview(false);
    const retrying = retryMoment && study.active && !study.practice &&
      (drillSession ? !drillSession.completed : state.moves.length === retryMoment.ply);
    const promotes = state.cells[from]?.toUpperCase() === 'P' &&
      (Math.floor(to / 8) === 0 || Math.floor(to / 8) === 7) &&
      state.legal.some(([a, b]) => a === from && b === to);
    if (retrying && !promotes) {
      const activeMoment = retryMoment;
      const priorFen = engine.fen();
      const attempt = { from, to, promotion: null };
      const outcome = engine.checkRetry(attempt, activeMoment);
      // Keep the same side to move so the player can immediately try again.
      if (outcome && !outcome.accepted) return handleRetryOutcome(outcome, null, activeMoment, attempt);
      if (!engine.move(from, to)) return;
      render(gesture);
      if (outcome) handleRetryOutcome(outcome, priorFen, activeMoment, attempt);
      return;
    }
    if (!retrying && !promotes && preferences.blunderGuard && !study.active && !state.over && !state.bot) {
      const warn = engine.checkBlunder(from, to);
      if (warn) {
        pendingBlunder = {
          from: warn.from,
          to: warn.to,
          promotion: warn.promotion || '',
          line: Array.isArray(warn.line) ? warn.line : null,
          gesture,
        };
        tip = { from: warn.from, to: warn.to, refutation: warn.refutation, focal: [], blunder: true };
        board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
        showAdviceBox({
          title: warn.title,
          detail: warn.detail,
          blunder: true,
          canPreview: Boolean(warn.refutation) || (Array.isArray(warn.line) && warn.line.length >= 2),
        });
        return;
      }
    }
    pendingBlunder = null;
    if (!engine.move(from, to)) return;
    if (promotes && engine.state().panel === 'Promotion') {
      pendingPromotion = { from, to, gesture };
    }
    render(gesture);
  }

  function replaceGame(imported) {
    board.cancel();
    study.reset();
    resetReview();
    drillSession = null;
    retryMoment = null;
    pendingPromotion = null;
    guardPromptVisible = false;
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
    pauseForDialog();
    fileRequest++;
    gameFile.value = gameText.value = '';
    gameFile.disabled = gameText.disabled = loadGame.disabled = false;
    gameFileError.textContent = '';
    gameDialog.showModal();
    gameText.focus();
  }

  function showHistory() {
    pauseForDialog();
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
    const libDrills = document.querySelector('#library-drills');
    const { total, due } = drills.counts();
    libDrills.hidden = total === 0;
    libDrills.textContent = due > 0 ? `Mistake notebook (${due} due)` : 'Mistake notebook';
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
    pauseForDialog();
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
    stopPreview(false);
    const entering = !study.active;
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (entering && state.moves.length > 0) ensureReviewStarted();
    if (!study.active) originalFlip = flipped;
    if (!study.seek(ply, main)) {
      render();
      announcement.textContent = 'This position is unavailable.';
      return;
    }
    if (retryMoment && (ply !== retryMoment.ply || main)) {
      retryMoment = null;
      storyIndex = null;
    }
    solvedBaseFen = null;
    solvedLine = null;
    pendingPromotion = null;
    board.cancel();
    render({ replaced: true });
    if (retryMoment && state.moves.length === retryMoment.ply) {
      const moments = storyMoments();
      const hasStory = storyIndex !== null && moments.length > 1;
      const moveLabel = (study.moves ?? state.moves)[retryMoment.ply] ?? '';
      const moveNum = moveLabel ? moveLabel.split('.')[0] : String(Math.floor(retryMoment.ply / 2) + 1);
      showAdviceBox({
        title: hasStory ? `Moment ${storyIndex + 1}/${moments.length} · Move ${moveNum}` : `Explore move ${moveNum}`,
        detail: retryMoment.nudge || 'Try another move on the board.',
        reveal: true,
        hasPrev: hasStory && storyIndex > 0,
        hasNext: hasStory && storyIndex + 1 < moments.length,
      });
    }
    const step = review.querySelector('.steps button:enabled');
    if (step && !review.contains(document.activeElement)) step.focus({ preventScroll: true });
    if (entering) document.querySelector('#game').scrollIntoView({ block: 'nearest' });
    return true;
  }

  function revealHint() {
    if (!tip || !tip.nudgeOnly) return;
    tip = { ...tip, nudgeOnly: false };
    board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    showAdviceBox({
      title: tip.title,
      detail: tip.detail,
      playHint: !state.bot && !state.over,
      canPreview: Array.isArray(tip.line) && tip.line.length >= 2,
    });
    board.focus();
  }

  function showThreat() {
    if (state.bot || state.over) return;
    if (threatActive) return action('dismiss');
    if (state.panel !== 'Closed') {
      engine.command('Cancel');
      render();
    }
    const pending = hintFrame != null;
    cancelHint();
    stopPreview(true);
    adviceBeforeThreat = !pending && !advice.hidden ? { tip, content: adviceContent } : null;
    const result = engine.threat();
    threatActive = true;
    tip = result && { ...result, threat: true };
    board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    showAdviceBox({
      title: result?.title ?? (state.check ? 'Already in check' : 'No immediate threat'),
      detail: result?.detail ?? (state.check ? 'The king is already in check.'
        : 'No forcing tactical threat if you improve your position.'),
      threat: true,
      canPreview: Boolean(result),
    });
    board.focus();
  }

  function dismissThreat() {
    if (!threatActive) return false;
    stopPreview(false);
    threatActive = false;
    advice.hidden = true;
    const saved = adviceBeforeThreat;
    adviceBeforeThreat = null;
    tip = saved?.tip ?? null;
    if (saved) showAdviceBox(saved.content);
    board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    return true;
  }

  function pauseForDialog() {
    dismissThreat();
    suspendReply();
    cancelReview();
  }

  function suggest(turning) {
    dismissThreat();
    cancelHint();
    stopPreview(false);
    if (!turning && (state.bot || state.over)) return;
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (turning) {
      const moments = storyMoments();
      if (moments.length) {
        let pick = moments.findIndex((m, i) => !storySolved.has(i) && (m.kind === 'TurningPoint' || m.kind === 'MissedChance'));
        if (pick < 0) pick = 0;
        return exploreMoment(moments[pick], pick);
      }
      let result = !study.active && state.over ? insight : null;
      result ??= engine.advice(true);
      if (result) return exploreMoment(result, null);
      retryMoment = null;
      retryRefutationLine = null;
      storyIndex = null;
      tip = null;
      render();
      showAdviceBox({
        title: 'No clear turning point',
        detail: 'Try another position.',
        reveal: false,
      });
      board.focus();
      return;
    }
    // Pressing Hint a second time while a Stage-1 nudge is showing reveals the arrow.
    if (tip && tip.nudgeOnly && !advice.hidden) return revealHint();
    retryMoment = null;
    retryRefutationLine = null;
    storyIndex = null;
    solvedBaseFen = null;
    solvedLine = null;

    function finishHint(result) {
      if (!result) {
        tip = null;
        render();
        showAdviceBox({
          title: 'No hint available',
          detail: 'Try another position.',
        });
        board.focus();
        return;
      }
      tip = { ...result, nudgeOnly: true };
      render();
      showAdviceBox({
        title: result.title,
        detail: result.nudge || 'Look closely at the highlighted piece.',
        nudge: true,
      });
      board.focus();
    }

    const status = engine.hintStart();
    if (status === 0) return finishHint(null);
    if (status === 2) return finishHint(engine.hintResult());
    tip = null;
    render();
    showAdviceBox({
      title: 'Finding a hint…',
      detail: 'Checking tactical lines.',
    });
    function stepHint() {
      hintFrame = null;
      if (state.bot || state.over || state.panel !== 'Closed') {
        engine.hintCancel();
        return;
      }
      const next = engine.hintFrame();
      if (next === 2) return finishHint(engine.hintResult());
      if (next === 1) hintFrame = requestAnimationFrame(stepHint);
      else finishHint(null);
    }
    hintFrame = requestAnimationFrame(stepHint);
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
        const savedPromo = pendingPromotion;
        const retryPromo = state.panel === 'Promotion' && savedPromo &&
          retryMoment && study.active && !study.practice &&
          (drillSession ? !drillSession.completed : state.moves.length === retryMoment.ply);
        const promoLetters = ['Q', 'R', 'B', 'N'];
        const promoLetter = promoLetters[arg] ?? 'Q';
        const priorFen = retryPromo ? engine.fen() : null;
        const activeMoment = retryMoment;
        const outcome = retryPromo
          ? engine.checkRetry(
              { from: savedPromo.from, to: savedPromo.to, promotion: promoLetter },
              retryMoment,
            )
          : null;
        pendingPromotion = null;
        if (state.panel === 'Promotion' && savedPromo && !retryPromo && preferences.blunderGuard && !study.active && !state.over) {
          engine.command('Cancel');
          const warn = engine.checkBlunder(savedPromo.from, savedPromo.to, promoLetter);
          if (warn) {
            pendingBlunder = {
              from: warn.from,
              to: warn.to,
              promotion: promoLetter,
              line: Array.isArray(warn.line) ? warn.line : null,
              gesture: savedPromo.gesture,
            };
            tip = { from: warn.from, to: warn.to, refutation: warn.refutation, focal: [], blunder: true };
            render();
            board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
            showAdviceBox({
              title: warn.title,
              detail: warn.detail,
              blunder: true,
              canPreview: Boolean(warn.refutation) || (Array.isArray(warn.line) && warn.line.length >= 2),
            });
            return;
          }
          engine.move(savedPromo.from, savedPromo.to, promoLetter);
          render(savedPromo.gesture);
          return;
        }
        const retryAttempt = savedPromo ? { from: savedPromo.from, to: savedPromo.to, promotion: promoLetter } : null;
        if (outcome && !outcome.accepted) engine.command('Cancel');
        else engine.choose(arg);
        const after = engine.state();
        if (after.panel === 'Closed' && (choice === 'New game' || choice === 'Random side…' ||
          (state.panel === 'ConfirmMode' && arg === 1) ||
          (state.panel === 'Options' && (after.human !== state.human || (after.level === 'Local') !== (state.level === 'Local'))))) {
          return render({ fresh: true });
        }
        render();
        if (outcome) handleRetryOutcome(outcome, priorFen, activeMoment, retryAttempt);
        return;
      }
      case 'play-anyway': {
        const saved = pendingBlunder;
        pendingBlunder = null;
        advice.hidden = true;
        takeBackBtn.hidden = true;
        playAnywayBtn.hidden = true;
        adviceDismiss.hidden = false;
        tip = null;
        if (saved && engine.move(saved.from, saved.to, saved.promotion)) {
          render(saved.gesture);
        } else {
          render();
        }
        board.focus();
        return;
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
      case 'drills': return showDrills();
      case 'save-drill': {
        const active = retryMoment || tip;
        if (active && reviewRecord) {
          if (drills.bookmark(reviewRecord, reviewMovesSnapshot ?? study.moves ?? state.moves, active)) {
            updateDrillsBadge();
            saveDrillBtn.hidden = true;
            announcement.textContent = 'Saved to mistake notebook.';
          }
        }
        return;
      }
      case 'next-drill': {
        if (!drillSession) return;
        drillSession.index++;
        if (drillSession.index >= drillSession.queue.length) return action('return');
        if (!loadActiveDrill()) return action('return');
        return;
      }
      case 'hint': return suggest(false);
      case 'threat': return showThreat();
      case 'reveal-hint': return revealHint();
      case 'play-hint': {
        stopPreview(false);
        const target = tip;
        if (!target || target.nudgeOnly || state.bot || state.over) return;
        tip = null;
        advice.hidden = true;
        if (engine.move(target.from, target.to, target.promotion || '')) render();
        else render();
        board.focus();
        return;
      }
      case 'preview-line': return togglePreviewLine();
      case 'prev-moment': {
        const moments = storyMoments();
        if (storyIndex === null || storyIndex <= 0 || !moments.length) return;
        return exploreMoment(moments[storyIndex - 1], storyIndex - 1);
      }
      case 'next-moment': {
        const moments = storyMoments();
        if (storyIndex === null || storyIndex + 1 >= moments.length) return;
        return exploreMoment(moments[storyIndex + 1], storyIndex + 1);
      }
      case 'turning': return suggest(true);
      case 'reveal':
        if (drillSession && retryMoment) {
          stopPreview(false);
          const active = retryMoment;
          if (!drillSession.hadMiss) {
            drillSession.hadMiss = true;
            drills.record(active.id, false);
            updateDrillsBadge();
          }
          drillSession.completed = true;
          retryMoment = null;
          retryRefutationLine = null;
          tip = { ...active, nudgeOnly: false };
          board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
          const hasNextDrill = drillSession.index + 1 < drillSession.queue.length;
          showAdviceBox({
            title: `${drillSession.index + 1}/${drillSession.queue.length} · ${active.motif}`,
            detail: active.detail || 'This move improves your position.',
            canPreview: Array.isArray(active.line) && active.line.length >= 2,
            canPracticeDrill: !state.over,
            hasNextDrill,
            donePrimary: !hasNextDrill,
          });
          board.focus();
          return;
        }
        if (retryMoment) return revealMoment(retryMoment, storyIndex);
        return;
      case 'dismiss':
        if (dismissThreat()) { board.focus(); return; }
        if (drillSession) return action('return');
        cancelHint();
        stopPreview(false);
        advice.hidden = true;
        advice.classList.remove('blunder', 'threat');
        showIdea.hidden = true;
        showThreatBtn.hidden = true;
        showMoveBtn.hidden = true;
        playHintBtn.hidden = true;
        saveDrillBtn.hidden = true;
        previewLineBtn.hidden = true;
        practiceDrillBtn.hidden = true;
        prevMomentBtn.hidden = true;
        nextMomentBtn.hidden = true;
        nextDrillBtn.hidden = true;
        takeBackBtn.hidden = true;
        playAnywayBtn.hidden = true;
        adviceDismiss.hidden = false;
        retryMoment = null;
        retryRefutationLine = null;
        storyIndex = null;
        solvedBaseFen = null;
        solvedLine = null;
        pendingBlunder = null;
        threatActive = false;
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
        stopPreview(false);
        if (state.panel !== 'Closed') engine.command('Cancel');
        if (!study.active && state.moves.length > 0) ensureReviewStarted();
        if (!study.active) originalFlip = flipped;
        if (!study.play()) return render();
        drillSession = null;
        retryMoment = null;
        storyIndex = null;
        solvedBaseFen = null;
        solvedLine = null;
        pendingPromotion = null;
        flipped = engine.state().human === 'black';
        board.cancel();
        render({ replaced: true });
        board.focus();
        return;
      case 'return':
        stopPreview(false);
        drillSession = null;
        if (!study.leave()) return;
        retryMoment = null;
        storyIndex = null;
        solvedBaseFen = null;
        solvedLine = null;
        pendingPromotion = null;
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
        stopPreview(false);
        flipped = !flipped;
        engine.command('Cancel');
        break;
      case 'save':
        Object.assign(preferences, arg);
        if (preferences.blunderGuard) {
          saveBlunderPrompted();
          guardPromptVisible = false;
        }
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

  restart.disabled = instructions.disabled = shortcutsBtn.disabled = games.disabled = drillsBtn.disabled = false;
  updateDrillsBadge();
  scrub.addEventListener('input', () => seek(scrub.valueAsNumber));
  const boardEl = document.querySelector('#board');
  let wheelAccum = 0;
  let wheelTime = 0;
  boardEl.addEventListener('wheel', event => {
    const canScrub = (study.active || (state.over && state.moves.length > 0)) &&
      state.panel === 'Closed' && !document.querySelector('dialog[open]');
    if (!canScrub || event.ctrlKey || event.metaKey) return;
    const raw = event.deltaMode === 1 ? event.deltaY * 24 : event.deltaMode === 2 ? event.deltaY * 120 : event.deltaY;
    if (!raw) return;
    event.preventDefault();
    const now = performance.now();
    if (now - wheelTime > 180 || (wheelAccum > 0 && raw < 0) || (wheelAccum < 0 && raw > 0)) wheelAccum = 0;
    wheelTime = now;
    wheelAccum += raw;
    const threshold = 40;
    if (Math.abs(wheelAccum) < threshold) return;
    const forward = wheelAccum > 0;
    wheelAccum = forward
      ? Math.min(threshold * 0.5, Math.max(0, wheelAccum - threshold))
      : Math.max(-threshold * 0.5, Math.min(0, wheelAccum + threshold));
    const end = (study.moves ?? state.moves).length;
    const nextPly = state.moves.length + (forward ? 1 : -1);
    if (forward) {
      if (study.active && nextPly <= end) seek(nextPly);
    } else if (nextPly >= 0) {
      seek(nextPly);
    }
  }, { passive: false });
  drillsDialog.addEventListener('click', event => {
    if (event.target !== drillsDialog) return;
    const bounds = drillsDialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) drillsDialog.close();
  });
  games.addEventListener('click', showHistory);
  drillsBtn.addEventListener('click', showDrills);
  document.querySelector('#practice-drills').addEventListener('click', () => startDrills(null));
  document.querySelector('#library-drills').addEventListener('click', () => {
    library.close();
    showDrills();
  });
  document.querySelector('#library-import').addEventListener('click', () => {
    library.close();
    showGameDialog();
  });
  for (const control of document.querySelectorAll('[data-action]')) {
    control.addEventListener('click', () => action(control.dataset.action));
  }
  function dismissGuardPrompt() {
    saveBlunderPrompted();
    guardPromptVisible = false;
    guardPrompt.hidden = true;
    board.focus();
  }
  enableGuardBtn.addEventListener('click', () => {
    preferences.blunderGuard = true;
    saveBlunderPrompted();
    guardPromptVisible = false;
    guardPrompt.hidden = true;
    try {
      localStorage.setItem('rook.display', JSON.stringify(preferences));
    } catch {
      // Retain the preference for this page when storage is disabled.
    }
    announcement.textContent = 'Blunder guard is on. Change it anytime in Settings.';
    board.focus();
  });
  dismissGuardBtn.addEventListener('click', dismissGuardPrompt);
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey ||
        event.metaKey || event.ctrlKey || event.target.closest('input, textarea, select, [role="radio"]')) return;
    if (event.key === '?' && !event.repeat) {
      if (shortcutsDialog.open) {
        event.preventDefault();
        shortcutsDialog.close();
        return;
      }
      if (!document.querySelector('dialog[open]')) {
        event.preventDefault();
        pauseForDialog();
        shortcutsDialog.showModal();
        return;
      }
    }
    if (state.panel !== 'Closed' || event.target.closest('dialog')) return;
    if (event.key === 'Escape' && threatActive) {
      event.preventDefault();
      action('dismiss');
      return;
    }
    if (event.key === 'Escape' && previewState) {
      stopPreview(true);
      return;
    }
    if (event.key === 'Escape' && board.hasMarks()) {
      event.preventDefault();
      board.clearMarks();
      return;
    }
    if (event.key === 'Escape' && board.hasPremove()) {
      event.preventDefault();
      board.clearPremove();
      return;
    }
    if (event.key === 'Escape' && !advice.hidden) {
      action('dismiss');
      return;
    }
    if (event.key === 'Escape' && !guardPrompt.hidden) {
      dismissGuardPrompt();
      return;
    }
    const lower = event.key.toLowerCase();
    if (lower === 'h' && !event.repeat && !state.bot && !state.over) {
      event.preventDefault();
      event.stopPropagation();
      action('hint');
      return;
    }
    if (lower === 't' && !event.repeat && !state.bot && !state.over) {
      event.preventDefault();
      event.stopPropagation();
      action('threat');
      return;
    }
    if (lower === 'f' && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      action('flip');
      return;
    }
    if (lower === 'g' && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      showHistory();
      return;
    }
    if (lower === 'd' && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      showDrills();
      return;
    }
    if (lower === 'r' && !event.repeat && (study.moves ?? state.moves).length) {
      event.preventDefault();
      event.stopPropagation();
      if (!study.active) seek(state.moves.length);
      return;
    }
    if (lower === 'a' && !event.repeat && (study.moves ?? state.moves).length) {
      event.preventDefault();
      event.stopPropagation();
      action('turning');
      return;
    }
    if (study.active && (event.key === 'Home' || event.key === 'End' || event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      if (event.target.closest('#history ol, #ribbon, #board')) return;
      event.preventDefault();
      event.stopPropagation();
      const end = (study.moves ?? state.moves).length;
      seek(event.key === 'Home' || event.key === 'ArrowUp' ? 0 : end);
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
  for (const button of [instructions, shortcutsBtn, download]) button.addEventListener('click', pauseForDialog);
  for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', () => {
    schedule(0);
    scheduleReview();
  });
  document.addEventListener('visibilitychange', () => {
    schedule(0);
    scheduleReview();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      schedule(0);
      scheduleReview();
    }
  });
  window.addEventListener('pagehide', event => {
    suspendReply();
    cancelReview();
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
connectDialog(shortcutsBtn, shortcutsDialog);
connectDialog(download, downloadDialog);
loadPreferences();
unpackEngine(wasm).then(createEngine).then(start).catch(error => {
  document.querySelector('#problem').hidden = false;
  console.error('Could not start Rook', error);
});
const platform = desktopPlatform(navigator);
linkDesktopRequirements(platform);
if (location.protocol !== 'file:' && downloads.length) prepareDownloads(platform);
