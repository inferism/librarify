# librarify

Librarify is a Claude Code skill that reads a project and turns it into a small
library of books a newcomer can browse. Each part of the system is a room, each
topic is a book on a shelf, and each book ends with a short quiz. You explore it
as a 3D building in the browser. It writes one offline page and the same
content as data.

![The sample library on the ten-minute tour: a 3D library building with six carpeted rooms of bookcases, a dotted trail with four numbered stops, and one book open on the reading desk with a "Check yourself" quiz button](docs/library.png)

*The sample library from `examples/`, on the ten-minute tour.*

## Install

You need [Claude Code](https://claude.com/claude-code) and
[Node.js](https://nodejs.org) 18 or later. Copy the `skill/` folder from this
repository to `~/.claude/skills/librarify`.

**macOS / Linux**

```bash
mkdir -p ~/.claude/skills/librarify && cp -R skill/. ~/.claude/skills/librarify/
```

**Windows (PowerShell)**

```powershell
New-Item -ItemType Directory -Force "$HOME\.claude\skills\librarify" | Out-Null
Copy-Item -Recurse -Force skill\* "$HOME\.claude\skills\librarify"
```

Run these from the repository root. Start a new Claude Code session afterwards so
it picks up the skill. To upgrade, run the same command again; rebuild a library
(`/librarify`) to get the new viewer.

## Use

In any project, open Claude Code and type:

| Command | Does |
|---|---|
| `/librarify` | Build the library for the current project |
| `/librarify <path>` | Build for one sub-folder only |
| `/librarify --help` | Show help |

Claude looks at the project, plans the books, writes them, and builds the page.
Small projects take a few minutes; larger ones use several helpers at once and
Claude asks before starting on a very large project. When it finishes you get a
short report: how many books, how much of the source is covered, what was left
out, and what could not be determined.

Running `/librarify` again rebuilds the library from scratch. After a library
exists, you can also ask Claude questions about the project and it answers from
the books first.

## In the library

Open `librarify/index.html` by double-click.

- **Ring the bell** at the front desk for the ten-minute tour, or pick another
  reading path; a trail with numbered stops leads from book to book.
- **Hover** a book to see what it covers, **click** it to pull it off the shelf
  and read it at one of three depths: Blurb, Summary or Full.
- **Take the quiz** at the end of a book (the **Quiz** tab, or press `4`). You
  get the answer and why straight after each question, then a score. Your best
  score is kept, and full marks put a gold ribbon on the book.
- **Turn** the building with `Q` and `E`, **drag** to move, **scroll** to zoom in
  close enough to read the spines. **Search** fades every book that does not
  match.
- Switch to the **list view** with `L`, or the light and dark themes with `t`.
  Press `?` for every shortcut. Phones open in the list view, and so does any
  browser without WebGL.

Reading progress and quiz scores stay in your browser.

## What you get

A folder named `librarify/` in the project:

| File | What it is |
|---|---|
| `index.html` | The 3D library. One self-contained file (about 0.8 MB, three.js included) that works offline |
| `library.json` | The same content as data: wings, books, chapters, quizzes, sources, reading paths |

## Privacy and safety

- Nothing is sent anywhere. The page makes no network requests.
- Claude never opens secret-bearing files (`.env`, keys, credentials, anything
  git-ignored) and never copies secret values into the books. The build stops if
  it finds one.
- It runs nothing from your project and writes only inside `librarify/`.
- The one third-party library, [three.js](https://threejs.org) (MIT), ships
  inside the skill and is checked against a pinned checksum on every build.
- **The library describes your project's internals.** Read it before you share it,
  and treat committing or publishing it as a decision.

Details, limits and how to report a problem are in [SECURITY.md](SECURITY.md).
How it is built is in [ARCHITECTURE.md](ARCHITECTURE.md).
