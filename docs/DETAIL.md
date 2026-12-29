![Source control panel with a top toolbar, left multi-workspace repository cards and change trees, and a right colored diff preview](preview.svg)

## Highlights

- **Multi-workspace scanning**: Automatically discovers Git repositories across every registered DSH workspace and manually added parent directories, deduplicated by real path, with a total change badge in the sidebar.
- **Two-column workflow**: Left pane hosts collapsible repository cards, staged/unstaged trees, and stash groups; right pane previews colored unified diffs, stash diffs, or commit history.
- **Fine-grained Git controls**: Hunk and line-level stage/unstage/discard, safe discard for `MM` and staged newly added files, branch switching and creation, undo last commit (`reset --soft HEAD~1`), `rebase` / `merge` sync, and conflict abort/recovery.
- **Commit history**: Shows all commits by default (with a persisted toggle to hide merges), instant local filtering plus Enter for full-history search, per-commit file lists, and read-only diffs.
- **AI commit messages**: Uses your DSH auxiliary model (or primary model via config) to generate a single-line Conventional Commits subject (≤50 chars) without ever auto-committing.
- **Theme & desktop integration**: Follows light/dark and custom DSH theme tokens, with sidebar/float open, show in folder, external editor preference, system Open with list, `.gitignore` helper, and add-to-chat.

## Getting Started

1. Install and enable `@lumiacgn/dsh-source-control`.
2. Open **Source control** from the sidebar and optionally add extra parent folders via **Manage directories**.
3. Click any file on the left to inspect and act on its diff; use the repository header or **More actions** for branches, stashes, and history.

## Security Guarantees

- All Git invocations use argument arrays (no shell interpolation), strip redirecting `GIT_*` environment variables, and serialize writes per repository to prevent `index.lock` races.
- The local HTTP API enforces `application/json`, `Sec-Fetch-Site`, and a custom CSRF header.
- Paths are validated against workspace scope, `.git/` internals, drive prefixes, and symlink escapes; destructive operations require confirmation.
