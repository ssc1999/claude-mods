# claude-mods

Ten mods for Claude Code. Nine are function-hook plugins, eight of them inspired by the "9 Claude Mods" walkthrough; the tenth, `blueprint`, is an MCP server with a skill. The video's ninth, *You Should Know*, ships with Claude Code: turn it on with `claude plugin enable cc-plugin-you-should-know@builtin`.

| Mod | What it does |
| --- | --- |
| `blast-radius` | Stops destructive shell commands (`rm -r`, `git reset --hard`, `git clean -f`, force push, `git branch -D`, `git stash clear`...) and asks first, listing exactly which files, changes or commits would be lost. |
| `reflect` | When you correct Claude ("no, ...", "I wish...", "from now on...", also in Spanish), a band above the prompt offers to save the correction as a lasting rule in memory or CLAUDE.md. |
| `cache-tax` | Status line with the prompt cache's time left; asks before a message that would re-read a cold cache (with the token count); `/keepwarm [hours\|off\|status]` pings the cache while you're away. |
| `ink-skin` | Grafito: a cool graphite / light-gray theme with a sky-blue accent for the desktop and mobile apps (terminals draw no themes). |
| `savvy-progress` | A progress bar above the prompt from Claude's task list, and `/agents-panel`: every subagent as a pixel crab with its model, tokens, time and estimated cost. Edit `hooks/mascots.ts` to restyle the crabs. |
| `file-tree` | A floating widget (drag it to any corner) of the files Claude is editing, changed, committed and read, newest first; expand it for a grouped list with Clear and Close. Opens on the first edit, or `/filetree` (`/filetree full` for the side panel). |
| `replay-theater` | After a turn that edited files, **▶ Replay** steps through every edit as a diff, with autoplay. Also `/replay`. |
| `terminal-browser` | `/browse <url \| localhost:3000 \| ./page.html \| pr 12>`: headless Chrome renders the page in a side pane as terminal pixels, a sharp image (kitty, Ghostty, iTerm2) or a reader view with clickable links. In a terminal, Claude can open pages it builds for you. |
| `narrator` | Reads Claude's replies out loud like a conversation: a short spoken retelling of each answer (or the whole reply with `/narrate full`), in OpenAI's natural voice (`gpt-4o-mini-tts`, warm conversational tone in the reply's language); typing a new prompt cuts it off. `/narrate on \| full \| off \| stop \| test`. Set your key once per machine with `claude plugin configure narrator@claude-mods --values-stdin` (`{"openai_api_key":"…"}`, kept in the system's secure storage) or the `OPENAI_API_KEY` variable. With no key, no network or no audio player (a Linux terminal) it falls back to the system voice. The retelling is one small-model call per long reply. |
| `blueprint` | Checked, interactive diagrams of a codebase, a flow, a schema or a plan (architecture, workflow, sequence, dataflow, lifecycle, ERD, tree, class, timeline, waterfall) as one HTML file. An MCP server and a short skill: cites code by function name, picks the layout with the fewest crossings, screenshots its own work, diagnoses the repo's structure and reports which boxes no longer match the code. Fork of Archify (Apache-2.0); needs Node 18+ and Chrome/Chromium. |

## Install

At the prompt of a terminal session, one line per mod:

```text
/plugin install blast-radius --marketplace ssc1999/claude-mods
```

From a shell:

```bash
claude plugin install blast-radius --marketplace ssc1999/claude-mods
```

All of them at once from a shell:

```bash
for m in blast-radius reflect cache-tax ink-skin savvy-progress file-tree replay-theater terminal-browser narrator blueprint; do claude plugin install $m --marketplace ssc1999/claude-mods; done
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `ssc1999/claude-mods`, then **Add plugin**.

On a machine where you edit the mods, add your clone as the marketplace instead, so edits apply without a push (a marketplace name has one source per machine, so use one or the other):

```bash
claude plugin marketplace add /path/to/claude-mods
claude plugin install blast-radius@claude-mods
```

To update a GitHub install after new commits: `claude plugin marketplace update claude-mods`, then start a new session.

## Requirements and limits

- Claude Code with function-hook mods (2.1.287 or newer).
- `terminal-browser` needs a Chrome-based browser (Chrome, Chromium, Edge, Brave). Its **Pixels** view converts the screenshot with `sips` (macOS), `ffmpeg` or ImageMagick; without any of them it keeps the image and text views.
- Each mod has tests: `claude plugin test <mod>` (blueprint: `node --test blueprint/tests/*.test.mjs`).
