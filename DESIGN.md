---
name: Rook
version: alpha
description: "The Instrument: an offline chessboard for playing and studying games on desktop and in the browser."
colors:
  primary: "#FFB577"
  surface: "#191B1A"
  panel: "#292C2A"
  text: "#FFFCF4"
  secondary: "#BCBFB9"
  alert: "#FF9792"
  ink: "#101316"
  graphite:
    light: "#E3DFD2"
    dark: "#81908F"
    strip: "#1D201F"
  prism:
    light: "#D8CDFA"
    dark: "#9382BA"
    strip: "#1C1237"
  atelier:
    light: "#E9D1A8"
    dark: "#B58662"
    strip: "#35241C"
typography:
  label:
    fontFamily: "system-ui, sans-serif"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  notation:
    fontFamily: "ui-monospace, Menlo, monospace"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  coordinate:
    fontFamily: "system-ui, sans-serif"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 12px
    letterSpacing: 0px
  section:
    fontFamily: "system-ui, sans-serif"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.02em
rounded:
  square: 0px
  control: 6px
  popover: 10px
spacing:
  inset: 4px
  gap: 8px
  edge: 12px
  panel: 16px
  target: 32px
  strip: 96px
motion:
  move:
    duration: 110ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.333, 0.667, 0.667, 1)"
  reveal:
    duration: 80ms
    delay: 0ms
    timingFunction: ease-out
components:
  turn-strip:
    backgroundColor: "{colors.graphite.strip}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    height: "{spacing.strip}"
  turn-strip-prism:
    backgroundColor: "{colors.prism.strip}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    height: "{spacing.strip}"
  turn-strip-atelier:
    backgroundColor: "{colors.atelier.strip}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    height: "{spacing.strip}"
  settings-section:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.section}"
  last-move:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.secondary}"
    typography: "{typography.notation}"
  action:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "{spacing.target}"
  tool:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    size: "{spacing.target}"
  tool-hover:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
  popover:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.popover}"
    padding: "{spacing.panel}"
  history-detail:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.notation}"
  error:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.alert}"
    typography: "{typography.body}"
  square-graphite-light:
    backgroundColor: "{colors.graphite.light}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-graphite-dark:
    backgroundColor: "{colors.graphite.dark}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-prism-light:
    backgroundColor: "{colors.prism.light}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-prism-dark:
    backgroundColor: "{colors.prism.dark}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-atelier-light:
    backgroundColor: "{colors.atelier.light}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-atelier-dark:
    backgroundColor: "{colors.atelier.dark}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
---

# Rook · The Instrument

## Overview

Open Rook and move a pawn. On a fresh board you play White against **Rook · Adaptive**. If there’s a game to resume, put the pieces back where you left them. The first frame is playable either way. A single strip beneath the board answers three questions: **whose move, what just happened, who’s across the board?**

**Two rooks, one moving line.** A rook stands at each end of the strip, like the two corners of a back rank. Both seats are occupied. A short apricot line passes from one foot to the other with each move. Flip the board and the seats stay put. Cover the words and you can still tell whose turn it is.

The native desktop app and browser share the same offline game. Play Rook, pass the board between two people, or go back to the move you keep thinking about. Try the other move on this very board. One action brings the game back intact.

## Colors

**Graphite** pairs warm ivory and slate squares with ivory and matte ink pieces. A narrow highlight traces each piece’s contour. The strip is charcoal. **Prism** pairs lavender squares with coral and violet resin. **Atelier** pairs parchment and clay squares with porcelain and walnut pieces. In each pair the first piece color plays White. Use the set’s strip color behind all turn controls. Keep Settings and popovers neutral across sets.

Use `ink` for coordinates and board markings on both square tones. Give pieces continuous dark outlines, including along the base. Reserve apricot for the primary action, active switches, selection, the turn marker and keyboard focus on dark surfaces.

Use `secondary` for notation and supporting text on dark surfaces. Pair `alert` with an explanation or a check symbol. Mark the checked king and spell out check in the strip. Never rely on red alone.

## Typography

Use system text for labels and messages, and system monospace with Menlo fallback for notation, PGN and FEN. Preserve platform fallback for other scripts. Treat a token pixel as one native logical point or one CSS pixel at the default scale.

