# Command Code

Use `commandcode` or `cmdc`. Run `commandcode --list-models` for available model IDs and `commandcode status` for account status. Command Code has no readable quota command, so `scripts/quota.mjs` reports it as `unavailable`. Treat its remaining capacity as unknown and never guess.

Run a single prompt from the intended working directory.

```sh
commandcode -p "<task>" -m <model> --effort <level> -n "<task name>" --no-session --skip-onboarding
```

With project cards on, pass the file written by `project-card.mjs brief`, for example `commandcode -p "$(cat <file>)"`.

Effort depends on the model. If a level is rejected, use the supported values in the error message. Consider DeepSeek Flash for general work, GLM Flash or Qwen Flash for batch work, and a long-context model such as Kimi Pro for large inputs. Choose from the current list.

For read-only review, request findings only. Use a read-only environment when file access must be enforced. For authorized writes, specify the allowed paths and use an isolated worktree. Keep normal permission checks enabled. If the command needs approval, return to the main session. Inspect the diff and tests there. Keep any generated `.commandcode/taste/` files out of commits.

Prompts and uploaded files go to the provider. Check permission before sharing private material.
