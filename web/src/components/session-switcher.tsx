import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons/icon";

import { cn } from "@/lib/utils";
import { FOCUS_RING } from "@/components/ui/button";
import { HEADER_PILL_TAP_TARGET } from "@/components/ui/tap-target";
import { useNav } from "@/hooks/use-nav";
import { BottomSheet } from "@/components/ui/sheet";
import { ListGroup } from "@/components/ui/list-group";
import { StatusDot } from "@/components/status-badge";
import { homePath } from "@/lib/nav";
import { sessionDisplayName } from "@/lib/hosts";
import type { Scope } from "@/lib/scope";
import { statusLabel, type SessionSummary } from "@/lib/types";
import { t, tn } from "@/lib/i18n";
import { useLocale } from "@/hooks/use-locale";
import { useLongPress } from "@/hooks/use-long-press";
import { useOrder } from "@/hooks/use-order";
import { useReorderDrag } from "@/hooks/use-reorder-drag";
import { shieldFromSheetPull } from "@/hooks/use-board-drag";
import { MoveRows, sendMove } from "@/components/move-rows";
import { canReorder, moveEdges } from "@/lib/order-move";
import { rowMenu, type RowFacts } from "@/lib/row-menu";

interface SessionSwitcherProps {
  /** The bridge's session registry (primary-first). */
  sessions: SessionSummary[];
  /** The scope currently being viewed. Only its session changes here — the host is carried through
   *  untouched, so switching sessions can never also switch machines. */
  scope: Scope;
  /** True when the home view is WIDENED — every session's panes in one list (`?all=1`). */
  viewAll: boolean;
  /**
   * This device may write to the machine whose groups these are, and the list is not a saved copy (ADR 0202): a
   * group row then takes a hold (its Move entries) and a drag, where the machine takes `POST /api/order`.
   */
  canWrite?: boolean;
  /** After a move the bridge took, so the caller can revalidate. */
  onMoved?: () => void;
}

type SessionState = "blocked" | "working" | "idle" | "unknown";

const SESSION_RANK = {
  blocked: 0,
  working: 1,
  idle: 2,
  unknown: 3,
} satisfies Record<SessionState, number>;

function sessionState(session: SessionSummary): SessionState {
  if (!session.reachable) return "unknown";
  if (session.blocked > 0) return "blocked";
  if (session.working > 0) return "working";
  return "idle";
}

function sessionStateLabel(session: SessionSummary): string {
  const state = sessionState(session);
  return state === "unknown" ? t("connection.session.unreachable") : statusLabel(state);
}

function orderedSessions(sessions: readonly SessionSummary[]): SessionSummary[] {
  return sessions.toSorted(
    (a, b) =>
      SESSION_RANK[sessionState(a)] - SESSION_RANK[sessionState(b)] ||
      Number(b.isPrimary) - Number(a.isPrimary) ||
      a.name.localeCompare(b.name),
  );
}

