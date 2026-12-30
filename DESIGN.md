---
name: Rook
version: alpha
description: "The Instrument: a native desktop chessboard for quick local games and code-based play with a friend."
colors:
  primary: "#FFB577"
  surface: "#191B1E"
  panel: "#272A2E"
  text: "#FFFCF4"
  secondary: "#B6BDC5"
  alert: "#FF9792"
  ink: "#101316"
  slate:
    light: "#CFD9DB"
    dark: "#74878F"
  walnut:
    light: "#E7D5B5"
    dark: "#A07D62"
  sage:
    light: "#D4DFCC"
    dark: "#7A8B70"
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
  strip: 48px
motion:
  move:
    duration: 110ms
    delay: 0ms
    timingFunction: ease-out
  reveal:
    duration: 80ms
    delay: 0ms
    timingFunction: ease-out
components:
  turn-strip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    height: "{spacing.strip}"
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
  invite-code:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.notation}"
  error:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.alert}"
    typography: "{typography.body}"
  square-slate-light:
    backgroundColor: "{colors.slate.light}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-slate-dark:
    backgroundColor: "{colors.slate.dark}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-walnut-light:
    backgroundColor: "{colors.walnut.light}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-walnut-dark:
    backgroundColor: "{colors.walnut.dark}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-sage-light:
    backgroundColor: "{colors.sage.light}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
  square-sage-dark:
    backgroundColor: "{colors.sage.dark}"
    textColor: "{colors.ink}"
    typography: "{typography.coordinate}"
    rounded: "{rounded.square}"
---

# Rook · The Instrument

## Overview

Open Rook and move a pawn. The first frame is a playable chessboard. A single strip beneath it answers three questions, from left to right: **whose move, what just happened, is my friend here?** The board keeps its place as the answers change.

**The empty rook.** A rook stands at each end of the strip, like the two corners of a back rank. The one on the right is an empty outline beside “Play a friend.” When a friend joins, it fills with their piece color. The two players can see that they are sitting at the same board before either makes a move. That small change is Rook's signature.

