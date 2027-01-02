# 0008. No automatic bans

- Status: Accepted
- Date: 2026-12-31

## Context

The server limits requests per address, bans an address after repeated violations (`server/src/storage/ip_guard.repo.ts`) and writes an audit log. The specification asks it to log access to permissioned data (`spec/cairn-v0.md`, section 9.4). A request over a limit is refused before any model call, so a ban saves little, and it can lock out people who share an address.

## Decision

- There are no automatic bans. The threshold, its two settings and the stored violations are removed.
- Daily limits and the rate limit of MCP stay and answer 429 or `rate_limited`.
- A ban set by hand with the command line stays. It blocks anonymous POST requests only, never a holder of a token, the admin API or a verification link.
- MCP calls without a token write no audit row. The recruiter page writes one row for each finished assessment and each answered question.
- `audit_log` keeps the newest 100,000 rows.

A caller without a token can receive no permissioned data, which is what the specification asks to log. A bound on the number of rows holds at any rate of calls.

## Options not taken

- Keep automatic bans, narrowed to anonymous POST requests, with a rule that never bans a shared address. It takes about half a day more, rests on an assumption about the addresses that Fly and Docker present which nobody could test, and saves little, since a request over the limit is already refused before any model call.

## Consequences

A user who goes over a limit is refused but not locked out. An operator who wants to block an address does it by hand. Two settings disappear. The audit log no longer shows anonymous MCP calls, and it drops its oldest rows beyond the bound.
