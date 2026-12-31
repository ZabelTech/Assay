# Configuration

The server and the `cairn` command line read their settings from environment variables. `server/src/config.ts` is the only file that reads them. A value that breaks a rule stops the start with one line per variable. A test keeps this table equal to the schema in that file.

An empty value means unset for free text, for mail addresses, for `LLM_EFFORT` and for `CORS_ORIGINS`. For every other setting an empty value is refused.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on, 0 to 65535. 0 takes any free port. |
| `DB_PATH` | `/data/cairn.db` | Path of the SQLite file. The default fits the container. |
| `SUBJECT` | unset | Mail address of the candidate. It seeds a new database and is not read after that. |
| `OPERATOR_URL` | `http://localhost:3000` | Public address of this server: http or https, no path. Share links and mail links start with it. |
| `OPERATOR_TYPE` | `self_hosted` | One of `hosted`, `self_hosted`, `experimental`. The server info resource reports it. |
| `MAILER` | `off` | `off` sends no mail, and the routes that need mail refuse. `smtp` sends through `SMTP_HOST`. |
| `SMTP_HOST` | unset | Mail server. Required when `MAILER` is `smtp`. |
| `SMTP_PORT` | `25` | Port of the mail server, 1 to 65535. |
| `SMTP_SECURE` | `false` | `true` opens the connection with TLS. |
| `SMTP_USER` | unset | Login name. Set it together with `SMTP_PASS`. |
| `SMTP_PASS` | unset | Password. Set it together with `SMTP_USER`. |
| `SMTP_FROM` | unset | Sender: one plain mail address, no display name. Unset means `no-reply@` plus the host name of `OPERATOR_URL`. |
| `CORS_ORIGINS` | unset | Origins that may call the server from a browser, separated by commas, each like `https://app.example.com`. Unset allows none. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Length of the MCP rate limit window in milliseconds, at least 1. |
| `RATE_LIMIT_MAX` | `60` | MCP requests per window and caller, at least 1. |
| `CLIENT_IP_HEADER` | unset | Header your proxy sets to the client address. Unset uses the socket address. Only name one the proxy overwrites. |
| `IP_MATCHES_PER_DAY` | `20` | Job descriptions per address in 24 hours. |
| `IP_QUESTIONS_PER_DAY` | `100` | Follow-up questions per address in 24 hours. |
| `MCP_PUBLIC` | `true` | `false` refuses MCP requests without a valid token. Only `true` and `false` are accepted. |
| `ANTHROPIC_API_KEY` | unset | Key for the model. Assessments need it and `LLM_MODEL`. |
| `LLM_MODEL` | unset | Model id. Assessments need it and `ANTHROPIC_API_KEY`. |
| `LLM_EFFORT` | unset | One of `low`, `medium`, `high`, `xhigh`, `max`, on models that support it. |

The model client reads eight more variables by itself. The server does not check them. Leave them unset unless you mean to use them.

- `ANTHROPIC_BASE_URL`: requests, with their texts and the key, go to this address.
- `ANTHROPIC_CUSTOM_HEADERS`: headers added to every request.
- `ANTHROPIC_LOG`: how much the client writes to the console. `debug` writes details of every request, parts of the prompt included.
- `ANTHROPIC_WEBHOOK_SIGNING_KEY`: read, but without effect here, because this server receives no webhooks.
- `ANTHROPIC_OPEN_TELEMETRY`: `false` switches off the trace spans of the client. Spans go somewhere only if the process registers an OpenTelemetry provider, which this server does not do.
- `ANTHROPIC_OPEN_TELEMETRY_PROPAGATION`: `false` sends no trace context with a request.
- `ANTHROPIC_OPEN_TELEMETRY_TRACES_CONTENT_MODE`: `content` puts the content of messages into the spans. Without it they hold metadata only.
- `ANTHROPIC_OPEN_TELEMETRY_TRACES_MAX_CONTENT_BYTES`: upper limit for that content.

`ANTHROPIC_AUTH_TOKEN` has no effect, because the server passes `ANTHROPIC_API_KEY` to the client.
