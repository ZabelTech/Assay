# 0010. Bring the specification in step with the server

- Status: Accepted
- Date: 2026-12-31

## Context

`spec/cairn-v0.md` and the server differ. The server can require a token for every MCP request (`MCP_PUBLIC=false`, set in `fly.toml`), and it knows the visibility level `confidential`, while section 9 of the specification names three levels. The deployment relies on behaviour that the old text does not describe, and an implementer can only build from a text that matches a server.

## Decision

The specification is brought in step with the server:

- A mode that requires a token is a conforming way to run.
- The JSON-LD context is informative in version 0.
- `subject` stays on every claim, with a note on privacy.
- The fourth visibility level is described as local to this server.

## Options not taken

- Change the server to the old text of the specification instead. That removes behaviour that the deployment relies on.

## Consequences

An implementer finds in the specification what this server does, and need not take over the fourth level. An operator who requires tokens runs a conforming server. A contributor has to keep the text and the server together when behaviour changes.
