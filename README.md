<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="press-kit/lockup/lockup-horizontal-tagline-on-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="press-kit/lockup/lockup-horizontal-tagline-on-light.svg">
    <img src="press-kit/lockup/lockup-horizontal-tagline-on-light.svg" alt="Open Quill" width="440">
  </picture>
</p>

<p align="center">
  <strong>Open Quill</strong> is a chat app for language models that runs on your own computer.
</p>

<p align="center">
  <a href="https://github.com/Smoffyy/open-quill/releases/latest"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fapi.github.com%2Frepos%2FSmoffyy%2Fopen-quill%2Freleases%2Flatest&query=%24.name&label=release&labelColor=1f1f1e&color=d97757" alt="Latest release"></a>
  <a href="https://github.com/Smoffyy/open-quill/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Smoffyy/open-quill/ci.yml?branch=dev&label=CI&labelColor=1f1f1e&logo=githubactions&logoColor=f4f3ee" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-7193f5?labelColor=1f1f1e" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://smoffyy.github.io/open-quill/"><strong>Website</strong></a> ·
  <a href="https://smoffyy.github.io/open-quill/#releases">What’s new</a> ·
  <a href="docs/getting-started.md">Getting started</a>
</p>

<p align="center">
  <img src="docs/images/greeting.png" alt="Open Quill home screen" width="80%" />
</p>

</br>

Connect it to a model running on your machine, like Ollama or llama.cpp, or to a cloud provider with your own API key. Nothing leaves your computer unless you set it up that way.

---

## Quickstart

There are two ways to run Open Quill. Use **npm** on your own computer, and **Docker** for a team or a shared server. [Docker or npm](docs/docker.md#docker-or-npm) explains the difference.

### With Docker

You need [Docker](https://docs.docker.com/get-started/get-docker/).

```shell
mkdir open-quill
cd open-quill
curl -LO https://github.com/Smoffyy/open-quill/releases/latest/download/compose.yaml
docker compose up -d
docker compose logs app
```

Open `http://localhost:3001` and create the owner account with the setup token from the log. See [Install with Docker](docs/docker.md).

### With npm

You need [Node.js](https://nodejs.org/en/download/) 22.23.2 or newer.

```shell
git clone https://github.com/Smoffyy/open-quill.git
cd open-quill
npm run install:all
npm run build
npm start
```

Then open `http://localhost:3001` and create an account. The first account becomes the owner.

Connect a model under **Admin Panel → Providers**. A llama.cpp connection at `http://localhost:9931` is ready to use as a starting point.

Prefer not to build? Download the [latest release](https://github.com/Smoffyy/open-quill/releases/latest), which comes prebuilt. Run `npm install` in `server/`, then `npm start`.

### Let other people on your network in

Set `HOST=0.0.0.0` in `.env` and restart. People can then sign up, and wait until you approve them under **Admin Panel → Users**.

## What it does

- Works with local and cloud models, including several at once
- Code sessions, where the assistant writes, edits and runs code in a private workspace, isolated when you install with Docker
- Projects, memory, scheduled tasks, web search and MCP connectors
- Team accounts with roles, groups and sharing, and releases you can roll back
- Single sign-on, LDAP and Active Directory, SCIM provisioning and two-factor, for companies
- Two interface styles, light and dark modes, ten languages

## For organizations

Open Quill can serve a whole company from your own hardware:

- Single sign-on with Microsoft Entra ID, Google Workspace, Okta, GitHub, Keycloak or any OpenID Connect provider
- LDAP and Active Directory sign-in, and sign-in through an authenticating reverse proxy
- SCIM 2.0 provisioning, so your identity provider creates, updates and removes accounts and groups
- Roles, custom roles, nested groups, per-group model access, and sharing of projects, chats and skills
- A two-factor policy, and an event log of sign-ins, access changes and provisioning with JSON Lines export for your SIEM

Install it with [Docker](docs/docker.md), which we strongly recommend for organizations because it is more secure, and start with [Setting up Open Quill for your organization](docs/organization-setup.md).

## Docs

- [**Install with Docker**](docs/docker.md)
- [**Getting Started**](docs/getting-started.md)
- [**Chatting**](docs/chatting.md)
- [**Models & Reasoning**](docs/models.md)
- [**Admin Guide**](docs/admin-guide.md)
- [**Privacy & Security**](docs/privacy-security.md)
- [**Organization Setup**](docs/organization-setup.md)
- [**Enterprise Deployment**](docs/enterprise.md)
- [**All documentation**](docs/README.md)

## Contributing

Report bugs in [Issues](https://github.com/Smoffyy/open-quill/issues) with your version from **Settings → Version**. Pull requests go to `dev`, with lint, build and tests passing. Architecture and conventions are in [AGENTS.md](AGENTS.md).

## License

Open Quill is released under the [MIT License](LICENSE). See [CREDITS.md](CREDITS.md) for the libraries and assets it uses.