Rook is a native desktop app written in [Blood](https://blood-lang.org/), starting on macOS. Two people can share the keyboard and mouse offline or play across the internet. Borrow the short path from launch to action from [Switchblade](https://anoma.ly/switchblade/) and the exchange of one invite code from [croc](https://github.com/schollz/croc). Local play has no sign-in, connection check or setup screen.

## Colors

**Slate** opens with cool blue-gray squares, ivory and near-black pieces, and a charcoal strip. Warm apricot marks the primary action in a popover and keyboard focus on dark surfaces. Keep the resting strip neutral so the pieces hold the eye.

**Walnut** pairs parchment with clay. **Sage** pairs pale green with olive. Each preset replaces the two square colors. Keep the same piece outlines, typography and control positions. Use `ink` for coordinates and board markings on both square tones. Use `text` for White's fill and `ink` for Black's. Give White a continuous ink outline, including along the base.

Use `secondary` for notation and supporting text on dark surfaces. Pair `alert` with an explanation or a check symbol. On the board, put the check symbol in an ink disc beside the king; repeat “Check” in the strip. Never rely on red alone.

## Typography

Use macOS system text for labels and messages, and system monospace with Menlo fallback for moves and codes. Use the installed fonts through the platform; ship no font files. Preserve system fallback for other scripts. Treat a token pixel as one logical point at the default scale.

Keep “White to move” together. Give move numbers tabular widths and preserve punctuation in moves such as `23... Nfxe4+`. Set files in lowercase and ranks as upright numbers. Allow instructions and errors to wrap. Keep codes selectable as a whole, even when they wrap at separators.

## Layout

### First frame

Below the native title bar, start with **576 × 624 points** of content: eight 72-point squares across, eight down, then the 48-point strip. The title bar carries “Rook” and standard window controls. The board meets the content edges. White starts at the bottom, with a dark a1 at lower left. No frame, gutters between squares, sidebar or floating controls.

The strip has 12-point side insets and 8-point gaps. At left, a miniature rook precedes the turn label. At right, place a four-square theme swatch, a More button and **Play a friend** with the empty rook at the far edge. Center the last move in the remaining space. Leave that space empty before the first move.

```text
Opening     [White] White to move               ▦   …   Play a friend [outline]
Inviting    [White] White to move               ▦   …        Waiting… [outline]
Paired      [White] Your move                   ▦   …          Friend [Black]
After e4    [White] Friend’s turn    1. e4      ▦   …          Friend [Black]
```

These examples follow the host. In local play the left rook follows the turn. Once paired, the left rook is always yours and the right rook is always your friend's, even if you flip the board. A short apricot line beneath the moving side's rook echoes the destination mark on the board. Always spell out the turn at left. Draw the empty rook in `secondary` with an open base. Close the base on arrival. Give the black miniature a continuous ivory keyline and a solid ivory foot so it stays distinct against charcoal.

### Resizing

At default text size, support a 352 × 400 content area (44-point squares). Fit the largest square above the strip, center the pair in excess space and match the strip width to the board. Round shared grid edges once at display scale; use those same edges for hit testing.

When labels collide, move notation into **More → Moves** first, then put Appearance in More. Keep the turn and friend action visible. At larger text sizes, move secondary tools to a second row and increase the minimum window height accordingly. Never crop an outer file or stretch squares. Anchor popovers above their control, at most 320 points wide with 12 points of clearance from the window edges.

## Elevation & Depth

The board and strip lie flat. Only the piece being dragged follows the pointer above the board. Popovers use the opaque panel color and a native shadow. Leave the position visible around them. Opening an invite, theme picker or move list preserves the size and coordinates of every square.

## Shapes

Use square corners for every cell. Controls have a 6-point radius; popovers have a 10-point radius. A button's hover fill occupies its full hit area. Keep controls at least 32 points high.

**Piece brief:** commission or draw an original set of six flat vector silhouettes. Use a common broad foot, three square merlons for the rook, a forward-cut knight muzzle, an open diagonal bishop slit, a five-point queen crown, a distinct king cross and a round pawn head. Reuse the rook silhouette in the strip. Keep the king within 78% of the cell height and the pawn near 58%. Center optically with a common baseline 11% above the bottom edge. At the smallest size preserve an outline of at least 1.5 points and clear space around coordinate labels.

Keep editable paths on transparent 64 × 64 artboards and deliver uncropped, scalable vectors for both colors. Simplify the rook's foot for its 16-point use. No piece assets are supplied yet; clear usage rights before bundling any third-party substitute.

## Motion & Micro-interaction

- **Select e2.** Immediately outline the square with an inset ink stroke. Mark e3 and e4 with centered dots. Use a ring around a capturable piece. Show these cues on the first input frame.
- **Move to e4.** On click or keyboard confirmation, glide the pawn for `move`. On drag, track the pointer directly and settle on release. Replace the selection with two short ink corner marks on the origin and a solid underline on the destination. Show `1. e4` and “Black to move” together. These marks survive until the next move.
- **Interrupt.** Escape clears selection. An illegal drop returns the piece and leaves its legal targets visible. A new input finishes any in-flight glide immediately. Hit testing always uses the current position.
- **Meet at the board.** After both players connect, fill the empty rook from foot to crown over `move` and replace “Waiting…” with “Friend.” Keep the outer edge still. Announce “Friend joined. You play White” or the matching color. Under Reduce Motion, switch the fill and text in one frame. If the connection drops, keep the seat filled and show “Reconnecting…” until the game resumes or someone leaves.
- **Open a tool.** Fade in with `reveal`. Dismiss immediately and return focus to the opener. Under Reduce Motion, show all final states immediately, retaining the last-move marks. Nothing pulses while waiting.

## Voice & Content Strategy

Use brief, sentence-case chess language. Local turns name a color; online turns say “Your move” or “Friend’s turn.” Use “Invite,” “Join,” “Copy code” and “Cancel invite.” Reserve “Copied” for a successful clipboard write. Example code for layout only: `lake-rook-72`.

Say what happened and give the next action. “Couldn’t join. Check the code and try again.” Preserve the field. “Connection lost. Reconnecting…” means a retry is underway. When retries stop, show “Still offline” with **Retry** and **Leave game**. Keep the code out of window titles and notifications.

## Components

### Board and controls

Support click–click, drag and keyboard play. Tab enters the board as one control, arrows follow screen directions, and Space or Return selects or moves. Start focus at e2 for White and e7 for Black. Draw keyboard focus as a dashed ink inset, distinct from solid selection. Expose square, occupant, selection and legal destination to assistive technology. Announce moves, check and results once.

Place ranks at the upper left of the leftmost file and files at the lower right of the bottom rank, inset 4 points. **Flip board** reverses both axes and labels; preserve selection by square name. For promotion, anchor four labeled piece choices to the destination. Escape returns to the position before promotion.

**More** contains Moves, Flip board, Undo move for local play, and New game. Confirm replacing an unfinished game. Offer the same commands in native menus. Use ⌘N for New game, ⌘Z for local undo, ⌘I for Play a friend and ⌘, for Appearance. Text fields retain native editing shortcuts. Give icon controls accessible names and tooltips.

### Play a friend

Open one popover with **Invite** and **Join**. The host chooses Invite and shares a code. Present the code, **Copy code** and “Waiting for a friend.” The guest chooses Join, pastes or types a code and presses Return. Reject an invalid code inline. Allow cancellation while connecting. Keep network setup out of the invitation. The code is the only thing the two people need to exchange.

Start a fresh game when both sides confirm the connection. The host plays White, the guest Black, each with their side nearest. Keep any local game intact while pairing and restore it on return to local play. Closing the waiting popover leaves a visible **Waiting…** control to reopen it; **Cancel invite** invalidates the code. During play, **Friend** opens the game details with both colors and **Leave game**.

If contact drops, keep the last confirmed board visible and pause input. Show a pending move separately from confirmed notation. Reconcile with the friend before resuming; never replay a move twice. Confirm leaving an unfinished game. At checkmate or draw, leave the final position visible and put the result in the strip, with **New game** or **Rematch**. A rematch requires both players to accept.

### Appearance

The swatch opens **Appearance**. Show Slate, Walnut and Sage as labeled two-by-two samples with a checkmark on the active choice. **Custom** exposes the light and dark square colors. Preview changes on the current position. **Done** saves on this device; Escape restores the previous palette. **Reset to Slate** restores the default. A friend's board stays independent.

Require at least 4.5:1 contrast for coordinate text on each square, 3:1 for piece contours and focus indicators against their surroundings, and 2:1 between squares. Keep the last readable preview when a pair fails. Name the problem by the control, for example “Darken the dark squares to separate the files.” Keep reset reachable.

## Do's and Don'ts

- Do launch offline and play `1. e4 e5` without dismissing anything. A network wait before the first move fails this direction.
- Do compare the location of e4 before and after opening Appearance, copying a code and reconnecting. It must stay fixed unless the player flips or resizes the board.
- Do compare three stills with motion off: an open seat, a friend playing Black and a friend reconnecting. If the filled black rook looks like an open seat, strengthen its keyline and lighten the empty outline's visual weight.
- Do inspect both armies on both square tones at 44 points, in grayscale and with reduced motion. Check the knight, bishop and rook at a glance.
- Do test `23... Nfxe4+`, enlarged text, an invalid invite and a dropped connection at minimum width. The turn and recovery action must remain reachable.
- Don't clear a local position on a failed join, show a pending move as confirmed, or let a theme change game state.
- Don't add a permanent move column, promotional surface, lobby or decorative launch sequence to the playing window.
