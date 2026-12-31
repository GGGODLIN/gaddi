import { Icon } from "@/components/icons/icon";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLoaderData, useParams } from "react-router";

import { RouteHeader } from "@/components/app-header";
import { DeliverableLinks } from "@/components/deliverable-links";
import { ChatMessageList, type ChatMessageListHandle } from "@/components/ui/chat/chat-message-list";
import { FindBar } from "@/components/find-bar";
import { StretchTextContext } from "@/components/markdown-text";
import { TranscriptView } from "@/components/transcript-view";
import { fetchHistory } from "@/lib/api";
import { hasResizeObserver } from "@/lib/env";
import { HISTORY_PAGE_SIZE, type HistoryData } from "@/lib/loaders";
import { paneSessionLog, useMuxCapability } from "@/lib/mux-capability";
import { panePath } from "@/lib/nav";
import { givenName } from "@/lib/pane-name";
import { useTabNameFirst } from "@/lib/tab-name-first";
import { setStatus } from "@/lib/status";
import { matchingIndexed, searchIndex, step, userTurnIndices } from "@/lib/transcript-search";
import type { TranscriptEntry } from "@/lib/types";
import { useRootData } from "@/lib/route-data";
import { t } from "@/lib/i18n";
import { useLocale } from "@/hooks/use-locale";
import { useNav } from "@/hooks/use-nav";
import { mirrorFont, useDisplayPrefs } from "@/hooks/use-display-prefs";
import { cn } from "@/lib/utils";
import { FOCUS_RING, HOVER_FILL } from "@/components/ui/button";

// Pane history route — the agent's own transcript, which is the ONLY conversation history a Claude
// pane can have. Its terminal runs on the alternate screen, so Herdr retains no scrollback ring at
// all and `pane.read` can never return more than the visible viewport (see bridge/transcript.ts).
//
// FETCH ALL, RENDER SOME. The whole conversation arrives in one request (measured: 1500 turns =
// 1.3 MB raw / 335 KB gzipped / 128 ms — cheap, and it's what makes find-in-history and
// jump-to-user-message work across turns you haven't scrolled to yet). What is NOT cheap is the DOM:
// 1425 turns rendered at once is ~17k nodes, and the longest log on this machine is 3244 turns, which
// would be ~39k. So the rendered window starts small and grows upward as you scroll — the data is
// already in memory, so growing it is instant and needs no network.
//
// The loader is deliberately not revalidated (`shouldRevalidate: false` in router.tsx), so the 1.5 s
// poll never re-pulls a several-hundred-turn transcript out from under the reader.

/** Why the strip is empty, in the user's terms. Each is an ordinary state, not an error. Called
 *  fresh at render time (not a module-level const) so a language switch picks up the new copy. */
function unavailableCopy() {
  return {
    disabled: t("history.unavailable.disabled"),
    "no-session": t("history.unavailable.noSession"),
    "no-log": t("history.unavailable.noLog"),
    error: t("history.unavailable.error"),
  } satisfies Record<NonNullable<HistoryData["unavailable"]>, string>;
}

/** Turns rendered on open — a few screens, so first paint stays instant on the longest threads. */
const INITIAL_RENDER = 60;
/** Turns added per upward growth step. */
const RENDER_STEP = 120;
/** Turns drawn on each side of a jump that lands outside what is drawn. */
const JUMP_CONTEXT = 30;
/** Distance from the top (or, after a far jump, the bottom) of the scroller that triggers growth, in px. */
const GROW_THRESHOLD = 800;
/** More than the list's own "at the bottom" tolerance (hooks/use-auto-scroll.ts), in px. */
const TAIL_STEP = 32;

