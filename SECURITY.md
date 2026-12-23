# Security

HexWeave is a local tool. `serve.js` binds to `127.0.0.1` and is not designed
to be exposed to the public internet or an untrusted network.

The local API can push animations to a Twinkly controller on your LAN and can
receive live-preview updates. Requests are checked for same-origin API use and
an allowed `Host` header, but there is no user authentication.

## Reporting a vulnerability

Please do not open public issues for security problems. Use GitHub's private
vulnerability reporting form on the repository's **Security** tab ("Report a
vulnerability"). Include steps to reproduce and the affected version.

If private vulnerability reporting is not available, open a minimal issue asking
for a private contact channel without including exploit details.
