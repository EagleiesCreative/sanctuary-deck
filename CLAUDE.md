<!-- claude-reflect: learned rules (saved from the band; edit freely) -->
## Learned rules
- Keep the Stagecast UI compact: avoid large or bright buttons, and move rarely used settings like Preferences into the top menu bar.
- When a button needs settings the user hasn't configured, use sensible defaults or walk the user through setup step by step, never show a vague error dialog.
<!-- end claude-reflect -->

## Git and GitHub identity (owner's rule)
- Every commit is made under the owner's own git identity, `Eagleies <eagleies.id@gmail.com>` (from `~/.gitconfig`), and no other. Never change `user.name` or `user.email`, never use `--author`, and never commit as anyone else.
- No `Co-Authored-By` trailers and no "Generated with Claude Code" lines in commit messages, PR titles or PR bodies. Only the owner's account is credited.
- All GitHub use (`gh`, pushes, PRs, issues, comments) is under the GitHub account `EagleiesCreative` and only that account. Before the first `gh` call or push of a session, run `gh auth status` and check that the active account is `EagleiesCreative`. If it is not, stop and tell the owner.
- Never run `gh auth login`, `gh auth switch` or `gh auth token`, and never use another token, SSH key or credential helper, to get around that check.
- The repository is `EagleiesCreative/sanctuary-deck`. Do not push to or open PRs on any other repository or fork without the owner naming it.
