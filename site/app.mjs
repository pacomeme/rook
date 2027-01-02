import wasm from './rook.wasm.gz';
import { createEngine, threatPreviewFen, unpackEngine } from './engine.mjs';
import { createBoard } from './board.mjs';
import { createStrip, scoreMoves, setPicker } from './strip.mjs';
import {
  autoGradeDrill, createDrills, createHarvestQueue, createHistory, createStudy, createWoodpecker,
  drillRecommendedTransform, formatMoveEntry, isReviewMistake, moveNumber, postgameMoments,
  recordDrillAttempt, selectPostgameMoment, transformMove,
} from './study.mjs';
import { sets } from './pieces.mjs';
import { downloads } from './downloads.mjs';
import { desktopPlatform, storedAdaptiveRating } from './platform.mjs';

const $ = (s, root = document) => root.querySelector(s);
const on = (n, e, f, o) => n?.addEventListener(e, f, o);
const attr = (n, k, v) => n.setAttribute(k, v);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (tag === 'button') n.type = 'button';
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const storeSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const help = $('#instructions');
const shortcutsDialog = $('#shortcuts');
const shortcutsBtn = $('#shortcuts-btn');
const paletteDialog = $('#palette');
const paletteBtn = $('#palette-btn');
const paletteInput = $('#palette-input');
const paletteList = $('#palette-list');
const paletteEmpty = $('#palette-empty');
const studioToggle = $('#studio-toggle');
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const download = $('#download');
const downloadDialog = $('#downloads');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const preferences = {
  set: 'Graphite',
  hints: true,
  coordinates: true,
  animate: true,
  sounds: true,
  blunderGuard: false,
  highContrast: false,
  notation: 'San',
  pieceVisibility: 'Full',
};
const VALID_NOTATIONS = ['San', 'Fan', 'Plain'];
const VALID_VISIBILITIES = ['Full', 'HidePawns', 'Disks', 'Ghost', 'Blank'];
function applyContrast(enabled) {
  if (enabled) document.body.dataset.contrast = 'okabe-ito';
  else delete document.body.dataset.contrast;
}
let adaptiveRating = 500;
let blunderPrompted = false;
const announcement = $('#announce');
const playNav = $('#play-nav');
const restart = $('#new');
const instructions = $('#help');
const gameDialog = $('#open-game');
const gameFile = $('#game-file');
const gameText = $('#game-text');
const gameFileError = $('#game-file-error');
const loadGame = $('#load-game');
const games = $('#games');
const library = $('#library');
const drillsBtn = $('#drills-btn');
const drillsBadge = $('#drills-badge');
const drillsDialog = $('#drills');
const copyDialog = $('#copy-position');
const review = $('#review');
const finish = $('#finish');
const guardPrompt = $('#guard-prompt');
const enableGuardBtn = $('#enable-guard');
const dismissGuardBtn = $('#dismiss-guard');
const advice = $('#advice');

function linkDesktopRequirements(platform) {
  const link = $('#get-rook');
  if (!link || !platform) return;
  const row = $(`#desktop [data-platform="${platform}"]`);
  link.href = `#${row.id}`;
  link.querySelector('span').textContent = `${row.querySelector('dt').textContent} requirements`;
}

function releaseLink(name, { platform, format, arch, url, bytes, version }) {
  const link = el('a', 'tool release');
  link.href = url;
  // Cross-origin hosts control whether a file downloads or opens in a tab.
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const kind = { exe: 'Installer', zip: 'Portable', deb: 'Debian package', AppImage: 'Portable' };
  const label = platform === 'macos'
    ? `${arch === 'arm64' ? 'Apple silicon' : 'Intel'} · .${format}`
    : `${kind[format]} · ${arch} · .${format}`;
  const size = bytes < 1e6 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
  const details = el('span', '', `${version} · ${size}`);
  attr(link, 'aria-label', `Download Rook for ${name}, ${label}, ${details.textContent}`);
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
    const section = el('section');
    section.append(el('h3', '', name), ...releases.map(file => releaseLink(name, file)));
    downloadDialog.append(section);
  }
  const desktop = $('#desktop');
  if (desktop) {
    desktop.querySelector('#build-note').hidden = true;
    desktop.querySelector('dl').after(download);
  }
  download.hidden = false;
}

function closeOnBackdrop(dialog) {
  on(dialog, 'click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
}

function connectDialog(button, dialog) {
  on(button, 'click', () => dialog.showModal());
  closeOnBackdrop(dialog);
}

function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem('rook.display'));
    for (const key of Object.keys(preferences)) {
      if (key === 'set') {
        if (typeof saved?.set === 'string' && Object.hasOwn(sets, saved.set)) preferences.set = saved.set;
      } else if (key === 'notation') {
        if (VALID_NOTATIONS.includes(saved?.notation)) preferences.notation = saved.notation;
      } else if (key === 'pieceVisibility') {
        if (VALID_VISIBILITIES.includes(saved?.pieceVisibility)) preferences.pieceVisibility = saved.pieceVisibility;
      } else if (typeof saved?.[key] === 'boolean') preferences[key] = saved[key];
    }
    adaptiveRating = storedAdaptiveRating(localStorage.getItem('rook.adaptive'), adaptiveRating);
    blunderPrompted = preferences.blunderGuard || localStorage.getItem('rook.blunderPrompted') === '1';
    if (!$('.site') && localStorage.getItem('rook.posture') === 'focus') {
      document.body.dataset.posture = 'focus';
    }
  } catch {
    // Local files and private tabs can disallow storage. Play still works.
  }
}

function saveBlunderPrompted() {
  blunderPrompted = true;
  storeSet('rook.blunderPrompted', '1');
}

function saveAdaptive(next) {
  adaptiveRating = Math.max(0, Math.min(1000, Math.round(next)));
  storeSet('rook.adaptive', String(adaptiveRating));
}

function miniature(board, flipped = false) {
  const grid = el('span', 'miniature');
  grid.dataset.set = preferences.set;
  attr(grid, 'aria-hidden', 'true');
  if (flipped) board = [...board].reverse();
  for (const [index, piece] of [...board].entries()) {
    if (!piece || piece === '.') continue;
    const image = new Image();
    image.alt = '';
    image.src = sets[preferences.set][piece];
    image.style.gridArea = `${1 + Math.floor(index / 8)} / ${1 + index % 8}`;
    grid.append(image);
  }
  return grid;
}

function positionPreview(fen, side) {
  const [layout, turn] = fen.split(' ');
  return {
    cells: layout.replaceAll('/', '').replace(/[1-8]/g, count => '.'.repeat(Number(count))),
    side: side ?? (turn === 'b' ? 'black' : 'white'),
  };
}

