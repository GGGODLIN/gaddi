import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

it("keeps the fork's stored folds until the device changes its tree preferences", async () => {
  localStorage.setItem("collie:folded-parents:v1", JSON.stringify(["first", "second"]));
  const { currentFolds, unfoldBranches } = await import("./tree-fold");
  expect([...currentFolds()]).toEqual(["first", "second"]);

  unfoldBranches(["first", "second"]);
  vi.resetModules();
  const reloaded = await import("./tree-fold");
  expect([...reloaded.currentFolds()]).toEqual([]);
});
