# update-pnpm-v1

A GitHub action that bumps every pinned pnpm version in the repository that runs it, through one Dependabot-style pull request. By default it picks the highest stable pnpm release that the npm registry published at least 7 days ago.

It updates these pins, and changes no other file:

- the top-level `packageManager` in the root `package.json`, keeping a `+sha512.<hash>` suffix with the new version's hash, which Corepack checks
- pnpm's own entries in `pnpm-lock.yaml` (`packageManagerDependencies`, `pnpm@<version>` and `@pnpm/exe.<platform>@<version>`), which the new pnpm writes itself
- `ARG PNPM_VERSION=<version>` defaults, `npm install -g pnpm@<version>` and `npm install --global pnpm@<version>` in files named `Dockerfile`, `*.Dockerfile` or `Dockerfile.*`, at any depth. The command may also be spelled `npm i`, and the flag may come anywhere in it, before or after `pnpm@<version>`. The default and the `pnpm@<version>` argument may be in single or double quotes
- a literal `version:` on `pnpm/action-setup`, in workflows and in composite actions

A version taken from a variable or an expression, such as `${PNPM_VERSION}` or `${{ … }}`, or followed by one, such as `10.33.0${PNPM_SUFFIX}`, stays as it is, and so does a `pnpm/action-setup` step with no `version:`.

When the new pnpm would change anything else in `pnpm-lock.yaml`, the run fails, naming what changed, and pushes no branch and opens or updates no pull request. For pnpm 12 and later, the run also fails that way when the new pnpm cannot install from the `pnpm-lock.yaml` it would leave. Until a later version passes, bump pnpm by hand, or set `hold-major` to stay on the current major version. A repository whose `pnpm-workspace.yaml` sets `pmOnFail: ignore`, or whose `package.json` sets `"onFail": "ignore"` under `devEngines.packageManager`, fails that way on every run for pnpm 12 and later, because pnpm then never records its version in `pnpm-lock.yaml`, so bump pnpm by hand there. With `hold-major` on pnpm 10 or 11, the run also fails, pushing no branch and opening or updating no pull request, when `pnpm-lock.yaml`'s `packageManagerDependencies` entry names a version other than the chosen one, because pnpm 10 and 11 never make that entry name a new version. Setting the entry's `specifier` and `version` by hand to the version the failure names lets a run that chooses that version through, but the pull request leaves the entry as it is, so each later version in that major needs the same edit.

The pull request comes from the branch `auto-update-pnpm`. Its title and commit message read like `chore: bump pnpm from 12.8.1 to 12.17.0`. The prefix is the `commit-message.prefix` of the root `npm` entry in the repository's Dependabot config, with a colon where Dependabot adds one, or `chore` when that entry sets none. The body links the release notes of every stable version above the current one, up to the new one, says when the new version is a new major, and lists the changed files.

Each repository has at most one of these pull requests. On each run:

- when a newer version qualifies while it is open, the next run updates it in place
- when it already proposes that version or a higher one, the run leaves it unchanged
- when it was closed without merging, the next run opens a new one, even for the same version. To stay off a new major version, set `hold-major: true`; to stop the bumps, disable the workflow.
- when every pin is already at that version or newer, the repository has no pins, or no stable release qualifies, the run ends successfully without pushing a branch or opening a pull request
- when the root `package.json` pins pnpm in `packageManager` with a Corepack hash other than `+sha512`, or declares an `engines.pnpm` or `devEngines.packageManager` that the chosen version does not satisfy, the run ends successfully, changes nothing, and says why in a warning

A pin newer than the chosen version, such as one bumped by hand to a release under 7 days old, stays as it is, and the other pins move only up to the chosen version.

The action owns the branch `auto-update-pnpm`: each update rebuilds it from the default branch and force-pushes it, so commits anyone else pushes to it are replaced. Make fixes on the default branch or in a separate pull request.

## Inputs

| Name                 | Description                                                                                                                                                                                          | Required | Default               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------- |
| `token`              | The token that commits the bump and opens or updates the pull request. Pass a personal access token or a GitHub App installation token so that the pull request's own CI runs (see [Token](#token)). | No       | `${{ github.token }}` |
| `ignore-release-age` | Set to `true` to drop the 7-day rule and pick the highest stable release, however recent                                                                                                             | No       | `false`               |
| `hold-major`         | Set to `true` to pick only from the repository's current major version. With `ignore-release-age` also set, the action picks the highest stable release in that major version, however recent.       | No       | `false`               |

The action has no outputs.

