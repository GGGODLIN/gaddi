import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "@/lib/api";
import { ROOT_ROUTE_ID } from "@/lib/loaders";
import { withHeaderHost } from "@/test/header-host";
import { HistoryRoute } from "./history";

// Where the reader ends up after a far jump, on a small layout model, because jsdom lays nothing out: every drawn
// turn has a height, and a frame runs the scroll event first and the ResizeObserver after it, as a browser does.
let screenHeight = 780;
let heightOf: (turn: number) => number = () => 44;
let ownEvery = 100;
let top = 0;
let scrolled = false;
let lastSizes = [0, 0];
/** Tells its callback only about elements it was given, and once about each new one, as a browser does. */
interface Watcher { run: () => void; seen: Set<Element>; fresh: boolean }
let watchers: Watcher[] = [];

const list = () => document.querySelector<HTMLElement>(".overflow-y-auto")!;
const turnsDrawn = () => [...list().querySelectorAll<HTMLElement>("[data-turn]")];
const numberOf = (el: HTMLElement) => Number(el.dataset.turn!.slice(1));
// The turns drawn are one run of numbers, so the first one says where each stands. Measured again only when the
// document changed: jsdom keeps the length of a live collection until then.
let measured = { first: 0, size: -1, offsets: [0] };
/** Top edge of every drawn turn from the top of the content, and the bottom edge of the last one. */
function layout(): typeof measured {
  const size = list().getElementsByTagName("*").length;
  const start = list().querySelector<HTMLElement>("[data-turn]");
  const first = start === null ? 0 : numberOf(start);
  if (measured.size !== size || measured.first !== first) {
    const offsets = [0];
    const drawn = turnsDrawn().length;
    for (let i = 0; i < drawn; i++) offsets.push(offsets[i]! + heightOf(first + i));
    measured = { first, size, offsets };
  }
  return measured;
}
const offsetOf = (el: HTMLElement) => {
  const { first, offsets } = layout();
  return offsets[numberOf(el) - first]!;
};
const total = () => Math.max(screenHeight, layout().offsets.at(-1)!);
const clamp = (v: number) => Math.max(0, Math.min(v, total() - screenHeight));
const isList = (el: Element) => el.classList.contains("overflow-y-auto");

const saved = new Map<string, PropertyDescriptor | undefined>();
function stub(name: string, descriptor: PropertyDescriptor): void {
  saved.set(name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, ...descriptor });
}
function scrollList(v: number): void {
  const next = clamp(v);
  if (next !== clamp(top)) scrolled = true;
  top = next;
}

beforeEach(() => {
  screenHeight = 780;
  heightOf = () => 44;
  ownEvery = 100;
  top = 0;
  scrolled = false;
  lastSizes = [0, 0];
  measured = { first: 0, size: -1, offsets: [0] };
  watchers = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly watcher: Watcher;
      constructor(run: () => void) {
        this.watcher = { run, seen: new Set(), fresh: false };
        watchers.push(this.watcher);
      }
      observe(el: Element) {
        this.watcher.seen.add(el);
        this.watcher.fresh = true;
      }
      unobserve() {}
      disconnect() {
        watchers = watchers.filter((other) => other !== this.watcher);
      }
    },
  );
  stub("scrollHeight", { get(this: HTMLElement) { return isList(this) ? total() : 0; } });
  stub("clientHeight", { get(this: HTMLElement) { return isList(this) ? screenHeight : 0; } });
  stub("scrollTop", {
    get(this: HTMLElement) { return isList(this) ? clamp(top) : 0; },
    set(this: HTMLElement, v: number) { if (isList(this)) scrollList(v); },
  });
  stub("scrollTo", { value(this: HTMLElement, to: { top: number }) { if (isList(this)) scrollList(to.top); } });
  stub("scrollIntoView", {
    value(this: HTMLElement) {
      scrollList(offsetOf(this) + heightOf(numberOf(this)) / 2 - screenHeight / 2);
    },
  });
  stub("getBoundingClientRect", {
    value(this: HTMLElement) {
      if (this.dataset.turn === undefined) return new DOMRect(0, 0, 300, screenHeight);
      return new DOMRect(0, offsetOf(this) - clamp(top), 300, heightOf(numberOf(this)));
    },
  });
});

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, name);
  }
  saved.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function frames(n = 12): Promise<void> {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      if (clamp(top) !== top) scrollList(top);
      if (scrolled) {
        scrolled = false;
        list().dispatchEvent(new Event("scroll"));
      }
      const sizes = [screenHeight, layout().offsets.at(-1)!];
      const [screenChanged, turnsChanged] = sizes.map((size, side) => size !== lastSizes[side]);
      lastSizes = sizes;
      for (const watcher of watchers) {
        const told = [...watcher.seen].some((el) => (el === list() ? screenChanged : turnsChanged && el.querySelector("[data-turn]") !== null));
        if (told || watcher.fresh) watcher.run();
        watcher.fresh = false;
      }
      await Promise.resolve();
    });
  }
}

