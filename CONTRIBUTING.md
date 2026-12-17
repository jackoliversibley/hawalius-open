# Contributing

Thanks for helping. A few things keep Hawalius easy to host and easy to trust.

- **Start with [README.md](README.md) and [docs/architecture.md](docs/architecture.md).** For the MCP server, see
  [docs/mcp.md](docs/mcp.md).
- **One code path for every host.** App logic lives in `worker/` and must only use the `DB`, `MEDIA`, `ASSETS` and
  `LOGIN_LIMIT` bindings and web-standard APIs (no Node-only modules). `server/` only supplies those bindings.
- **Trips are data.** A new trip feature goes in the trip format, the README table, `scripts/validate.mjs` and the
  example in `docs/`, so adding a trip never needs code.
- **Privacy first.** Never store or log a login code, password or token (only hashes). Every read checks the trip's
  role, and viewers never get photo locations finer than the trip allows. Never commit original photos: they carry
  GPS.
- **Tests.** `npm test` and `npm run build` must pass. Add a test for each change in behaviour, especially anything
  about who can see or change what.
- **Writing.** Plain British English, short sentences, no em-dashes. Code comments say why, not what.
- **Look.** Use the `--ui-` variables and `ui-` classes in `central-ui/` rather than new colours or sizes.

By contributing you agree that your contribution is licensed under the [AGPL v3](LICENSE), like the rest of the
project.