Keep “White to move” together. Give move numbers tabular widths and preserve punctuation in moves such as `23... Nfxe4+`. Set files in lowercase and ranks as upright numbers. Wrap explanations and errors. Let long positions wrap for reading without inserting line breaks in copied text.

## Layout

### First frame

Below the native title bar, start with **576 × 672 points** of content: eight 72-point squares across, eight down, then two 48-point rows. The board meets the content edges. In browser play, center the same pair beneath a compact header. Keep **Learn** and **Games** visible from play, including at narrow widths. White starts at the bottom, with a dark a1 at lower left. When playing Black, bring Black nearest. Keep every square flush with its neighbors.

Give the strip 12-point side insets and 8-point gaps. At left, a 24-point rook precedes the turn. At right, the opponent label, chevron and other rook open **Play options**. Leave the center quiet until the first move. Then make the notation itself open the timeline. Separate the second row with a fine rule. Pair each action with a familiar icon.

```text
Opening      [White] Your move                    Rook · Adaptive ⌄ [Black]
After e4     [White] Rook thinking     1. e4 ⌄    Rook · Adaptive ⌄ [Black]
As Black     [Black] Your move         1. e4 ⌄    Rook · Adaptive ⌄ [White]
Shared       [White] Black to move     1. e4 ⌄        Two players ⌄ [Black]
Desktop      Play  Learn  Games      Undo   Hint   Flip   Settings   More
Browser        Undo      Hint       Flip                  Settings    More
```

Against Rook, you sit on the left. In **Two players**, White sits on the left. Center an 18 × 2 apricot mark under the moving side’s rook, echoing the destination underline. Give the black miniature a continuous ivory keyline and a solid ivory foot so it stays distinct against charcoal. Retire the marker at game end.

### Resizing

Support a 352 × 448 native content area (44-point squares). Fit the largest square above the strip and center the pair in excess space. In a narrow browser, let the pair fill the available width and wrap study actions below. Round shared grid edges once at display scale; use those same edges for hit testing.

When labels collide, drop the Settings caption, shorten Play options to its rook and keep full notation available in **Moves**. Preserve both seats, the turn and accessible control names. Never crop an outer file or stretch squares. Center the native 320-point study panel just above the strip. Page long lists there; let browser lists scroll to keep the current move in sight.

### Settings

In the full native Settings window, use 576 × 624 points and 24-point side margins. Lead with **Chess set**. Show three 168 × 108 previews in one row, 12 points apart, with names underneath. Repeat the black knight and white rook in each set’s own shapes and colors. Follow with **Board colors**, two labeled samples of the selected palette, then **Play** with four rows. Keep **Restore defaults** at left and **Cancel** and **Done** at right. In compact and browser panels, go straight from the set previews to Play. Keep the footer reachable.

## Elevation & Depth

The board and strip lie flat. A moving piece lifts just enough to cast a shadow, then touches down. Popovers use opaque `panel` with a soft edge shadow. Leave the position visible around them. Opening Moves or Settings preserves the size and coordinates of every square.

## Shapes

Use square corners for every cell. Controls have a 6-point radius; popovers have a 10-point radius. A button's hover fill occupies its full hit area. Keep controls at least 32 points high.

**Piece brief:** Across sets, keep a broad foot, three merlons for the rook, a forward-cut knight muzzle, an open diagonal bishop slit, a five-point queen crown, a distinct king cross and a round pawn head. Keep the king within 78% of the cell height and the pawn near 58%. Center optically with a common baseline 11% above the bottom edge. At the smallest size preserve an outline of at least 1.5 points and clear space around coordinate labels.

Keep both colors uncropped on transparent 64 × 64 artboards. Reuse the playing pieces in previews and game miniatures. Use the simplified Graphite rook for both seats in every set.

## Motion & Micro-interaction

