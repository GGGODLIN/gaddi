# FORK_RELEASES.md — how this fork publishes, and how it takes upstream in

Rules for releases, pushes to `main`, upstream tags and upstream merges in this fork. They override
upstream's defaults. [`CLAUDE.md`](./CLAUDE.md) keeps the short version that every session reads.
*Versioning* and *Project mode*, named below, are sections of `CLAUDE.md`.

## The `main` branch

- **`main` holds releases, plus docs-only commits between them, and only moves forward.** It is
  upstream's history followed by one commit per fork release, whose tree is exactly the tree of a
  commit on `dev`, and docs-only commits between them (below), which change documentation alone;
  its first parent is always the previous `main`. Never rebuild or force-push a published
  `main`: a clone following it updates with `--ff-only` and would be stranded. `dev`'s own history
  never reaches `main`, since before 1.14.0 it carries material this fork does not publish.
- **Pushing `main` is publishing.** A clone following `main` takes a commit the moment it lands,
  before any tag or CI result. So a release commit reaches `main` only after CI passed on the `dev`
  commit whose tree it copies.
- **A docs change reaches `main` at any time, without a release.** Documentation and code ship
  apart: code waits for the week (*Release cadence*), docs do not. Build the commit from `main`'s
  tree with `dev`'s documentation laid over it, so code still waiting on `dev` stays off `main`:

  ```bash
  git fetch origin
  export GIT_INDEX_FILE="$(mktemp)"
  git read-tree origin/main
  # CHANGELOG.md describes code, so it moves with the release, not here.
  git diff --name-only origin/main origin/dev -- '*.md' 'assets/' ':!CHANGELOG.md' \
    | while read -r f; do
        if git cat-file -e "origin/dev:$f" 2>/dev/null; then
          printf '100644 %s\t%s\n' "$(git rev-parse "origin/dev:$f")" "$f" | git update-index --index-info
        else git update-index --force-remove "$f"; fi
      done
  tree=$(git write-tree); unset GIT_INDEX_FILE
  git diff --stat origin/main "$tree"   # documentation only, nothing else
  git commit-tree "$tree" -p origin/main -m "docs: …"
  ```

  A `docs:` message, no tag, no version bump: only a `vX.Y.Z` tag is offered as an update, so this
  commit shows no one an update. A page that documents a change still waiting on `dev` waits with
  it; leave that file out. The release that follows still copies `dev`'s whole tree, which holds
  the same documentation, so nothing is lost or doubled.

## Release cadence

The fork is promoted to people who install it, so every tag reaches strangers' phones. This section
is the one place that says when to release; the agent proposes, the operator approves.

- **At most one release a week.** Fixes collect on `dev`. 28 tags in 11 days (2026-10-01 to 10-11,
  8 on 10-10) is the pattern this rule stops.
- **Same-day only for an urgent patch:** data loss, a security fix, or a broken update path, the
  three cases *Versioning* step 1 gives the `**Urgent.**` line. Anything else waits for the week.
  These limits bind what the agent proposes. An explicit ask from the operator is the approval at
  any time; the agent says once that it falls inside the week, confirms the number (*Version
  numbers*), and cuts it.
- **An upstream sync rides the next weekly release** rather than taking a release of its own.
- **The agent proposes the release; it never cuts one unasked.** When `dev` holds something worth
  shipping and a week has passed, propose it with the range (`git diff --stat origin/main
  origin/dev`), the number and the sentence of *Version numbers* that picked the axis. Cut it only
  after the operator says yes. Propose without being asked; the operator should not have to
  remember.
- **The dev instance is checked before `main` moves.** A release reaches `main` only after the
  change was accepted against a dev instance running that `dev` commit. The agent does that check
  itself and shows the screenshots; the operator is not asked to test. A patch whose changes are
  web and bridge only is checked in the operator's paired desktop browser. The operator's iPhone
  checks a release that touches `ios/` or native inputs, a minor or a major, and a change that
  shows only on a phone (the island, push notifications, the home-screen web app, touch gestures,
  the on-screen keyboard). The operator may waive the phone for one release in so many words.
  The update after the tag takes the same route.
- **Docs-only changes batch per working session.** One `main` commit per session, after the link
  check and CI, not one per edit. They need no weekly wait: no tag means no update offer.

## Version numbers

