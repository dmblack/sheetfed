# Building and releasing

## Build from source

You need Linux x64, Git, npm, `strip` (from binutils) and the official build of Node 26.13.0. You do not need Docker.

```sh
git clone https://github.com/dmblack/sheetfed.git
cd sheetfed
git checkout 2026.12.01-rc1   # Use the tag you want to build.
npm ci --ignore-scripts
npm run build
./dist/sheetfed --version
sha256sum dist/sheetfed
```

Compare the hash with the binary's hash in the release's `SHA256SUMS`. They should match if you use the Node, esbuild and `strip` versions in `manifest.json`. A different version of any of these can change the binary. In a rehearsal on 2026-12-01, a build from source without Docker was identical to the tested release binary.

The version comes from the Git tag. Without a tag, it is the commit. It ends in `-dirty` if any tracked files have changed. If you build from a source archive, which has no Git history, set `SHEETFED_VERSION`.

## Check a download

Put all the files from a release in one folder, then run:

```sh
sha256sum --check --strict SHA256SUMS
gh attestation verify sheetfed-2026.12.01-rc1-linux-x64 --repo dmblack/sheetfed
```

The first command checks that the files match the published hashes. The second checks that GitHub's release workflow for this repository signed the binary. Then make the binary executable with `chmod +x`.

| File | Contents |
| --- | --- |
| `sheetfed-<version>-linux-x64` | The binary. It does not include Chromium, fonts or finishers. |
| `manifest.json` | The commit, build tools, tested browsers and fonts, and the size and hash of most files |
| `sbom.cdx.json` | CycloneDX software bill of materials for the binary, plus the esbuild build tool |
| `CHANGELOG.md` | Changes since the last release, starting with breaking changes |
| `LICENSE`, `LICENSE-node.txt` | Licences for Sheetfed, and for Node and its components |
| `SHA256SUMS` | Hashes of all the other files |

## Make a release

1. Complete the [release checklist](release-checklist.md).
2. Merge the changes from `development` to `main` with a pull request. Use a merge commit, because the changelog is made from commit messages. The pull request runs every test on GitHub, and must pass before it can be merged. Pushes to `development` are not tested on GitHub, so run the tests locally before pushing. To test `development` on GitHub without a pull request, run the CI workflow by hand: `gh workflow run CI --ref development`.
3. Tag the commit on `main`, then push the tag:

   ```sh
   git switch main && git pull
   git tag 2026.12.01-rc1
   git push origin 2026.12.01-rc1
   ```

4. Wait for the release workflow. It checks the tag, builds the binary and runs every test. It then creates the release files from **the binary that passed the tests**, signs them and creates a draft release.
5. Download the files from the draft, check them as above, and try the binary on a clean machine.
6. Publish the draft on GitHub. Tags with a suffix, such as `-rc1`, are marked as pre-releases.

Release tags cannot be moved or deleted. If something is wrong, delete the draft, fix the problem and use a new tag, such as `-rc2`.