// Compact session switcher for the header's right cluster. Backward compatible by construction: the
// trigger renders ONLY when there's a real choice — more than one reachable session, or you're
// already on a non-primary one (so you can always get back). A single-session install shows nothing.
// The sheet lists every session; unreachable ones (crashed / stale socket) are greyed out and
// non-clickable. Selecting one navigates home in that session (primary → no `?s=`).
export function SessionSwitcher({ sessions, scope, viewAll, canWrite = false, onMoved }: SessionSwitcherProps) {
  useLocale();
  const current = scope.session;
  const [open, setOpen] = useState(false);
  const [sessionOrder, setSessionOrder] = useState<string[]>([]);
  const nav = useNav();
  // MOVE A GROUP (ADR 0202): a hold on a row opens its Move entries, and a hold then a drag moves it in the list.
  const order = useOrder(scope.host);
  const movable = canReorder({ route: order, writable: canWrite }) && sessions.length > 1;
  const names = sessions.map((s) => s.name);
  const [held, setHeld] = useState<string | null>(null);
  const reorder = useReorderDrag({
    axis: "y",
    enabled: movable,
    onMove: (id, before) => sendMove({ level: "group", id, before }, scope.host === undefined ? undefined : { host: scope.host }, onMoved),
    // The row's menu (its Move entries) opens at the lift of a still hold (hooks/use-row-hold.ts).
    onMenu: (name) => setHeld(name),
  });
  const heldEdges = held === null ? undefined : moveEdges(names, held);
  const heldFacts: RowFacts = { kind: "group" };
  if (heldEdges !== undefined) heldFacts.move = heldEdges;

  const reachableCount = sessions.filter((s) => s.reachable).length;
  const onNonPrimary = current !== undefined;
  if (reachableCount <= 1 && !onNonPrimary && !viewAll) return null;

  // The name to show on the trigger: "All sessions" when widened, else the current session — or the
  // primary when on it, by its operator label when it has one (spaces.toml), else its registry name.
  const currentSession = viewAll
    ? orderedSessions(sessions)[0]
    : sessions.find((session) => current === undefined ? session.isPrimary : session.name === current);
  const currentName = viewAll
    ? t("connection.session.all")
    : currentSession !== undefined
      ? sessionDisplayName(currentSession)
      : (current ?? "default");
  const currentState = currentSession ? sessionState(currentSession) : "unknown";
  const currentStateText = currentSession
    ? sessionStateLabel(currentSession)
    : t("connection.session.unreachable");
  const listedSessions =
    sessionOrder.length === 0
      ? orderedSessions(sessions)
      : sessionOrder
          .map((name) => sessions.find((session) => session.name === name))
          .filter((session): session is SessionSummary => session !== undefined);
  const isActive = (s: SessionSummary): boolean =>
    viewAll ? false : current === undefined ? s.isPrimary : s.name === current;

  function showSessions(): void {
    setSessionOrder(orderedSessions(sessions).map((session) => session.name));
    setOpen(true);
  }

  function select(s: SessionSummary): void {
    setOpen(false);
    if (!s.reachable) return; // unreachable rows are non-clickable (disabled), guard anyway
    const target = s.isPrimary ? undefined : s.name; // primary carries no `?s=`
    if (target === current && !viewAll) return; // already here
    // Sideways, like the machine switcher: a replace (ADR 0067).
    nav.side(homePath({ host: scope.host, session: target }));
  }

  /**
   * WIDEN. The one row here that does not pick a session: it asks for all of them at once, which is
   * a different QUESTION from the rows below it rather than a different answer to theirs.
   *
   * It navigates home carrying the ambient host and NO session. That is deliberate and it is the
   * whole reason the flag is not part of the scope: widened, `?s=` would name a session the list no
   * longer restricts itself to, so the two would contradict each other in the same url. The address
   * stays "this machine, its primary session" — which is what `bridge`, the spaces list and every
   * write with no row of its own go on using — and `?all=1` says how much of that machine to show.
   */
  function widen(): void {
    setOpen(false);
    nav.side(homePath({ host: scope.host }, { all: true }));
  }

  return (
    <>
      <button
        type="button"
        onClick={showSessions}
        aria-label={
          viewAll
            ? t("connection.session.allAria")
            : t("connection.session.aria", { name: currentName })
        }
        // Bordered, not filled, and deliberately identical to the server pill beside it. The
        // bg-muted this used to carry was invisible by accident: the header was bg-muted too, so the
        // fill painted nothing. The header is bg-background now, which made a 1.09:1 (light) /
        // 1.31:1 (dark) smudge suddenly visible — a fill too weak to be a surface and too present to
        // be nothing. A component's edge is --border (1.16:1 light / 1.33:1 dark), which is the
        // treatment the sibling trigger already used.
        className={cn(
          "flex min-w-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent active:scale-95",
          FOCUS_RING,
          HEADER_PILL_TAP_TARGET,
        )}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          <StatusDot status={currentState} label={currentStateText} />
        </span>
        <span className="min-w-0 max-w-[7rem] truncate">{currentName}</span>
      </button>

      {/* Portal to document.body so the sheet's `fixed inset-0` always resolves against the viewport,
          not an ancestor: any transform / filter / backdrop-filter on the app header (it has carried a
          backdrop-blur before) would make it the containing block and clip the sheet to the header band. */}
      {createPortal(
        <BottomSheet open={open} onClose={() => setOpen(false)} title={t("connection.session.title")}>
          <ListGroup as="ul" {...reorder} className="overflow-hidden">
            {/* FIRST, above the sessions rather than among them. A session name answers "which one";
                this answers "do I have to choose at all", and putting it in the list would make
                "All sessions" look like a session called that. The Check and the inset rail are the
                same marks the rows below use, so "where am I" reads identically either way. */}
            <li>
              <button
                type="button"
                onClick={widen}
                aria-current={viewAll ? "true" : undefined}
                className={cn(
                  "flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors",
                  viewAll
                    ? "shadow-[var(--edge-accent)_var(--primary),var(--edge-shadow)]"
                    : "hover:bg-accent active:bg-accent",
                )}
              >
                <Icon name="session" className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {t("connection.session.all")}
                  </span>
                  <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                    {t("connection.session.allDescription")}
                  </span>
                </div>
                {viewAll && <Icon name="selected" className="size-4 shrink-0 text-primary" />}
              </button>
            </li>
            {listedSessions.map((s) => {
              const active = isActive(s);
              const state = sessionState(s);
              const stateText = sessionStateLabel(s);
              // The label is display-only; the row still selects by `s.name`.
              const shown = sessionDisplayName(s);
              return (
                <GroupRow key={s.name} name={s.name} onHold={movable ? () => setHeld(s.name) : undefined}>
                  <button
                    type="button"
                    disabled={!s.reachable}
                    onClick={() => select(s)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors",
                      active
                        ? "shadow-[var(--edge-accent)_var(--primary),var(--edge-shadow)]"
                        : "hover:bg-accent active:bg-accent",
                      !s.reachable && "cursor-not-allowed opacity-50 hover:bg-transparent",
                    )}
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      <StatusDot status={state} label={stateText} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{shown}</span>
                        {s.isPrimary && (
                          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium label-caps text-muted-foreground">
                            {t("connection.session.primary")}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex min-h-5 items-center gap-1.5 text-[11px] leading-none text-muted-foreground">
                        {s.blocked > 0 && (
                          <span className="rounded-md border border-status-blocked/30 bg-status-blocked/15 px-1.5 py-0.5 text-[10px] font-medium text-status-blocked">
                            {tn("status.count.needsYou", s.blocked)}
                          </span>
                        )}
                        {s.working > 0 && (
                          <span className="rounded-md border border-status-working/30 bg-status-working/15 px-1.5 py-0.5 text-[10px] font-medium text-status-working">
                            {tn("status.count.working", s.working)}
                          </span>
                        )}
                        {s.blocked === 0 && s.working === 0 && <span>{stateText}</span>}
                      </div>
                      {/* A labelled row keeps its registry name underneath, in mono: it is the
                          machine's identifier (the folder the session lives in), the one a
                          `?s=` link and the terminal both spell. */}
                      {shown !== s.name && (
                        <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground">
                          {s.name}
                        </span>
                      )}
                    </div>
                    {active && <Icon name="selected" className="size-4 shrink-0 text-primary" />}
                  </button>
                </GroupRow>
              );
            })}
          </ListGroup>
        </BottomSheet>,
        document.body,
      )}
      {/* A group row's menu (the row menu table, kind `group`): its Move entries, nothing else. */}
      {createPortal(
        <BottomSheet open={held !== null} onClose={() => setHeld(null)} title={held ?? ""}>
          {held !== null && (
            <div className="flex flex-col gap-1">
              <MoveRows
                menu={rowMenu(heldFacts)}
                level="group"
                id={held}
                ids={names}
                axis="y"
                scope={scope.host === undefined ? undefined : { host: scope.host }}
                onClose={() => setHeld(null)}
                onMoved={onMoved}
              />
            </div>
          )}
        </BottomSheet>,
        document.body,
      )}
    </>
  );
}

/**
 * One group row of the sheet: the row's hold opens its Move entries, and the row is a place a drag starts
 * (`data-order-key`). The row keeps the sheet's pull-to-close off itself only while it can move, so a drag does not
 * close the sheet (hooks/use-board-drag.ts `shieldFromSheetPull`).
 */
function GroupRow({ name, onHold, children }: { name: string; onHold: (() => void) | undefined; children: ReactNode }) {
  const hold = useLongPress(onHold);
  const shielded = useRef(false);
  return (
    <li
      {...hold}
      data-order-key={onHold === undefined ? undefined : name}
      ref={(el) => {
        if (el === null || onHold === undefined || shielded.current) return;
        shielded.current = true;
        shieldFromSheetPull(el);
      }}
    >
      {children}
    </li>
  );
}
