import { describe, expect, test } from "bun:test";

import { HerdrCoreMux, SPINNER_SPACING_MS } from "./adapter.ts";
import type { EventStream, SubscribeOptions } from "./client.ts";
import { FakeHcCore } from "./fake-core.ts";

// Title events over a core whose stream the test writes itself. Slow, because the spacing is real time.

class TitleCore extends FakeHcCore {
  private opts: SubscribeOptions | null = null;
  private at = 0;
  override subscribe(opts: SubscribeOptions): EventStream {
    this.opts = opts;
    return { close: () => {} };
  }
  title(terminal: string, title: string): void {
    this.opts?.onEvent({ type: "title", terminal, seq: ++this.at, title });
  }
}

function watching() {
  const core = new TitleCore();
  const panes: string[] = [];
  const watch = new HerdrCoreMux(core, "/home/dev").watch({
    panes: ["t1", "t2"],
    onUp: () => {},
    onTopologyChange: () => {},
    onPaneChange: (paneId) => panes.push(paneId),
    onDown: () => {},
  });
  return { core, panes, watch };
}

const spaced = () => Bun.sleep(SPINNER_SPACING_MS + 100);

describe("title events", () => {
  test("new words are passed on at once, and a turning spinner once per spacing", async () => {
    const { core, panes, watch } = watching();
    core.title("t1", "\u2802 Fix the parser");
    expect(panes).toEqual(["t1"]);
    for (const glyph of ["\u2810", "\u2733", "\u2802"]) core.title("t1", `${glyph} Fix the parser`);
    expect(panes).toEqual(["t1"]);
    core.title("t1", "\u2733 Write the tests");
    expect(panes).toEqual(["t1", "t1"]);
    await spaced();
    expect(panes).toEqual(["t1", "t1", "t1"]);
    watch.close();
  });

  test("another machine's spinner never holds a local one's", async () => {
    const { core, panes, watch } = watching();
    core.title("t1", "\u2802 Fix the parser");
    core.title("box/t7", "\u280b build");
    core.title("box/t7", "\u2819 build");
    core.title("t1", "\u2810 Fix the parser");
    await spaced();
    expect(panes).toEqual(["t1", "t1"]);
    watch.close();
  });

  test("a closed watch passes nothing on", async () => {
    const { core, panes, watch } = watching();
    core.title("t1", "\u2802 Fix the parser");
    core.title("t1", "\u2810 Fix the parser");
    watch.close();
    await spaced();
    expect(panes).toEqual(["t1"]);
  });
});
