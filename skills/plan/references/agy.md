# Antigravity CLI (agy)

Run `agy models` to list the current IDs and `agy usage` to check remaining capacity. When `agy` is enabled, `scripts/quota.mjs` reads `agy usage` for both Antigravity (Gemini) and Antigravity (Claude and GPT). Effort is part of the model name. Select an available suffix such as `-low`, `-medium`, `-high` or `-xhigh`. Consider Gemini Neon for code, design and general work, or Helium for fast batch tasks.

Run one prompt from the intended working directory.

```sh
agy -p "<task>" --model <model> --print-timeout 300s
```

With project cards on, pass the file written by `project-card.mjs brief`, for example `agy -p "$(cat <file>)"`.

For advice or review, ask for findings only and add `--mode plan`. Run it in a throwaway copy or worktree, not in the project itself.

```sh
agy -p "<task>" --model <model> --mode plan --print-timeout 300s
```

Plan mode is not a guaranteed write barrier. Afterwards, check that nothing changed in the copy or worktree, for example by comparing `git status` and `git diff` from before and after. A new worktree holds only committed files, so put any uncommitted diff in the prompt.

For approved edits, specify the allowed files and work in an isolated worktree. Keep normal permission checks in place. Review the changes and run the tests in the main session.

The provider receives the prompt and any uploaded files. Check permission before sharing private code or other sensitive material.
