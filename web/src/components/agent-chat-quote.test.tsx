import { act, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";

// Quote from the Select text sheet inside the real pane view (ADR 9015): offered while the composer can take text,
// and gone with the composer's lock. The pane is pinned live as the other AgentChat suites pin it (lib/liveness.ts).
const liveness = vi.hoisted(() => ({ live: true }));
vi.mock("@/lib/liveness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/liveness")>()),
  isLive: () => liveness.live,
  useLive: () => liveness.live,
}));

import { clearStatus } from "@/lib/status";
import { __resetOperatorCommands, getMuxConfig } from "@/lib/operator-config";
import { server } from "@/test/setup";
import { fixtureAgents, paneTextWithDraft } from "@/test/handlers";
import { forgetHostVersions } from "@/hooks/use-host-version";
import { resetPinsForTests } from "@/lib/loaders";
import { withHeaderHost } from "@/test/header-host";
import type { AgentView, MuxConfig } from "@/lib/types";
import { AgentChat } from "./agent-chat";

beforeAll(() => {
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
});
beforeEach(() => {
  clearStatus();
  forgetHostVersions();
  resetPinsForTests();
  liveness.live = true;
  localStorage.setItem("collie:dash-prefs:v1", JSON.stringify({ paneView: "chat", showToolCalls: true }));
});
afterEach(() => {
  document.getSelection()?.removeAllRanges();
  __resetOperatorCommands();
});

// The fixture session's answer (test/handlers.ts), the third block.
const ANSWERED = "One commit: abc1234.";

function renderPane(agent: AgentView) {
  const element = withHeaderHost(
    <AgentChat
      paneId={agent.paneId}
      agent={agent}
      agents={[agent]}
      shellPanes={[]}
      tabs={[]}
      text={paneTextWithDraft("recent pane output")}
      onBack={vi.fn()}
      onSelect={vi.fn()}
    />,
  );
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element }])} />);
}

// jsdom keeps a real Selection but does not announce changes to it.
function selectInSheet() {
  const node = screen.getByRole("region", { name: "Text to select" }).firstChild!;
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, 10);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  act(() => {
    document.dispatchEvent(new Event("selectionchange"));
  });
}

async function openReplyText() {
  const user = userEvent.setup();
  await screen.findByText(ANSWERED);
  const more = screen.getAllByRole("button", { name: "Message actions" });
  await user.click(more[more.length - 1]!);
  await user.click(screen.getByRole("button", { name: "Select text" }));
}

describe("AgentChat — Quote from the Select text sheet", () => {
  it("offers Quote for a passage of the reply on a pane that takes text", async () => {
    renderPane({ ...fixtureAgents[0]!, hasSession: true });
    await openReplyText();
    selectInSheet();
    expect(screen.getByRole("button", { name: "Quote" })).toBeInTheDocument();
  });

  it.each(["typeText", "sendKeys"] as const)("offers no Quote when the multiplexer has no %s", async (cap) => {
    __resetOperatorCommands();
    const mux: MuxConfig = { name: "reference", capabilities: { [cap]: false }, unsupportedKeys: [], notes: {} };
    server.use(http.get("/api/config", () => HttpResponse.json({ push: false, vapidPublicKey: "", mux })));
    renderPane({ ...fixtureAgents[0]!, hasSession: true });
    await waitFor(() => expect(getMuxConfig()?.capabilities[cap]).toBe(false));
    await openReplyText();
    selectInSheet();
    expect(screen.queryByRole("button", { name: "Quote" })).toBeNull();
  });

  it("offers no Quote when the pane's machine cannot take text from the phone", async () => {
    const { sendProtocol: _off, ...unmarked } = fixtureAgents[0]!;
    renderPane({ ...unmarked, hasSession: true });
    await openReplyText();
    selectInSheet();
    expect(screen.queryByRole("button", { name: "Quote" })).toBeNull();
  });
});