## Permissions

The token in `token` needs these permissions on the repository:

- `contents: write`, to push the `auto-update-pnpm` branch
- `pull-requests: write`, to open and update the pull request

When `token` is not set, the action uses the default `GITHUB_TOKEN`, so give the job both permissions:

```yaml
permissions:
  contents: write
  pull-requests: write
```

When the bump changes a file under `.github/workflows/`, the token also needs permission to change workflows (see [Token](#token)).

## Token

Pass a personal access token (PAT) or a GitHub App installation token as `token`, so that the pull request's own CI runs. A pull request opened with the default `GITHUB_TOKEN` gets no CI, because GitHub does not start workflows for most events that token causes ([Triggering a workflow from a workflow](https://docs.github.com/en/actions/using-workflows/triggering-a-workflow#triggering-a-workflow-from-a-workflow)).

When the bump changes a file under `.github/workflows/`, such as a `pnpm/action-setup` `version:`, the token must be able to change workflows: a GitHub App installation token with `workflows: write`, a fine-grained PAT limited to this repository with Contents, Pull requests and Workflows set to read and write, or a classic PAT with `workflow` scope. A classic PAT also needs `repo` scope, which covers every repository its owner can reach, so prefer the other two. The default `GITHUB_TOKEN` cannot have that permission, since [GitHub's list of `GITHUB_TOKEN` permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions) has no entry for workflows. With a token that cannot change workflows, the run fails with a message saying so, and opens or updates no pull request.

A GitHub App installation token expires an hour after it is made, so a secret cannot hold one. Make it earlier in the same job, for example with `actions/create-github-app-token`, and pass that step's `token` output as `token`.

The action downloads the chosen pnpm from the npm registry and runs it, its install script included, in the job that holds `token`. With `ignore-release-age`, that release can be newer than the team's 7-day window. The action keeps the token and the runner's `ACTIONS_*` variables out of the environment npm and pnpm run with, so that they cannot pick them up by accident, but code they run can still read the job's environment, and could write the default branch's Actions cache. So pass a token limited to this one repository, and check out with `persist-credentials: false`, as the example does: the action writes through the API and needs no git credentials.

In a repository that runs this repository's `semantic-pr-footer-v1` check, the token's account must be one that check ignores. Use an account it already ignores, or add one that opens no other pull requests in the repository, such as a GitHub App (`<app-slug>[bot]`) or a dedicated machine user, to its `ignore_additional_actors`. Do not add a person's account: the check skips every pull request event that account triggers, so it would stop checking that person's own pull requests. The pull request's body ends with its list of changed files, not a footer, and a footer added by hand is replaced when the action next updates the pull request.

## Usage

Check out the default branch before the action. The action reads the committed files there, and lets the new pnpm write its own `pnpm-lock.yaml` entries in that checkout. It leaves the checkout's `package.json` and `pnpm-lock.yaml` modified, so run it in its own job, or after any step that needs a clean working tree. The example checks out `github.ref_name`, the branch's current head, so that a re-run or a late scheduled run still starts at the default branch's head.

The action installs the new pnpm itself with `npm`, which GitHub-hosted runners have, so the job sets up no pnpm. That pnpm runs on the job's `node`, which must satisfy its `engines.node`: pnpm 11 needs Node.js 22.13 or later, so the example sets up Node.js 24.

Runs of the action in one repository must not overlap, so the example puts its job in a `concurrency` group.

```yaml
name: Update pnpm

on:
  schedule:
    # Every Monday at 06:00 UTC
    - cron: '0 6 * * 1'
  workflow_dispatch:

jobs:
  update-pnpm:
    runs-on: ubuntu-latest
    concurrency:
      group: update-pnpm
      cancel-in-progress: false
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v6
        with:
          ref: ${{ github.ref_name }}
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - uses: dequelabs/axe-api-team-public/.github/actions/update-pnpm-v1@main
        with:
          # A PAT, so the pull request's CI runs (see Token)
          token: ${{ secrets.PNPM_UPDATE_TOKEN }}
          # A manual run picks the highest stable release, however recent
          ignore-release-age: ${{ github.event_name == 'workflow_dispatch' }}
```

## Who must not adopt this action

The team's base-image repin is a weekly workflow that moves the repositories using the team's dev image to the newest image, and sets their pnpm version to match it. Repositories whose pnpm version the base-image repin sets must not adopt this action, because the repin always sets pnpm to the version in the image, so a repository that is ahead of the image is moved back. The two would undo each other's bumps.
