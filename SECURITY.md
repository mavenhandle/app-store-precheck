# Security

The scanner reads project files locally, runs no project code and makes no network
requests. If you find a way to make it do any of those, execute code, write outside its
output, or print a secret it found, please report it privately.

**Do not open a public issue.** Report it through GitHub's private reporting: open the
[Security tab](https://github.com/mavenhandle/app-store-precheck/security) and choose
**Report a vulnerability** ([direct link](https://github.com/mavenhandle/app-store-precheck/security/advisories/new)).
Only the maintainers see the report. Include the version (`node precheck.mjs --version` or
the npm version) and the steps to reproduce.

If you cannot use GitHub, email hello@mavenhandle.com with "security" in the subject and the
same details. We aim to reply within a week.

Only the latest release is supported. Fixes ship as a new npm version and Action tag.