/** Six hundred turns, every `ownEvery`th one yours. */
async function openHistory(hasMore = false): Promise<void> {
  const entries = Array.from({ length: 600 }, (_, i) => ({
    uuid: `m${i}`,
    ts: "",
    role: i % ownEvery === 0 ? ("user" as const) : ("assistant" as const),
    parts: [{ kind: "text" as const, text: `turn ${i}` }],
  }));
  const home = { bridge: "connected", agents: [], shellPanes: [], workspaces: [], tabs: [], sessions: [], servers: [], ts: 0, scope: {}, viewAll: false, snoozedUntil: null, error: false, authError: false };
  const router = createMemoryRouter(
    [
      {
        id: ROOT_ROUTE_ID,
        path: "/",
        loader: () => home,
        element: withHeaderHost(<Outlet />),
        children: [{ path: "pane/:paneId/history", loader: () => ({ paneId: "p1", scope: {}, entries, hasMore, total: 600, fileTruncated: false }), element: <HistoryRoute /> }],
      },
    ],
    { initialEntries: ["/pane/p1/history"] },
  );
  render(<RouterProvider router={router} />);
  await screen.findByText("turn 599");
  await frames();
}

const press = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await frames();
};
/** The turns on screen, first and last. */
function onScreen(): [number, number] {
  const { first, offsets } = layout();
  const from = clamp(top);
  const seen = offsets.slice(0, -1).flatMap((edge, i) => (offsets[i + 1]! > from && edge < from + screenHeight ? [first + i] : []));
  return [seen[0]!, seen.at(-1)!];
}
const shows = (turn: number) => {
  const [first, last] = onScreen();
  return first <= turn && turn <= last;
};

