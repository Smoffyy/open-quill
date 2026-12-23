# Hosting for the public

This guide is for running Open Quill where people you do not know can reach it: a website for customers, a school or club, or an open community. For a company whose staff you know, follow [Setting up Open Quill for your organization](organization-setup.md) instead.

## Decide who may have an account

Open Quill is built for people an organization knows. The safest choices, best first:

1. **People ask, and you approve them.** This is the default. A new account can do nothing until an admin approves it, and it needs no mail server or outside service. [Compare the request code](sign-in.md#approving-people) with people you know.
2. **Nobody can ask.** Set **Registration** to **Closed** once everyone has an account, or when accounts come from your own directory.
3. **Anyone can join at once.** Set **Registration** to **Open**. This works, but read [What is still missing](#what-is-still-missing) first.

## Set it up

1. **Give it its own machine.** Install with [Docker](docker.md) on a separate virtual machine with nothing else of value on it.
2. **Put HTTPS in front**, as in [Reverse proxy examples](enterprise.md#reverse-proxy-examples), and keep `BIND_ADDRESS=127.0.0.1`.
3. **Tell the server how many proxies there are.** See [Real visitor addresses](#real-visitor-addresses). Without this, every visitor looks the same and shares one set of limits.
4. **Set `DB_ENCRYPTION_KEY`** before the first start, and keep a copy somewhere safe.
5. **Protect the owner account** with a long password and two-factor, and set the two-factor policy to **Admins** or **Everyone**.
6. **Change the settings below** before you share the address.
7. **Plan backups and updates.** Follow the releases and update quickly. For a public server this matters more than any setting.

## Settings to change

| Where | Set | Why |
| --- | --- | --- |
| **Users → Registration** | Keep **Approval** | Nobody gets in unseen. A server upgraded from an older version may still be set to **Open** |
| **Users → New accounts per hour** | `3` | How many accounts one network address can create |
| **Roles → User** | Turn off **Code sessions** | Code runs programs that strangers write. They are isolated, but share the machine's kernel |
| **Roles → User** | Turn off **Personal connectors** | They make your server connect to addresses that members choose, including ones on your private network |
| **Roles → User** | Turn off what people do not need, such as web search, scheduled tasks and voice | Each one uses your model or your server |
| **Quotas → Message limits** | `10` a minute and a daily number you can afford | Stops scripts and shares the model fairly |
| **Quotas → Spend caps** | A monthly cap, with **Block sending at the cap** on | There is no cap by default |
| **Quotas → Attachments** | A small limit, such as `5` MB | Uploads stay on your disk |
| **Guardrails** | On | Screens every message before the assistant sees it |
| **Network** | Keep **Block public internet** on | The server then reaches only what you allow |

Leave `CODE_NETWORK` at `none`.

## Real visitor addresses

Limits on signing in and signing up count attempts per visitor, so the server has to know who is who. A proxy passes the visitor's address along in `X-Forwarded-For`. `TRUST_PROXY` is **the number of proxies that add to that header**:

| Setup | `TRUST_PROXY` | The proxy should |
| --- | --- | --- |
| nginx or Caddy in front | `1` | Work as in the [examples](enterprise.md#reverse-proxy-examples) |
| A load balancer or CDN connected directly to Open Quill | `1` | Add the visitor's address, which they do by default |
| A load balancer or CDN, then nginx | `2` | Use `$proxy_add_x_forwarded_for` in nginx, so it adds to the header instead of replacing it |

With a CDN or load balancer, also block direct connections to your server in the firewall, so that nobody can go around it and make up an address.

**Check it:** sign in from your phone on mobile data and open **Settings → Security**. The session should show the phone's public address, not the address of your proxy.

## What is still missing

Before you let anyone join without approval, know that Open Quill does not have:

- **Email checks.** Anyone can sign up with an address that is not theirs. With approval, the request code covers this.
- **A test that a visitor is human** (CAPTCHA). The limit on new accounts slows bots down, and approval keeps them out.
- **A total storage limit per person.** There are limits per file and per Code session. Watch free disk space in **System health**.
- **Protection against floods of traffic.** That is the job of your CDN, proxy or hosting provider.

The safety check uses a model, so it makes mistakes, and it lets messages through when that model does not answer. It screens messages, not attached files or custom instructions.

You are also responsible for what a public service needs where you live, such as a privacy notice, terms of use and a way to report abuse. **Support contact** under **Interface** shows members how to reach you.