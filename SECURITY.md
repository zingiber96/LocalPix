# Security policy

## Reporting a vulnerability

Please don't open a public issue for a security problem. Report it privately
instead:

**[Report a vulnerability](https://github.com/zingiber96/LocalPix/security/advisories/new)**

You need a GitHub account. Only the maintainer can see the report.

It helps to include:

- your LocalPix version (shown at the bottom of the window) and operating system
- what goes wrong, and what someone could do with it
- the steps to reproduce it, with a sample file if one is needed

LocalPix is maintained by one person, so a reply can take a few days. Please
give me a chance to release a fix before you share the details publicly.

## Supported versions

Fixes go into the next release, so only the
[latest release](https://github.com/zingiber96/LocalPix/releases/latest) is
supported.

## What counts

Examples of problems worth reporting privately:

- an image, PDF or RAW file that makes LocalPix run code, or read or write
  files it shouldn't
- a website or another device getting access to the app's built-in local server
- LocalPix sending anything over the network without being asked
- metadata, such as GPS location, left in a file when **Strip metadata** is on

A file that only fails to convert is a normal bug. Please use the
[bug report form](https://github.com/zingiber96/LocalPix/issues/new?template=bug_report.yml).
The macOS and Windows warnings on first launch are expected, because the
installers aren't signed. The [README](README.md#install) explains them.