- **Select e2.** Immediately outline the square with an inset ink stroke. Mark e3 and e4 with centered dots. Use a ring around a capturable piece. Show these cues on the first input frame.
- **Move to e4.** On tap, click or keyboard confirmation, lift the pawn through a shallow arc over `move` (110 ms). On drag, track the pointer directly and settle on release. Tint e2 and e4 gently and underline the destination. Show `1. e4`, “Rook thinking” and the marker under Black together. Keep the marks until the next move.
- **Make contact.** Let knights lift a little higher on the same 110 ms beat. A captured piece yields late in the glide, on its own square even for en passant. In castling the rook slides beneath the king. For promotion, wait for the choice, then let the pawn become the chosen piece as it lands.
- **Interrupt.** Escape clears selection. An illegal drop returns the piece and leaves its legal targets visible. A new input finishes any in-flight glide immediately. Hit testing always uses the current position.
- **Open a tool.** Use `reveal` (80 ms). Pause Rook while a menu or dialog needs attention. Say “Rook to move” while paused. Dismiss immediately, return focus to the opener and resume only if the same game still awaits a reply. Nothing pulses while waiting.
- **Reduce motion.** System Reduce Motion takes precedence. Show the final position, marker, notation and last-move marks immediately. Scrubbing a scoresheet never queues a procession of glides.

## Voice & Content Strategy

Use short, sentence-case chess language. Name the player across the board **Rook**. Say “Your move” against Rook and “White to move” on a shared board. Give a result and its reason. Keep the final position in view long enough to understand it.

Coach only when asked. Name one idea, give the move and point to something the player can verify: **Develop a piece** · “Nf3 brings the knight from g1 off the back rank.” If the square is attacked, say so. Avoid grades, personality judgments, invented certainty and claims of a best move. “No clear turning point” is a useful answer.

For errors, say what survived and how to recover. “This game could not be opened. Your board is unchanged.” Preserve pasted text for correction. Reserve “Copied” for a successful clipboard write.

## Components

### Board and controls

Support click–click, drag and keyboard play. Tab enters the board as one control, arrows follow screen directions, and Space or Return selects or moves. Start focus at e2 for White and e7 for Black. Draw keyboard focus as a dashed ink inset, distinct from solid selection. Expose square, occupant, selection and legal destination to assistive technology. Announce moves, check and results once.

Place ranks at the upper left of the leftmost file and files at the lower right of the bottom rank, inset 4 points. **Flip board** reverses both axes and labels; preserve selection by square name. For promotion, name the destination and offer queen, rook, bishop and knight. Escape returns to the position before promotion.

**P** opens Play options and **M** opens More. On desktop, use **R** for Moves, **G** for Games, **F** to flip and **H** for a hint. On macOS use ⌘N for New game, ⌘Z for Undo and ⌘, for Settings. In the browser use comma for Settings and Shift+←/→ to step through moves from the board. Leave text editing shortcuts alone. Give icons names and tooltips. Keep keyboard focus visible through dialogs, paging and dismissal.

### Play and finish

The right seat groups **Rook / Two players**, difficulty, style and **White / Random / Black**. A difficulty change keeps the position. Confirm a switch that starts over, including a random draw that gives the player the same side. Undo takes back one move on a shared board; against Rook, return to the player’s decision, including taking back Rook’s reply when needed. Keep a draw offer visible beside the turn until answered. Confirm resignation.

Show the result, reason and move count. Keep the final position visible while analysis finishes. Offer **Review**, **Rematch** and **New game**. When a decision is worth revisiting, name the move number and offer a direct **Retry** action. Against Rook, choose the human’s decision. A game with no clear mistake still has a complete review. Rematch changes sides against Rook. New game keeps the chosen side, opponent and difficulty.

### Moves, games and tools

**Play** is the board. Keep **Learn** and **Games** directly accessible without a trip through Tools. **Moves** is the current scoresheet. Keep game actions and file exchange available in **More**. Use the same destination names in the interface, shortcuts and accessible labels.

- **Learn.** Lead with a playable exercise. Offer practice from the player’s games when due and a starter challenge on a fresh installation. An empty collection of mistakes must never block the first lesson. Give puzzles, endgames, stories and openings clear names. Use miniature boards that match the positions they open. Preserve the player’s game and orientation throughout practice.

- **Moves.** Start with the initial position, including an imported setup. Pair White and Black in reading order. Mark the current move and let every entry take the player to the position just after it. On desktop show six pairs per page.
- **Games.** Show recent games first. Give each row a miniature of its actual position, opponent and level, date, progress or result. Read those details as one control. Fit five rows in the native Games window and three in its inline fallback. Before the first move, say when games will appear.
- **Resume.** Save live progress locally. Native reopens the active unfinished game; an explicitly fresh board stays fresh. The browser resumes the latest readable unfinished game when storage allows. Keep completed games available for review. If saving fails, keep play available and offer PGN export.

