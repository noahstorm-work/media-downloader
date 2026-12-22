# Releasing

Every release is a product: signed, checksummed, attested, and verified after
publishing. This is the short version of the process.

## Before you start

- `master` is clean and CI is green on the commit you are about to tag.
- The updater signing key and password are in the repository secrets
  (`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`). A
  backup of the private key and its password lives outside the repository.
- The release notes are written in `CHANGELOG.md` under the version you are
  about to tag. The release workflow copies that section to the GitHub release
  body and to the notes shown in the in-app update card.
- The nightly engine canary is green for YouTube and every site in
  [SITES.md](SITES.md), or its only warnings are cloud-runner login walls,
  rate limits or network timeouts. An open issue labelled `canary` means the
  pinned yt-dlp needs a bump before users hit the same breakage.

## 1. Bump the version and write the changelog

The version lives in four places and they must agree:

- `package.json`
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock` (`media_downloader`)
- `src-tauri/tauri.conf.json`

```bash
grep -n '"version"' package.json src-tauri/tauri.conf.json
grep -n -A1 '^name = "media_downloader"' src-tauri/Cargo.lock
```

Add a matching `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`. The
release fails before uploading metadata when the tag has no section, so the
in-app notes can never silently go missing. Preview the body with:

```bash
pnpm release:notes --tag vX.Y.Z
```

## 2. Check it locally

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:scripts
pnpm test:e2e
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
# Windows: pnpm test:rust
```

Network-dependent Rust tests are ignored by design, but a release that touches
the download pipeline should run the real-engine suite and the crash-and-resume
rehearsal in [TESTING.md](TESTING.md). If you touched the updater or the release
workflow, also run a local build:

```bash
pnpm tauri build
```

That build is unsigned and has no updater artifacts; that is expected.

Then run every canary row through the probe with the pinned engines, which
applies the same bar the support table promises:

```bash
pnpm probe:canary
```

It reads every row from `.github/workflows/canary.yml`, runs
`scripts/probe-site.mjs` against it, and exits non-zero on the first row that
fails. A dropped connection is retried once first: that is the route, not the
extractor. `MD_ENGINE_DIR` selects the engine folder; without it the probe uses
`src-tauri/binaries`.

The local canary sweep is not optional for a release that changes the pinned
engine: the canary workflow only checks that extraction succeeds, so a row can
stay green there while failing the entry-URL or readable-name checks. Every
row must pass before `git tag`.

## 3. Tag and push

```bash
TAG=v0.4.0
git add -A
git commit -m "Release ${TAG#v}"
git push origin master
git tag "$TAG"
git push origin "$TAG"
```

The tag starts `.github/workflows/release.yml`. Before any build starts, the
reusable `checks.yml` workflow runs the full suite against the tagged commit,
so a tag cannot ship unchecked. It then builds Windows, Linux,
Apple Silicon, and Intel macOS in parallel, signs the update packages, attests
the installers, merges `latest.json`, writes `SHA256SUMS.txt`, and creates a
**draft** release. `finalize` also writes the release body and the manifest
notes from `CHANGELOG.md`; do not hand-edit them before publishing.

Watch it with:

```bash
gh run list --workflow=release.yml --limit 1
gh run watch
```

`finalize` fails loudly when a platform is missing from the manifest, when a
download type was not uploaded, or when GitHub reports no digest for an asset.
Fix the cause and re-run the failed jobs; `gh release upload --clobber` keeps
the metadata current. To smoke-test an existing release without rebuilding it:

```bash
gh workflow run installers.yml --ref master -f tag="$TAG"
```

If pushing the tag does not start the workflow, dispatch it against the tag
itself. The input makes `finalize` read the same tag and changelog section:

```bash
gh workflow run release.yml --ref "$TAG" -f tag="$TAG"
```

If `checks` fails on the tag, nothing is built and no draft exists. Fix the
cause on `master` (a `cargo fmt` miss is the easy one to hit; run the local
checks above, including `cargo fmt -- --check`, before tagging), then move the
tag onto the fixed commit:

```bash
git push origin master
git tag -d "$TAG"
git push origin ":refs/tags/$TAG"
git tag "$TAG"
git push origin "$TAG"
```

Never publish a build from a commit that has not passed `checks`.

