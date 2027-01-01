# 0009. One candidate per installation

- Status: Accepted
- Date: 2026-12-31

## Context

The server is configured with one subject (`SUBJECT`, `server/src/config.ts`), and `README.md` speaks both of self-hosting and of a hosted version. It had to be said how many candidates one server holds. The specification and the data model are built for one subject per server.

## Decision

The server is single-tenant: one candidate per installation. The documents say so.

## Options not taken

- Several candidates per server. That needs a different data model and is a project of its own.

## Consequences

An operator runs one installation, with one database, for each candidate. A contributor does not have to separate the data of several candidates. Whoever wants to serve many candidates has to run many installations.
