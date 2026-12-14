# Coauthor Changes

**See what your co-author changed — right inside the note, word by word.**

[Русская версия](README.ru.md)

![Reviewing a co-author's changes](docs/review.gif)

You and a co-author write in a shared folder under git. After a sync you know *that* something changed, but not *what*. A regular diff does not help much either: in Obsidian a paragraph is one long line, so a one-word edit shows up as a rewritten paragraph.

Coauthor Changes highlights the other person's edits directly in the editor, the way track changes works in a word processor:

- only **their** changes — your own commits are never highlighted;
- only **since you last looked** — mark a note as seen, and next time you get only what is new;
- **word by word**, not line by line.

The plugin only **reads** git. Sync the folder however you like: your own script, Obsidian Git, GitHub Desktop or the terminal.

## Features

**Word-level highlights.** Inserted text is highlighted, deleted text is struck through, a replacement shows the old words right before the new ones. A bar in the margin marks every paragraph with a change.

![Word-level highlights](docs/word-by-word.png)

**A banner above the note.** Who changed it, how many changes, since when. Arrows step through the changes one by one; each step shows the kind of change, the commit message and the time. **Seen** clears the highlights; **Show again** brings them back.

**Hover for details.** Author, time and commit — and for a replacement, the text that was there before.

**Deleted paragraphs stay out of the way.** They collapse into a small chip (“Deleted paragraph · 22 words · show”) and expand into struck-through text when you need them.

**A list of everything you have not seen yet.** The *Coauthor changes* panel lists notes with new changes from others. A big dump of new notes is grouped by folder, and a whole folder can be marked as seen at once.

![Folder groups for a dump of new notes](docs/dump.gif)

**Signals you will not miss.** A notification when commits from others arrive, dots in the file explorer, a counter in the status bar.

**A table when there is too much.** If a note has more changes than a threshold, the banner offers a before / after table instead of a wall of highlights.

**Native in any theme.** All colours come from your theme, so the plugin looks at home in the default theme, light or dark, and in custom themes.

| Default theme, dark | A custom theme (BrutalGarden) |
|---|---|
| ![Default dark theme](docs/dark.png) | ![BrutalGarden theme](docs/theme-brutalgarden.png) |

**English and Russian.** The interface follows Obsidian's language; you can also pick one in the settings.

## How it works

- The plugin finds git repositories inside the vault: the vault root and any folder that has its own `.git`. It never looks above the vault.
- “You” are the `user.name` and `user.email` from git in each repository, plus any extra names in *Also me*.
- Every 30 seconds, and whenever you come back to the window, it checks whether `HEAD` moved.
- To tell your edits from theirs, it replays the commits one by one and remembers who inserted and who deleted each piece of text. Your own commits — even the ones that arrive inside your co-author's merge commit — are never highlighted.
- The “last looked” bookmarks live in the plugin's own data in your vault. Nothing is written to your notes or to git, and the plugin makes no network requests.

## Installation

**With BRAT** (until the plugin is in the community catalog):

1. Install **BRAT** (Obsidian42 — BRAT) from Community plugins.
2. BRAT → *Add a beta plugin for testing* → `rustam-aka-rust/obsidian-coauthor-changes`.
3. Enable **Coauthor Changes** in Settings → Community plugins.

**Manually:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/rustam-aka-rust/obsidian-coauthor-changes/releases/latest) into `<vault>/.obsidian/plugins/coauthor-changes/` and enable the plugin.

You need git installed on the computer. On first start the plugin begins from your latest commit, so it stays quiet until someone else commits.

## Settings

| Setting | What it does |
|---|---|
| Who I am | Shows the git identity the plugin treats as you. |
| Also me | Extra names or emails that are also you (another computer, another account). |
| Where to look | Every git folder found in the vault, each with an on/off switch. |
| Language | Same as Obsidian, English or Russian. |
| Deleted text | Collapse into a chip, show struck through, or hide. |
| Table instead of highlights | Above this number of changes the banner offers a before / after table (default 30). |
| Notify about new changes | Show a notification when commits from others arrive. |
| Path to git | Only if git lives somewhere unusual. |

## Commands

- Open the list of changes
- Next co-author change / Previous co-author change
- Mark this note as seen
- Mark all changes as seen
- Check for changes now

## Your own colours

Highlights use your theme's blue and orange. To change them, add a CSS snippet:

```css
body {
  --cc-ins-rgb: 46, 92, 255;   /* inserted text */
  --cc-del-rgb: 255, 107, 53;  /* deleted text */
}
```

## Limitations

- Desktop only: the plugin runs your local git.
- Highlights appear in the editor (Live Preview and Source mode), not in Reading view yet.
- A merge commit is shown as one step; whose step it is depends on the commits it brings in.
- Notes that are entirely new are not highlighted line by line — they get a “new note” banner instead.

## Development

```bash
npm install
npm test        # core and reports on real temporary git repositories
npm run build   # type check + tests + production build
```

## License

MIT © Rustam Agamaliev
