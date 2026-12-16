# Security

## Supported versions

Only the latest release receives fixes. If you hit a problem on an older version, please try the current one first — most reports against old releases turn out to be already fixed.

| Version | Supported |
|---|---|
| latest 0.9.x | yes |
| older | no |

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub private vulnerability reporting instead: <https://github.com/green-dalii/dsh-shift-router/security/advisories/new> (the "Report a vulnerability" button on the Security tab).

It helps to include:

- the affected plugin version (see /router status) and your DSH and Node versions;
- the profile type (desktop app, web, tui, or headless);
- steps to reproduce, and the impact you observed;
- relevant log lines — with API keys, tokens, and credential values removed first. This plugin only ever stores credential *names*; if a report contains a live secret, it will be treated as exposed.

## What to expect

This is a maintainer-run project, so responses are best-effort rather than scheduled. Reports are acknowledged, triaged, and — when confirmed — fixed in the next release. Credit is given in the changelog unless you prefer to stay anonymous.

Problems in DeepSeek Harness itself (the editor, the model providers, credential storage) belong upstream; problems in how this plugin uses those surfaces belong here.
