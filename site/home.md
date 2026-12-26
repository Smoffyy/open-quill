---
title: Open Quill
tagline: self-hosted chat for local and cloud models
summary: A chat app for language models that runs on your own computer.
---

## Your models, your machine

Connect Open Quill to a model running on your computer, like Ollama or llama.cpp, or to a cloud provider with your own key. Your chats, files and settings stay on your machine, and nothing leaves it unless you set it up that way.

![A chat in Open Quill that drafts a rollout plan, with the model menu open on Aria, Sonata and Symphony](images/chat.webp)

## Why run it yourself

### Private by default

Chats live in an encrypted database that you own. There are no analytics and no accounts with us, and outside connections are blocked until you allow them.

### Any model you like

Use several local and cloud models at once, set up each one your way, and compare them side by side.

### More than chat

Write and run code, keep projects with shared files, build documents, search the web and schedule tasks.

### Ready for a team

Roles, groups and sharing, single sign-on, usage limits, and an isolated place to run code when you install with Docker.

### Yours to change

Two interface styles, light and dark, ten languages and a theme builder. The code is open under the MIT license.

### Easy to leave

Export everything at any time, and bring your chats over from ChatGPT or Claude.

## Install

Use Docker for a team or a shared server:

```shell Docker
mkdir open-quill
cd open-quill
curl -LO https://github.com/Smoffyy/open-quill/releases/latest/download/compose.yaml
docker compose up -d
docker compose logs app
```

Or npm on your own computer:

```shell npm
git clone https://github.com/Smoffyy/open-quill.git
cd open-quill
npm run install:all
npm run build
npm start
```

Then open http://localhost:3001 and create your account. [Getting started](docs/getting-started.md) covers the rest.