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
  graphite:
    light: "#CFD5D4"
    dark: "#798891"
    strip: "#15191D"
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
  invite-code:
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

Open Rook and move a pawn. The first frame is a playable chessboard. A single strip beneath it answers three questions, from left to right: **whose move, what just happened, is my friend here?** The board keeps its place as the answers change.

**The empty rook.** A rook stands at each end of the strip, like the two corners of a back rank. The one on the right is an empty outline beside “Play a friend.” When a friend joins, it fills with their piece color. The two players can see that they are sitting at the same board before either makes a move. That small change is Rook's signature.

Rook is a native desktop app written in [Blood](https://blood-lang.org/), starting on macOS. Two people can share the keyboard and mouse offline or play across the internet. Borrow the short path from launch to action from [Switchblade](https://anoma.ly/switchblade/) and the exchange of one invite code from [croc](https://github.com/schollz/croc). Local play has no sign-in, connection check or setup screen.

## Colors

**Graphite** opens with blue-gray squares, silver and black aluminum pieces and a charcoal strip. **Prism** pairs lavender squares with coral and violet resin. **Atelier** pairs parchment and clay squares with porcelain and walnut pieces. In each pair the first piece color plays White. Use the set’s strip color behind all turn controls. Keep Settings and popovers neutral across sets.

Use `ink` for coordinates and board markings on both square tones. Give pieces continuous dark outlines, including along the base. Reserve apricot for the primary action, active switches, selection, the turn marker and keyboard focus on dark surfaces.

Use `secondary` for notation and supporting text on dark surfaces. Pair `alert` with an explanation or a check symbol. On the board, put the check symbol in an ink disc beside the king; repeat “Check” in the strip. Never rely on red alone.

## Typography

Use macOS system text for labels and messages, and system monospace with Menlo fallback for moves and codes. Use the installed fonts through the platform; ship no font files. Preserve system fallback for other scripts. Treat a token pixel as one logical point at the default scale.

Keep “White to move” together. Give move numbers tabular widths and preserve punctuation in moves such as `23... Nfxe4+`. Set files in lowercase and ranks as upright numbers. Allow instructions and errors to wrap. Keep codes selectable as a whole, even when they wrap at separators.

## Layout

### First frame

Below the native title bar, start with **576 × 624 points** of content: eight 72-point squares across, eight down, then the 48-point strip. The title bar carries “Rook” and standard window controls. The board meets the content edges. White starts at the bottom, with a dark a1 at lower left. No frame, gutters between squares, sidebar or floating controls.

The strip has 12-point side insets and 8-point gaps. At left, a miniature rook precedes the turn label. At right, place the **Settings** swatch, More and **Play a friend** with the empty rook at the far edge. Before the first move, show “Settings” beside the swatch and leave the notation area empty. Moving a piece starts local play immediately. Once play begins, keep the swatch and its tooltip, drop its visible label and center the last move in the remaining space.

```text
Opening     [White] White to move      ▦ Settings   …   Play a friend [outline]
Inviting    [White] White to move      ▦ Settings   …        Waiting… [outline]
Paired      [White] Your move                   ▦   …          Friend [Black]
After e4    [White] Friend’s turn    1. e4      ▦   …          Friend [Black]
```

These examples follow the host. In local play the left rook follows the turn. Once paired, the left rook is always yours and the right rook is always your friend's, even if you flip the board. A short apricot line beneath the moving side's rook echoes the destination mark on the board. Always spell out the turn at left. Draw the empty rook in `secondary` with an open base. Close the base on arrival. Give the black miniature a continuous ivory keyline and a solid ivory foot so it stays distinct against charcoal.

### Resizing

At default text size, support a 352 × 400 content area (44-point squares). Fit the largest square above the strip, center the pair in excess space and match the strip width to the board. Round shared grid edges once at display scale; use those same edges for hit testing.

When labels collide, hide the Settings label, move notation into **More → Moves**, then put Settings in More. Keep the turn and friend action visible. At larger text sizes, move secondary tools to a second row and increase the minimum window height accordingly. Never crop an outer file or stretch squares. Anchor popovers above their control, at most 320 points wide with 12 points of clearance from the window edges. Before the first move, center the invitation between the two pawn ranks when it fits so all 32 pieces remain visible.

### Settings window

Open one native Settings window with a 576 × 624 point content area and 24-point side margins. Lead with **Chess set**. Show three 168 × 108 previews in one row, 12 points apart, with names underneath. Use the same black knight and white rook pairing in each set’s own shapes and colors. Follow with **Board colors**, then **Play** with four 48-point rows. Keep **Restore defaults** at the bottom left and **Cancel** and **Done** at the right. If space is tight, stack previews with their labels, scroll the preferences and keep the footer reachable.

## Elevation & Depth

The board and strip lie flat. Only the piece being dragged follows the pointer above the board. Popovers use the opaque panel color and a native shadow. Leave the position visible around them. Opening an invite, Settings or a move list preserves the size and coordinates of every square.

## Shapes

Use square corners for every cell. Controls have a 6-point radius; popovers have a 10-point radius. A button's hover fill occupies its full hit area. Keep controls at least 32 points high.

**Piece brief:** Across sets, keep a broad foot, three merlons for the rook, a forward-cut knight muzzle, an open diagonal bishop slit, a five-point queen crown, a distinct king cross and a round pawn head. Keep the king within 78% of the cell height and the pawn near 58%. Center optically with a common baseline 11% above the bottom edge. At the smallest size preserve an outline of at least 1.5 points and clear space around coordinate labels.

Use the editable design studies as the visual reference. Prepare uncropped, scalable vectors for both colors on transparent 64 × 64 artboards. Use the simplified Graphite rook for both seats in every set.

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

**More** contains Moves, Flip board, Undo move for local play, and New game. Confirm replacing an unfinished game. Offer the same commands in native menus. Use ⌘N for New game, ⌘Z for local undo, ⌘I for Play a friend and ⌘, for Settings. Text fields retain native editing shortcuts. Give icon controls accessible names and tooltips.

### Play a friend

Open one popover with **Invite** and **Join**. The host chooses Invite and shares a code. Present the code, **Copy code** and “Waiting for a friend.” The guest chooses Join, pastes or types a code and presses Return. Reject an invalid code inline. Allow cancellation while connecting. Keep network setup out of the invitation. The code is the only thing the two people need to exchange.

Start a fresh game when both sides confirm the connection. The host plays White, the guest Black, each with their side nearest. Keep any local game intact while pairing and restore it on return to local play. Closing the waiting popover leaves a visible **Waiting…** control to reopen it; **Cancel invite** invalidates the code. During play, **Friend** opens the game details with both colors and **Leave game**.

If contact drops, keep the last confirmed board visible and pause input. Show a pending move separately from confirmed notation. Reconcile with the friend before resuming; never replay a move twice. Confirm leaving an unfinished game. At checkmate or draw, leave the final position visible and put the result in the strip, with **New game** or **Rematch**. A rematch requires both players to accept.

### Settings

The swatch, **Rook → Settings…** and ⌘, open the same window. Focus the selected set. Treat Graphite, Prism and Atelier as a radio group. Arrow keys change the preview. Mark the choice with an apricot outline and a check beside its name. Selecting a set previews its pieces, strip and square colors on the current position. **Light** and **Dark** open color pickers for that set’s squares.

**Show coordinates**, **Show legal moves** and **Animate moves** default on. **Move sounds** defaults off. Make each row clickable and expose its switch state to assistive technology. Hiding visual hints preserves keyboard focus, square names and legal move announcements. System Reduce Motion takes precedence over move animation.

**Done** saves the preview on this device. **Cancel**, Escape and closing the window restore the settings from when it opened. **Restore defaults** previews Graphite and the four defaults, so Cancel can undo a reset. Return focus to the opener without changing the position, orientation, pending invitation or a friend’s preferences.

Require at least 4.5:1 contrast for coordinate text on each square, 3:1 for piece contours and focus indicators against their surroundings, and 2:1 between squares. Keep the last readable preview when a pair fails. Name the problem by the control, for example “Darken the dark squares to separate the files.” Keep reset reachable.

## Do's and Don'ts

- Do launch offline and play `1. e4 e5` without dismissing anything. A network wait before the first move fails this direction.
- Do compare the location of e4 before and after opening Settings, copying a code and reconnecting. It must stay fixed unless the player flips or resizes the board.
- Do preview Prism, change a square color and press Escape. The previous set and colors must return. Repeat with Done and verify the choice survives relaunch.
- Do compare three stills with motion off: an open seat, a friend playing Black and a friend reconnecting. If the filled black rook looks like an open seat, strengthen its keyline and lighten the empty outline's visual weight.
- Do inspect both armies on both square tones at 44 points, in grayscale and with reduced motion. Check the knight, bishop and rook at a glance.
- Do test `23... Nfxe4+`, enlarged text, an invalid invite and a dropped connection at minimum width. The turn and recovery action must remain reachable.
- Don't clear a local position on a failed join, show a pending move as confirmed, or let a theme change game state.
- Don't add a permanent move column, promotional surface, lobby or decorative launch sequence to the playing window.