export function HistoryRoute() {
  // SAFETY: this is the `/pane/:paneId/history` route's element and `historyLoader` returns
  // `HistoryData`; React Router types a data-mode `useLoaderData()` as `unknown`.
  const data = useLoaderData() as HistoryData;
  useLocale();
  useTabNameFirst();
  const root = useRootData();
  const { paneId = "" } = useParams();
  const nav = useNav();
  const scope = data.scope;
  // The chosen terminal font (Settings → Terminal font) — same source and same idiom as the live
  // pane mirror (components/agent-chat.tsx). This route renders the same agent transcript, just
  // scrolled back further, so it must not fall back to the app's own face while the live view
  // reflects the operator's choice.
  const { prefs } = useDisplayPrefs();
  const mirrorFace = mirrorFont(prefs.fontFamily);

  const agent =
    root.agents.find((a) => a.paneId === paneId) ??
    root.shellPanes.find((p) => p.paneId === paneId);
  // Whether an agent session log can exist here at all — a property of the multiplexer THIS PANE's
  // machine runs (M22/03), unless the pane already has a session its harness found by folder (M79).
  // See the empty-state branch below for what it changes.
  const sessionLog = paneSessionLog(useMuxCapability("agentSessionRef", scope), agent?.hasSession);

  // Pages walked back beyond the first request (only reachable on a log longer than HISTORY_PAGE_SIZE).
  const [older, setOlder] = useState<TranscriptEntry[]>([]);
  const [hasMore, setHasMore] = useState(data.hasMore);
  const [loading, setLoading] = useState(false);
  const entries = useMemo(() => {
    const all = older.length ? [...older, ...data.entries] : data.entries;
    // A turn the agent REWOUND PAST is not part of this conversation any more, so it is not part of
    // this view, this find or this jump either. Only pi can say so (`abandoned`, set by its reader
    // when a row's parent is not the row before it), and the journal KEEPS the turn rather than
    // dropping it, because a `?before=` cursor still has to resolve its uuid on the bridge. So hiding
    // is the reader's job, and it belongs here: this is the one array the view, `searchIndex`,
    // `userTurnIndices`, the render window and the paging cursor all read.
    //
    // The `some` guard keeps the array IDENTITY for every session that never forked, which is almost
    // all of them, and this value is a dependency of five memos below.
    return all.some((e) => e.abandoned === true) ? all.filter((e) => e.abandoned !== true) : all;
  }, [older, data.entries]);

  // How many of the NEWEST turns are rendered. Everything else is held in memory, unrendered.
  const [renderCount, setRenderCount] = useState(INITIAL_RENDER);
  // Newest turns NOT rendered after a far jump: the window then stands around the target and grows both
  // ways. 0 = it reaches the newest turn. Drawing everything from an old target down to the newest would
  // be thousands of turns, which is the DOM the window exists to avoid.
  const [skipNewest, setSkipNewest] = useState(0);
  const shown = useMemo(
    () => (renderCount >= entries.length && skipNewest === 0 ? entries : entries.slice(Math.max(0, entries.length - renderCount), entries.length - skipNewest)),
    [entries, renderCount, skipNewest],
  );
  const allRendered = renderCount >= entries.length;

  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The turn a find/jump landed on. Its uuid and not its index: an older page is put in front of `entries`.
  const [cursorUuid, setCursorUuid] = useState<string | null>(null);
  // Its index into `entries` (not `shown`); -1 = nowhere yet.
  const cursor = useMemo(() => (cursorUuid === null ? -1 : entries.findIndex((entry) => entry.uuid === cursorUuid)), [cursorUuid, entries]);

  // Tool output is searched too: TranscriptView unfolds a call whose output matches, so the turn a
  // jump lands on shows the hit (#618). Lowercased once per change of entries, not per keystroke.
  const searchable = useMemo(() => searchIndex(entries, { includeToolResults: true }), [entries]);
  const matches = useMemo(() => matchingIndexed(searchable, query), [searchable, query]);
  const userTurns = useMemo(() => userTurnIndices(entries), [entries]);
  const focusedUuid = cursorUuid ?? undefined;

  const listRef = useRef<ChatMessageListHandle>(null);
  // Growing upward inserts content ABOVE the viewport, which would yank what you're reading downward.
  // Note where the first turn on screen ends, and put it back there after. A turn and not the list's
  // height: after a far jump the list can grow at both ends at once, and only what lands above moves you.
  // Its bottom edge and not its top: a turn loses its speaker line when the same speaker's lands above it.
  const anchor = useRef<{ uuid: string; bottom: number } | null>(null);

  const captureAnchor = () => {
    const el = listRef.current?.getScrollElement();
    const edge = el?.getBoundingClientRect().top ?? 0;
    const first = [...(el?.querySelectorAll<HTMLElement>("[data-turn]") ?? [])].find((turn) => turn.getBoundingClientRect().bottom > edge);
    const uuid = first?.dataset.turn;
    anchor.current = first && uuid ? { uuid, bottom: first.getBoundingClientRect().bottom } : null;
  };

  /** Fetch turns older than everything held — only for logs beyond the initial request. */
  const loadOlder = useCallback(async () => {
    const oldest = entries[0]?.uuid;
    if (loading || !hasMore || !oldest) return;
    setLoading(true);
    try {
      const res = await fetchHistory(paneId, { limit: HISTORY_PAGE_SIZE, before: oldest }, scope);
      if (!res.available) {
        setHasMore(false);
        return;
      }
      // Now, not before the request: the reader may have moved on, and an empty page or a failure adds nothing.
      if (res.entries.length > 0) captureAnchor();
      setOlder((prev) => [...res.entries, ...prev]);
      setRenderCount((c) => c + res.entries.length); // keep the newly-fetched turns visible
      setHasMore(res.hasMore);
    } catch {
      setStatus(t("history.loadOlderFailed"), "error");
    } finally {
      setLoading(false);
    }
  }, [entries, hasMore, loading, paneId, scope]);

  /** Reveal more of what we already hold; only hit the network once nothing is left in memory. */
  const growUpward = useCallback(() => {
    if (!allRendered) {
      captureAnchor();
      setRenderCount((c) => Math.min(c + RENDER_STEP, entries.length));
      return;
    }
    if (hasMore) void loadOlder();
  }, [allRendered, entries.length, hasMore, loadOlder]);

  // Auto-grow as the reader approaches the top, so scrolling back through a long thread feels
  // continuous instead of requiring a tap per window.
  useEffect(() => {
    const el = listRef.current?.getScrollElement();
    if (!el) return;
    const onScroll = () => {
      if (el.scrollTop < GROW_THRESHOLD && !loading) growUpward();
      const below = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (skipNewest === 0 || below >= GROW_THRESHOLD) return;
      // At the very bottom the list follows its tail and would ride down with every turn added; step off it first.
      if (below < TAIL_STEP) el.scrollTop -= TAIL_STEP;
      else setSkipNewest((n) => Math.max(0, n - RENDER_STEP));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [growUpward, loading, skipNewest]);

  // Restore the reading position once the newly-revealed turns have painted.
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    const el = listRef.current?.getScrollElement();
    const turn = a && el?.querySelector(`[data-turn="${CSS.escape(a.uuid)}"]`);
    if (a && el && turn) el.scrollTop += turn.getBoundingClientRect().bottom - a.bottom;
  }, [shown]);

  // A far window can be shorter than a tall screen, or taller by less than the step off the tail, and then no
  // scroll ever asks for the turns below it. Both sizes change later too: a resize, tool output folding shut.
  useEffect(() => {
    const el = listRef.current?.getScrollElement();
    if (skipNewest === 0 || !el || !hasResizeObserver()) return;
    // It reports once on `observe` too, so this covers the window as the jump leaves it.
    const sizes = new ResizeObserver(() => {
      if (el.clientHeight > 0 && el.scrollHeight - el.clientHeight <= TAIL_STEP) setSkipNewest(Math.max(0, skipNewest - RENDER_STEP));
    });
    sizes.observe(el);
    for (const child of el.children) sizes.observe(child);
    return () => sizes.disconnect();
  }, [shown, skipNewest]);

  // Set by a jump that draws more turns: it leaves the tail even when its target ends up beside the newest turn.
  const leaveTail = useRef(false);
  /**
   * Send the reader to a turn by index, rendering far enough back to reach it first. React needs a
   * paint before the element exists, so the scroll runs in an effect keyed on the cursor.
   */
  const jumpTo = useCallback(
    (index: number | null) => {
      if (index === null) return;
      const needed = Math.min(entries.length - index + 10, entries.length); // a little context above the target
      const top = entries.length - renderCount;
      const bottom = entries.length - skipNewest;
      leaveTail.current = needed > renderCount;
      if (index < top - RENDER_STEP || index >= bottom) {
        setRenderCount(Math.min(entries.length - index + JUMP_CONTEXT, entries.length));
        setSkipNewest(Math.max(0, entries.length - index - 1 - JUMP_CONTEXT));
      } else setRenderCount((c) => Math.max(c, needed));
      setCursorUuid(entries[index]?.uuid ?? null);
    },
    [entries, renderCount, skipNewest],
  );

  // One landing per jump: turns drawn later (the reader scrolls on) must not pull them back to it.
  const landed = useRef<string | null>(null);
  useEffect(() => {
    if (cursorUuid === null) landed.current = null;
    if (cursorUuid === null || landed.current === cursorUuid) return;
    const el = listRef.current?.getScrollElement();
    const node = el?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(cursorUuid)}"]`);
    if (!el || !node) return;
    landed.current = cursorUuid;
    node.scrollIntoView({ block: "center" });
    // A list that follows its newest turn takes the reader back down when it or the screen changes size, so it has
    // to stop, and only `scrollToChild` stops it. Not for a target already drawn that leaves you at the newest turn anyway.
    if (!leaveTail.current && skipNewest === 0 && el.scrollHeight - el.scrollTop - el.clientHeight <= TAIL_STEP) return;
    listRef.current?.scrollToChild(node, true);
    node.scrollIntoView({ block: "center" });
  }, [cursorUuid, shown, skipNewest]);

  /**
   * The list's own "latest" button: the window goes back to the newest turns, so the bottom IS the latest.
   * Flushed, because the list scrolls right after this call and must measure those turns, not the old window.
   */
  const showLatest = () => {
    if (skipNewest === 0) return;
    flushSync(() => {
      setSkipNewest(0);
      setRenderCount(INITIAL_RENDER);
      setCursorUuid(null);
    });
  };

  // A new query invalidates the previous position, so the first Next starts from the top of the thread.
  useEffect(() => setCursorUuid(null), [query]);

  function closeFind() {
    setFindOpen(false);
    setQuery("");
    setCursorUuid(null);
  }

  // Open at the newest turn — you arrive from the live mirror, so the recent end is the continuation.
  useLayoutEffect(() => {
    listRef.current?.scrollToBottom();
  }, []);

  const title = (agent === undefined ? null : givenName(agent)) ?? agent?.workspaceLabel ?? paneId;
  const matchCursor = matches.indexOf(cursor);

  const dismissDeliverable = useRef<(() => boolean) | null>(null);
  const home = () => {
    if (dismissDeliverable.current?.() === true) return;
    nav.up(panePath(paneId, scope));
  };
  return (
    // The same column as the pane this transcript belongs to, because it is the other half of that
    // screen and one navigation away from it: it keeps the pane's width and its left edge, or the
    // page jumps sideways on the hop. So this ladder is COPIED from AgentChat's wrapper and has to
    // stay identical to it — that comment carries the reasoning, including why the pane column
    // grows past 768px on a desktop and the dashboard's does not (#166).
    // `max-w-[100dvw]` is the phone bound; each step above it only bites from its own breakpoint up,
    // where it is never the wider of the two.
    <DeliverableLinks paneId={paneId} scope={scope} dismissRef={dismissDeliverable}>
    <div className="mx-auto flex min-h-0 w-full min-w-0 max-w-[100dvw] flex-1 flex-col md:max-w-screen-md lg:max-w-screen-lg xl:max-w-screen-xl 2xl:max-w-[1400px]">
      <RouteHeader
        onHome={home}
        width="wide"
        override={
          findOpen ? (
            <FindBar
              query={query}
              onQueryChange={setQuery}
              count={matches.length}
              current={matchCursor >= 0 ? matchCursor : 0}
              onPrev={() => jumpTo(step(matches, cursor, -1))}
              onNext={() => jumpTo(step(matches, cursor, 1))}
              onClose={closeFind}
              subject={t("find.subject.history")}
            />
          ) : undefined
        }
        rightLead={
          <>
            {/* A PWA has no browser find, so the view has to provide its own. */}
            <button
              type="button"
              onClick={() => setFindOpen(true)}
              aria-label={t("history.findAria")}
              className={cn("flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors active:bg-muted/60", FOCUS_RING, HOVER_FILL)}
            >
              <Icon name="find-in-pane" className="size-4" />
            </button>
            {data.total > 0 && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length}/{data.total}
              </span>
            )}
          </>
        }
        // Explicit exit from reading mode. The Collie mark also returns to the pane, but this is a
        // full-screen reading view you deliberately entered — it should be as obvious to leave as it
        // was to open, without relying on the phone's back gesture.
        rightTrail={
          <button
            type="button"
            onClick={() => nav.up(panePath(paneId, scope))}
            aria-label={t("history.closeAria")}
            className={cn("flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors active:bg-muted/60", FOCUS_RING, HOVER_FILL)}
          >
            <Icon name="close" className="size-4" />
          </button>
        }
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Icon name="history-screen" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-semibold leading-tight">{t("history.title")}</span>
          </div>
          <div className="truncate text-xs leading-tight text-muted-foreground">{title}</div>
        </div>
      </RouteHeader>

      <div className={cn("relative min-h-0 min-w-0 flex-1", mirrorFace.className)} style={mirrorFace.style}>
        <ChatMessageList ref={listRef} clearBand={12} className="px-3 py-3" onScrollToLatest={showLatest}>
          {entries.length === 0 ? (
            <div className="px-2 py-16 text-center text-sm leading-relaxed text-muted-foreground">
              {/* The route is reachable by URL — a bookmark, a back button, an older cached bundle
                  whose entry points had not yet learned to hide. So it EXPLAINS rather than 404s
                  (M10/06). When the multiplexer keeps no agent session log at all, its own words
                  replace the generic per-pane copy: "this pane has no agent session" is true but
                  reads as something the operator could fix by starting an agent, which here they
                  cannot. Empty on Herdr, so this is exactly today's copy there. */}
              {sessionLog.capable || sessionLog.note === ""
                ? unavailableCopy()[data.unavailable ?? "no-log"]
                : sessionLog.note}
            </div>
          ) : (
            <>
              {/* Sits at the very top of what's rendered, so scrolling up reaches it naturally. The
                  auto-grow above usually gets there first; this is the explicit fallback. */}
              {!allRendered || hasMore ? (
                <button
                  type="button"
                  onClick={growUpward}
                  disabled={loading}
                  className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium text-muted-foreground transition-colors active:bg-muted/50 disabled:opacity-60"
                >
                  {loading ? (
                    <Icon name="busy" className="size-3.5 animate-spin" />
                  ) : (
                    <Icon name="load-earlier" className="size-3.5" />
                  )}
                  {loading ? t("history.loading") : t("history.loadOlder")}
                </button>
              ) : (
                <div className="mb-3 text-center text-[11px] text-muted-foreground">
                  {data.fileTruncated ? t("history.startClipped") : t("history.startOfConversation")}
                </div>
              )}
              <StretchTextContext.Provider value={prefs.stretchText}>
                <TranscriptView
                  entries={shown}
                  agent={agent?.agent}
                  query={query}
                  focusedUuid={focusedUuid}
                  scope={scope}
                />
              </StretchTextContext.Provider>
            </>
          )}
        </ChatMessageList>

        {/* Jump between the turns YOU wrote — in a thousand-turn thread those are the only landmarks
            (20 human turns in 900 is typical). Bottom-right so it's thumb-reachable and clear of the
            centred "scroll to latest" button. Hidden while find is open, which owns prev/next then. */}
        {userTurns.length > 1 && !findOpen && (
          <div className="absolute bottom-3 right-3 z-10 flex flex-col overflow-hidden rounded-md border bg-background/90 shadow-md backdrop-blur">
            <button
              type="button"
              onClick={() => jumpTo(step(userTurns, cursor, -1))}
              aria-label={t("history.prevMessageAria")}
              className="flex size-9 items-center justify-center text-muted-foreground transition-colors active:bg-muted"
            >
              <Icon name="find-prev" className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => jumpTo(step(userTurns, cursor, 1))}
              aria-label={t("history.nextMessageAria")}
              className="flex size-9 items-center justify-center border-t text-muted-foreground transition-colors active:bg-muted"
            >
              <Icon name="find-next" className="size-4" />
            </button>
          </div>
        )}
      </div>
    </div>
    </DeliverableLinks>
  );
}
