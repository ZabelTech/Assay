# 0003. The MCP layer stays hand-written

- Status: Accepted
- Date: 2026-12-31

## Context

The server implements MCP in its own code (`server/src/mcp/transport.ts`), and `package.json` declares the official SDK although no source file imports it. The surface to cover is five methods plus `ping`, without state. The SDK would not take over the parts that matter here: the error boundary, the request id, the token gate and the rule for GET stay the server's own code either way.

## Decision

The MCP layer stays hand-written and is brought to conformance with the protocol. The official SDK becomes a development dependency and is used as a real client in one test.

## Options not taken

- Move the transport to the SDK. That rewrites `server/src/mcp/transport.ts` and most of its tests, and ties the version of zod to the range that the SDK accepts.

## Consequences

The SDK no longer belongs to what the server needs to run. A contributor keeps conformance up in the server's own code, and one test with a real client shows whether a client built on the SDK still gets along with it. The cost is that changes of MCP have to be followed by hand.
