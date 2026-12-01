import { act, render, screen } from "@testing-library/react";
import { createRef, type ComponentProps } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";

import { Composer, type ComposerHandle } from "./composer";

// A quote that arrives while the field is locked is dropped: the Select text sheet's Quote button can stand over a
// lock that arrived after the sheet opened.

function renderComposer(extra: Partial<ComponentProps<typeof Composer>>) {
  const ref = createRef<ComposerHandle>();
  const props: ComponentProps<typeof Composer> = {
    paneId: "w1:p1",
    agent: "claude",
    isShell: false,
    gone: false,
    readOnly: false,
    surface: { revision: 1, turn: "idle", modal: "none", composer: "empty" },
    text: "pane output",
    terminalDraft: null,
    rawTerminalDraft: null,
    prefs: { wrap: true, fontSize: 11, draftFontSize: 14, chatFontSize: 14, fontFamily: "system", rawTerminal: false, tapToFocus: true, expandClippedReply: true, stretchText: false },
    display: { open: false, onToggle: vi.fn() },
    onSent: vi.fn(),
    ...extra,
  };
  const router = createMemoryRouter([{ path: "/", element: <Composer ref={ref} {...props} /> }]);
  render(<RouterProvider router={router} />);
  return ref;
}

describe("Composer quote while the field is locked", () => {
  it("drops the quote when sending is off on the pane's machine", async () => {
    const ref = renderComposer({
      surface: { revision: 1, turn: "unknown", modal: "unknown", composer: "unreachable" },
      unreachableNote: "Sending is off on this machine",
    });
    const box = await screen.findByRole("textbox");
    act(() => ref.current?.quote("> first"));
    expect(box).toHaveValue("");
  });

  it("drops the quote on a read-only device", async () => {
    const ref = renderComposer({ readOnly: true });
    const box = await screen.findByRole("textbox");
    act(() => ref.current?.quote("> first"));
    expect(box).toHaveValue("");
  });
});
