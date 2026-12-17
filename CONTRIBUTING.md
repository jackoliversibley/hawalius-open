# Contributing

Thanks for helping. A few things keep Hawalius easy to host and easy to trust.

- **Start with [README.md](README.md) and [docs/architecture.md](docs/architecture.md).** For the MCP server, see
  [docs/mcp.md](docs/mcp.md).
- **One code path for every host.** App logic lives in `worker/` and must only use the `DB`, `MEDIA`, `ASSETS` and
  `LOGIN_LIMIT` bindings and web-standard APIs (no Node-only modules). `server/` only supplies those bindings.
- **Trips are data.** A new trip feature goes in the trip format, the table in
  `docs/trip-format.md`, `scripts/validate.mjs` and the
  example in `docs/`, so adding a trip never needs code.
- **Privacy first.** Never store or log a login code, password or token (only hashes). Every read checks the trip's
  role, and viewers never get photo locations finer than the trip allows. Never commit original photos: they carry
  GPS.
- **Tests.** `npm test` and `npm run build` must pass. Add a test for each change in behaviour, especially anything
  about who can see or change what.
- **Writing.** Plain British English, short sentences, no em-dashes. Code comments say why, not what.
- **Look.** Use the `--ui-` variables and `ui-` classes in `central-ui/` rather than new colours or sizes.

## Licence of contributions

By sending a contribution (a pull request, a patch or any other change), you agree that:

- it is your own work, or you have the right to send it, and it is licensed under the [AGPL v3](LICENSE) like the
  rest of the project;
- you also give the project's maintainer a permanent, worldwide, royalty-free licence to use, change and relicense
  it under other terms, including commercial ones. This keeps the project able to offer a commercial licence
  alongside the AGPL. You keep your copyright, and your contribution stays available under the AGPL.

If you can't agree to that, open an issue describing the change instead, and it can be written separately.
