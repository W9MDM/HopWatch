# Security

## Report a problem

Please report security problems privately: open the
[Security tab](https://github.com/W9MDM/HopWatch/security) and choose **Report a vulnerability**.
Do not open a public issue for it.

Say which version you run, what an attacker could do, and how to reproduce it. Leave real passwords,
channel keys and node owners' details out of the report.

## Supported versions

Fixes go into the newest release only. Update before you report, in case it is already fixed.

## What HopWatch protects

- Broker passwords, channel keys, webhook URLs and other stored secrets are encrypted in the database
  (AES-256-GCM) and never sent to the browser.
- A fresh install only listens. Transmitting needs an admin to turn it on and arm it.
- Access is per role and per module: see [docs/rbac.md](docs/rbac.md).

Putting an instance on the internet? Read [docs/going-public.md](docs/going-public.md) first.