A build job that fails while uploading an asset (for example a transient
`Not Found - update-a-release-asset`) can be retried without rebuilding the
other platforms. Already-uploaded assets are kept, and `finalize` runs after
the retried job succeeds:

```bash
gh run rerun <run-id> --failed
```

The same applies to `Attest build provenance`: an
`InternalError: error creating tlog entry - (500) unexpected result from
transparency log` means Sigstore is unavailable, not that the build is bad.
Rerun the failed job once the service recovers; the platform's artifacts are
rebuilt and attested, and the other platforms are kept.

Both macOS targets build on the `macos-15-intel` runner pool: Intel natively
and Apple Silicon by cross-compiling the aarch64 app with matching Deno and
yt-dlp sidecars. This avoids the capacity-constrained Apple Silicon queue,
where jobs can sit queued and then be cancelled by GitHub with no runner
assigned and no log. If any hosted job is cancelled before a runner starts,
rerun the failed jobs and confirm the job actually begins. Never publish while
a platform is missing; `finalize` refuses a manifest without it, and the
draft should hold all 18 assets.

The macOS installer check runs inside the build job through
`scripts/smoke-macos.sh`, on the runner that just built the bundles, so each
macOS architecture is checked before its assets are uploaded. The release
workflow's `smoke` job therefore checks Windows and Linux only;
`.github/workflows/installers.yml` still checks every platform on demand,
including both macOS architectures.

`checks / e2e` can fail before it runs a single test when Playwright's browser
download exits 100 (`Failed to install browsers`). That is a network failure
in the runner, so rerun the job; a real test failure reports the spec and the
assertion further up the log.

## 4. Verify the draft

Before publishing, check the draft with the same eyes a user would:

```bash
gh release view "$TAG" --json isDraft,assets --jq '{isDraft, assets: [.assets[].name]}'
```

The draft must contain, for every platform, the installer, its `.sig`, and the
macOS `.app.tar.gz` updater archive for both architectures, plus `latest.json`
and `SHA256SUMS.txt`.

## 5. Publish

```bash
gh release edit "$TAG" --draft=false
```

Publishing is what makes `/releases/latest/download/latest.json` resolve, and
that URL is what the updater reads. Users on 0.3.0 and later see the update on
their next check.

## 6. Verify the published release

```bash
pnpm verify:release --tag "$TAG"
```

The script downloads the public manifest and checksum file and confirms:

- the release is published (not a draft or prerelease) and the tag matches,
- `latest.json` has every required platform and a valid HTTPS asset URL,
- every signature was made with the key embedded in the app,
- `SHA256SUMS.txt` matches the digests GitHub reports for the installers.

It prints every problem at once and exits non-zero if anything is wrong.

Confirm the next nightly canary run (03:17 UTC) is green, or only warns about
the cloud-runner login wall. The canary is described in
[TESTING.md](TESTING.md#nightly-engine-canary).

## 7. Rehearse the update (updater releases)

The release pipeline proves that packages are signed; it does not prove that an
installed app can replace itself. For releases that change the updater, install
the previous version on each platform and update from **Settings -> Updates**:

- Windows: install the previous NSIS package, then update to the new tag.
- macOS: install the previous `.dmg`, move the app to `/Applications`, then update.
- Linux: use the AppImage, plus a `.deb` or `.rpm` if package installs changed.

Check that the app restarts into the new version, the library and queue are
intact, and no second instance or tray icon appears.

A tamper check is worth doing once per updater change. The updater verifies the
signature before it installs, so a modified package cannot run. The ignored
integration test downloads the published package and proves it: the original
verifies, and one flipped byte is rejected.

```bash
cargo test --manifest-path src-tauri/Cargo.toml --test update_signature -- --ignored --nocapture
```

## If a release is bad

- If the manifest or checksums are wrong, fix the metadata and re-upload with
  `gh release upload <tag> ... --clobber`, then re-run `pnpm verify:release`.
- If the build itself is broken, publish a patch release. Do not move a tag
  that users may already have installed.
- If the updater would send users to a broken build, mark the release as a
  prerelease so `/releases/latest` falls back to the previous release. That
  stops new updates but does not downgrade anyone who already installed.
- Never delete the signing key. Losing it means every installed app has to be
  replaced by hand.
