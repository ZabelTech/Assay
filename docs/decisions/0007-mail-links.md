# 0007. Mail links act only on POST and expire

- Status: Accepted
- Date: 2026-12-31

## Context

The server mails links by which a subject proves control of an address and an endorser confirms an endorsement (`server/src/verification/`, `spec/cairn-v0.md`, sections 4.1 and 7.2). Such a link passes through mail systems and stays in a mailbox. Mail scanners and link previews open links with GET, so a GET must not act. A link in an old mailbox must not be able to create an attestation for ever.

## Decision

- A mail link never acts on GET or HEAD. GET shows a page, and POST completes the step.
- A link for the subject expires after 24 hours, a link for an endorsement after 30 days.
- A newer link replaces an older one.
- The method `code_return`, with a typed code, is removed. Nothing in the repository uses it.

## Options not taken

- Other lifetimes.
- Endorsement links without an end date, as issue 7 records. A mailbox archive then stays a lasting way to create endorsements.

## Consequences

A person who follows a mail link sees a page first and confirms there, which is one step more. Somebody who answers after the lifetime, or with a replaced link, needs a new one. A client that relied on the typed code has to use the link. The server has to serve the pages.
