# Security

The scanner reads project files locally, runs no project code and makes no network
requests. If you find a way to make it do any of those, execute code, write outside its
output, or print a secret it found, please report it privately.

**Do not open a public issue.** Email hello@mavenhandle.com with "security" in the subject,
the version (`node precheck.mjs --version` or the npm version) and the steps to reproduce.
We aim to reply within a week.

Only the latest release is supported. Fixes ship as a new npm version and Action tag.
