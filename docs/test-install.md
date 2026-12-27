# Install a test build

A test build is any branch packaged for the test server. It never replaces the stable release.

## Publish one

On GitHub open **Actions → Test build → Run workflow** and pick the branch. The run passes every check a pull request
must pass, then publishes a prerelease of its own, tagged with its version (`test-0.11.0.16`). The version is the
system's version with the run number added, so each run is higher than the last.

The Manifest URL below always gives the newest test build. Its `system.json` is on the `test-manifest` branch, and a
run changes it last, once the new ZIP can be downloaded. If a run fails, test installs stay on the build they had:
start a new run. The workflow refuses a build whose version is not above the newest one, such as an old run started
again or a branch that still has an older system version.

Published test builds are locked, like every release here: their files cannot be changed and their tags cannot be used
again. Do not delete or edit the `test-manifest` branch, because test installs update from it.

## Install it

In Foundry's Setup screen, open **Game Systems → Install System**, paste this Manifest URL, and click Install:

```text
https://raw.githubusercontent.com/sachamm/foundry4spycraft2/refs/heads/test-manifest/system.json
```

Requires Foundry 14. The package keeps the `spycraft2` ID and replaces the installed copy of the system; it does not
install as a second system. Use a disposable test world. If Foundry skips the installation because the system is
already there, unlock the package, uninstall it and install again from this URL. Worlds are not removed with the
system.

After that, each new test build arrives through **Update System** in Setup; reload the browser afterwards. GitHub can
take about five minutes to show a new build.

## Move an older test install

Test builds up to 0.11.0.15 came from a single `test-build` release, which is now locked. A copy installed from it
still works but never sees another update. Install once from the Manifest URL above, as described there; updates work
again from then on. The URL starts working when the first build after 0.11.0.15 is published.

Do not delete the `test-build` release or its tag. Installs of 0.11.0.15 still use it, and its tag name could never be
used again.

## Return to stable

Reinstall from the stable manifest:

```text
https://github.com/sachamm/foundry4spycraft2/releases/latest/download/system.json
```

Reinstall explicitly when leaving the test channel: updates do not offer an older stable version, and installing
stable does not undo world data migrations a test build ran.