function start(engine) {
  const board = createBoard($('#board'), play);
  const strip = createStrip($('#strip'), action, preview);
  const openings = $('#openings');
  const moveHistory = $('#history');
  const scrub = review.querySelector('#scrub');
  const ribbon = review.querySelector('#ribbon');
  const openingBanner = review.querySelector('#opening-banner');
  const reviewOpening = review.querySelector('#review-opening');
  const reviewArc = review.querySelector('#review-arc');
  const reviewCheckup = review.querySelector('#review-checkup');
  const studyDetours = review.querySelector('#study-detours');
  const gameArc = finish.querySelector('#game-arc');
  const finishDetail = finish.querySelector('#insight');
  const finishReview = finish.querySelector('[data-action="review"]');
  const finishRetry = finish.querySelector('[data-action="turning"]');
  const finishNew = finish.querySelector('[data-action="new"]');
  const finishRematch = finish.querySelector('[data-action="rematch"]');
  const resultHeading = el('h2', 'result-heading');
  resultHeading.id = 'result-title';
  resultHeading.tabIndex = -1;
  finish.prepend(resultHeading);
  attr(finish, 'role', 'region');
  attr(finish, 'aria-labelledby', resultHeading.id);
  const resultActions = el('div', 'result-actions');
  resultActions.append(finishRetry, finishReview, finishRematch, finishNew);
  finish.append(resultActions);
  finishReview.textContent = 'Review game';
  const reviewReturn = review.querySelector('[data-action="return"]');
  const reviewEvaluation = el('span', 'review-evaluation');
  reviewEvaluation.id = 'review-evaluation';
  const reviewSummary = el('div', 'review-summary');
  reviewSummary.append(review.querySelector('#line-name'), review.querySelector('#progress'), reviewEvaluation);
  review.prepend(reviewSummary);
  const sparkLine = review.querySelector('#spark-line');
  const sparkFill = review.querySelector('#spark-fill');
  const sparkBlack = review.querySelector('#spark-black');
  const scanProgress = review.querySelector('#scan-progress');
  const reviewMomentsBtn = review.querySelector('#review-moments');
  const momentPips = review.querySelector('#moment-pips');
  const prevMomentBtn = advice.querySelector('#prev-moment');
  const saveDrillBtn = advice.querySelector('#save-drill');
  const nextMomentBtn = advice.querySelector('#next-moment');
  const nextDrillBtn = advice.querySelector('#next-drill');
  const practiceDrillBtn = advice.querySelector('#practice-drill');
  const mirrorDrillBtn = advice.querySelector('#mirror-drill');
  const previewLineBtn = advice.querySelector('#preview-line');
  const showThreatBtn = advice.querySelector('#show-threat');
  const showMoveBtn = advice.querySelector('#show-move');
  const playHintBtn = advice.querySelector('#play-hint');
  const showIdea = advice.querySelector('#show-idea');
  const takeBackBtn = advice.querySelector('#take-back');
  const playAnywayBtn = advice.querySelector('#play-anyway');
  const adviceReturn = advice.querySelector('[data-action="return"]');
  const adviceDismiss = advice.querySelector('[data-action="dismiss"]:not(#take-back)');
  const folio = $('#folio');
  const folioWarmup = $('#folio-warmup');
  const folioTerrain = $('#folio-terrain');
  const folioExplore = $('#folio-explore');
  const terrainPlot = $('.terrain-plot');
  const ftWhite = $('#ft-w');
  const ftBlack = $('#ft-b');
  const ftLine = $('#ft-l');
  const ftPlay = $('#ft-play');
  const ftPips = $('#ft-pips');
  const folioScoresheet = $('#folio-moves ol');
  const blunderPill = $('#blunder-pill');
  const bpTitle = $('#bp-title');
  const bpPrev = $('#bp-prev');
  const gallery = $('#sets');
  const picker = gallery && setPicker(set => {
    if (state.panel !== 'Closed') return;
    action('save', { set });
  });
  if (gallery) {
    const materials = { Graphite: 'Ivory & matte ink', Prism: 'Tinted resin', Atelier: 'Porcelain & walnut' };
    for (const radio of picker.group.children) {
      radio.append(el('span', 'material', materials[radio.dataset.set]));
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
  const queueHarvest = createHarvestQueue(drills, () => unpackEngine(wasm).then(createEngine),
    () => new Promise(resolve => requestAnimationFrame(() => resolve(!lifetime.signal.aborted))));
  const initial = engine.fen();
  let fileRequest = 0;
  let tip = null;
  let threatActive = false;
  let threatKeyDown = 0;
  let adviceContent;
  let adviceBeforeThreat = null;
  let originalFlip = false;
  let reviewRecord = null;
  let reviewMovesSnapshot = null;
  let reviewFocusSide = null;
  let reviewData = null;
  let harvestPending = false;
  let harvestedNotice = '';
  let drillSession = null;
  let renderedMomentsKey = '';
  let renderedFolioPipsKey = '';
  let retryMoment = null;
  let postgameRetry = null;
  let resultMoment = null;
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
  let activeLearnTab = 'overview';
  let activePuzzleMotif = '';
  let activeEndgameTier = 'All';
  let lensEnabled = false;
  let planOverlayEnabled = false;
  let punishDeviations = false;
  let woodpecker = null;
  let streakSession = null;
  let endgameSession = null;
  let openingPractice = false;
  let masterSession = null;
  let resistanceSession = null;
  let activePgnStudy = null;
  let cachedStories = null;
  let cachedDojo = null;
  let cachedPlans = null;
  let cachedPuzzles = null;
  const puzzlePreviews = new Map();
  const storyPreviews = new Map();
  let streakBest = 0;
  try { streakBest = Math.max(0, Number(localStorage.getItem('rook.streakBest')) || 0); } catch {}
  let inspectMode = false;
  let activePieceRole = null;
  engine.setAdaptive(adaptiveRating);

  const whyNotBtn = el('button', 'tool', 'Why not?');
  whyNotBtn.id = 'why-not-btn';
  whyNotBtn.title = 'Explain the last move in this variation';
  const inspectBtn = el('button', 'tool', 'Inspect');
  inspectBtn.id = 'inspect-btn';
  inspectBtn.setAttribute('aria-pressed', 'false');
  inspectBtn.title = 'Tap any piece to inspect its tactical role';
  review.insertBefore(whyNotBtn, review.querySelector('[data-action="return"]'));
  review.insertBefore(inspectBtn, review.querySelector('[data-action="return"]'));

  on(whyNotBtn, 'click', () => {
    clearAdviceState();
    const result = engine.explainLastMove();
    if (!result) return showAdviceBox({ title: 'Analysis unavailable', detail: 'Try another move in review.' });
    retryRefutationLine = result.refutationPv;
    showAdviceBox({ title: result.title, detail: result.detail, canPreview: retryRefutationLine.length >= 2 });
  });

  on(inspectBtn, 'click', () => {
    const enable = !inspectMode;
    clearAdviceState();
    if (enable) {
      inspectMode = true;
      attr(inspectBtn, 'aria-pressed', 'true');
      board.setTapHandler(sq => {
        activePieceRole = engine.inspectPiece(sq);
        showAdviceBox(activePieceRole ?? { title: 'Empty square', detail: 'Select a piece to inspect it.' });
        render();
      });
      showAdviceBox({ title: 'Inspect', detail: 'Select a piece to see its role.' });
    }
    render();
    board.focus();
  });

  function displayMoves(moves) {
    if (!Array.isArray(moves) || preferences.notation === 'San') return moves;
    return moves.map(m => formatMoveEntry(m, preferences.notation));
  }

  function currentOverlays() {
    if (postgameRetry) return {};
    let lens = null;
    if (lensEnabled && state && !previewState) {
      try { lens = engine.endgameLens(); } catch {}
    }
    let planArrows = null;
    if (planOverlayEnabled && state && !previewState && !drillSession && !streakSession && !masterSession && !endgameSession) {
      try { planArrows = engine.openingPlan()?.arrows ?? null; } catch {}
    }
    let studyMarks = null;
    if (!previewState) {
      if (activePieceRole) {
        const sqs = [
          ...(activePieceRole.attackers ?? []).map(sq => ({ square: sq, color: 'R' })),
          ...(activePieceRole.targets ?? []).map(sq => ({ square: sq, color: 'Y' })),
          ...(activePieceRole.defended ?? []).map(sq => ({ square: sq, color: 'B' })),
        ];
        studyMarks = { arrows: [], squares: sqs };
      } else if (masterSession?.revealed && masterSession.currentNode) {
        studyMarks = {
          arrows: masterSession.currentNode.arrows ?? [],
          squares: masterSession.currentNode.squares ?? [],
        };
      } else if (activePgnStudy && study.active && !study.variation && !study.practice) {
        const ply = state?.moves?.length ?? 0;
        if (ply === 0) {
          studyMarks = {
            arrows: activePgnStudy.rootAnnotation?.arrows ?? [],
            squares: activePgnStudy.rootAnnotation?.squares ?? [],
          };
        } else {
          const nid = activePgnStudy.mainLine?.[ply - 1];
          const node = nid != null ? activePgnStudy.nodes?.[nid] : null;
          if (node) studyMarks = { arrows: node.arrows ?? [], squares: node.squares ?? [] };
        }
      }
    }
    return { lens, planArrows, studyMarks };
  }

  function clearTrainingSessions() {
    postgameRetry = null;
    if (openingPractice) planOverlayEnabled = false;
    if (endgameSession) lensEnabled = false;
    openingPractice = false;
    drillSession = null;
    delete advice.dataset.notebook;
    woodpecker = null;
    streakSession = null;
    endgameSession = null;
    masterSession = null;
    resistanceSession = null;
  }

  function toggleResistance() {
    if (resistanceSession) {
      resistanceSession = null;
      announcement.textContent = 'Resistance mode off.';
    } else {
      const side = state?.level !== 'Local' ? state.human : state?.turn || 'white';
      const startWin = engine.evalWinPct(side === 'white');
      resistanceSession = { active: true, startWin, survived: 0, best: 0, side };
      lensEnabled = true;
      announcement.textContent = 'Resistance mode on · Hold the position.';
    }
    if (drillsDialog.open && activeLearnTab === 'endgames') renderEndgamesTab();
    render();
  }

  function stepResistance() {
    if (!resistanceSession?.active || !state) return;
    const winNow = engine.evalWinPct(resistanceSession.side === 'white');
    const drop = Math.max(0, resistanceSession.startWin - winNow);
    if (drop > 15) {
      resistanceSession.active = false;
      const msg = `Position slipped · Best streak: ${resistanceSession.best} plies`;
      announcement.textContent = msg;
      showAdviceBox({ title: 'Resistance ended', detail: msg });
    } else {
      resistanceSession.survived++;
      if (resistanceSession.survived > resistanceSession.best) resistanceSession.best = resistanceSession.survived;
      announcement.textContent = `Resistance held · ${resistanceSession.survived} ply streak`;
    }
  }

  function cancelHint() {
    cancelAnimationFrame(hintFrame);
    hintFrame = null;
    engine.hintCancel();
  }

  function cancelReview() {
    cancelAnimationFrame(reviewFrame);
    reviewFrame = null;
  }

  function positionBlunderPill() {
    if (!blunderPill) return;
    const show = Boolean(pendingBlunder && !threatActive && !previewState && !study.active && state?.panel === 'Closed');
    blunderPill.hidden = !show;
    if (!show) return;
    const bw = boardEl.clientWidth;
    const bh = boardEl.clientHeight;
    if (!bw || !bh) return;
    const cw = bw / 8;
    const ch = bh / 8;
    const pw = blunderPill.offsetWidth;
    const ph = blunderPill.offsetHeight;
    const pad = 6;
    const gap = 6;
    const minX = pad;
    const maxX = Math.max(minX, bw - pw - pad);
    const minY = pad;
    const maxY = Math.max(minY, bh - ph - pad);
    const tSq = flipped ? 63 - pendingBlunder.to : pendingBlunder.to;
    const oSq = flipped ? 63 - pendingBlunder.from : pendingBlunder.from;
    const tCol = tSq % 8, tRow = Math.floor(tSq / 8);
    const oCol = oSq % 8, oRow = Math.floor(oSq / 8);
    const hits = (x, y, c, r) => x < (c + 1) * cw && x + pw > c * cw && y < (r + 1) * ch && y + ph > r * ch;
    const clear = (x, y) => !hits(x, y, tCol, tRow) && !hits(x, y, oCol, oRow);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const cx = clamp((tCol + 0.5) * cw - pw / 2, minX, maxX);
    const candidates = [
      [cx, tRow * ch - ph - gap],
      [cx, (tRow + 1) * ch + gap],
      [clamp(tCol * cw - pw - gap, minX, maxX), clamp((tRow + 0.5) * ch - ph / 2, minY, maxY)],
      [clamp((tCol + 1) * cw + gap, minX, maxX), clamp((tRow + 0.5) * ch - ph / 2, minY, maxY)],
      [cx, oRow * ch - ph - gap],
      [cx, (oRow + 1) * ch + gap],
    ];
    let pos = candidates.find(([x, y]) => x >= minX && x <= maxX && y >= minY && y <= maxY && clear(x, y));
    if (!pos) {
      for (let step = 1; step <= 7 && !pos; step++) {
        for (const dir of [-1, 1]) {
          const row = tRow + dir * step;
          if (row < 0 || row >= 8) continue;
          const py = clamp((row + 0.5) * ch - ph / 2, minY, maxY);
          if (clear(cx, py)) { pos = [cx, py]; break; }
        }
      }
    }
    const [x, y] = pos || [cx, clamp(tRow * ch - ph - gap, minY, maxY)];
    blunderPill.style.left = `${Math.round(x)}px`;
    blunderPill.style.top = `${Math.round(y)}px`;
  }

  function stopPreview(restore = true) {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    if (!previewState) return;
    previewState = null;
    previewLineBtn.textContent = postgameRetry && retryRefutationLine ? 'Preview reply' : 'Preview';
    previewLineBtn.classList.toggle('primary', threatActive);
    attr(previewLineBtn, 'aria-label', threatActive ? 'Preview threat line'
      : postgameRetry && retryRefutationLine ? 'Preview opponent’s reply' : 'Preview tactical line');
    if (savedAdviceDetail) {
      advice.querySelector('span').textContent = savedAdviceDetail;
      savedAdviceDetail = '';
    }
    if (restore && state) {
      board.render(boardPosition(), { ...preferences, flipped, animate: false, moved: false, tip });
    }
    positionBlunderPill();
  }

  function previewMovesForCurrent() {
    if (threatActive) return tip?.line ?? [];
    if (pendingBlunder) {
      if (Array.isArray(pendingBlunder.line) && pendingBlunder.line.length >= 2) {
        return pendingBlunder.line;
      }
      if (pendingBlunder.refutation) {
        return [
          { from: pendingBlunder.from, to: pendingBlunder.to, promotion: pendingBlunder.promotion || null },
          pendingBlunder.refutation,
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
    positionBlunderPill();
    previewLineBtn.textContent = 'Stop';
    previewLineBtn.classList.remove('primary');
    attr(previewLineBtn, 'aria-label', 'Stop preview');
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

  function renderFolioWarmup() {
    if (!folioWarmup) return;
    const { due } = drills.counts();
    if (folioWarmup.hidden = !due || !!drillSession) return;
    $('#folio-wtext').textContent = `${due} ${due === 1 ? 'moment' : 'moments'} ready to revisit`;
    const top = drills.topMotifs(1)[0]?.name || '';
    const motifEl = $('#folio-wmotif');
    motifEl.textContent = top;
    motifEl.hidden = !top;
  }

  function updateDrillsBadge() {
    const { due } = drills.counts();
    const label = due ? `Learn (${due} due)` : 'Learn';
    drillsBadge.textContent = String(due);
    drillsBadge.hidden = due === 0;
    drillsBtn.title = label;
    attr(drillsBtn, 'aria-label', label);
    renderFolioWarmup();
  }

  function resetReview() {
    cancelReview();
    stopPreview(false);
    if (harvestPending && reviewRecord && reviewFocusSide) {
      queueHarvest(reviewRecord, reviewMovesSnapshot, reviewFocusSide).then(added => {
        if (added && !lifetime.signal.aborted) updateDrillsBadge();
      }).catch(error => {
        console.error(error);
        announcement.textContent = 'Could not save mistakes from the last game. You can reopen it in Games.';
      });
    }
    reviewRecord = null;
    reviewMovesSnapshot = null;
    reviewFocusSide = null;
    reviewData = null;
    resultMoment = null;
    harvestPending = false;
    harvestedNotice = '';
    storyIndex = null;
    storySolved.clear();
    solvedBaseFen = null;
    solvedLine = null;
    renderedMomentsKey = '';
    renderedFolioPipsKey = '';
    momentPips.replaceChildren();
    ftPips?.replaceChildren();
    if (folioTerrain) folioTerrain.hidden = true;
    attr(sparkLine, 'points', '');
    attr(sparkFill, 'points', '');
    attr(sparkBlack, 'points', '');
    scanProgress.hidden = true;
    reviewMomentsBtn.hidden = true;
  }

  function scheduleReview() {
    cancelReview();
    const canAnalyze = () => reviewRecord && !reviewData?.finished && !state?.bot &&
      !inLesson() && !$('dialog[open]') && !document.hidden;
    if (!canAnalyze()) return;
    function step() {
      reviewFrame = null;
      if (!canAnalyze()) return;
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
      renderFolio(study.moves ?? state.moves);
      if (!finish.hidden) {
        // Analysis can add a line of text and push the actions below the fold.
        // Keep them visible only if the player is still looking at the result.
        const reveal = reviewData.finished && finish.getBoundingClientRect().top < innerHeight;
        renderResult();
        if (reveal) finish.scrollIntoView({ block: 'nearest' });
      }
      if (status === 1) reviewFrame = requestAnimationFrame(step);
    }
    reviewFrame = requestAnimationFrame(step);
  }

  function ensureReviewStarted() {
    const rec = engine.record();
    // Importing a training position discards Wasm's in-flight analysis.
    // Returning restores the exact record, so equality alone misses this case.
    if (!rec || (reviewRecord === rec && (reviewData?.finished || engine.reviewData().total))) return;
    if (engine.reviewStart()) {
      reviewRecord = rec;
      reviewMovesSnapshot = state?.moves ? state.moves.slice() : [];
      reviewFocusSide = state && state.level !== 'Local' ? state.human : null;
      reviewData = engine.reviewData();
      renderedMomentsKey = '';
      momentPips.replaceChildren();
      scheduleReview();
    }
  }

  function storyMoments() {
    return reviewData?.finished ? (reviewData.moments ?? []) : [];
  }

  function inLesson() {
    return Boolean(drillSession || streakSession || masterSession || endgameSession || openingPractice);
  }

  function reviewingResult() {
    return study.originalOver && !!reviewRecord && !inLesson();
  }

  function showAdviceBox(content) {
    adviceContent = content;
    const {
      title, detail, reveal, blunder, threat, nudge, playHint, canPreview, canSaveDrill,
      canPracticeDrill, canMirrorDrill, hasPrev, hasNext, hasNextDrill, nextPrimary, donePrimary, tryAgain,
    } = content;
    stopPreview(false);
    advice.classList.toggle('blunder', !!blunder);
    advice.classList.toggle('threat', !!threat && canPreview);
    advice.querySelector('strong').textContent = title;
    advice.querySelector('span').textContent = detail;
    showIdea.hidden = !reveal;
    showIdea.classList.toggle('primary', !postgameRetry);
    showThreatBtn.hidden = !nudge;
    showMoveBtn.hidden = !nudge;
    playHintBtn.hidden = !playHint;
    saveDrillBtn.hidden = !canSaveDrill;
    saveDrillBtn.textContent = postgameRetry ? 'Save mistake' : 'Save';
    previewLineBtn.hidden = !canPreview;
    previewLineBtn.textContent = 'Preview';
    attr(previewLineBtn, 'aria-label', threat ? 'Preview threat line' : 'Preview tactical line');
    previewLineBtn.classList.toggle('primary', !!threat);
    practiceDrillBtn.hidden = !canPracticeDrill;
    if (mirrorDrillBtn) mirrorDrillBtn.hidden = !canMirrorDrill;
    prevMomentBtn.hidden = !hasPrev;
    nextMomentBtn.hidden = !hasNext;
    nextMomentBtn.classList.toggle('primary', !!nextPrimary);
    nextDrillBtn.hidden = !hasNextDrill;
    takeBackBtn.hidden = !blunder && !tryAgain;
    takeBackBtn.dataset.action = tryAgain ? 'retry-again' : 'dismiss';
    playAnywayBtn.hidden = !blunder;
    adviceReturn.classList.toggle('primary', !!donePrimary);
    const returnLabel = reviewingResult() ? 'Return to result' : 'Return to game';
    adviceReturn.textContent = postgameRetry || reviewingResult() ? returnLabel : donePrimary ? 'Done' : 'Return';
    attr(adviceReturn, 'aria-label', donePrimary && !reviewingResult() ? 'Done' : returnLabel);
    adviceReturn.hidden = !!threat;
    adviceDismiss.hidden = !!blunder || !!postgameRetry;
    attr(adviceDismiss, 'aria-label', threat ? 'Dismiss threat' : 'Dismiss tip');
    advice.hidden = false;
    advice.scrollIntoView({ block: 'nearest' });
  }

  function loadActiveDrill() {
    if (!drillSession || drillSession.index >= drillSession.queue.length) return false;
    const drill = drillSession.queue[drillSession.index];
    stopPreview(false);
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (!study.active) originalFlip = flipped;
    let appliedMode = drillRecommendedTransform(drill);
    let targetFen = drill.fen;
    if (appliedMode !== 0) {
      const transformed = engine.transformFen(drill.fen, appliedMode);
      if (transformed) targetFen = transformed;
      else appliedMode = 0;
    }
    let entered = false;
    // Move-Before-Blunder: replay opponent's setup move when available so its highlight shows context.
    if (drill.setupFen && drill.setupMove) {
      const setupFen = appliedMode !== 0 ? engine.transformFen(drill.setupFen, appliedMode) : drill.setupFen;
      if (setupFen && study.enterDrill(setupFen)) {
        const sm = transformMove(drill.setupMove, appliedMode);
        if (engine.move(sm.from, sm.to, sm.promotion || '') &&
            engine.fen().split(' ').slice(0, 4).join(' ') === targetFen.split(' ').slice(0, 4).join(' ')) {
          study.advance();
          entered = true;
        }
      }
    }
    if (!entered && !study.enterDrill(targetFen)) return false;
    const best = transformMove({ from: drill.from, to: drill.to, promotion: drill.promotion || null }, appliedMode);
    const line = Array.isArray(drill.line) ? drill.line.map(m => transformMove(m, appliedMode)) : [best];
    drillSession.hadMiss = false;
    drillSession.completed = false;
    drillSession.lastInterval = '';
    drillSession.startedAt = Date.now();
    retryMoment = {
      ...drill,
      fen: targetFen,
      from: best.from,
      to: best.to,
      promotion: best.promotion || null,
      line,
      transformMode: appliedMode,
    };
    retryRefutationLine = null;
    storyIndex = null;
    solvedBaseFen = null;
    solvedLine = null;
    pendingPromotion = null;
    tip = null;
    flipped = engine.state().turn === 'black';
    board.cancel();
    render({ replaced: true });
    const statusText = drills.statusLabel(drill);
    const detailText = appliedMode === 1
      ? `Flipped colors · ${drill.nudge || 'Find the stronger move here.'}`
      : appliedMode === 2
      ? `Mirrored board · ${drill.nudge || 'Find the stronger move here.'}`
      : drills.promptDetail(drill);
    showAdviceBox({
      title: `Drill ${drillSession.index + 1}/${drillSession.queue.length} · ${statusText}`,
      detail: detailText,
      reveal: true,
    });
    board.focus();
    return true;
  }

  function startDrills(startId = null, useWoodpecker = false) {
    const queue = [];
    if (startId) {
      const all = drills.entries();
      const first = all.find(d => d.id === startId);
      if (first) queue.push(first);
      for (const item of drills.dailyBreath()) {
        if (item.id !== startId) queue.push(item);
      }
    } else if (useWoodpecker) {
      queue.push(...drills.entries().slice(0, 24));
    } else {
      const breath = drills.dailyBreath();
      queue.push(...(breath.length ? breath : drills.practiceQueue(undefined, true)));
    }
    if (!queue.length) return;
    if (drillsDialog.open) drillsDialog.close();
    if (library.open) library.close();
    clearTrainingSessions();
    if (useWoodpecker) woodpecker = createWoodpecker(queue.map(d => d.id));
    drillSession = {
      queue, index: 0, hadMiss: false, completed: false, cleanCount: 0, lastInterval: '',
      startedAt: Date.now(), woodpecker: useWoodpecker,
    };
    advice.dataset.notebook = '';
    if (!loadActiveDrill()) {
      clearTrainingSessions();
      announcement.textContent = 'Could not open this drill.';
    }
  }

  function loadPuzzleIntoBoard(puzzle, isStreak) {
    if (!puzzle || !puzzle.line?.length) return false;
    stopPreview(false);
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (!study.active) originalFlip = flipped;
    if (!study.enterDrill(puzzle.fen)) return false;
    if (puzzle.setup) engine.move(puzzle.setup.from, puzzle.setup.to, puzzle.setup.promotion || '');
    const afterSetupFen = engine.fen();
    study.advance();
    const firstMove = puzzle.line[0];
    retryMoment = {
      id: `puzzle-${puzzle.id}`,
      fen: afterSetupFen,
      from: firstMove.from,
      to: firstMove.to,
      promotion: firstMove.promotion || null,
      motif: puzzle.motif,
      detail: puzzle.detail,
      nudge: puzzle.nudge,
      line: puzzle.line,
      isPuzzle: true,
    };
    streakSession = {
      isStreak,
      solved: streakSession?.isStreak && isStreak ? streakSession.solved : 0,
      seed: streakSession?.seed ?? (Math.floor(Math.random() * 10000) + 1),
      puzzle,
      stepIndex: 0,
      completed: false,
      failed: false,
    };
    retryRefutationLine = null;
    storyIndex = null;
    solvedBaseFen = null;
    solvedLine = null;
    pendingPromotion = null;
    tip = null;
    flipped = engine.state().turn === 'black';
    board.cancel();
    render({ replaced: true });
    showAdviceBox({
      title: isStreak
        ? `Accuracy streak · ${streakSession.solved} solved (${puzzle.rating})`
        : `${puzzle.motif} · ${puzzle.rating}`,
      detail: puzzle.nudge || 'Find the tactical move.',
      reveal: true,
    });
    board.focus();
    return true;
  }

  function startPuzzle(puzzle) {
    clearTrainingSessions();
    if (drillsDialog.open) drillsDialog.close();
    if (!loadPuzzleIntoBoard(puzzle, false)) announcement.textContent = 'Could not open this puzzle.';
  }

  function startAccuracyStreak(continueStreak = false) {
    const solved = continueStreak && streakSession ? streakSession.solved : 0;
    const seed = continueStreak && streakSession ? streakSession.seed : (Math.floor(Math.random() * 10000) + 1);
    const puzzle = engine.streakPuzzle(solved, seed);
    if (!puzzle) return;
    if (drillsDialog.open) drillsDialog.close();
    if (!continueStreak) clearTrainingSessions();
    streakSession = { isStreak: true, solved, seed, puzzle, stepIndex: 0, completed: false, failed: false };
    loadPuzzleIntoBoard(puzzle, true);
  }

  function startEndgameDrill(item, mirrored = false) {
    const targetFen = mirrored ? engine.endgameMirror(item.fen) : item.fen;
    if (!targetFen) return;
    if (drillsDialog.open) drillsDialog.close();
    clearTrainingSessions();
    stopPreview(false);
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (!study.active) originalFlip = flipped;
    if (!study.enterDrill(targetFen)) return;
    if (!study.play()) return;
    endgameSession = { item, mirrored, fen: targetFen };
    lensEnabled = true;
    planOverlayEnabled = false;
    retryMoment = null;
    tip = null;
    flipped = engine.state().human === 'black';
    board.cancel();
    render({ replaced: true });
    const lens = engine.endgameLens();
    const kpkNote = lens?.kpkVerdict ? ` · Exact KPK: ${lens.kpkVerdict}` : '';
    showAdviceBox({
      title: `${item.title}${mirrored ? ' (Mirrored)' : ''} · ${item.goal}${kpkNote}`,
      detail: lens?.summary ? `${item.clue} ${lens.summary}` : item.clue,
      canMirrorDrill: Boolean(engine.endgameMirror(item.fen)),
    });
    board.focus();
  }

  function loadMasterKeyMoment(idx) {
    if (!masterSession) return false;
    const { meta, study: st } = masterSession;
    const keys = st.keyPlies ?? [];
    if (!keys.length || idx < 0 || idx >= keys.length) return false;
    const targetPly = keys[idx];
    const nid = st.mainLine?.[targetPly];
    const node = nid != null ? st.nodes?.[nid] : null;
    if (!node) return false;
    stopPreview(false);
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (!study.active) originalFlip = flipped;
    if (!study.enterPgn(st.pgn, targetPly)) return false;
    masterSession.keyIdx = idx;
    masterSession.currentNode = node;
    masterSession.revealed = false;
    masterSession.solved = false;
    retryMoment = {
      ply: targetPly,
      from: node.from,
      to: node.to,
      promotion: node.promotion || null,
      title: `${meta.title} · Moment ${idx + 1}/${keys.length}`,
      detail: node.comment || `The master played ${node.san}.`,
      nudge: node.hint || `What did ${meta.focusSide === 'white' ? st.white : st.black} play here?`,
      isMaster: true,
    };
    tip = null;
    flipped = meta.focusSide === 'black';
    board.cancel();
    render({ replaced: true });
    showAdviceBox({
      title: `${meta.title} · Moment ${idx + 1}/${keys.length}`,
      detail: retryMoment.nudge,
      reveal: true,
      canPracticeDrill: !state.over,
      hasPrev: idx > 0,
      hasNext: idx + 1 < keys.length,
    });
    board.focus();
    return true;
  }

  function startMasterStory(meta) {
    const st = engine.storyStudy(meta.index);
    if (!st) return;
    if (drillsDialog.open) drillsDialog.close();
    clearTrainingSessions();
    masterSession = { meta, study: st, keyIdx: 0, currentNode: null, revealed: false, solved: false };
    loadMasterKeyMoment(0);
  }

  function startTabiyaPlan(plan) {
    if (!study.active) originalFlip = flipped;
    if (!study.enterOpening(plan.index, punishDeviations)) return;
    if (drillsDialog.open) drillsDialog.close();
    clearTrainingSessions();
    openingPractice = true;
    lensEnabled = false;
    planOverlayEnabled = true;
    retryMoment = pendingPromotion = null;
    flipped = engine.state().human === 'black';
    board.cancel();
    render({ replaced: true });
    board.focus();
    showAdviceBox({
      title: `${plan.family} · ${plan.ecoPrefix}`,
      detail: `${plan.planSummary} (${plan.tacticalMotif})`,
    });
  }

  function startChess960(spId) {
    if (!engine.chess960(spId)) return;
    clearTrainingSessions();
    lensEnabled = false;
    planOverlayEnabled = false;
    activePgnStudy = null;
    replaceGame(true);
    announcement.textContent = `Freestyle Chess960 position #${spId} ready.`;
  }

  function selectLearnTab(tab, focus = false) {
    activeLearnTab = tab;
    for (const btn of learnTabs) {
      attr(btn, 'aria-selected', String(btn.dataset.tab === tab));
      btn.tabIndex = btn.dataset.tab === tab ? 0 : -1;
    }
    for (const panel of drillsDialog.querySelectorAll('.learn-panel')) {
      panel.hidden = panel.id !== `tab-${tab}`;
    }
    if (tab === 'overview') renderLearnOverview();
    else if (tab === 'mistakes') renderMistakesTab();
    else if (tab === 'puzzles') renderPuzzlesTab();
    else if (tab === 'endgames') renderEndgamesTab();
    else if (tab === 'stories') renderStoriesTab();
    else if (tab === 'openings') renderOpeningsTab();
    drillsDialog.scrollTop = 0;
    if (focus) $(`#drills-${tab}`).focus();
  }

  function puzzlePreview(puzzle) {
    if (!puzzlePreviews.has(puzzle.id)) {
      // Replay only the opponent's setup, so the thumbnail matches the exercise.
      const [frame] = puzzle.setup ? engine.previewLine([puzzle.setup], puzzle.fen) : [];
      puzzlePreviews.set(puzzle.id, frame ? { cells: frame.cells, side: frame.turn } : positionPreview(puzzle.fen));
    }
    return puzzlePreviews.get(puzzle.id);
  }

  function storyPreview(meta) {
    if (!storyPreviews.has(meta.index)) {
      const story = engine.storyStudy(meta.index);
      if (!story) return null;
      const moves = story.mainLine.slice(0, story.keyPlies[0]).map(id => story.nodes[id]);
      const frame = moves.length ? engine.previewLine(moves, story.rootFen).at(-1) : null;
      storyPreviews.set(meta.index, frame
        ? { cells: frame.cells, side: meta.focusSide }
        : positionPreview(story.rootFen, meta.focusSide));
    }
    return storyPreviews.get(meta.index);
  }

  function mistakePreview(drill) {
    const mode = drillRecommendedTransform(drill);
    const transformed = mode ? engine.transformFen(drill.fen, mode) : null;
    return transformed ? positionPreview(transformed) : { cells: drill.board, side: drill.side };
  }

  function learnCard({ title, detail, tag, preview, action }) {
    const button = el('button', `tool learn-card${preview ? '' : ' no-board'}`);
    const copy = el('span', 'learn-card-copy');
    copy.append(el('strong', '', title), el('span', 'learn-card-detail', detail));
    if (tag) copy.append(el('span', 'learn-tag', tag));
    if (preview) button.append(miniature(preview.cells, preview.side === 'black'));
    const arrow = el('span', 'learn-arrow', '›');
    attr(arrow, 'aria-hidden', 'true');
    button.append(copy, arrow);
    on(button, 'click', action);
    return button;
  }

  function renderLearnOverview() {
    cachedPuzzles ??= engine.puzzlesForMotif('', 40);
    cachedDojo ??= engine.endgameDojo();
    cachedStories ??= engine.storiesMeta();
    cachedPlans ??= engine.openingPlans();
    // The back-rank mate is a sparse, one-move position playable on the first visit.
    const starter = cachedPuzzles.find(puzzle => puzzle.id === 6) ?? cachedPuzzles[0];
    const [mistake] = drills.dailyBreath();
    const { due, total } = drills.counts();
    const preview = mistake ? mistakePreview(mistake) : puzzlePreview(starter);
    const side = preview.side === 'black' ? 'Black' : 'White';
    const copy = el('div', 'learn-feature-copy');
    const start = el('button', 'tool primary', mistake ? 'Practice now' : 'Play puzzle');
    start.id = 'learn-start';
    on(start, 'click', () => mistake ? startDrills() : startPuzzle(starter));
    copy.append(
      el('p', 'learn-kicker', mistake ? `${due} due` : 'Quick start'),
      el('h3', '', mistake ? 'Revisit your mistakes' : starter.motif),
      el('p', 'learn-feature-detail', mistake
        ? 'Find a stronger move in one of your games.'
        : 'Find checkmate in one move.'),
      start,
    );
    const figure = el('figure', 'learn-feature-board');
    figure.append(miniature(preview.cells, preview.side === 'black'), el('figcaption', '', `${side} to move`));
    $('#learn-hero').replaceChildren(copy, figure);

    const sections = [
      ['puzzles', 'Puzzles', `${cachedPuzzles.length} tactical challenges`, puzzlePreview(cachedPuzzles[0])],
      ['endgames', 'Endgames', 'Convert a win or hold a draw', positionPreview(cachedDojo[0].fen)],
      ['stories', 'Stories', 'Play key moves from classic games', storyPreview(cachedStories[0])],
      ['openings', 'Openings', 'Try a plan from a real opening', positionPreview(cachedPlans[0].tabiyaFen)],
      ['mistakes', 'Your mistakes', total ? `${total} saved · ${due} due` : 'Practise positions from your own games',
        mistake ? preview : total ? mistakePreview(drills.entries()[0]) : null],
    ];
    $('#learn-catalog').replaceChildren(...sections.map(([tab, title, detail, preview]) => {
      const card = learnCard({ title, detail, preview, action: () => {
        if (tab === 'puzzles') activePuzzleMotif = '';
        if (tab === 'endgames') activeEndgameTier = 'All';
        selectLearnTab(tab, true);
      } });
      card.dataset.section = tab;
      return card;
    }));
  }

  function renderMistakesTab() {
    const listEl = $('#drill-list');
    const summaryEl = $('#drills-summary');
    const motifsEl = $('#drills-motifs');
    const practiceBtn = $('#practice-drills');
    const woodpeckerBtn = $('#woodpecker-btn');
    const noteEl = $('#drills-note');
    const items = drills.entries();
    const { total, due, mastered } = drills.counts();
    const breathCount = drills.dailyBreath().length;
    summaryEl.textContent = `${due} due · ${total} saved${mastered ? ` · ${mastered} mastered` : ''} · On this device`;
    summaryEl.hidden = !total;
    $('#drills-empty').hidden = Boolean(total);
    const meterEl = $('#drills-meter');
    meterEl.hidden = !total;
    if (total) {
      const masteredPct = (mastered / total) * 100;
      const duePct = Math.min(100 - masteredPct, (due / total) * 100);
      $('#drills-mastered').style.width = `${masteredPct}%`;
      $('#drills-due').style.width = `${duePct}%`;
    }
    const motifs = drills.topMotifs(3);
    motifsEl.replaceChildren(...motifs.map(({ name, count }) => {
      const chip = el('button', 'tool motif-chip', `${name} · ${count} → Puzzles`);
      on(chip, 'click', () => {
        activePuzzleMotif = name;
        selectLearnTab('puzzles', true);
      });
      return chip;
    }));
    motifsEl.hidden = !motifs.length;
    practiceBtn.hidden = !total;
    practiceBtn.textContent = breathCount > 0 ? `Practice due (${breathCount})` : `Practice all (${total})`;
    if (woodpeckerBtn) woodpeckerBtn.hidden = total < 2;
    noteEl.textContent = drills.message || '';
    listEl.replaceChildren(...items.map((drill, index) => {
      const row = el('div', 'drill-row');
      const preview = mistakePreview(drill);
      const btn = learnCard({
        title: drill.motif,
        detail: `${preview.side === 'white' ? 'White' : 'Black'} to move`,
        tag: drills.statusLabel(drill),
        preview,
        action: () => startDrills(drill.id),
      });
      const del = el('button', 'tool drill-remove', '×');
      attr(del, 'aria-label', `Remove ${drill.motif} drill`);
      on(del, 'click', () => {
        drills.remove(drill.id);
        updateDrillsBadge();
        renderMistakesTab();
        const remaining = listEl.querySelectorAll('.drill-remove');
        (remaining[Math.min(index, remaining.length - 1)] ?? $('#mistakes-browse-puzzles')).focus();
      });
      row.append(btn, del);
      return row;
    }));
  }

  function renderPuzzlesTab() {
    const bestEl = $('#streak-best');
    if (bestEl) {
      bestEl.hidden = streakBest === 0;
      bestEl.textContent = `Best streak: ${streakBest}`;
    }
    const motifs = ['', 'Mate in one', 'Back-rank mate', 'Fork', 'Pin', 'Skewer', 'Hanging piece', 'Deflection', 'Endgame'];
    const motifsEl = $('#puzzle-motifs');
    if (!motifs.some(motif => motif.toLowerCase() === activePuzzleMotif.toLowerCase())) motifs.push(activePuzzleMotif);
    motifsEl.replaceChildren(...motifs.map((motif, index) => {
      const active = activePuzzleMotif.toLowerCase() === motif.toLowerCase();
      const btn = el('button', 'tool motif-chip', motif || 'All');
      attr(btn, 'aria-pressed', String(active));
      on(btn, 'click', () => {
        activePuzzleMotif = motif;
        renderPuzzlesTab();
        motifsEl.children[index].focus();
      });
      return btn;
    }));
    const listEl = $('#puzzle-list');
    cachedPuzzles ??= engine.puzzlesForMotif('', 40);
    const puzzles = activePuzzleMotif ? engine.puzzlesForMotif(activePuzzleMotif, 40) : cachedPuzzles;
    if (!puzzles.length) {
      listEl.replaceChildren(el('p', 'empty', 'No offline puzzles match this motif. Try All.'));
      return;
    }
    listEl.replaceChildren(...puzzles.map(puzzle => learnCard({
      title: `${puzzle.motif} #${puzzle.id}`,
      detail: puzzle.nudge,
      tag: `Rating ${puzzle.rating}`,
      preview: puzzlePreview(puzzle),
      action: () => startPuzzle(puzzle),
    })));
  }

  function renderEndgamesTab() {
    const lensBtn = $('#toggle-lens-btn');
    if (lensBtn) {
      attr(lensBtn, 'aria-pressed', String(lensEnabled));
      lensBtn.textContent = `Geometry Lens: ${lensEnabled ? 'On' : 'Off'}`;
    }
    const resBtn = $('#toggle-resistance-btn');
    if (resBtn) {
      const onRes = Boolean(resistanceSession?.active);
      attr(resBtn, 'aria-pressed', String(onRes));
      resBtn.textContent = `Resistance Mode: ${onRes ? 'On' : 'Off'}`;
    }
    const tiers = ['All', 'Foundations', 'Essential', 'Club', 'Curiosity'];
    const tiersEl = $('#endgame-tiers');
    tiersEl.replaceChildren(...tiers.map((tier, index) => {
      const btn = el('button', 'tool motif-chip', tier);
      attr(btn, 'aria-pressed', String(activeEndgameTier === tier));
      on(btn, 'click', () => {
        activeEndgameTier = tier;
        renderEndgamesTab();
        tiersEl.children[index].focus();
      });
      return btn;
    }));
    cachedDojo ??= engine.endgameDojo();
    const listEl = $('#endgame-list');
    const filtered = activeEndgameTier === 'All' ? cachedDojo : cachedDojo.filter(d => d.tier === activeEndgameTier);
    listEl.replaceChildren(...filtered.map(item => learnCard({
      title: item.title,
      detail: item.concept,
      tag: `${item.tier} · ${item.goal}`,
      preview: positionPreview(item.fen),
      action: () => startEndgameDrill(item, false),
    })));
  }

  function renderStoriesTab() {
    cachedStories ??= engine.storiesMeta();
    const listEl = $('#stories-list');
    listEl.replaceChildren();
    const byJourney = new Map();
    for (const s of cachedStories) {
      if (!byJourney.has(s.journey)) byJourney.set(s.journey, []);
      byJourney.get(s.journey).push(s);
    }
    for (const [journey, items] of byJourney) {
      listEl.append(el('h3', 'learn-journey-title', journey));
      for (const meta of items) {
        listEl.append(learnCard({
          title: `${meta.title} (${meta.year})`,
          detail: `${meta.players} · ${meta.summary}`,
          tag: meta.focusSide === 'white' ? 'Play White' : 'Play Black',
          preview: storyPreview(meta),
          action: () => startMasterStory(meta),
        }));
      }
    }
  }

  function renderOpeningsTab() {
    const planBtn = $('#toggle-plan-btn');
    if (planBtn) {
      attr(planBtn, 'aria-pressed', String(planOverlayEnabled));
      planBtn.textContent = `Show Plan: ${planOverlayEnabled ? 'On' : 'Off'}`;
    }
    const devBtn = $('#toggle-deviations-btn');
    if (devBtn) {
      attr(devBtn, 'aria-pressed', String(punishDeviations));
      devBtn.textContent = `Punish Club Deviations: ${punishDeviations ? 'On' : 'Off'}`;
    }
    cachedPlans ??= engine.openingPlans();
    const listEl = $('#openings-list');
    listEl.replaceChildren(...cachedPlans.map(plan => learnCard({
      title: plan.family,
      detail: plan.structure,
      tag: plan.ecoPrefix,
      preview: positionPreview(plan.tabiyaFen),
      action: () => startTabiyaPlan(plan),
    })));
  }

  function showDrills(tab = 'overview') {
    pauseForDialog();
    selectLearnTab(learnTabs.some(button => button.dataset.tab === tab) ? tab : 'overview');
    if (!drillsDialog.open) drillsDialog.showModal();
  }

  function exploreMoment(moment, idx = null) {
    if (reviewingResult() || (!study.active && state.over)) return startPostgameRetry(moment);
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
    const moveNum = moveNumber(study.moves ?? state.moves, moment.ply);
    showAdviceBox({
      title: hasStory ? `Moment ${idx + 1}/${moments.length} · Move ${moveNum}` : `Explore move ${moveNum}`,
      detail: moment.nudge || 'Try another move on the board.',
      reveal: true,
      hasPrev: hasStory && idx > 0,
      hasNext: hasStory && idx + 1 < moments.length,
    });
    board.focus();
  }

  function startPostgameRetry(moment) {
    const moves = reviewMovesSnapshot ?? study.moves ?? state.moves;
    retryMoment = null;
    if (!seek(moment.ply, study.active)) return;
    if (!isReviewMistake(moment, moves[moment.ply])) return revealMoment(moment, null);
    board.clearMarks();
    postgameRetry = { moment, fen: engine.fen(), number: moveNumber(moves, moment.ply) };
    retryMoment = moment;
    storyIndex = null;
    flipped = state.turn === 'black';
    render({ replaced: true });
    showAdviceBox({
      title: `Retry move ${postgameRetry.number}`,
      detail: `${state.turn === 'white' ? 'White' : 'Black'} to move. Find a stronger move on the board.`,
      reveal: true,
      canSaveDrill: !drills.has(postgameRetry.fen),
    });
    board.focus();
  }

  function revealPostgameRetry() {
    const { moment } = postgameRetry;
    board.cancel();
    retryMoment = null;
    retryRefutationLine = null;
    tip = { ...moment, nudgeOnly: false };
    render();
    showAdviceBox({
      title: moment.title,
      detail: moment.detail,
      canPreview: moment.line?.length >= 2,
      canSaveDrill: !drills.has(postgameRetry.fen),
      tryAgain: true,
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
    positionBlunderPill();
    showAdviceBox({
      title: hasStory
        ? `${idx + 1}/${moments.length} · ${moment.title}`
        : moment.kind === 'ResourcefulSave' ? moment.title : `Turning point · ${moment.title}`,
      detail: moment.detail,
      canPreview: Array.isArray(moment.line) && moment.line.length >= 2,
      canSaveDrill: isReviewMistake(moment, (reviewMovesSnapshot ?? study.moves)[moment.ply]) && !drills.has(engine.fen()),
      hasPrev: hasStory && idx > 0,
      hasNext,
      nextPrimary: hasNext,
      donePrimary: hasStory && !hasNext,
    });
    board.focus();
  }

  function handleRetryOutcome(outcome, priorFen = null, activeMoment = null, attempt = null) {
    if (postgameRetry) {
      if (outcome.accepted) {
        if (outcome.title === 'Found the idea') {
          solvedBaseFen = priorFen;
          solvedLine = activeMoment.line;
        }
        showAdviceBox({
          title: outcome.title,
          detail: [outcome.detail, outcome.title === 'Found the idea' && activeMoment.detail].filter(Boolean).join(' '),
          canPreview: solvedLine?.length >= 2,
          canSaveDrill: !drills.has(postgameRetry.fen),
          donePrimary: true,
          tryAgain: true,
        });
      } else {
        retryRefutationLine = outcome.refutation ? [attempt, outcome.refutation] : null;
        showAdviceBox({
          title: outcome.title,
          detail: outcome.detail,
          reveal: true,
          canPreview: Boolean(retryRefutationLine),
          canSaveDrill: !drills.has(postgameRetry.fen),
          tryAgain: true,
        });
        if (retryRefutationLine) {
          previewLineBtn.textContent = 'Preview reply';
          attr(previewLineBtn, 'aria-label', 'Preview opponent’s reply');
        }
      }
      board.focus();
      return;
    }
    if (!outcome.accepted && attempt && activeMoment) {
      const egNote = engine.endgameNote(attempt, activeMoment);
      if (egNote) outcome = { ...outcome, detail: egNote };
    }
    if (drillSession) {
      const hasNextDrill = drillSession.index + 1 < drillSession.queue.length;
      const result = outcome.accepted ? 'solved' : 'missed';
      const solveMs = Math.max(0, Date.now() - (drillSession.startedAt || Date.now()));
      const grade = autoGradeDrill({ cleanSolve: outcome.accepted, solveMs });
      if (recordDrillAttempt(drills, drillSession, activeMoment.id, result, { fsrs: true, grade })) updateDrillsBadge();
      if (outcome.accepted) {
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
    applyContrast(settings.highContrast);
    document.body.dataset.set = settings.set;
    board.render(boardPosition(), { ...settings, flipped, animate: false, moved: false, tip });
    picker?.select(settings.set);
  }

  function renderSidebar(moves) {
    openings.hidden = study.active || state.human === 'black' || state.over || state.moves.length > 0 || engine.fen() !== initial;
    moveHistory.hidden = !openings.hidden || state.over || reviewingResult();
    $('#side-review').hidden = !moves.length || study.active || state.over;
    if (moveHistory.hidden) return;
    const scoresheet = moveHistory.querySelector('ol');
    scoreMoves(scoresheet, moves, state.moves.length, action);
    const selected = scoresheet.querySelector('[aria-current]');
    if (selected) scoresheet.scrollTop = selected.offsetTop - scoresheet.clientHeight / 2;
  }

  function winSeriesPoints(winPct, end, height, pad) {
    const span = height - 2 * pad;
    const mid = height / 2;
    const pts = winPct.map((wp, i) => [
      Math.min(100, (i / end) * 100),
      (height - pad) - (Math.max(0, Math.min(100, wp)) / 100) * span,
    ]);
    const line = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
    return { line, area: `0,${mid} ${line} ${pts[pts.length - 1][0].toFixed(2)},${mid}` };
  }

  function buildMomentPip(moment, idx, end, moves, yPct = 50) {
    const pip = el('button', 'moment-pip');
    pip.dataset.kind = moment.kind;
    pip.dataset.ply = String(moment.ply);
    pip.dataset.index = String(idx);
    pip.style.left = `${(moment.ply / end) * 100}%`;
    if (yPct !== 50) pip.style.top = `${yPct.toFixed(1)}%`;
    const moveText = moves[moment.ply] || `Move ${Math.floor(moment.ply / 2) + 1}`;
    const delta = (moment.winAfter ?? 50) - (moment.winBefore ?? 50);
    const swing = delta ? ` (${delta > 0 ? '+' : ''}${delta}%)` : '';
    const label = reviewingResult() && isReviewMistake(moment, moves[moment.ply])
      ? `${moveText} · Retry this move`
      : `${moveText} · ${moment.title}${swing}`;
    attr(pip, 'aria-label', `Key moment ${idx + 1}: ${label}`);
    pip.title = label;
    on(pip, 'click', () => exploreMoment(moment, idx));
    return pip;
  }

  function renderFolio(moves) {
    if (!folio) return;
    folio.hidden = (!study.active && state.over) || reviewingResult() || !!postgameRetry;
    if (folio.hidden) return;
    const mode = state.level === 'Local' ? 'Two players' : `Rook · ${state.level}`;
    const style = state.level === 'Local' ? 'Local board' : (state.style || 'Balanced');
    const op = state.opening ? `${state.opening.eco} · ${state.opening.name}` : '';
    $('#folio-opening').textContent = drillSession ? 'Mistake notebook' : op || mode;
    $('#folio-meta').textContent = drillSession
      ? `Drill ${drillSession.index + 1} of ${drillSession.queue.length}`
      : op ? `${mode} · ${style}` : style;
    const cal = $('#folio-cal');
    if (!(cal.hidden = !!drillSession || state.level !== 'Adaptive')) {
      cal.style.setProperty('--rating', `${Math.max(0, Math.min(100, Math.round((state.adaptive ?? adaptiveRating) / 10)))}%`);
    }
    renderFolioWarmup();
    const end = moves.length;
    const winPct = !study.variation && !drillSession ? reviewData?.winPct : null;
    const showTerrain = Boolean(folioTerrain && end > 0 && winPct?.length >= 2);
    if (folioTerrain) folioTerrain.hidden = !showTerrain;
    const moments = !study.variation && !drillSession && end > 0 ? (reviewData?.moments ?? []) : [];
    if (showTerrain) {
      const ply = state.moves.length;
      const { line, area } = winSeriesPoints(winPct, end, 28, 2);
      attr(ftLine, 'points', line);
      attr(ftWhite, 'points', area);
      attr(ftBlack, 'points', area);
      const px = Math.max(0.6, Math.min(99.4, (ply / end) * 100)).toFixed(2);
      attr(ftPlay, 'x1', px);
      attr(ftPlay, 'x2', px);
      attr(terrainPlot, 'aria-valuemax', String(end));
      attr(terrainPlot, 'aria-valuenow', String(ply));
      attr(terrainPlot, 'aria-valuetext', moves[ply - 1] || 'Starting position');
      folioExplore.hidden = !reviewData?.finished || !moments.length;
      const fKey = `${end}:${moments.map(m => `${m.ply}:${m.kind}`).join('|')}`;
      if (fKey !== renderedFolioPipsKey) {
        renderedFolioPipsKey = fKey;
        ftPips.replaceChildren(...moments.map((m, idx) => {
          const wp = winPct[Math.min(winPct.length - 1, m.ply)] ?? 50;
          const yPct = ((26 - (Math.max(0, Math.min(100, wp)) / 100) * 24) / 28) * 100;
          return buildMomentPip(m, idx, end, moves, yPct);
        }));
      }
      for (const pip of ftPips.children) {
        attr(pip, 'aria-current', String(Number(pip.dataset.ply) === ply));
        pip.dataset.solved = String(storySolved.has(Number(pip.dataset.index)));
      }
    }
    $('#folio-var').hidden = $('#folio-main').hidden = !study.variation;
    $('#folio-empty').hidden = moves.length > 0;
    folioScoresheet.hidden = !moves.length;
    scoreMoves(folioScoresheet, displayMoves(moves), state.moves.length, action);
    if (folioScoresheet.children.length) {
      const byPly = moments.length ? new Map(moments.map(m => [m.ply, m.kind])) : null;
      for (let i = 0; i < folioScoresheet.children.length; i++) {
        const btn = folioScoresheet.children[i].firstChild;
        const kind = byPly?.get(i);
        if (kind) btn.dataset.moment = kind;
        else delete btn.dataset.moment;
      }
    }
    const current = folioScoresheet.querySelector('[aria-current]');
    if (current) folioScoresheet.scrollTop = current.offsetTop - folioScoresheet.clientHeight / 2;
  }

  function renderTimeline(moves) {
    review.hidden = !study.active || Boolean(drillSession || postgameRetry);
    if (review.hidden) return;
    const ply = state.moves.length;
    const result = reviewingResult();
    review.classList.toggle('result-review', result);
    const returnLabel = result ? 'Return to result' : 'Return to game';
    reviewReturn.textContent = returnLabel;
    attr(reviewReturn, 'aria-label', returnLabel);
    inspectBtn.hidden = study.practice || Boolean(masterSession || streakSession);
    whyNotBtn.hidden = inspectBtn.hidden || !study.variation || ply <= study.fork;
    const end = moves.length;
    const openingText = state.opening ? `${state.opening.eco} · ${state.opening.name}` : '';
    const arcText = !study.variation && !study.practice && reviewData?.finished && reviewData.arc ? reviewData.arc : '';
    reviewOpening.textContent = openingText;
    reviewOpening.hidden = !openingText;
    reviewArc.textContent = arcText;
    reviewArc.hidden = !arcText;
    openingBanner.hidden = !openingText && !arcText;
    if (reviewCheckup) {
      const showCheckup = !result && !study.variation && !study.practice && !drillSession && !streakSession && !masterSession && !endgameSession && end >= 4;
      if (showCheckup) {
        const chk = engine.openingCheckup();
        if (chk && (chk.observations?.length || chk.exitNote)) {
          reviewCheckup.replaceChildren();
          reviewCheckup.append(el('strong', '', `Opening checkup · ${chk.openingName}${chk.eco ? ` (${chk.eco})` : ''}`));
          if (chk.exitNote) reviewCheckup.append(el('div', '', chk.exitNote));
          if (chk.observations?.length) {
            const ul = el('ul');
            for (const obs of chk.observations) ul.append(el('li', '', obs));
            reviewCheckup.append(ul);
          }
          if (chk.planNote) reviewCheckup.append(el('div', '', chk.planNote));
          reviewCheckup.hidden = false;
        } else {
          reviewCheckup.hidden = true;
        }
      } else {
        reviewCheckup.hidden = true;
      }
    }
    if (studyDetours) {
      studyDetours.replaceChildren();
      if (activePgnStudy && !study.variation && !study.practice && !drillSession && !streakSession) {
        const nid = ply > 0 ? activePgnStudy.mainLine?.[ply - 1] : null;
        const node = nid != null ? activePgnStudy.nodes?.[nid] : null;
        const comment = ply === 0 ? activePgnStudy.rootAnnotation?.comment : node?.comment;
        if (comment) studyDetours.append(el('span', '', comment));
        const vars = node?.variations ?? [];
        for (let vi = 0; vi < vars.length; vi++) {
          const vLine = vars[vi];
          const firstNode = vLine?.length ? activePgnStudy.nodes?.[vLine[0]] : null;
          if (!firstNode) continue;
          const pill = el('button', 'tool detour-pill', `Detour: ${firstNode.san}`);
          on(pill, 'click', () => {
            if (ply > 0 && seek(ply - 1, false)) {
              for (const vid of vLine) {
                const vn = activePgnStudy.nodes?.[vid];
                if (!vn || !engine.move(vn.from, vn.to, vn.promotion || '')) break;
              }
              study.advance();
              render({ replaced: true });
            }
          });
          studyDetours.append(pill);
        }
        studyDetours.hidden = !studyDetours.childElementCount;
      } else {
        studyDetours.hidden = true;
      }
    }
    $('#line-name').textContent = study.practice ? 'Practice' : study.variation ? 'Variation' : 'Review';
    $('#progress').textContent = `${ply} / ${end} plies`;
    for (const button of review.querySelectorAll('[data-action="first"], [data-action="previous"]')) button.disabled = !ply;
    for (const button of review.querySelectorAll('[data-action="last"], [data-action="next"]')) button.disabled = ply === end;
    review.querySelector('[data-action="main"]').hidden = !study.variation;
    review.querySelector('[data-action="practice"]').hidden = study.practice || state.over;
    scrub.max = end;
    scrub.disabled = !end;
    scrub.value = ply;
    attr(scrub, 'aria-valuetext', moves[ply - 1] || 'Starting position');
    scrub.style.setProperty('--played', `${end ? 100 * ply / end : 0}%`);

    const winPct = !study.variation && !study.practice ? reviewData?.winPct : null;
    reviewEvaluation.textContent = Number.isFinite(winPct?.[ply])
      ? `White’s chances · ${winPct[ply]}%`
      : winPct && !reviewData.finished ? 'Analyzing position…' : '';
    reviewEvaluation.hidden = !reviewEvaluation.textContent;
    if (end > 0 && winPct?.length >= 2) {
      const { line, area } = winSeriesPoints(winPct, end, 22, 1);
      attr(sparkLine, 'points', line);
      attr(sparkFill, 'points', area);
      attr(sparkBlack, 'points', area);
    } else {
      attr(sparkLine, 'points', '');
      attr(sparkFill, 'points', '');
      attr(sparkBlack, 'points', '');
    }

    const scanning = !study.variation && !study.practice && reviewData && !reviewData.finished && reviewData.total > 0;
    scanProgress.hidden = !scanning;
    if (scanning) {
      scanProgress.style.setProperty('--scanned', `${Math.min(100, (100 * reviewData.done) / reviewData.total)}%`);
    }

    const available = !study.variation && !study.practice && end > 0 ? storyMoments() : [];
    const moments = result ? postgameMoments(available, moves, reviewFocusSide) : available;
    reviewMomentsBtn.hidden = !moments.length;
    if (!reviewMomentsBtn.hidden) {
      const pick = result && selectPostgameMoment(moments, moves, reviewFocusSide);
      reviewMomentsBtn.textContent = pick ? momentAction(pick)
        : moments.length === 1 ? '1 moment' : `${moments.length} moments`;
    }
    const momentsKey = moments.map(m => `${m.ply}:${m.kind}`).join('|');
    if (momentsKey !== renderedMomentsKey) {
      renderedMomentsKey = momentsKey;
      momentPips.replaceChildren(...moments.map((moment, idx) => buildMomentPip(moment, idx, end, moves)));
    }
    for (const pip of momentPips.children) {
      attr(pip, 'aria-current', String(Number(pip.dataset.ply) === ply));
      pip.dataset.solved = String(storySolved.has(Number(pip.dataset.index)));
    }

    scoreMoves(ribbon, displayMoves(moves), ply, action);
    ribbon.querySelector('.fork')?.classList.remove('fork');
    if (study.variation) ribbon.children[study.fork]?.classList.add('fork');
    const current = ribbon.querySelector('[aria-current]');
    ribbon.scrollLeft = current ? current.offsetLeft + (current.offsetWidth - ribbon.clientWidth) / 2 : 0;
  }

  function momentAction(pick) {
    return `${pick.save ? 'See save on move' : 'Retry move'} ${pick.number}`;
  }

  function renderResult() {
    const count = Math.ceil(state.moves.length / 2);
    const length = `${count} ${count === 1 ? 'move' : 'moves'}`;
    const openingTag = state.opening ? `${state.opening.eco} · ${state.opening.name}` : '';
    if (resultHeading.textContent !== state.status) resultHeading.textContent = state.status;
    finishDetail.textContent = [length, openingTag, harvestedNotice].filter(Boolean).join(' · ');
    resultMoment = selectPostgameMoment(storyMoments(), state.moves, reviewFocusSide);
    const note = count && (resultMoment
      ? resultMoment.save
        ? `${resultMoment.entry} held the position under pressure.`
        : `Turning point · ${resultMoment.entry}`
      : reviewData && !reviewData.finished
        ? 'Finding a moment worth revisiting…'
        : 'No clear turning point found in this game.');
    if (gameArc.textContent !== (note || '')) gameArc.textContent = note || '';
    gameArc.hidden = !note;
    finishRetry.hidden = !resultMoment;
    finishReview.hidden = !count;
    finishRetry.classList.toggle('primary', !!resultMoment && !resultMoment.save);
    if (resultMoment) finishRetry.textContent = momentAction(resultMoment);
    finishReview.classList.toggle('primary', !!count && (!resultMoment || resultMoment.save));
    finishRematch.classList.toggle('primary', !count);
  }

  function clearAdviceState() {
    if (inspectMode) {
      inspectMode = false;
      activePieceRole = null;
      board.setTapHandler(null);
      attr(inspectBtn, 'aria-pressed', 'false');
    }
    cancelHint();
    stopPreview(false);
    advice.hidden = true;
    advice.classList.remove('blunder', 'threat');
    for (const n of [showIdea, showThreatBtn, showMoveBtn, playHintBtn, saveDrillBtn,
        previewLineBtn, practiceDrillBtn, mirrorDrillBtn, prevMomentBtn, nextMomentBtn, nextDrillBtn, takeBackBtn, playAnywayBtn]) {
      if (n) n.hidden = true;
    }
    adviceDismiss.hidden = false;
    retryRefutationLine = pendingBlunder = tip = null;
    threatActive = false;
    threatKeyDown = 0;
    positionBlunderPill();
  }

  function boardPosition() {
    return postgameRetry && !retryMoment ? { ...state, legal: [] } : state;
  }

  function render({ dragged = false, replaced = false, fresh = false } = {}) {
    const previous = state;
    state = engine.state();
    const changedSeat = state.human !== previous?.human;
    if (fresh) {
      history.reset();
      study.reset();
      resetReview();
      clearTrainingSessions();
      lensEnabled = false;
      planOverlayEnabled = false;
      activePgnStudy = null;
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
    if (changed || ((threatActive || inspectMode || hintFrame != null) && state.panel !== 'Closed')) {
      clearAdviceState();
      adviceBeforeThreat = null;
    }
    if (state.panel !== 'Closed') stopPreview(false);
    if (changed) {
      if (study.active && !replaced) study.advance();
      if (!study.active && (moved || previous?.over && !state.over)) resetReview();
      if (!study.active && !replaced && (state.moves.length || state.over || history.current)) history.save(state);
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
          state.adaptive = adaptiveRating;
        }
        if (state.level !== 'Local' && !isDraw && !humanWon &&
            !preferences.blunderGuard && !blunderPrompted && engine.hasGuardableBlunder()) {
          guardPromptVisible = true;
        }
      }
    }
    if (!study.active && state.over && state.moves.length) ensureReviewStarted();
    const moves = study.moves ?? state.moves;
    if (state.panel === 'More') strip.renderGameSave({ canSave: canSaveGame(), message: history.message });
    document.body.dataset.set = preferences.set;
    applyContrast(preferences.highContrast);
    board.render(boardPosition(), { ...preferences, flipped, animate, moved, tip, study: study.active, ...currentOverlays() });
    strip.render(state, {
      ...preferences, flipped, moves: displayMoves(moves), study: study.active, practice: study.practice, replaced,
      postgame: state.over && !study.active, retry: !!postgameRetry, resultStudy: reviewingResult(),
    });
    picker?.select(preferences.set);
    if (openings && (changed || moveHistory.dataset.notation !== preferences.notation)) {
      moveHistory.dataset.notation = preferences.notation;
      renderSidebar(displayMoves(moves));
    }
    renderFolio(moves);
    restart.hidden = study.active || state.over;
    playNav.title = study.originalOver ? 'Return to result' : study.active ? 'Return to game' : 'Focus the board';
    attr(playNav, 'aria-description', playNav.title);
    const section = inLesson() ? drillsBtn : playNav;
    for (const entry of [playNav, drillsBtn]) {
      if (entry === section) attr(entry, 'aria-current', 'page');
      else entry.removeAttribute('aria-current');
    }
    const showingResult = finish.hidden && state.over && !study.active;
    finish.hidden = !state.over || study.active;
    if (!finish.hidden) renderResult();
    guardPrompt.hidden = !guardPromptVisible || !state.over || study.active;
    renderTimeline(moves);
    if (showingResult) finish.scrollIntoView({ block: 'nearest' });
    else if (fresh && previous?.over) boardEl.scrollIntoView({ block: 'nearest' });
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
    positionBlunderPill();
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
    if (!state.bot || state.panel !== 'Closed' || $('dialog[open]') || document.hidden) {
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

  function handleRetryingMove(attempt, gesture) {
    const activeMoment = retryMoment;
    const priorFen = engine.fen();
    const promo = attempt.promotion || '';
    if (masterSession && activeMoment.isMaster) {
      const res = engine.gradeMaster(attempt, activeMoment);
      if (!res) return;
      const accepted = res.grade === 'Exact' || res.grade === 'EquallyStrong';
      if (!accepted) {
        retryRefutationLine = res.refutation ? [attempt, res.refutation] : null;
        showAdviceBox({
          title: res.title,
          detail: res.detail,
          reveal: true,
          canPreview: Boolean(retryRefutationLine),
          canPracticeDrill: !state.over,
          hasPrev: masterSession.keyIdx > 0,
          hasNext: masterSession.keyIdx + 1 < (masterSession.study.keyPlies?.length ?? 0),
        });
        return;
      }
      if (!engine.move(attempt.from, attempt.to, promo)) return;
      masterSession.solved = true;
      masterSession.revealed = true;
      retryMoment = null;
      render(gesture);
      const keys = masterSession.study.keyPlies ?? [];
      const hasNext = masterSession.keyIdx + 1 < keys.length;
      showAdviceBox({
        title: `${res.title} (${res.masterSan})`,
        detail: masterSession.currentNode?.comment || res.detail,
        canPracticeDrill: !state.over,
        hasPrev: masterSession.keyIdx > 0,
        hasNext,
        nextPrimary: hasNext,
        donePrimary: !hasNext,
      });
      return;
    }
    if (streakSession && activeMoment.isPuzzle) {
      const expected = streakSession.puzzle.line[streakSession.stepIndex];
      const exact = expected && attempt.from === expected.from && attempt.to === expected.to &&
        (expected.promotion || null) === (attempt.promotion || null);
      const outcome = exact ? { accepted: true, title: 'Correct!', detail: streakSession.puzzle.detail }
        : engine.checkRetry(attempt, expected);
      if (!outcome || !outcome.accepted) {
        streakSession.failed = true;
        if (streakSession.isStreak && streakSession.solved > streakBest) {
          streakBest = streakSession.solved;
          storeSet('rook.streakBest', String(streakBest));
        }
        retryRefutationLine = outcome?.refutation ? [attempt, outcome.refutation] : null;
        showAdviceBox({
          title: outcome?.title || 'Not quite',
          detail: streakSession.isStreak
            ? `${outcome?.detail || 'Try again.'} Streak paused at ${streakSession.solved}.`
            : (outcome?.detail || 'Try another move.'),
          reveal: true,
          canPreview: Boolean(retryRefutationLine),
        });
        return;
      }
      if (!engine.move(attempt.from, attempt.to, promo)) return;
      streakSession.stepIndex++;
      // An equally strong alternative can lead to a different continuation.
      const nextOpp = exact && streakSession.puzzle.line[streakSession.stepIndex];
      if (nextOpp) {
        engine.move(nextOpp.from, nextOpp.to, nextOpp.promotion || '');
        streakSession.stepIndex++;
        const nextHero = streakSession.puzzle.line[streakSession.stepIndex];
        if (nextHero) {
          retryMoment = {
            ...activeMoment, ...nextHero, fen: engine.fen(),
            line: streakSession.puzzle.line.slice(streakSession.stepIndex),
          };
          render(gesture);
          showAdviceBox({
            title: 'Keep going!',
            detail: 'Find the follow-up move.',
            reveal: true,
          });
          return;
        }
      }
      streakSession.completed = true;
      if (streakSession.isStreak && !streakSession.failed) {
        streakSession.solved++;
        if (streakSession.solved > streakBest) {
          streakBest = streakSession.solved;
          storeSet('rook.streakBest', String(streakBest));
        }
      }
      retryMoment = null;
      render(gesture);
      showAdviceBox({
        title: streakSession.isStreak
          ? `Solved · Streak ${streakSession.solved} (Best ${streakBest})`
          : `Solved · ${streakSession.puzzle.motif}`,
        detail: streakSession.puzzle.detail,
        hasNextDrill: streakSession.isStreak,
        donePrimary: !streakSession.isStreak,
      });
      return;
    }
    const outcome = engine.checkRetry(attempt, activeMoment);
    // Keep the same side to move so the player can immediately try again.
    if (postgameRetry && (!outcome || !outcome.accepted)) {
      render();
      return handleRetryOutcome(outcome ?? {
        accepted: false, title: 'Move unavailable', detail: 'Try another legal move.',
      }, null, activeMoment, attempt);
    }
    if (outcome && !outcome.accepted) return handleRetryOutcome(outcome, null, activeMoment, attempt);
    if (!engine.move(attempt.from, attempt.to, promo)) return;
    if (postgameRetry) retryMoment = null;
    render(gesture);
    if (outcome) handleRetryOutcome(outcome, priorFen, activeMoment, attempt);
  }

  function play(from, to, gesture) {
    if (postgameRetry && !retryMoment) return;
    dismissThreat();
    stopPreview(false);
    const retrying = retryMoment && study.active && !study.practice &&
      (drillSession ? !drillSession.completed
        : streakSession ? !streakSession.completed
        : masterSession ? !masterSession.solved
        : state.moves.length === retryMoment.ply);
    const promotes = state.cells[from]?.toUpperCase() === 'P' &&
      (Math.floor(to / 8) === 0 || Math.floor(to / 8) === 7) &&
      state.legal.some(([a, b]) => a === from && b === to);
    if (retrying && !promotes) {
      return handleRetryingMove({ from, to, promotion: null }, gesture);
    }
    if (!retrying && !promotes && preferences.blunderGuard && !study.active && !state.over && !state.bot) {
      const warn = engine.checkBlunder(from, to);
      if (warn) {
        pendingBlunder = {
          from: warn.from,
          to: warn.to,
          promotion: warn.promotion || '',
          refutation: warn.refutation || null,
          line: Array.isArray(warn.line) ? warn.line : null,
          gesture,
        };
        const canPreview = Boolean(warn.refutation) || (Array.isArray(warn.line) && warn.line.length >= 2);
        tip = { from: warn.from, to: warn.to, promotion: warn.promotion || '', focal: [], blunder: true };
        board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
        showAdviceBox({
          title: warn.title,
          detail: warn.detail,
          blunder: true,
          canPreview,
        });
        if (bpTitle) bpTitle.textContent = warn.title;
        if (bpPrev) bpPrev.hidden = !canPreview;
        positionBlunderPill();
        return;
      }
    }
    pendingBlunder = null;
    if (!engine.move(from, to)) return;
    if (promotes && engine.state().panel === 'Promotion') {
      pendingPromotion = { from, to, gesture };
      render(gesture);
      return;
    }
    render(gesture);
    stepResistance();
  }

  function replaceGame(imported) {
    board.cancel();
    study.reset();
    resetReview();
    clearTrainingSessions();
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

  function showGameDialog(source) {
    source?.focus({ preventScroll: true });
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
    const records = $('#records');
    const note = $('#library-note');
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
    const older = $('#older');
    older.onclick = showMore;
    showMore();
    const libDrills = $('#library-drills');
    const { total, due } = drills.counts();
    libDrills.hidden = total === 0;
    libDrills.textContent = due > 0 ? `Learn: Your mistakes (${due} due)` : 'Learn: Your mistakes';
    library.showModal();
    records.scrollTop = 0;
  }

  function historyButton(entry, note) {
    const item = el('button', 'tool record');
    const title = el('strong', '', entry.players);
    const count = Math.ceil(entry.ply / 2);
    const summary = el('span', '', `${entry.over ? entry.status : 'In progress'} · ${count} ${count === 1 ? 'move' : 'moves'}`);
    const date = el('time', '', new Date(entry.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
    if (history.current?.key === entry.key) {
      attr(item, 'aria-current', 'true');
      title.append(' · Current');
    }
    item.append(miniature(entry.board), title, summary, date);
    on(item, 'click', () => {
      if (history.load(entry)) replaceGame(false);
      else note.textContent = 'This game could not be opened. Your board is unchanged.';
    });
    return item;
  }

  function canSaveGame() {
    // The portable v1 format replays from the standard opening only.
    return !!engine.save() && !engine.pgn().includes('[SetUp "1"]');
  }

  function downloadGame(pgn) {
    const data = pgn ? engine.pgn() : engine.save();
    if (!data) return;
    const type = pgn ? 'application/x-chess-pgn' : 'application/octet-stream';
    const url = URL.createObjectURL(new Blob([data], { type }));
    const link = el('a');
    link.href = url;
    link.download = pgn ? 'Rook.pgn' : 'Rook.rook';
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyFen(source) {
    source?.focus({ preventScroll: true });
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

  on($('#copy-fen'), 'click', event => copyFen(event.currentTarget));
  on(gameFile, 'change', () => { if (gameFile.files.length) gameText.value = ''; });
  on(gameText, 'input', () => { if (gameText.value) gameFile.value = ''; });
  on(loadGame, 'click', async () => {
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
    if (loaded) {
      activePgnStudy = null;
      if (!binary && typeof data === 'string') {
        const parsed = engine.parseStudy(data);
        if (parsed?.length) activePgnStudy = parsed[0];
      }
      return replaceGame(true);
    }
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
    if (main) {
      clearTrainingSessions();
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
      const moveNum = moveNumber(study.moves ?? state.moves, retryMoment.ply);
      showAdviceBox({
        title: hasStory ? `Moment ${storyIndex + 1}/${moments.length} · Move ${moveNum}` : `Explore move ${moveNum}`,
        detail: retryMoment.nudge || 'Try another move on the board.',
        reveal: true,
        hasPrev: hasStory && storyIndex > 0,
        hasNext: hasStory && storyIndex + 1 < moments.length,
      });
    }
    const step = review.querySelector('.steps button:enabled');
    const keepFocus = review.contains(document.activeElement) || folio?.contains(document.activeElement);
    if (step && !keepFocus) step.focus({ preventScroll: true });
    if (entering) $('#game').scrollIntoView({ block: 'nearest' });
    return true;
  }

  function revealHint() {
    if (!tip || !tip.nudgeOnly) return;
    tip = { ...tip, nudgeOnly: false };
    board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    positionBlunderPill();
    showAdviceBox({
      title: tip.title,
      detail: tip.detail,
      playHint: !state.bot && !state.over,
      canPreview: Array.isArray(tip.line) && tip.line.length >= 2,
    });
    board.focus();
  }

  function showThreat() {
    if (state.bot || state.over || postgameRetry) return;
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
    positionBlunderPill();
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
    threatKeyDown = 0;
    if (!threatActive) return false;
    stopPreview(false);
    threatActive = false;
    advice.hidden = true;
    const saved = adviceBeforeThreat;
    adviceBeforeThreat = null;
    tip = saved?.tip ?? null;
    if (saved) showAdviceBox(saved.content);
    board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
    positionBlunderPill();
    return true;
  }

  function pauseForDialog() {
    dismissThreat();
    stopPreview();
    if (hintFrame != null) clearAdviceState();
    if (document.activeElement === document.body) board.focus();
    suspendReply();
    cancelReview();
  }

  function suggest(turning) {
    if (postgameRetry || (turning && inLesson())) return;
    dismissThreat();
    cancelHint();
    stopPreview(false);
    if (!turning && (state.bot || state.over)) return;
    if (state.panel !== 'Closed') engine.command('Cancel');
    if (turning) {
      if (!study.active && state.over) {
        if (resultMoment) startPostgameRetry(resultMoment.moment);
        else if (state.moves.length) action('review');
        else render();
        return;
      }
      if (reviewingResult()) {
        const moment = selectPostgameMoment(storyMoments(), reviewMovesSnapshot, reviewFocusSide);
        if (moment) startPostgameRetry(moment.moment);
        return;
      }
      const moments = storyMoments();
      if (moments.length) {
        let pick = moments.findIndex((m, i) => !storySolved.has(i) && (m.kind === 'TurningPoint' || m.kind === 'MissedChance'));
        if (pick < 0) pick = 0;
        return exploreMoment(moments[pick], pick);
      }
      const result = engine.advice(true);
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
    if (tip && tip.nudgeOnly && !advice.hidden) {
      if (state.panel !== 'Closed') render();
      return revealHint();
    }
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
    if (postgameRetry && ['undo', 'review', 'seek', 'first', 'last', 'previous', 'next', 'main', 'practice'].includes(name)) return;
    switch (name) {
      case 'new':
        board.cancel();
        action('command', 'New');
        board.focus();
        return;
      case 'command':
        if (state.panel === 'Promotion' && arg === 'Cancel') pendingPromotion = null;
        engine.command(arg);
        if (arg === 'New' && engine.state().panel === 'Closed') return render({ fresh: true });
        break;
      case 'choose': {
        const choice = state.choices[arg];
        const savedPromo = pendingPromotion;
        const retryPromo = state.panel === 'Promotion' && savedPromo &&
          retryMoment && study.active && !study.practice &&
          (drillSession ? !drillSession.completed
            : streakSession ? !streakSession.completed
            : masterSession ? !masterSession.solved
            : state.moves.length === retryMoment.ply);
        const promoLetters = ['Q', 'R', 'B', 'N'];
        const promoLetter = promoLetters[arg] ?? 'Q';
        pendingPromotion = null;
        if (retryPromo) {
          engine.command('Cancel');
          return handleRetryingMove(
            { from: savedPromo.from, to: savedPromo.to, promotion: promoLetter },
            savedPromo.gesture,
          );
        }
        if (state.panel === 'Promotion' && savedPromo && preferences.blunderGuard && !study.active && !state.over) {
          engine.command('Cancel');
          const warn = engine.checkBlunder(savedPromo.from, savedPromo.to, promoLetter);
          if (warn) {
            pendingBlunder = {
              from: warn.from,
              to: warn.to,
              promotion: promoLetter,
              refutation: warn.refutation || null,
              line: Array.isArray(warn.line) ? warn.line : null,
              gesture: savedPromo.gesture,
            };
            const canPreview = Boolean(warn.refutation) || (Array.isArray(warn.line) && warn.line.length >= 2);
            tip = { from: warn.from, to: warn.to, promotion: promoLetter, focal: [], blunder: true };
            render();
            board.render(state, { ...preferences, flipped, animate: false, moved: false, tip });
            showAdviceBox({
              title: warn.title,
              detail: warn.detail,
              blunder: true,
              canPreview,
            });
            if (bpTitle) bpTitle.textContent = warn.title;
            if (bpPrev) bpPrev.hidden = !canPreview;
            positionBlunderPill();
            return;
          }
          engine.move(savedPromo.from, savedPromo.to, promoLetter);
          render(savedPromo.gesture);
          stepResistance();
          return;
        }
        engine.choose(arg);
        const after = engine.state();
        if (after.panel === 'Closed' && (choice === 'New game' || choice === 'Random side…' ||
          (state.panel === 'ConfirmMode' && arg === 1) ||
          (state.panel === 'Options' && (after.human !== state.human || (after.level === 'Local') !== (state.level === 'Local'))))) {
          return render({ fresh: true });
        }
        render();
        if (savedPromo) stepResistance();
        return;
      }
      case 'play-anyway': {
        const saved = pendingBlunder;
        pendingBlunder = null;
        positionBlunderPill();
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
      case 'fen': return copyFen(arg);
      case 'open-game': return showGameDialog(arg);
      case 'save-drill': {
        const active = postgameRetry?.moment || retryMoment || tip;
        if (active && reviewRecord) {
          if (drills.bookmark(reviewRecord, reviewMovesSnapshot ?? study.moves ?? state.moves, active)) {
            updateDrillsBadge();
            saveDrillBtn.hidden = true;
            announcement.textContent = 'Saved to mistake notebook.';
            if (postgameRetry) (showIdea.hidden ? adviceReturn : showIdea).focus();
          }
        }
        return;
      }
      case 'next-drill': {
        if (streakSession?.isStreak) {
          startAccuracyStreak(true);
          return;
        }
        if (!drillSession) return;
        if (woodpecker) {
          const solveSec = Math.max(1, Math.round((Date.now() - (drillSession.startedAt || Date.now())) / 1000));
          const wrapped = woodpecker.advance(solveSec, !drillSession.hadMiss);
          drillSession.startedAt = Date.now();
          if (wrapped) {
            drillSession.index = 0;
            announcement.textContent = `Woodpecker cycle ${woodpecker.cycle} started (target ${woodpecker.targetSec()}s).`;
            if (!loadActiveDrill()) return action('return');
            return;
          }
        }
        drillSession.index++;
        if (drillSession.index >= drillSession.queue.length) return action('return');
        if (!loadActiveDrill()) return action('return');
        return;
      }
      case 'mirror-drill': {
        if (!endgameSession) return;
        startEndgameDrill(endgameSession.item, !endgameSession.mirrored);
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
        if (masterSession) {
          if (masterSession.keyIdx > 0) loadMasterKeyMoment(masterSession.keyIdx - 1);
          return;
        }
        const moments = storyMoments();
        if (storyIndex === null || storyIndex <= 0 || !moments.length) return;
        return exploreMoment(moments[storyIndex - 1], storyIndex - 1);
      }
      case 'next-moment': {
        if (masterSession) {
          const keys = masterSession.study.keyPlies ?? [];
          if (masterSession.keyIdx + 1 < keys.length) loadMasterKeyMoment(masterSession.keyIdx + 1);
          return;
        }
        const moments = storyMoments();
        if (storyIndex === null || storyIndex + 1 >= moments.length) return;
        return exploreMoment(moments[storyIndex + 1], storyIndex + 1);
      }
      case 'turning': return suggest(true);
      case 'reveal':
        if (postgameRetry && retryMoment) return revealPostgameRetry();
        if (masterSession && retryMoment) {
          stopPreview(false);
          masterSession.revealed = true;
          const active = retryMoment;
          retryMoment = null;
          tip = { from: active.from, to: active.to, promotion: active.promotion || '', focal: [], nudgeOnly: false };
          board.render(state, { ...preferences, flipped, animate: false, moved: false, tip, ...currentOverlays() });
          const keys = masterSession.study.keyPlies ?? [];
          const hasNext = masterSession.keyIdx + 1 < keys.length;
          showAdviceBox({
            title: `${masterSession.meta.title} · ${masterSession.currentNode?.san || 'Master move'}`,
            detail: masterSession.currentNode?.comment || active.detail,
            canPracticeDrill: !state.over,
            hasPrev: masterSession.keyIdx > 0,
            hasNext,
            nextPrimary: hasNext,
            donePrimary: !hasNext,
          });
          board.focus();
          return;
        }
        if (streakSession && retryMoment) {
          stopPreview(false);
          streakSession.completed = true;
          streakSession.failed = true;
          const active = retryMoment;
          retryMoment = null;
          retryRefutationLine = null;
          tip = { ...active, nudgeOnly: false };
          board.render(state, { ...preferences, flipped, animate: false, moved: false, tip, ...currentOverlays() });
          showAdviceBox({
            title: `${streakSession.puzzle.motif} · Answer`,
            detail: streakSession.puzzle.detail,
            canPreview: Array.isArray(active.line) && active.line.length >= 2,
            hasNextDrill: streakSession.isStreak,
            donePrimary: !streakSession.isStreak,
          });
          board.focus();
          return;
        }
        if (drillSession && retryMoment) {
          stopPreview(false);
          const active = retryMoment;
          if (recordDrillAttempt(drills, drillSession, active.id, 'revealed', { fsrs: true, grade: 'again' })) updateDrillsBadge();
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
        if (postgameRetry) return action('return');
        if (inLesson()) return action('return');
        clearAdviceState();
        retryMoment = storyIndex = solvedBaseFen = solvedLine = null;
        render();
        board.focus();
        return;
      case 'retry-again':
        if (postgameRetry) return startPostgameRetry(postgameRetry.moment);
        return;
      case 'seek': return seek(arg);
      case 'first': return seek(0);
      case 'last': return seek(study.moves.length);
      case 'previous': return seek(state.moves.length - 1);
      case 'next': return seek(state.moves.length + 1);
      case 'main': return seek(study.fork, true);
      case 'review':
        if (state.over && !study.active) {
          if (seek(state.moves.length)) {
            scrub.focus({ preventScroll: true });
            review.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        return seek(Math.max(0, state.moves.length - 1));
      case 'practice':
        stopPreview(false);
        if (state.panel !== 'Closed') engine.command('Cancel');
        if (!study.active && state.moves.length > 0) ensureReviewStarted();
        if (!study.active) originalFlip = flipped;
        if (!study.play()) return render();
        clearTrainingSessions();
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
      case 'return': {
        const returningToResult = study.originalOver;
        stopPreview(false);
        if (!study.leave()) return;
        clearTrainingSessions();
        retryMoment = null;
        storyIndex = null;
        solvedBaseFen = null;
        solvedLine = null;
        pendingPromotion = null;
        flipped = originalFlip;
        board.cancel();
        render({ replaced: true });
        if (returningToResult) {
          resultHeading.focus({ preventScroll: true });
        } else board.focus();
        return;
      }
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

  for (const button of [playNav, restart, instructions, shortcutsBtn, paletteBtn, games, drillsBtn]) {
    button.disabled = false;
  }
  function focusPlay() {
    if (openings && location.hash !== '#play') location.hash = '#play';
    if (study.active) return action('return');
    boardEl.scrollIntoView({ block: 'nearest' });
    board.focus();
  }
  on(playNav, 'click', focusPlay);

  function reviewMoves() {
    if (!study.active) return state.over ? action('review') : seek(state.moves.length);
    if (reviewingResult()) {
      scrub.focus();
      return;
    }
    strip.open('Moves');
  }

  function openHelpDialog(dialog, source) {
    if (state.panel === 'Promotion' || $('dialog[open]')) return;
    if (state.panel !== 'Closed') action('command', 'Cancel');
    source?.focus({ preventScroll: true });
    pauseForDialog();
    dialog.showModal();
  }
  on(instructions, 'click', () => openHelpDialog(help, instructions));
  on(shortcutsBtn, 'click', () => openHelpDialog(shortcutsDialog, shortcutsBtn));
  closeOnBackdrop(help);
  closeOnBackdrop(shortcutsDialog);
  function syncPosture() {
    const focus = document.body.dataset.posture === 'focus';
    attr(studioToggle, 'aria-pressed', String(focus));
    studioToggle.title = focus ? 'Switch to Studio view' : 'Switch to Focus view';
  }
  function togglePosture() {
    const focus = document.body.dataset.posture !== 'focus';
    if (focus) document.body.dataset.posture = 'focus';
    else delete document.body.dataset.posture;
    syncPosture();
    storeSet('rook.posture', focus ? 'focus' : 'studio');
  }
  syncPosture();
  on(studioToggle, 'click', togglePosture);
  on(folioWarmup, 'click', () => startDrills(null));
  updateDrillsBadge();
  on(scrub, 'input', () => seek(scrub.valueAsNumber));
  const boardEl = $('#board');
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(positionBlunderPill).observe(boardEl);
  if (terrainPlot) {
    let terrainDrag = null;
    const seekTerrain = clientX => {
      const end = (study.moves ?? state.moves).length;
      const rect = terrainPlot.getBoundingClientRect();
      if (!end || !rect.width) return;
      const target = Math.max(0, Math.min(end, Math.round(((clientX - rect.left) / rect.width) * end)));
      if (!study.active || target !== state.moves.length) seek(target);
    };
    on(terrainPlot, 'pointerdown', event => {
      if (event.button !== 0 || event.target.closest('.moment-pip')) return;
      event.preventDefault();
      terrainDrag = event.pointerId;
      try { terrainPlot.setPointerCapture(terrainDrag); } catch {}
      seekTerrain(event.clientX);
    });
    on(terrainPlot, 'pointermove', event => {
      if (terrainDrag === event.pointerId) seekTerrain(event.clientX);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      on(terrainPlot, ev, event => {
        if (terrainDrag !== event.pointerId) return;
        if (terrainPlot.hasPointerCapture?.(terrainDrag)) terrainPlot.releasePointerCapture(terrainDrag);
        terrainDrag = null;
      });
    }
    on(terrainPlot, 'keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      const end = (study.moves ?? state.moves).length;
      if (!end) return;
      let target = null;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') target = Math.max(0, state.moves.length - 1);
      else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') target = Math.min(end, state.moves.length + 1);
      else if (event.key === 'Home') target = 0;
      else if (event.key === 'End') target = end;
      if (target === null) return;
      event.preventDefault();
      seek(target);
    });
  }
  let wheelAccum = 0;
  let wheelTime = 0;
  on(boardEl, 'wheel', event => {
    const canScrub = !postgameRetry && (study.active || (state.over && state.moves.length > 0)) &&
      state.panel === 'Closed' && !$('dialog[open]');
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
  closeOnBackdrop(drillsDialog);
  closeOnBackdrop(library);
  closeOnBackdrop(gameDialog);
  closeOnBackdrop(paletteDialog);

  let commandGroups;
  let paletteItems = [];
  let paletteIndex = 0;

  function paletteCommands() {
    const { due } = drills.counts();
    const canUndo = !postgameRetry && !(state.panel === 'Promotion' ||
      (study.active && !study.practice ? !state.moves.length : !state.undo));
    const canAsk = !postgameRetry && !state.bot && !state.over;
    return [
      ['Go to', [
        [`Play · ${playNav.title}`, '', focusPlay],
        ['Learn', 'L', showDrills],
        ['Games', 'G', showHistory],
      ]],
      ['Help and display', [
        ['How to play', '', () => openHelpDialog(help)],
        !expand.hidden && [expand.title, '', () => expand.click()],
        ['Settings', ',', () => strip.open('Settings')],
        studioToggle.offsetWidth > 0 && [studioToggle.title, '', togglePosture],
        ['Keyboard shortcuts', '?', () => openHelpDialog(shortcutsDialog)],
      ]],
      ['Game', [
        !study.active && ['New game', '', () => restart.click()],
        !study.active && ['Play options', 'P', () => strip.open('Options')],
        [study.active ? 'More review tools' : 'More', 'M', () => strip.open('More')],
        !postgameRetry && (study.moves ?? state.moves).length > 0 && ['Review moves', 'R', reviewMoves],
        !postgameRetry && !reviewingResult() && !study.practice && !state.over &&
          ['Play Rook from here', '', 'practice'],
        state.over && !study.active && ['Rematch', '', 'rematch'],
        canAsk && ['Hint', 'H', 'hint'],
        canAsk && ['Show threat', 'T', 'threat'],
        canUndo && ['Undo', isMac ? '⌘Z' : 'Ctrl+Z', 'undo'],
        ['Flip board', 'F', 'flip'],
        ['Chess960: Random start', '', () => startChess960(Math.floor(Math.random() * 960))],
        ['Chess960: Standard start (#518)', '', () => startChess960(518)],
      ]],
      ['Practice', [
        due > 0 && [`Review due mistakes (${due})`, '', () => startDrills(null)],
        ['Your mistakes', '', () => showDrills('mistakes')],
        ['Puzzles', '', () => showDrills('puzzles')],
        ['Accuracy streak', '', () => startAccuracyStreak(false)],
        ['Endgames', '', () => showDrills('endgames')],
        ['Master stories', '', () => showDrills('stories')],
        ['Opening plans', '', () => showDrills('openings')],
        [`Geometry Lens: ${lensEnabled ? 'On' : 'Off'}`, '', () => { lensEnabled = !lensEnabled; render(); }],
        [`Resistance Mode: ${resistanceSession?.active ? 'On' : 'Off'}`, '', toggleResistance],
        [`Show Plan: ${planOverlayEnabled ? 'On' : 'Off'}`, '', () => { planOverlayEnabled = !planOverlayEnabled; render(); }],
      ]],
      ['Game files', [
        ['Open game…', '', showGameDialog],
        canSaveGame() && ['Save game', '', 'save-game'],
        ['Export PGN', '', () => downloadGame(true)],
        ['Copy FEN', '', copyFen],
      ]],
      ['Chess sets', [
        ...Object.keys(sets).map(set => [`Chess set: ${set}`, '', () => action('save', { set }), preferences.set === set]),
      ]],
    ];
  }

  function runPaletteItem(i) {
    const item = paletteItems[i];
    if (!item) return;
    paletteDialog.close();
    typeof item[2] === 'string' ? action(item[2]) : item[2]();
  }

  function renderPalette() {
    const words = paletteInput.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    paletteItems = [];
    paletteList.replaceChildren();
    for (const [title, commands] of commandGroups) {
      const matches = commands.filter(command => {
        if (!command) return false;
        const text = `${title} ${command[0]}`.toLowerCase().replaceAll(' ', '');
        return words.every(word => text.includes(word));
      });
      if (!matches.length) continue;
      const group = el('div', 'palette-group');
      attr(group, 'role', 'group');
      attr(group, 'aria-label', title);
      const heading = el('div', 'palette-group-title', title);
      attr(heading, 'aria-hidden', 'true');
      group.append(heading);
      for (const command of matches) {
        const index = paletteItems.push(command) - 1;
        const [label, key, , active] = command;
        const option = el('button', 'tool palette-item');
        option.id = `pal-${index}`;
        option.tabIndex = -1;
        attr(option, 'role', 'option');
        attr(option, 'aria-selected', 'false');
        const text = el('span', '', label);
        if (active) {
          const check = el('span', 'palette-check', '✓');
          attr(check, 'aria-hidden', 'true');
          attr(option, 'aria-label', `${label} (selected)`);
          text.prepend(check);
        }
        option.append(text);
        if (key) {
          const badge = el('kbd', '', key);
          attr(badge, 'aria-hidden', 'true');
          option.append(badge);
        }
        option.onclick = () => runPaletteItem(index);
        group.append(option);
      }
      paletteList.append(group);
    }
    paletteEmpty.hidden = paletteItems.length > 0;
    selectPaletteItem(0);
  }

  function selectPaletteItem(index) {
    paletteIndex = index;
    paletteList.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
    const option = $(`#pal-${index}`, paletteList);
    if (!option) {
      paletteInput.removeAttribute('aria-activedescendant');
      return;
    }
    attr(option, 'aria-selected', 'true');
    attr(paletteInput, 'aria-activedescendant', option.id);
    if (paletteDialog.open && index) option.scrollIntoView({ block: 'nearest' });
    else paletteList.scrollTop = 0;
  }

  function openPalette(source = document.activeElement, touch = false) {
    if (!state || state.panel === 'Promotion' || paletteDialog.open || $('dialog[open]')) return;
    if (state.panel !== 'Closed') action('command', 'Cancel');
    if (source !== document.body && source?.offsetWidth) source.focus({ preventScroll: true });
    else if (document.activeElement === document.body) board.focus();
    pauseForDialog();
    paletteInput.value = '';
    commandGroups = paletteCommands();
    renderPalette();
    // Let touch users browse commands without raising the software keyboard.
    paletteInput.autofocus = !touch;
    paletteDialog.showModal();
  }

  paletteBtn.onclick = event => openPalette(paletteBtn, event.pointerType === 'touch');
  paletteInput.oninput = renderPalette;
  paletteInput.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      return paletteDialog.close();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (paletteItems.length) runPaletteItem(paletteIndex);
      return;
    }
    if (!paletteItems.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (paletteIndex + (event.key === 'ArrowDown' ? 1 : -1) + paletteItems.length) % paletteItems.length;
      selectPaletteItem(next);
    }
  };
  on(games, 'click', () => {
    games.focus({ preventScroll: true });
    showHistory();
  });
  on(drillsBtn, 'click', () => {
    drillsBtn.focus({ preventScroll: true });
    showDrills();
  });
  on($('#practice-drills'), 'click', () => startDrills(null, false));
  on($('#woodpecker-btn'), 'click', () => startDrills(null, true));
  on($('#start-streak'), 'click', () => startAccuracyStreak(false));
  on($('#toggle-lens-btn'), 'click', () => {
    lensEnabled = !lensEnabled;
    renderEndgamesTab();
    render();
  });
  on($('#toggle-resistance-btn'), 'click', toggleResistance);
  on($('#toggle-plan-btn'), 'click', () => {
    planOverlayEnabled = !planOverlayEnabled;
    renderOpeningsTab();
    render();
  });
  on($('#toggle-deviations-btn'), 'click', () => {
    punishDeviations = !punishDeviations;
    renderOpeningsTab();
  });
  const learnTabs = [...drillsDialog.querySelectorAll('#dojo-tabs [role="tab"]')];
  for (const [index, tabBtn] of learnTabs.entries()) {
    on(tabBtn, 'click', () => selectLearnTab(tabBtn.dataset.tab));
    on(tabBtn, 'keydown', event => {
      const columns = learnTabs.findIndex(tab => tab.offsetTop !== learnTabs[0].offsetTop);
      const next = {
        ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: learnTabs.length - 1,
        ArrowDown: columns > 0 ? index + columns : null,
        ArrowUp: columns > 0 ? index - columns : null,
      }[event.key];
      if (next == null) return;
      event.preventDefault();
      event.stopPropagation();
      const target = learnTabs[(next + learnTabs.length) % learnTabs.length];
      selectLearnTab(target.dataset.tab, true);
    });
  }
  on($('#mistakes-browse-puzzles'), 'click', () => {
    activePuzzleMotif = '';
    selectLearnTab('puzzles', true);
  });
  on($('#library-drills'), 'click', () => {
    library.close();
    showDrills('mistakes');
  });
  on($('#library-import'), 'click', event => showGameDialog(event.currentTarget));
  for (const control of document.querySelectorAll('[data-action]')) {
    on(control, 'click', () => action(control.dataset.action));
  }
  function dismissGuardPrompt() {
    saveBlunderPrompted();
    guardPromptVisible = false;
    guardPrompt.hidden = true;
    board.focus();
  }
  on(enableGuardBtn, 'click', () => {
    preferences.blunderGuard = true;
    saveBlunderPrompted();
    guardPromptVisible = false;
    guardPrompt.hidden = true;
    storeSet('rook.display', JSON.stringify(preferences));
    announcement.textContent = 'Blunder guard is on. Change it anytime in Settings.';
    board.focus();
  });
  on(dismissGuardBtn, 'click', dismissGuardPrompt);
  on(document, 'keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
      if (!paletteDialog.open && ($('dialog[open]') || state.panel === 'Promotion')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (paletteDialog.open) paletteDialog.close();
      else if (!$('dialog[open]')) openPalette();
      return;
    }
    if (event.altKey || event.metaKey || event.ctrlKey ||
        event.target.isContentEditable || event.target.closest?.('input, textarea, select')) return;
    if (event.key === '?' && !event.repeat) {
      if (shortcutsDialog.open) {
        event.preventDefault();
        shortcutsDialog.close();
        return;
      }
      if (!$('dialog[open]')) {
        event.preventDefault();
        openHelpDialog(shortcutsDialog);
        return;
      }
    }
    if (state.panel === 'Promotion' || $('dialog[open]')) return;
    const lower = event.key.toLowerCase();
    if ((lower === 'g' || lower === 'l' || lower === 'd') && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      if (state.panel !== 'Closed') action('command', 'Cancel');
      if (lower === 'g') showHistory();
      else showDrills();
      return;
    }
    if (state.panel !== 'Closed' || event.target.closest?.('[role="radio"]')) return;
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
    if (event.key === 'Escape' && (!advice.hidden || inLesson())) {
      action('dismiss');
      return;
    }
    if (event.key === 'Escape' && !guardPrompt.hidden) {
      dismissGuardPrompt();
      return;
    }
    if (!postgameRetry && lower === 'h' && !event.repeat && !state.bot && !state.over) {
      event.preventDefault();
      event.stopPropagation();
      action('hint');
      return;
    }
    if (!postgameRetry && lower === 't' && !state.bot && !state.over) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        threatKeyDown = threatActive ? 0 : performance.now();
        action('threat');
      }
      return;
    }
    if (lower === 'f' && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      action('flip');
      return;
    }
    if (!postgameRetry && lower === 'r' && !event.repeat && (study.moves ?? state.moves).length) {
      event.preventDefault();
      event.stopPropagation();
      reviewMoves();
      return;
    }
    if (lower === 'a' && !event.repeat && (study.moves ?? state.moves).length) {
      event.preventDefault();
      event.stopPropagation();
      action('turning');
      return;
    }
    if (postgameRetry) return;
    if (study.active && (event.key === 'Home' || event.key === 'End' || event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      if (event.target.closest('#history ol, .scoresheet, #ribbon, #board, .terrain-plot')) return;
      event.preventDefault();
      event.stopPropagation();
      const end = (study.moves ?? state.moves).length;
      seek(event.key === 'Home' || event.key === 'ArrowUp' ? 0 : end);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.target.closest('#history ol, .scoresheet, #ribbon, .terrain-plot') || (event.target.closest('#board') && !event.shiftKey && !state.over)) return;
    const ply = state.moves.length + (event.key === 'ArrowLeft' ? -1 : 1);
    if (ply < 0 || ply > (study.moves ?? state.moves).length || (!study.active && !state.moves.length)) return;
    event.preventDefault();
    event.stopPropagation();
    seek(ply);
  }, true);
  on(document, 'keyup', event => {
    if (!threatKeyDown || (event.code !== 'KeyT' && event.key.toLowerCase() !== 't')) return;
    const heldMs = performance.now() - threatKeyDown;
    threatKeyDown = 0;
    if (heldMs >= 220 && threatActive) action('dismiss');
  }, true);
  on(window, 'blur', () => {
    if (threatKeyDown && threatActive && performance.now() - threatKeyDown >= 220) action('dismiss');
    threatKeyDown = 0;
  });
  if (openings) {
    for (const button of openings.querySelectorAll('button')) {
      button.disabled = false;
      on(button, 'click', () => {
        if (state.human === 'black' || state.moves.length || state.over || state.panel !== 'Closed') return;
        board.cancel();
        play(Number(button.dataset.from), Number(button.dataset.to));
        board.focus();
        $('main').scrollIntoView({ block: 'nearest' });
      });
    }
    on(window, 'hashchange', event => {
      if (location.hash === '#play' && !$('dialog[open]') && !document.activeElement.closest('#play main')) {
        board.focus();
      } else if (location.hash === '#rook' && new URL(event.oldURL).hash === '#play') {
        $('.intro a[href="#play"]')?.focus({ preventScroll: true });
      }
    });
  }
  on(restart, 'click', () => {
    board.cancel();
    action('command', 'New');
    if (state.panel === 'Closed') board.focus();
  });
  on(download, 'click', pauseForDialog);
  function resumeSearches() {
    schedule(0);
    scheduleReview();
  }
  const lifetime = new AbortController();
  for (const dialog of document.querySelectorAll('dialog')) on(dialog, 'close', resumeSearches, { signal: lifetime.signal });
  on(document, 'visibilitychange', resumeSearches, { signal: lifetime.signal });
  on(window, 'pageshow', event => {
    if (event.persisted) resumeSearches();
  });
  on(window, 'pagehide', event => {
    suspendReply();
    cancelReview();
    if (!event.persisted) {
      // Chromium can deliver visibilitychange after pagehide on reload.
      lifetime.abort();
      cancelHint();
      stopPreview(false);
      fileRequest++;
      engine.dispose();
    }
  });
  history.resume();
  render({ replaced: !!history.current });
  if (openings && location.hash === '#play' && document.activeElement === document.body) board.focus();
}

const expand = $('#expand');
if (document.fullscreenEnabled) {
  expand.hidden = false;
  on(expand, 'click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      announcement.textContent = 'Full screen is unavailable in this browser.';
    }
  });
  on(document, 'fullscreenchange', () => {
    const full = !!document.fullscreenElement;
    expand.title = full ? 'Exit full screen' : 'Full screen';
    attr(expand, 'aria-label', expand.title);
    attr($('path', expand), 'd', full
      ? 'M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4'
      : 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5');
  });
}
connectDialog(download, downloadDialog);
loadPreferences();
document.body.dataset.set = preferences.set;
unpackEngine(wasm).then(createEngine).then(start).catch(error => {
  $('#problem').hidden = false;
  console.error('Could not start Rook', error);
});
const platform = desktopPlatform(navigator);
linkDesktopRequirements(platform);
if (location.protocol !== 'file:' && downloads.length) prepareDownloads(platform);
