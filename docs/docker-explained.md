# Docker explained

You do not need to know Docker to use Open Quill with it. This page is for when you open Docker Desktop, see a list of names, and wonder what they are and what you can safely delete. To install, follow [Install with Docker](docker.md).

## The idea in one minute

Docker runs programs in closed boxes, each with everything the program needs. Three words explain almost everything:

| Word | What it is | Compare it to |
| --- | --- | --- |
| **Image** | A finished package: the program and everything it needs. It never changes, and it holds none of your data | An installer |
| **Container** | An image that is running. You can delete it and make a new one at any time | The program, open on your screen |
| **Volume** | A folder that Docker keeps outside the containers. **Your data is here** | Your documents folder |

So you can throw away containers and images whenever you like, and Docker makes them again. **Only volumes hold something you cannot get back.**

A fourth word is **Compose**. It is the part of Docker that reads `compose.yaml` and starts all the containers together, so you type one command instead of five long ones.

## How the pieces fit together

```
  Your browser
       |
       |  http://localhost:3001
       v
  +-----------------+      asks for one       +-------------------+
  |      app-1      |  command at a time      |  code-1 to code-4 |
  |                 | ----------------------> |                   |
  |  the website,   |                         |  run commands of  |
  |  accounts and   | <---------------------- |  Code sessions,   |
  |  chats          |      sends the output   |  no network       |
  +-----------------+                         +-------------------+
     |     |     |                                      |
     v     v     +--------------------+-----------------+
   data  backups                      v
                                 workspaces
```

The boxes are containers. The names at the bottom are volumes. The Code containers can reach `workspaces` but not `data`, and that is what keeps code people run away from accounts and chats.

## What you see in Docker Desktop

Open Quill uses four pages: **Containers**, **Images**, **Volumes** and **Builds**. You can ignore the others, such as Kubernetes, Models and Extensions.

### Containers

One row named **open-quill**. Click the arrow beside it to see what is inside:

| Name | What it does | Port |
| --- | --- | --- |
| `app-1` | Open Quill itself: the website, accounts, chats and settings | `3001:3001` |
| `code-1` to `code-4` | The [Code boxes](docker.md#the-code-box). Each runs one command at a time, then cleans up after itself | none |

- **A green dot** means it is running.
- **The port** reads "on your computer : inside the container". `3002:3001` means you open `localhost:3002`. The group's own row never shows a port, only the rows inside it do.
- **The Code boxes have no port on purpose.** Nothing outside should be able to reach them.
- **Four boxes** means four commands can run at once. They use almost nothing while they wait. Set `CODE_BOXES` to have fewer or more.

Click `app-1` to see its log, which is the first place to look when something is wrong.

### Images

| Name | What it is |
| --- | --- |
| `ghcr.io/smoffyy/open-quill` | The app, downloaded ready to use |
| `ghcr.io/smoffyy/open-quill-code` | The Code box, with Node.js, Python, Git and a C compiler |
| `open-quill:local`, `open-quill-code:local` | The same two, built on your computer from the source code |

You have the first two or the last two, depending on how you installed. Each shows as almost 1 GB, but they share parts, so together they take about 1.5 GB.

The part after the colon is the **tag**, which is the version. `29` means the newest release of version 29, and `local` means you built it yourself.

### Volumes

| Name | What is in it | If you delete it |
| --- | --- | --- |
| `open-quill_data` | Accounts, chats, settings, uploads, project files, artifacts, and the database key if you did not set your own | **Everything is gone**, unless you have a backup |
| `open-quill_backups` | Automatic backups | You lose your way back |
| `open-quill_workspaces` | Files of Code sessions | Those files are gone. Automatic backups do not include them |
| `open-quill_code` | Nothing of yours. The app and the Code boxes talk through it | Nothing happens. It is made again |

Click a volume to look at the files in it. `data.db` is the database. It is encrypted, so opening it shows only scrambled text.

A volume is not an ordinary folder that you find in Windows Explorer or Finder. To have your backups in one, set `BACKUP_FOLDER`, as described in [Back up and restore](docker.md#back-up-and-restore).

### Builds

A history of every time you built the images yourself. If you use the downloaded images, it is empty. You can delete all of it.

## What each file is for

If you installed with the downloaded images, you have one file, `compose.yaml`, and perhaps a `.env` beside it. With the source code you have all of these:

| File | What it does |
| --- | --- |
| `compose.yaml` | The plan: which containers to start, which volumes and port they get, and what they may not do |
| `compose.build.yaml` | An addition that says "build the images from this source code instead of downloading them" |
| `docker/Dockerfile` | The recipe for both images, step by step |
| `.dockerignore` | What must never go into an image, such as your data and your `.env` |
| `docker/test.mjs` | The automatic tests that try to break the isolation. Only developers need it |
| `.env` | Your settings, such as `PORT`. See [Settings](docker.md#settings). In the source code folder, the npm version reads this file too |

## Inside the containers

You rarely need this, but these names appear in logs and in the admin panel:

| Folder | In | What it is |
| --- | --- | --- |
| `/app` | app | The program. It is read-only, so nobody can change it, not even someone who breaks in |
| `/app/server/data` | app | The `open-quill_data` volume |
| `/backups` | app | The `open-quill_backups` volume, or your own folder |
| `/workspaces` | both | The `open-quill_workspaces` volume, with one closed folder per session |
| `/run/open-quill` | both | The `open-quill_code` volume |
| `/runner` | Code box | The small program that runs one command and cleans up |
| `/tmp` | both | Scratch space in memory, gone when the container stops |

Inside a container, `localhost` means the container itself. That is why a model on your computer has the address `host.docker.internal`. Open Quill switches `localhost` to it for you.

## What the commands do

Run them in the folder that has `compose.yaml`.

| Command | What happens | Your data |
| --- | --- | --- |
| `docker compose up -d` | Makes and starts whatever is missing or has changed. `-d` means in the background | Kept |
| `docker compose stop` | Turns the containers off. They stay in the list | Kept |
| `docker compose start` | Turns them on again | Kept |
| `docker compose restart app` | Restarts only the app | Kept |
| `docker compose pull` | Downloads newer images | Kept |
| `docker compose logs app` | Shows what the app wrote | Kept |
| `docker compose ps` | Lists the containers and whether they are healthy | Kept |
| `docker compose down` | Stops and deletes the containers | Kept |
| `docker compose down -v` | Deletes the containers **and the volumes** | **Deleted, backups too** |

If you build from the source code, there is nothing to download. Use this longer command to start and to update, in place of `up -d` and `pull`:

```shell
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

The two `-f` name the files to use, and `--build` makes new images from the current code. The first time takes several minutes. After that, Docker reuses every step that has not changed and marks it `CACHED`. Everything else in the table stays the same.

### What happens in an update

1. Docker downloads or builds the new images. The old version keeps running.
2. It replaces the containers with new ones. This takes a few seconds, and people reconnect by themselves.
3. The new app opens the same volumes. It saves a copy of the database, then makes the changes the new version needs.

Your data never moves. Only the program around it is replaced.

## What can I delete?

| | Safe? |
| --- | --- |
| Containers, including the whole **open-quill** row | Yes. `docker compose up -d` brings them back with your data |
| Images | Yes. They are downloaded or built again |
| Everything under **Builds** | Yes |
| The volume `open-quill_code` | Yes |
| The volumes `open-quill_data`, `open-quill_workspaces` and `open-quill_backups` | **No** |

Be careful with **Clean / Purge data** in Docker Desktop's Troubleshoot menu and with `docker volume prune --all`. Both can delete volumes, and not only those of Open Quill.

### Free disk space

If you build the images yourself, Docker keeps the pieces of old builds, which can grow to many gigabytes. These two commands remove what is no longer used, and never touch volumes:

```shell
docker builder prune --all
docker image prune
```

The next build is slower once, because it starts from the beginning.

## Common questions

**Does it start again after a reboot?** Yes, as soon as Docker is running, unless you stopped it yourself. In Docker Desktop, turn on starting when you sign in to your computer.

**Do I have to keep Docker Desktop open?** You can close its window. If you quit it completely, Open Quill stops too.

**I deleted the containers. Is everything lost?** No. Run the start command again. Your account and chats are still there, and it does not ask for a setup token.

**It asks for a setup token, but I already have an account.** The app is looking at an empty data volume. Check that you are in the same folder as before and that `open-quill_data` is in the list of volumes.

**Can the npm version and Docker run at the same time?** Yes, with separate data. Give Docker another port, or your browser and the npm version may talk to the wrong one. In PowerShell: `$env:PORT = "3002"` before you start it.

**Is it slower than npm?** Not noticeably. Models do not run in Docker, so their speed stays the same.

## Words you may come across

| Word | Meaning |
| --- | --- |
| **Compose** | The part of Docker that starts several containers from one file |
| **Service** | One entry in `compose.yaml`. Open Quill has two: `app` and `code` |
| **Project** | Everything started from one `compose.yaml`. It is named `open-quill`, which is why all the names begin with it |
| **Dockerfile** | The recipe an image is made from |
| **Registry** | A website that stores images. Open Quill's are on `ghcr.io`, which belongs to GitHub |
| **Healthy** | The app answers. Docker asks it every 30 seconds |
| **Mount** | Making a volume or folder appear inside a container |
| **Host** | The computer that Docker runs on |