From fork 2.0.0 the fork's number is its own SemVer; upstream's code still merges in, upstream's
number does not ([ADR 9008](./.adr/9008-the-fork-numbers-its-own-releases.md), which also records
the two rules before it). Fork `1.19.3` is the last number derived from upstream's.

- **The operator picks the number.** Before the release commit, propose a number with the sentence
  below that picked its axis, and wait for the operator to choose one. An ask to release approves
  the release, not a number, inside the week too. This overrides *Versioning* step 1's "the person
  cutting the release decides".
- **Pick the axis from what the release means to someone running Gaddi** (*Versioning* step 1). A
  sync takes the axis its upstream changes amount to for them, which can differ from the one
  upstream moved. A fork-only fix is a patch, a fork feature a minor.
- **A fork major is a change the operator must act on, never a renumbering.** Crossing a major costs
  every install a separate consent tap (ADR 0020), and only a strict `vX.Y.Z` is ever offered
  (`SEMVER_TAG` in `bridge/update.ts`), so the number never takes a fourth part or a suffix.
- **If the number is at or below one already published, stop and ask.** No install would take it.
- **The same number can mean two releases.** Once upstream reaches 2.x, fork `2.1.0` and upstream
  `2.1.0` differ; in docs, commit messages and conversation, say "fork 2.1.0" or "upstream 2.1.0".
  No code compares this fork's version with upstream's: crew skew is amber only, and features are
  keyed on the protocol version.
- **Upstream's 2.0 clock reads the upstream base, not the fork's major.** The "`crew` alias is gone
  in 2.0.0" case in `cli/program.test.ts` takes the major from the newest "Built on upstream Collie
  X.Y.Z." line, so it fails in the sync that takes upstream's 2.0, which is the release that deletes
  ADR 0038's `pack` names (`bridge/removal-schedule.test.ts` lists them).
- **One release takes one number.** Several merges and changes may ship together; a `dev` commit or
  a merge never takes a number by itself. A published number is never reused or re-pointed.
- **Every release names its upstream base,** as the first bullet under `### Changed`:
  `- **Built on upstream Collie X.Y.Z.** AltanS/collie vX.Y.Z, commit <short sha>.` It names the
  upstream release actually merged, not upstream's newest, and says so when only some of a
  release's commits were taken or one was reverted. This line, not the number, is how a reader
  finds the upstream release a fork release contains.

## Upstream's tags

Upstream reuses numbers this fork has published (both have a `v1.14.0`), so its tags never share
`refs/tags/` with this fork's.

- Fetch them into their own namespace, and merge by that name or by sha, never by a bare tag name:

  ```bash
  git fetch upstream '+refs/tags/*:refs/tags/upstream/*' --no-tags
  git merge upstream/v1.14.0
  ```

- Push exactly the release tag you cut (`git push origin vX.Y.Z`). Never `git push --tags` or
  `--follow-tags`: both would send `upstream/*` tags to `origin`, where the updater would read them.

**Merging an upstream release.** Tests stay green through a merge that silently drops one side's
change, so the review is part of the merge, not an extra:

1. Before: estimate the conflicts with `git merge-tree --write-tree dev upstream/vX.Y.Z`, read any
   policy document upstream added or changed (`CLAUDE.md`, `.adr/`, contributing guides), and list
   the API and contract changes with the fork code and tests (such as request spies) that consume
   each. When an upstream change (or an upstreamed PR returning in a release) narrows, replaces or
   conflicts with behaviour this fork deliberately chose, do not silently adopt upstream's narrowing
   to satisfy upstream's new test: surface the behavioural trade-off to the operator for a decision,
   and when the fork keeps its own behaviour, record the divergence in `.adr/90XX` (or an addendum),
   `CLAUDE.md` and `docs/philip/upstream-ledger.md`.
2. During: invoke `resolving-merge-conflicts`; after resolving, build the three-diff bundle
   (`prepare_merge_review.py`) and review every conflicted file through its three diffs (base to
   fork, base to upstream, base to result) with a fresh reviewer agent that has no conversation
   context for a side whose change disappeared. Whether main merges directly or receives a worker
   handoff, main must obtain that fresh reviewer's per-file verdicts and resolve any findings
   before the merge counts as done. A file is checked by a script instead of the reviewer only
   when its conflict in this merge is purely mechanical (a manifest where only `version` differed
   and kept the fork version, a lockfile, `CHANGELOG.md`, or dictionary additions with no changed
   existing key).
