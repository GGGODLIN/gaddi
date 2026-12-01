# 9015 — A quote is taken from the Select text sheet on a touch screen

- **Status:** Accepted
- **Date:** 2026-12-01
- **Trail:** Operator decision on 2026-12-01 during the upstream 1.31.0 merge, after a side-by-side of
  fork 2.17.4 and the merge candidate at phone width · upstream commit `60559c977` (Select text opens a
  sheet; the in-place select mode is removed) · fork commit `ae46e1890` (Quote, fork 2.3.0) ·
  `web/src/components/quote-selection.tsx` (`within`) · `web/src/components/block-text-sheet.tsx` ·
  `web/src/components/block-actions-sheet.tsx` · `web/src/components/agent-chat.tsx` · fork-only divergence

## Context

The fork's Quote button puts a selected passage of one agent reply into the draft as `> ` lines. It
reads the page's selection, so it needs the reply's text to be selectable where it is drawn.

Upstream 1.30 made a pinnable Chat block take no selection at rest on a touch screen, so that a hold
always opens the block's actions sheet, and its Select text row turned selection on in place. Upstream
1.31.0 (`60559c977`) replaced that in-place mode with a second sheet holding the block's text as plain,
selectable text with a Copy all button, and deleted the in-place mode and its CSS. After the merge a
reply in the stream can no longer be selected on a phone, and the sheet is drawn outside the stream, so
the Quote button never appears on a touch screen. On a desk the block is selectable at rest and Quote
still works.

## Decision

1. **Upstream's sheet stays as it is**: hold or ⋯, then Select text, opens the text sheet; the block
   never goes into a select mode. The in-place mode is not restored.
2. **The sheet offers Quote for a reply.** While text inside the sheet's text area is selected, the same
   `QuoteSelection` button stands over the sheet's foot, scoped to that area (`within`). A tap closes
   the sheet and appends the passage to the draft as `> ` lines.
3. **The same gate as the stream's Quote.** The sheet gets `onQuote` only while the composer can take
   text (not read-only, not gone, not a saved copy, no host block, a pane with a screen). The operator's
   own turn and a tool block get no Quote.
4. **The quoted text is the sheet's text**, the block's Markdown as Copy text writes it, so a list keeps
   its `- ` and a code span its backticks. In the stream on a desk, the quote is still the text as shown.

## What we tried before

- Restoring the in-place select mode (data-selectable and its CSS) beside upstream's sheet. Declined by
  the operator on 2026-12-01: it undoes upstream's change, leaves two ways to select on a phone, and
  conflicts with every later upstream change to the sheet.
- Taking upstream's change with no Quote on a phone. Declined: Quote is how the operator answers one
  line of a long reply from the phone.

## Consequences

- On a phone, quoting takes one more step than before 1.31.0 (open the sheet first).
- A merge that changes `block-text-sheet.tsx` must keep the `QuoteSelection` mount and its `onQuote`
  plumbing through `block-actions-sheet.tsx`.
- Revisit if upstream adds its own way to quote or reply to a passage of a block.
