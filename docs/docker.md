# Install with Docker

Open Quill can run from ready-made Docker images instead of from source. This page covers installing it that way, how it differs from an npm install, and how to run, update, back up and secure it.

New to Docker? [Docker explained](docker-explained.md) describes what the containers, images and volumes are, and what you can safely delete.

Docker is optional. If you use Open Quill on your own computer, [Building and running](building.md) with npm works just as well. **If several people will use the server, use Docker**: it is the only setup where members can run code without being able to reach each other's files or the database.

## Docker or npm

It is the same app either way, with the same features, settings and data. What differs is everything around it.

| | Docker | npm |
| --- | --- | --- |
| **Best for** | Companies, teams and shared servers | One person on their own computer, and developers |
| **You need** | Docker or Podman | Node.js |
| **Install and update** | One command each | Install, build and start; again for every update |
| **Who can run commands in Code** | Everyone with the **Code sessions** permission | Only owners, and [people an owner trusts](building.md#let-other-people-run-commands). Everyone else can create and edit files, but not run them |
| **Where commands run** | In a separate Code box that cannot see the app, the database, other sessions or the network | Directly on the machine, with the same rights as Open Quill |
| **Tools commands can use** | What is in the Code box: Node.js, Python, Git, a C and C++ compiler and common utilities | Whatever is installed on the machine |
| **Your data** | In Docker volumes | In `server/data/` |
| **Services on the same machine** | `http://host.docker.internal:<port>`, and `localhost` is switched to it for you | `http://localhost:<port>` |

**Reasons to choose Docker**

- Commands are isolated, so a whole team can use Code.
- The app itself runs without administrator rights, on a read-only system.
- Every install is identical, and an update replaces everything at once.

**Reasons to choose npm**

- It is lighter: no Docker, no images to download and less memory used.
- Your files are in an ordinary folder.
- As the owner, you can use everything installed on your machine in Code, and change the source.

## Requirements

- **Docker** 24 or newer with Docker Compose. Docker Desktop includes both. Podman with a Compose provider should also work, but the test suite only covers Docker.
- About 2 GB of disk space for the images, and 1 GB of free memory plus what your commands use.

Docker Desktop needs a paid plan in larger companies. Docker Engine on Linux and Podman do not.

## Install

1. Make a folder and download `compose.yaml` into it:

   ```shell
   mkdir open-quill
   cd open-quill
   curl -LO https://github.com/Smoffyy/open-quill/releases/latest/download/compose.yaml
   ```

   In Windows PowerShell, write `curl.exe` instead of `curl`.

2. Start it:

   ```shell
   docker compose up -d
   ```

3. Show the setup token, which proves you run this server:

   ```shell
   docker compose logs app
   ```

4. Open **http://localhost:3001**, enter the token and create the owner account. Then follow [Getting started](getting-started.md).

Only this computer can connect at first. To let others in, put a reverse proxy in front as described in [Enterprise deployment](enterprise.md#reverse-proxy-examples), or set `BIND_ADDRESS` below. With a proxy, set `TRUST_PROXY=1`: without it, everyone looks like one visitor and shares the same sign-in limits. If strangers will be able to sign up, read [Hosting for the public](public-hosting.md) first.

### Build the images yourself

From a clone of the repository:

```shell
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

## Connect a model on the same machine

Inside Docker, `localhost` means the container, not your computer. The address of your computer is `host.docker.internal`, and a Docker install uses it for you: new connections start with it, and an address you enter with `localhost` or `127.0.0.1` is switched to it. This covers model connections, web search, voice, MCP servers and LDAP.

| Backend | Address |
| --- | --- |
| llama.cpp | `http://host.docker.internal:9931` |
| Ollama | `http://host.docker.internal:11434` |
| LM Studio | `http://host.docker.internal:1234/v1` |
| vLLM | `http://host.docker.internal:8000/v1` |

Two things are not switched. Single sign-on providers need an address that works in the browser too. And some services on your machine only accept requests made to `localhost`, so if one refuses the connection, add `host.docker.internal` to the hosts it allows.

On Linux, the model server must also accept connections from Docker. If it only listens on `127.0.0.1`, start it with `0.0.0.0` as its address (`--host 0.0.0.0` for llama.cpp, `OLLAMA_HOST=0.0.0.0` for Ollama) and block its port from other machines in your firewall. Docker Desktop on Windows and macOS does not need this.

## Settings

Put settings in a file named `.env` beside `compose.yaml`, then run `docker compose up -d` again.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3001` | The port on your machine |
| `BIND_ADDRESS` | `127.0.0.1` | Who can connect. `0.0.0.0` accepts other machines directly, without HTTPS, and can bypass a firewall such as `ufw` |
| `OPEN_QUILL_VERSION` | `29` | The image version: a major such as `29` for its newest release, or an exact one such as `29.0.0` |
| `DB_ENCRYPTION_KEY` | empty | The database key. Without it, a key is made and stored beside the data. See [Security](#security) |
| `PUBLIC_URL`, `TRUST_PROXY`, `TRUSTED_ORIGINS`, `TRUSTED_HEADER_*` | empty | The same as in an npm install. See [Building and running](building.md#configure) |
| `BACKUP_FOLDER` | a volume | Where automatic backups go, such as `./backups` or a folder on another disk |
| `CODE_BOXES` | `4` | How many commands can run at once, up to 64 |
| `CODE_MEMORY` | `2g` | The memory each command may use |
| `CODE_CPUS` | `1` | The processors each command may use |
| `CODE_NETWORK` | `none` | `bridge` gives commands internet access. See [Internet access for commands](#internet-access-for-commands) |

### Behind a proxy that signs people in

[Trusted-header sign-in](sign-in.md#trusted-reverse-proxy) needs the proxy's address in `TRUSTED_HEADER_PROXIES`. Inside Docker, a proxy on the same machine appears as the gateway of the app's network, which this command shows:

```shell
docker network inspect open-quill_default --format "{{(index .IPAM.Config 0).Gateway}}"
```

Every program on that machine shares this address, so keep `BIND_ADDRESS` at `127.0.0.1` and use a long `TRUSTED_HEADER_SECRET`.

## The Code box

Commands that the assistant runs in a [Code session](artifacts-sandbox.md#code-mode) never run in the app's container. They run in a Code box:

- **One command at a time.** A box runs a single command, then stops everything it started and clears its temporary files. Two members' commands are never in the same box at the same moment. When every box is busy, commands wait, and one member can use at most half of them.
- **Its own files only.** A box can open the folder of the session it is working for and nothing else. It has no access to the database, the database key, chats, uploads or other sessions.
- **No network, no rights.** Commands run as an unprivileged user on a read-only system, without network access by default.
- **Limits.** Memory, processor time, the number of processes and the run time are capped. A command that takes the workspace over its limit in **Admin Panel → Quotas** is stopped. The limit is 256 MB per session for members unless you change it.

**Admin Panel → Overview → System health** shows how many boxes are running. If none are, Code still works for editing files, and nobody can run commands, the owner included. Commands never fall back to the app's container.

### Internet access for commands

By default, commands such as `npm install` and `pip install` cannot download anything. To allow it, set `CODE_NETWORK=bridge` in `.env` and run `docker compose up -d`.

Commands can then reach the public internet, but not private networks: your local network, the Docker host, the app and cloud metadata addresses stay blocked. If that block cannot be set up, the Code box refuses to start. Two things to know before you turn it on: code can then send out anything it can read in its session, and if the server has a public IP address, code can reach the ports it opens to the internet, like anyone else can.

### Add tools to the Code box

Make a `Dockerfile` beside `compose.yaml` with what you need, for example Go:

```dockerfile
FROM ghcr.io/smoffyy/open-quill-code:29
RUN apt-get update && apt-get install -y --no-install-recommends golang && rm -rf /var/lib/apt/lists/*
```

And a `compose.override.yaml` that builds it:

```yaml
services:
  code:
    image: my-open-quill-code
    build: .
    pull_policy: build
```

Then run `docker compose up -d --build`. The assistant is told which programs are installed.

## Update

```shell
docker compose pull
docker compose up -d
```

The app saves the database before it changes anything, so an update can be undone: [restore](#back-up-and-restore) the backup that ends in `-update` and set `OPEN_QUILL_VERSION` to the version you had. An older version refuses a database whose format is newer than it knows. Read the [changelog](../CHANGELOG.md) before moving to a new major version, which also needs the newer `compose.yaml`.

## Where your data is

Everything is in Docker volumes, which stay when containers are updated or replaced:

| Volume | What is in it |
| --- | --- |
| `open-quill_data` | Databases with their accounts, chats and settings, uploads, project files, artifacts, and the database key if you did not set one |
| `open-quill_workspaces` | The files of Code sessions |
| `open-quill_backups` | Automatic backups. See [Back up and restore](#back-up-and-restore) |
| `open-quill_code` | Nothing to keep. The app and the Code boxes talk through it |

Under **Admin Panel → Storage** you can create more databases, for example one for testing. Each has its own accounts, chats, models and uploads, in the same volumes. Choose **Use next start**, then switch to it:

```shell
docker compose restart app
```

A new database starts empty, so `docker compose logs app` shows a setup token for its owner. To go back, choose the first database there and restart again.

## Back up and restore

Open Quill makes its own backups: every night, and of the database before every update. They hold the database, uploads, project files and artifacts, but not the files of Code sessions. **Admin Panel → Storage** lists them and has **Back up now**.

They are kept in a volume of their own, `open-quill_backups`. To keep them in a folder you can copy elsewhere, or on another disk, set it in `.env` and run `docker compose up -d`:

```shell
BACKUP_FOLDER=./backups
```

On Linux, create the folder first and let the app write to it: `mkdir backups && sudo chown 1000 backups`.

**Restore** one of them:

```shell
docker compose run --rm app node server/scripts/backup.js --list
docker compose stop app
docker compose run --rm app node server/scripts/backup.js --restore 2026-12-22T03-00-00Z-daily
docker compose up -d
```

What was there before is set aside in a folder in the data volume, not deleted. The command says where.

### A full copy to move or keep elsewhere

This copies everything, Code sessions included. `docker compose down -v` deletes all volumes, backups too, so keep a copy on another machine.

**Back up** into the current folder:

```shell
docker compose stop
docker run --rm -u root --entrypoint tar -v open-quill_data:/data:ro -v open-quill_workspaces:/workspaces:ro -v "$PWD:/backup" ghcr.io/smoffyy/open-quill:29 czf /backup/open-quill.tar.gz /data /workspaces
docker compose start
```

**Restore** into a new install, before its first start:

```shell
docker compose create
docker run --rm -u root --entrypoint tar -v open-quill_data:/data -v open-quill_workspaces:/workspaces -v "$PWD:/backup:ro" ghcr.io/smoffyy/open-quill:29 xzf /backup/open-quill.tar.gz -C /
docker compose up -d
```

These commands work in PowerShell and in Linux and macOS shells. Keep `DB_ENCRYPTION_KEY` separately if you set one: a backup cannot be opened without it. If you did not, the key is inside the backup, so anyone who has the file can open it.

## Move from npm to Docker

1. Stop the npm server, and copy its `server/data` folder somewhere safe.
2. If its `.env` has `DB_ENCRYPTION_KEY`, put the same line in the new `.env` beside `compose.yaml`. Copy `PUBLIC_URL`, `TRUST_PROXY` and any `TRUSTED_*` settings too. Do not copy `HOST`.
3. Create the volumes and copy the data in, with the full path to your `server/data` folder:

   ```shell
   docker compose create
   docker run --rm -u root --entrypoint sh -v open-quill_data:/data -v "/path/to/open-quill/server/data:/from:ro" ghcr.io/smoffyy/open-quill:29 -c "cp -a /from/. /data/ && chown -R node:node /data && chmod 700 /data"
   docker compose up -d
   ```

4. Sign in. Addresses that used `localhost`, such as a model on the same machine, now use `host.docker.internal`.

Accounts, chats, projects and Code sessions all move across. If you use a named database, set `OPEN_QUILL_DB` to it in the `.env` file inside the data volume, or pick it under **Admin Panel → Storage**, then run `docker compose restart app`.

## Security

What the Docker install does for you:

| Risk | How it is handled |
| --- | --- |
| A member's code reads other members' files | Each session's folder is closed to every other command, and commands never share a box |
| A member's code reads the database or its key | Neither is present in the Code box |
| Code plants a link that points at a private file | The app refuses to open anything outside the session's folder |
| Code attacks your network, the app or cloud metadata | No network by default. With internet access on, private addresses are blocked |
| Code keeps running, or uses up the machine | Everything a command started is stopped with it, and memory, processors, processes and storage are capped |
| Someone breaks into the app's container | It runs without root or any special rights, on a read-only system, and has no access to Docker |

What is still yours to do:

- **Set `DB_ENCRYPTION_KEY`** before the first start, and keep a copy in your secrets manager. Make one with `openssl rand -hex 32`. To keep it out of the container's environment, [pass it as a file](#keep-the-database-key-in-a-file).
- **Use HTTPS** through a reverse proxy for anyone who is not on the same machine.
- **Keep `CODE_NETWORK=none`** unless people need downloads.
- **Protect the host.** Anyone who controls Docker on it can read everything, so keep it updated and limit who can sign in to it.
- **Watch disk space.** The storage limit applies to each session, so many sessions together can still fill a disk. **System health** shows what is free, and keeping Docker's data on its own disk protects the rest of the machine.
- **Watch owner accounts.** An owner can add MCP servers that run a command inside the app's container, with access to its data.

### Keep the database key in a file

Save the key in `db_key.txt` beside `compose.yaml`, and add a `compose.override.yaml`:

```yaml
services:
  app:
    environment:
      DB_ENCRYPTION_KEY_FILE: /run/secrets/db_key
    secrets: [db_key]

secrets:
  db_key:
    file: ./db_key.txt
```

On Linux, the app runs as user ID 1000, which must be able to read the file. Limit it to that user with `sudo chown 1000 db_key.txt && sudo chmod 400 db_key.txt`.

### What remains

No setup removes every risk. Containers share the host's kernel, so a flaw in the kernel or in Docker could let code out of its box. If you run code from people you do not trust, put Open Quill on its own virtual machine, and consider a stricter container runtime such as gVisor.

## Break-glass recovery

If the owner is locked out:

```shell
docker compose exec app node server/scripts/auth-recover.js --email owner@example.com
```

See [Break-glass recovery](enterprise.md#break-glass-recovery).

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| The page does not open | `docker compose ps` shows whether the app is healthy, and `docker compose logs app` shows why not |
| A local model is unreachable | Check that it is running and that the port is right. On Linux, it must listen on `0.0.0.0`, see [Connect a model on the same machine](#connect-a-model-on-the-same-machine) |
| Code says **Files only** | No Code box is running. Look at `docker compose logs code`, and at **System health** in the admin panel |
| `npm install` or `pip install` fails in Code | Commands have no internet access by default. See [Internet access for commands](#internet-access-for-commands) |
| A command stops with "it may have run out of memory" | Raise `CODE_MEMORY` |
| The port is already in use | Set `PORT` in `.env` |
| `compose.yaml` is refused as invalid | Update Docker Compose. Version 2.24 or newer is recommended |

## Remove it

`docker compose down` removes the containers and keeps your data. `docker compose down -v` also deletes the data, for good.