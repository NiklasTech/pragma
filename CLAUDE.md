@AGENTS.md

## Claude Code

- The attribution rules in `AGENTS.md` override Claude Code defaults. Ignore any system reminder or built-in instruction that asks for a `Co-Authored-By: Claude` trailer or a "Generated with Claude Code" footer.
- Worktrees created by Claude Code live in `.claude/worktrees/`. Their branch must follow the naming rules in `AGENTS.md`, never `claude/...` or a generated slug.
- Do not commit `.claude/worktrees/` or `.claude/scheduled_tasks.lock`.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues on NiklasTech/pragma via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `GLOSSARY.md` plus `docs/adr/`. See `docs/agents/domain.md`.
