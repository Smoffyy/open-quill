# Building and running

This page covers installing Open Quill with npm, from source or from a release: configuring it, building the client, running it and updating it. For every npm script, see [Commands](commands.md).

There are two ways to run Open Quill. Both are the same app with the same features.

- **npm**, on this page: lighter, and a good fit for one person on their own computer and for development.
- **[Docker](docker.md)**: one command to install and update, and recommended whenever several people use the server.

The main difference is [Code sessions](artifacts-sandbox.md#code-mode). With npm, commands run directly on the machine, so only the owner can run them and everyone else can only create and edit files. With Docker, commands run in an isolated box, so everyone allowed to use Code can run them. [Docker or npm](docker.md#docker-or-npm) compares the two in full.

## Requirements

- **Node.js 22.23.2 or newer.** CI and release builds use Node 26, so use 26 if you hit a difference.
- **npm**, which comes with Node.
- **A model**: one running on your machine (Ollama, llama.cpp, LM Studio or vLLM), or an API key from a cloud provider.
- **Git**, if you clone the repository. Otherwise download a release.

If `npm install` fails while building a native module (`argon2` or `better-sqlite3-multiple-ciphers`), install the build tools for your platform and run it again.

## Install from source

```shell
git clone https://github.com/Smoffyy/open-quill.git
cd open-quill
npm run install:all
```

`npm run install:all` installs dependencies for the repository root, `server/` and `client/`. Run it after cloning, and again after pulling changes to any `package.json`.

## Build the client

```shell
npm run build
```

This writes the React app to `client/dist`. The build then checks the bundle. If anything would fetch from another origin, the build fails. Fonts, icons and libraries are bundled, so this should not happen.

Run the build again after any client change, before you start the production server.

## Run it

**Production**, one process that serves the built app:

```shell
npm start
```

Open **http://localhost:3001**.

**Development**, with hot reloading for both server and client:

```shell
npm run dev
```

Open **http://localhost:5173**. Vite forwards `/api`, `/uploads` and `/ws` to the server on port 3001. The server also still answers on 3001 directly.

Stop either one with `Ctrl+C`.

## Install from a release

Download the [latest release](https://github.com/Smoffyy/open-quill/releases/latest) and extract it. The client is already built, so there is no build step. In the extracted folder:

```shell
cd server
npm install
cd ..
npm start
```

## Configure

The server reads a `.env` file in the project root. If there is none, it creates one from `.env.example` on first start. Restart the server after changing it.

| Variable | Default | What it does |
| --- | --- | --- |
| `OPEN_QUILL_DB` | `default` | The database to load. Read at startup, see [Databases](databases.md) |
| `PORT` | `3001` | The port the server listens on |
| `HOST` | `127.0.0.1` | The network address to listen on. Set `0.0.0.0` so other devices on your network can connect |
| `DB_ENCRYPTION_KEY` | empty | One key for every database. Empty means each database uses its own key, stored beside its data |
| `DB_ENCRYPTION_KEY_FILE` | empty | A file to read the database key from, instead of `DB_ENCRYPTION_KEY` |
| `CODE_COMMANDS` | owner | Who can run commands in Code. `trusted` lets owners allow more people, see [Let other people run commands](#let-other-people-run-commands). `off` stops everyone, owners included |
| `TRUST_PROXY` | off | How many reverse proxies add to `X-Forwarded-For`, so `1` for a single proxy. Leave it off without one, or the header can be forged |
| `TRUSTED_ORIGINS` | empty | Other origins allowed to make changes and connect, comma separated. Only needed when a proxy rewrites the `Host` header without sending `X-Forwarded-Host` |
| `PUBLIC_URL` | empty | The `https` address people reach the server at. Single sign-on and SCIM build their addresses from it. See [Sign-in methods](sign-in.md#the-public-address) |
| `TRUSTED_HEADER_*` | off | Sign-in through an authenticating reverse proxy. See [Trusted reverse proxy](sign-in.md#trusted-reverse-proxy) |

A `.env` in the project root takes precedence over one in `server/`. The server logs which file it is using at startup.

To make a key for `DB_ENCRYPTION_KEY`:

```shell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

A 64-character hex value is used as a raw key. Any other text is used as a passphrase.

`CODE_RUNNER_DIR`, `CODE_WORKSPACES`, `LOCALHOST_ADDRESS`, `OPEN_QUILL_ENV_FILE` and `OPEN_QUILL_INSTALL` are set by the Docker images. Leave them empty in an npm install.

For a company deployment behind HTTPS, with single sign-on and provisioning, follow [Enterprise deployment](enterprise.md).

## Let other people run commands

In an npm install, only owners can run commands in Code. Everyone else can create, read, edit and search files, use Plan mode and download the result, but the assistant cannot run a program, a test, `git` or `npm install` for them.

That is because commands run directly on your machine. Whoever runs them can read the database, its key and everyone's chats. It does not take bad intentions: the assistant can be tricked by something it reads.

**For a team, use [Docker](docker.md).** Everyone gets commands there, and each person's are kept apart.

**For people you trust as much as yourself**, such as family or a partner in a small project, you can allow it one by one:

1. Put this in `.env` and restart the server:

   ```shell
   CODE_COMMANDS=trusted
   ```

2. Sign in as an owner and open **Admin Panel → Users**.
3. Choose **See access** beside the person, and switch on **Run commands on this server**.

Only an owner can do this. Admins cannot give it to anyone, themselves included, and it is not part of any role or group. Disabling an account takes it back. **System health** shows how many people have it, and every change is in the event log as `user.commands`.

This does not make commands any safer. They run with the rights of the account that started Open Quill, so they can do whatever that account can.

## Where your data lives

- The default database is in `server/data/`.
- Other databases are in `server/data/databases/<name>/`.

Everything the app stores for a database is in its folder, including the encrypted database, uploads and sandbox workspaces.

## Back up and restore

The server makes a backup every night, and saves the database before every update. A backup holds the database, uploads, project files and artifacts, but not the files of Code sessions. They are in the `backups` folder of the database, or wherever `OPEN_QUILL_BACKUP_DIR` points. Copy that folder to another disk or machine from time to time.

```shell
npm run backup
npm run backup:list
npm run backup:restore -- 2026-12-22T03-00-00Z-daily
```

Stop the server before you restore. What was there before is set aside in a `replaced-` folder, not deleted.

For a copy of everything, stop the server and copy the whole data folder. If you use `DB_ENCRYPTION_KEY`, keep that key too, because no copy can be opened without it.

## Update

**From a clone:**

```shell
git pull
npm run install:all
npm run build
npm start
```

**From a release:** extract the new release, then copy your `.env` and `server/data/` across. Database changes are applied automatically at startup, after the database has been saved. To go back to the version you had, restore the backup that ends in `-update` first.

## Troubleshooting

- **Port already in use:** set `PORT` in `.env` and restart.
- **Other devices cannot connect:** set `HOST=0.0.0.0`, restart, and allow the port through your firewall.
- **The page is blank or missing:** run `npm run build`, then `npm start`.
- **Changes to `.env` have no effect:** restart the server.
- **The build fails on an off-origin URL:** something added an external link, script or font. Bundle it instead.

## Releasing (maintainers)

Work goes into `dev` through pull requests. A release is cut by merging `dev` into `main`.

1. Add a `## [28.4.0] - TBD` section at the top of `CHANGELOG.md`, with a bare version number. This heading is the only place the version is written.
2. Run `npm run release:sync`, which copies it into the root, `server/` and `client/` `package.json` files and their lockfiles.
3. For a new major only, change the default version in `compose.yaml` and add a `release/<major>/` folder, such as `release/29/`, with `release.json` (`{ "codename": "..." }`) and `notes.md`. Minor and patch releases reuse the folder of their major.
4. When it ships, replace `TBD` with the date (`2026-12-20`), which the Version panel shows as the Released date. Run `npm run check:release`, and add `-- --final` before merging into `main`, which also requires the date.
5. Open a pull request into `main`. The version guard fails unless the version is newer than `main`.
6. When it merges, the Release workflow drafts a GitHub release with the zipped app, `compose.yaml` and the changelog section. Publish the draft, which creates the tag. Publishing also builds the Docker images and pushes them to the GitHub Container Registry.

Do not create tags by hand. The tag guard rejects tags with a `v` prefix.