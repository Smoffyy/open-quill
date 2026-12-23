# Artifacts and Code sessions

## Artifacts in a chat

When you ask for something substantial that you will want to keep, such as a document, a plan, a letter, a web page, a dashboard or small app, an SVG image, a Mermaid diagram or a single script, the assistant can write it as an **artifact**. It opens in a panel beside the chat, and the reply shows a card you can click to open it again.

- Documents, web pages, SVG and Mermaid diagrams open rendered, with a switch to the source.
- **Edit** changes an artifact yourself, and the assistant sees your edits in the next turn.
- Ask for a change and the assistant edits the same artifact, so every change is a new version you can compare and restore, rather than a near-copy under a new name.
- **Add to project** copies an artifact into a project's knowledge, where every chat in that project can read it.
- Download one artifact, or **Download all** as a zip. `Alt+A` opens and closes the panel (**Artifacts panel, or files in Code** in the shortcut list).

Each artifact stands on its own. A project of several files that work together, or code that has to be run, belongs in [Code mode](#code-mode).

An admin can switch artifacts off for a model under **Admin Panel → Models → Tools**. A forked chat keeps a copy of its artifacts, and deleting a chat deletes them. Incognito chats never have artifacts.

## Visuals in a reply

When a picture explains better than words, the assistant can draw a **visual** right inside its reply: a chart, a diagram, or a small interactive explainer such as a calculator with a slider. It appears piece by piece while the reply is written, matches your light or dark theme, and stays part of the conversation like any other text.

- A visual runs in a sandbox. It cannot read the page around it, your account or your other chats, and it has no network access, so it cannot load anything from the internet.
- Charts use a copy of Chart.js that ships with Open Quill.
- Links in a visual open in a new tab.

Visuals are off until an admin switches them on for a model under **Admin Panel → Models → Tools**.

## Code mode

The sidebar has a **Chat / Code** switch. Chats are ordinary conversations. A **Code session** is a chat that also gets a sandbox: a workspace with a file system and a shell. The assistant can create and edit files, install packages, run builds and fix what fails.

To start one, switch to **Code** and describe what to build. Every session starts from scratch, in an empty private folder of its own. **Add to project** on any of its files copies that file into a project's knowledge. Only models an admin has marked **Available in Code** can run Code sessions, and they are greyed out in the Code model picker otherwise.

While the assistant works, every step is shown as it happens: the lines it adds and removes in a file, each command with its output, searches and plan updates. The steps stay in the conversation, so you can look back at exactly what was done. Click a step or a group to fold it, or turn off **Show step details** in the session's menu for a short summary of each group instead. A finished reply that wrote files ends with a card listing them.

- Click a file on the card, or a file name in the reply, to open it.
- **Undo** on the latest reply deletes the files it created and puts edited files back. Changes made by commands stay, and Undo is not offered when the reply also deleted, moved, copied or unpacked files.
- **Plan**, in the menu beside the model name, makes the assistant explore and write a plan before changing anything. Pick **Auto** in the same menu to leave Plan mode.

Only Code sessions have a sandbox. Chats, including chats in a project, never run commands or change files on the server; a project's documents are read-only knowledge. See [Organizing your chats](organizing-chats.md#projects).

## The files panel

The list beside the conversation shows the session's workspace, its latest outputs and the lines changed. Drag its edge to resize it, or double-click the edge for the normal width. The button in the top bar hides it, and on a narrow window opens it as a menu.

Open the files panel from the top bar, or with `Alt+A`. It has a **Changes** tab with the differences of every file written in the session, a **Files** tab with the whole workspace, and a tab for each file you open.

- Folders expand and collapse. Build and dependency folders such as `node_modules` are hidden, and so is anything in the workspace's `.gitignore`.
- **Filter files** narrows the list by name.
- Drag the edge to resize the panel, or use full screen.
- A file the assistant is still writing appears live, marked as being written.

## Viewing and editing

- **Code and text** are highlighted, with **Find in file**.
- **HTML, SVG, Markdown and Mermaid** (`.mmd`) switch between the source and a **Preview**.
- **Images** open in a viewer.
- Files that cannot be shown are offered as downloads.

**Edit** opens a file for changes, and **Save** writes a new version. Editing waits until the current reply finishes, so you and the assistant never write the same file at once.

## Versions

Every change to a file is kept.

- **Version history** steps through the versions.
- **Show changes from previous version** shows a diff, and **Jump to first change** moves to the first difference.

## Downloading

Download a single file, or **Download all** for the whole workspace as a zip. The **Artifacts** page in the sidebar lists the documents your chats have written; Code files stay in their session.

## Where it runs

Each session has its own folder on the server. Where its commands run depends on how Open Quill was installed, and the list beside the conversation says which one applies to you:

- **Isolated commands**: the server was [installed with Docker](docker.md). Commands run in a separate box that can open only this session's files. It has no network access unless an admin allowed it, and everything a command starts ends with it.
- **Commands on this server**: you own an npm install, or an owner [allowed you to run commands](building.md#let-other-people-run-commands). Commands run directly on the machine, with its network access, as if you had typed them. Paths stay inside the workspace and a fixed list of dangerous commands is refused, but a program you run can still reach the rest of the machine.
- **Files only**: commands cannot run for your account. The assistant can still create, edit and compare files, and tells you how to run them yourself.

An admin sets how much storage each sandbox can use under **Admin Panel → Quotas**.