describe("HistoryRoute: where a far jump leaves the reader", () => {
  it.each([780, 1240, 1700])("each jump lands on its message on a list %i px tall", async (height) => {
    screenHeight = height;
    await openHistory();
    for (const target of [0, 100, 200]) {
      await press("Next message you sent");
      expect(shows(target), `turn ${target}, on screen ${onScreen().join("-")}`).toBe(true);
    }
  });

  // Thirty-one turns are drawn around the first message, 1364 px of them.
  it.each([1700, 1344])("fills a screen of %i px, which the turns around the first message do not", async (height) => {
    screenHeight = height;
    await openHistory();
    await press("Next message you sent");
    expect(turnsDrawn().length * 44).toBeGreaterThan(screenHeight + 100);
  });

  it("fills a screen that grows after the jump", async () => {
    await openHistory();
    await press("Next message you sent");
    screenHeight = turnsDrawn().length * 44 + 300;
    await frames();
    expect(turnsDrawn().length * 44).toBeGreaterThan(screenHeight + 100);
    expect(shows(0), `on screen ${onScreen().join("-")}`).toBe(true);
  });

  it("fills the screen when the turns drawn get shorter after the jump, as tool output folding shut makes them", async () => {
    await openHistory();
    await press("Next message you sent");
    heightOf = () => 4;
    measured = { first: 0, size: -1, offsets: [0] };
    await frames();
    expect(turnsDrawn().length * 4).toBeGreaterThan(screenHeight + 100);
  });

  it("turns added above do not move the text on screen when the first turn loses its speaker line", async () => {
    const turn = (n: number) => list().querySelector<HTMLElement>(`[data-turn="m${n}"]`)!;
    heightOf = (n) => 1000 + (turn(n)?.querySelector(".label-caps") ? 24 : 0);
    await openHistory();
    for (let i = 0; i < 4; i++) await press("Next message you sent");
    const first = numberOf(turnsDrawn()[0]!);
    scrollList(700);
    const end = turn(first).getBoundingClientRect().bottom;
    await frames();
    expect(numberOf(turnsDrawn()[0]!)).toBeLessThan(first);
    expect(turn(first).querySelector(".label-caps")).toBeNull();
    expect(turn(first).getBoundingClientRect().bottom).toBe(end);
  });

  it("a jump to a message already drawn lands after the screen changed height without a scroll", async () => {
    ownEvery = 20;
    await openHistory();
    screenHeight = 500;
    await press("Previous message you sent");
    expect(shows(580), `on screen ${onScreen().join("-")}`).toBe(true);
  });

  it("the latest button reaches the newest message when those are taller than the ones you left", async () => {
    heightOf = (turn) => (turn >= 500 ? 120 : 44);
    await openHistory();
    await press("Next message you sent");
    await press("Next message you sent");
    await press("Scroll to latest");
    expect(onScreen()[1]).toBe(599);
    expect(clamp(top)).toBe(total() - screenHeight);
  });

  it("a page of older messages leaves the reader, and the next jump, on the message they jumped to", async () => {
    const older = Array.from({ length: 20 }, (_, i) => ({ uuid: `m${i - 20}`, ts: "", role: "assistant" as const, parts: [{ kind: "text" as const, text: `turn ${i - 20}` }] }));
    vi.spyOn(api, "fetchHistory").mockResolvedValue({ paneId: "p1", available: true, entries: older, hasMore: false, total: 620, fileTruncated: false });
    await openHistory(true);
    await press("Next message you sent");
    expect(numberOf(turnsDrawn()[0]!)).toBe(-20);
    expect(shows(0), `on screen ${onScreen().join("-")}`).toBe(true);
    await press("Next message you sent");
    expect(shows(100), `on screen ${onScreen().join("-")}`).toBe(true);
  });

  it.each([
    ["failed", () => Promise.reject(new Error("offline"))],
    ["empty", () => Promise.resolve({ paneId: "p1", available: true as const, entries: [], hasMore: false, total: 600, fileTruncated: false })],
  ])("a %s load of older messages does not move the reader", async (_, answer) => {
    // Answered once the jump has settled, as a network does.
    let release = () => {};
    const settled = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(api, "fetchHistory").mockImplementation(() => settled.then(answer));
    await openHistory(true);
    await press("Next message you sent");
    release();
    await frames();
    for (let i = 0; i < 16; i++) {
      const [before] = onScreen();
      scrollList(clamp(top) + 400);
      await frames(3);
      expect(onScreen()[0]).toBeGreaterThanOrEqual(before);
      expect(onScreen()[0] - before).toBeLessThanOrEqual(12);
    }
  });

  it("a flick to the bottom of the drawn turns adds the next ones below, and stays put", async () => {
    await openHistory();
    await press("Next message you sent");
    await press("Next message you sent");
    const end = numberOf(turnsDrawn().at(-1)!);
    scrollList(Number.MAX_SAFE_INTEGER);
    await frames();
    expect(numberOf(turnsDrawn().at(-1)!)).toBeGreaterThan(end);
    expect(shows(end - 2), `turn ${end - 2}, on screen ${onScreen().join("-")}`).toBe(true);
  });

  it("reads on to the newest message with no gap, repeat or leap", async () => {
    await openHistory();
    for (let i = 0; i < 5; i++) await press("Next message you sent");
    for (let step = 0; step < 40 && onScreen()[1] !== 599; step++) {
      const [before] = onScreen();
      scrollList(clamp(top) + 400);
      await frames(3);
      const drawn = turnsDrawn().map(numberOf);
      expect(drawn.every((n, i) => i === 0 || n === drawn[i - 1]! + 1)).toBe(true);
      expect(onScreen()[0]).toBeGreaterThanOrEqual(before);
      expect(onScreen()[0] - before).toBeLessThanOrEqual(12);
    }
    expect(onScreen()[1]).toBe(599);
  });
});
