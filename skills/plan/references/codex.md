# Codex CLI

Commands checked with Codex CLI 0.180.0. Read the current `slug` and `input_modalities` fields in `~/.codex/models_cache.json`. Choose a model that supports the input. For audio, check for `audio`.

## Run a single task

Replace the placeholders. In Bash, feed the brief on stdin.

```bash
codex exec -m <model> --effort <level> -s read-only -C "<folder>" -o "<result.txt>" - < brief.md
```

In PowerShell, set the output encoding and pipe the text instead. Windows PowerShell 5.1 otherwise damages non-English text.

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
Get-Content -Raw -Encoding UTF8 brief.md | codex exec -m <model> --effort <level> -s read-only -C "<folder>" -o "<result.txt>" -
```

- With project cards on, feed the file written by `project-card.mjs brief` in place of `brief.md` when Codex may write.
- Use `read-only` for review and analysis. For authorized edits, change the sandbox to `-s workspace-write`. Leave commits and pushes to the main session under the user's rules.
- Set both model and effort explicitly. Choose a supported level from `low`, `medium`, `high`, `xhigh`, `max` or `ultra`. Reserve the highest settings for a last resort.
- When passing the prompt as an argument, close stdin (`</dev/null` in Bash) so the process doesn't wait for input.
- When `codex` is enabled, `scripts/quota.mjs` reads the last `rate_limits` entry from the newest session JSONL file under `~/.codex/sessions` (using `CODEX_HOME` if set) without showing session content. Expired entries report as `unavailable (stale record)`. An ephemeral run leaves no session record.

## Media

Files sent for analysis are uploaded to OpenAI. Check permission before sending private material, especially other people's faces or voices.

- **Generate an image** with `workspace-write`. Ask Codex to use its built-in image tool and copy the result to a named PNG in the working folder. The original may also remain under `~/.codex/generated_images`. Inspect the output before handing it over.
- **Supply images** with `-i <file>`. This flag can take multiple files, so pass the prompt before it or on stdin.
- **Understand video** by putting the file in the working folder and naming it in the brief. Ask Video Understanding to examine the frames and audio. Specify important time ranges for a long clip.
- **Understand audio** by wrapping it in an MP4 with a black video track, then using the video workflow. Direct WAV input was unreliable.

```sh
ffmpeg -f lavfi -i color=black:s=320x240:r=5 -i speech.wav -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac speech.mp4
```

Only short, clear English speech was checked. Verify results separately for other languages, music or long recordings.