### Study without losing the game

**Review** borrows the board. Pause the live opponent. Let the player drag through the line, jump to either end, step one move at a time or select a move by its notation. Keep the current move visible and the rest of the line intact. Show the mode, progress, **Play Rook** when available and **Return to game**. Replace the native strip with the timeline. In the browser, keep turn information above the timeline and move review controls beside the board in short landscape windows.

**Variation** begins when the player tries another move. Let either color move in turn. Stepping back preserves the moves ahead. A different move replaces only the variation’s continuation. Keep **Main line** visible beside the timeline. On desktop it restores the corresponding turn in the original score, or the end of the game if the variation ran longer. The browser returns to the fork.

**Practice** gives the player the side to move and lets Rook answer. From a finished position, step back to a playable one first.

**Return** restores the original position, full score, result or draw offer, opponent, level, side and orientation. Never autosave an experiment over its source. A delayed reply belongs only to the position that requested it. Two tabs continuing a game in different ways must leave both lines recoverable.

### Coaching

**Hint** marks a piece and gives a clue. Corner marks can point out relevant squares while the destination stays hidden. **Show move** reveals the arrow and explains what the move achieves. Keep every legal move playable. Remove the arrow on a move, dismissal or change of position.

**Blunder guard** shows the attempted move in muted apricot. Show the opponent’s reply in red only during **Preview**, after the attempted move has landed. Keep the final position clear when offering to enable the guard.

**Retry** restores the position immediately before the decision. Give a clue and keep the answer hidden until requested. After an unsuccessful attempt, leave the original position ready for another try. After a successful attempt, show the move and explain it. One action returns to the original result. Keep the evaluation chart and key moments on the review timeline, away from live play.

### Sharing

Use **PGN** for a game and **FEN** for the position on screen. Native Tools pairs **Open PGN… / Export PGN…** with **Copy FEN / Paste FEN**. The browser accepts a file or pasted PGN or FEN in **Open game…** and offers a portable `.rook` save for supported games. If clipboard access fails in the browser, leave the FEN selected for manual copying. Validate the whole import before changing the board. A canceled or unreadable import leaves the current game intact.

### Settings

The sliders icon opens Settings. Focus the selected set. Treat Graphite, Prism and Atelier as a radio group. Arrow keys change the preview. Mark the choice with an apricot outline and a check. Preview pieces, strip and square colors together on the current position.

**Show coordinates**, **Show legal moves** and **Animate moves** default on. **Move sounds** defaults off. Make each row clickable and expose its switch state to assistive technology. Hiding visual hints preserves keyboard focus, square names and legal move announcements. System Reduce Motion takes precedence over move animation.

**Move sounds** adds a short wooden contact at landing. Distinguish a quiet move, capture, castle and check. Give en passant the capture sound. Keep review steps, undo and restore silent. With sound off, every event remains clear by sight and through its announcement.

**Done** saves the preview on this device. **Cancel**, Escape and closing Settings restore the prior choices. **Restore defaults** previews Graphite and the four defaults, so Cancel can undo a reset. Return focus to the opener without changing the game or its orientation.

## Do's and Don'ts

- Do launch offline and play `1. e4` without dismissing anything. Compare stills before and after. If the rooks trade places or the underline stays put, the strip has failed.
- Do play Black, flip twice and check the seats. In Two players, verify the left rook stays White through Black’s turn.
- Do inspect both armies at 44 points in grayscale. Require 4.5:1 for coordinates, 3:1 for contours and focus, and 2:1 between squares. Recognize knight, bishop and rook at a glance.
- Do test `23... Nfxe4+`, a long scoresheet and a wrapped error at minimum width with enlarged text. Reach promotion and Return using only the keyboard.
- Do preview Prism and sounds, reset and press Escape. Repeat with Done and check the saved choices on relaunch.
- Do retry a missed mate, play a variation against Rook and return during its reply. The original score and result must survive untouched.
- Do open Learn with no saved games, start an exercise and return. Repeat with a position due for practice. Check both paths on a narrow board.
- Don’t erase a game on a failed import, announce a failed copy as successful or mistake a quiet position for proof of perfect play.
- Don’t crowd the playing board with a permanent evaluation bar, move column or decorative launch sequence.
