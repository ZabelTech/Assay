# 0011. Schema changes are named migration steps

- Status: Accepted
- Date: 2026-12-31

## Context

The server creates its database from one schema text that it runs on every start and that carries no version (`server/src/storage/db.ts`). Changes of the schema, and the removal of features (record 0001), meet databases that already hold data. Deleting tables would destroy data and would leave no lossless way back to the version before.

## Decision

Schema changes are named migration steps. An old database is never emptied: the tables of removed features stay in place and are no longer read.

## Options not taken

- Drop the unused tables as the first step. That destroys data and makes the way back to the previous image lossy.

## Consequences

An operator keeps all data through an upgrade. A contributor adds a step for every change of the schema instead of editing the schema text. The cost is that unused tables, and what they hold, stay in the database file.
