# Antigravity CLI (agy)

Run `agy models` to list the current IDs and `agy usage` to check remaining capacity. When `agy` is enabled, `scripts/quota.mjs` reads `agy usage` for both Antigravity (Gemini) and Antigravity (Claude and GPT). Effort is part of the model name. Select an available suffix such as `-low`, `-medium`, `-high` or `-xhigh`. Consider Gemini Neon for code, design and general work, or Helium for fast batch tasks.

Run one prompt from the intended working directory.

```sh
agy -p "<task>" --model <model> --print-timeout 300s
```

With project cards on, pass the file written by `project-card.mjs brief`, for example `agy -p "$(cat <file>)"`.

For read-only analysis, ask for findings only and use a read-only environment if you need enforcement. A prompt alone cannot enforce file access. For approved edits, specify the allowed files and work in an isolated worktree. Keep normal permission checks in place. Review the changes and run the tests in the main session.

The provider receives the prompt and any uploaded files. Check permission before sharing private code or other sensitive material.