3. After: check the Gaddi brand swap survived in strings and tests, the `CHANGELOG.md` entries and
   the i18n keys in all twelve dictionaries; run both typechecks, lint, build and both suites; compare
   any failure with pure upstream by test name, not by count.

## Cutting a release

1. On `dev`, make the ordinary `chore(release): x.y.z` commit (*Versioning* in `CLAUDE.md`) with the
   upstream-base bullet, each CHANGELOG hash linked as
   `https://github.com/GGGODLIN/gaddi/commit/<hash>`, and push it. Read what it ships with
   `git diff --stat origin/main origin/dev`, not `git log <last tag>..HEAD`: a fork tag sits on
   `main`'s copied commit, which `dev` never contains, so that log lists all of `dev`'s history.
2. Wait for CI on that `dev` commit to pass. Windows CI does not run on a `dev` push; the one manual
   run is *Windows VM rehearsal* below.
3. Build `main`'s commit from that tree. Add `-p <upstream commit>` when this release is the first
   to carry an upstream merge, so GitHub does not count `main` as behind upstream.

   ```bash
   git commit-tree 'dev^{tree}' -p origin/main -m "chore(release): x.y.z"
   ```

4. Check it before it is public: its tree equals the `dev` release commit's, its first parent is
   `origin/main`, and `scripts/check-version.sh` reads the version you meant.
5. Tag it (`git tag -a vX.Y.Z <sha>`), then push the commit and the tag together:
   `git push --atomic origin <sha>:main vX.Y.Z`. The release workflow's gate accepts the green
   push run of step 2's `dev` commit, because that commit has the same tree, and starts building at
   once; only when no green `dev` commit carries the tree does it wait for CI on the `main` commit.

**iPhone app.** Before cutting a release, run `scripts/check-ios-build.sh <previous-tag>`.
If native inputs changed, raise all four `CURRENT_PROJECT_VERSION` values and say in the
CHANGELOG that operators must reinstall the IPA over the existing app. Raise only the native
build in that release, not `RECOMMENDED_ISLAND_BUILD` in
[web/src/lib/island-build.ts](/web/src/lib/island-build.ts). After confirming that release's
`CollieIsland.ipa` is downloadable, raise the web recommendation's build and tag in the next
release. The IPA job runs after the release is public and may fail, so announcing that same
release's IPA would send an old app to a file that might not exist. Never tell operators to delete
the app first: that loses their pairing.

**Screenshots only for a large UI change, and only when the operator asks.** Before step 3 of a
release whose changes reshape a screen, ask the operator whether they can tell what changed from the
bullets alone; if they can, ship text only. If they want pictures, put a before/after image under
each such bullet (blank line, then `  ![alt](assets/changelog/x.y.z/name.jpg)` indented), shot from
the previous release's build and this one against the e2e stub fixtures, never a live Collie, and
commit them on `dev` before the tag: the release page's changelog link reads the tagged tree. The
release page itself prints bold leads only, so the images change nothing there. 1.17.203 is the
worked example.

An upstream PR branches off `upstream/main` and takes its commits by cherry-pick; *Project mode*
still decides when one may be opened.

## Windows VM rehearsal

This fork has no Windows VM, and the operator cannot configure one. The waiver is permanent and
covers **only** the VM install, update and rollback rehearsal (`make win-rehearse` in *Versioning*
step 7). It is not a waiver of Windows checks, and it does not make Windows verified.

- Do not run `make win-rehearse` before a fork tag. Install, update and rollback on a Windows VM
  stay unverified. Windows stays experimental.
- The `windows.yml` run on the release commit must still be green. That workflow still runs on pull
  requests and on pushes to `main`. It does not run on every push to `dev`. Before the release
  commit is copied to `main`, start that same workflow once by hand on the `dev` commit
  (`workflow_dispatch` in `.github/workflows/windows.yml`). Adding the entry does not record that a
  dispatch was run.
- The Windows zip, the build, and the asset rules in *Versioning* step 7 stay as written, including
  `WINDOWS_ASSET_MANDATORY_FROM` and `COLLIE_WINDOWS_ASSET_OVERRIDE`. Do not drop the Windows job,
  the zip, or those checks.
- [ADR 0075](./.adr/0075-windows-is-a-supported-host.md) stays. Upstream's VM rehearsal requirement
  is unchanged. This override is this fork only.
