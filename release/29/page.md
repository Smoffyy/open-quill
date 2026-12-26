---
summary: Open Quill 29 shows you everything the assistant does, lets it draw right inside a reply, and gives a whole team a safe place to run code.
credit: Photo: Lena River Delta, Siberia, seen by Landsat 7. Courtesy of the U.S. Geological Survey and NASA. Rotated, with adjusted colors and added grain.
---

## Introduction

Open Quill is a chat app for language models that runs on your own computer or server. It works with local models and with cloud providers you bring a key for, and nothing leaves your machine unless you set it up that way.

This release draws a clearer line between thinking and building. Projects hold what many chats share: files, instructions and notes. Code is where files are written and commands run, and it now shows its work.

## Code you can follow

Every step of a Code session now shows exactly what was done, while it happens and later in the conversation: the lines that were written or replaced, the command with its output, and changes to the plan.

![A Code session showing an edited file, a new test file, the test output and a list of changed files](images/code.webp "A Code session: the lines that changed, the command that ran, and Undo beside the list of files.")

**Undo a reply.** New files are deleted and edited files go back to how they were. The assistant is told on its next turn, and a file you changed since is never overwritten.

**See every change.** The files panel has a Changes tab with the differences of every file written in the session, and each file you open gets its own tab.

**Keep an overview.** A list beside the conversation shows the workspace, the files the session wrote and the lines changed.

## Visuals in a reply

A model can now draw charts, diagrams and small interactive explainers inside its answer. A visual appears piece by piece while the reply is written, then comes alive once it is complete.

![A reply with a slider, three key figures and a line chart of how long the cash lasts](images/visual.webp "A visual inside a reply. Moving the slider redraws the chart.")

**Sandboxed.** Each visual runs in a frame of its own with no access to the network, your session or the app.

**At home in every theme.** Visuals take their colors and font from the theme you use, and change with it.

**Off until you want it.** An admin switches visuals on for each model.

## Docker and isolation

Open Quill can now be installed from ready-made Docker images with one command, and updated with another. It is the setup we recommend for teams, because the code people run is kept apart from the server and from each other. [Docker explained](docs/docker-explained.md) describes each part.

**Safer without Docker, too.** In an npm install, only the owner can run commands now, unless they allow someone else. Everyone keeps Code for creating and editing files.

**Backed up every night.** The server backs itself up, and copies the database before an update changes it. If that copy cannot be made, the database stays as it is.

**Hidden means hidden.** Thinking and tool calls that a model hides are no longer sent to members at all.

## Usage limits you can follow

If you share cloud models with others, you can cap what each person uses, per month and now per time window. Everyone sees where they stand: what is used, when it resets, and when it would run out at the current pace. [Usage limits](docs/usage-limits.md) explains it all.

![Two bars for the current session and this month, with the amount used and when each resets](images/usage.webp "The limits as a member sees them. The marker shows how far through the time you are.")

**Replies wrap up.** A reply that reaches a limit gets a short last turn to finish its point, instead of ending wherever it was.

**Free models keep going.** A model without a price never counts, which is the default for local models.

**Room to be generous.** Admins can make usage go twice as far for a while, reset everyone at once, or give each person a reset to use when they choose.

## What changed since 28

The differences you are most likely to notice after updating.

| | Open Quill 29 | Open Quill 28 |
| --- | --- | --- |
| **Steps in Code** | **Shown in full** the lines, the command and its output | Short summaries |
| **Undo a reply’s file changes** | **Yes** for the latest reply | No |
| **Visuals in a reply** | **Yes** charts, diagrams and small tools | No |
| **Install** | **Docker or npm** | npm |
| **Commands from members** | **In an isolated box** with npm, only the owner by default | Directly on the server |
| **Backups** | **Every night** and before every update | By copying the data folder yourself |
| **New accounts** | **Wait for approval** on a new server | Open by default |
| **Usage limits** | **Per month and per time window** | Per month |
| **Import chats** | **ChatGPT, Claude and Open Quill** | Open Quill |

## Install

Use Docker for a team or a shared server, and npm on your own computer. It is the same app either way, with the same features, settings and data.

```shell Docker
mkdir open-quill
cd open-quill
curl -LO https://github.com/Smoffyy/open-quill/releases/latest/download/compose.yaml
docker compose up -d
docker compose logs app
```

```shell npm
git clone https://github.com/Smoffyy/open-quill.git
cd open-quill
npm run install:all
npm run build
npm start
```

Then open http://localhost:3001. With Docker, the log shows the setup token for the owner account. With npm, the first account becomes the owner.