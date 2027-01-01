# Configuration

The server and the `cairn` command line read their settings from environment variables, and `server/src/config.ts` is the only file that reads them. A value that breaks a rule stops the start with one line per setting; the line names the setting and never shows the value. A test keeps this table equal to the settings in that file.

An empty value means unset for free text, mail addresses, `LLM_EFFORT`, `CORS_ORIGINS`, `GIT_SHA` and `OLD_HOSTS`. For every other setting an empty value is refused.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on, 0 to 65535. 0 takes any free port. |
| `GIT_SHA` | unset | The image build supplies its commit with `--build-arg GIT_SHA=<commit>`. Operators leave this setting to the image build. A value must contain 7 to 40 lowercase hex characters. Unset or empty gives a reported version ending in `+unknown`. |
| `SHUTDOWN_GRACE_SECONDS` | `8` | Seconds a stop waits for requests and assessments in flight, 1 to 300; what still runs then is marked as interrupted. |
| `DB_PATH` | `/data/cairn.db` | Path of the SQLite file. The default fits the container. The folder has to exist. |
| `SUBJECT` | unset | Mail address of the candidate. The server needs it to start, the command line does not. It names the subject of a new database; after that the stored address counts. |
| `OPERATOR_URL` | `http://localhost:3000` | Public address of this server: http or https, no path. Share links and mail links start with it. |
| `OLD_HOSTS` | unset | Comma-separated lowercase host names this server used before. Use bare names without a scheme, port or path. Invalid names and the host of `OPERATOR_URL` prevent startup. Requests on these hosts receive a 308 redirect to the same path and query at `OPERATOR_URL`. The `/healthz` route remains available on every host. Tokens in the link survive the redirect. Clients may drop the `Authorization` header when the host changes, so give token holders the new address. |
| `OPERATOR_TYPE` | `self_hosted` | One of `hosted`, `self_hosted`, `experimental`. The resource `cairn://server_info` reports it. |
| `MAILER` | `off` | `off` sends no mail, and a request that needs a mail fails. `smtp` sends through `SMTP_HOST`. |
| `SMTP_HOST` | unset | Mail server. Required when `MAILER` is `smtp`. |
| `SMTP_PORT` | `25` | Port of the mail server, 1 to 65535. |
| `SMTP_SECURE` | `false` | `true` opens the connection with TLS. `false` starts in plain text and changes to TLS when the mail server offers it. |
| `SMTP_USER` | unset | Login name. Set it together with `SMTP_PASS` or not at all. |
| `SMTP_PASS` | unset | Password. Set it together with `SMTP_USER` or not at all. |
| `SMTP_FROM` | unset | Sender: one plain mail address, no display name. Unset means `no-reply@` plus the host name of `OPERATOR_URL`. |
| `CORS_ORIGINS` | unset | Origins whose pages may call the server from a browser, separated by commas, each like `https://app.example.com`. Unset allows none, and `*` is refused. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Length of the window for `RATE_LIMIT_MAX` in milliseconds, at least 1. |
| `RATE_LIMIT_MAX` | `60` | Calls of the MCP tool `query_career` per window, for each token or, without one, each address. At least 1. |
| `CLIENT_IP_HEADER` | unset | Header your proxy sets to the client address. Unset uses the socket address. Only name one the proxy overwrites, or clients can forge it. |
| `IP_MATCHES_PER_DAY` | `20` | Job descriptions per address in 24 hours. 0 accepts none. |
| `IP_QUESTIONS_PER_DAY` | `100` | Follow-up questions per address in 24 hours. 0 accepts none. |
| `MATCHES_PER_DAY_TOTAL` | `50` | Assessments started over all visitors in 24 hours; 0 switches assessments off. |
| `QUESTIONS_PER_DAY_TOTAL` | `250` | Follow-up questions over all visitors in 24 hours; 0 switches questions off. |
| `QUERY_ANSWERS_PER_DAY_TOTAL` | `250` | Model answers started by `query_career` over all callers in 24 hours. A whole number of at least 0. At 0 the tool answers by keyword. |
| `MATCH_RETENTION_DAYS` | `90` | Days after submission until a submission and everything stored with it is deleted. At least 1. |
| `MATCH_MAX_DB_MB` | `500` | Size of the database in use above which new submissions and questions are refused. Bounds the database file. At least 1. |
| `MCP_PUBLIC` | `true` | `false` refuses MCP requests without a valid token. Only `true` and `false` are accepted. |
| `ANTHROPIC_API_KEY` | unset | Key for the model. Assessments and model answers from `query_career` need it and `LLM_MODEL`. |
| `LLM_MODEL` | unset | Model id. Assessments and model answers from `query_career` need it and `ANTHROPIC_API_KEY`. |
| `LLM_EFFORT` | unset | One of `low`, `medium`, `high`, `xhigh`, `max`, on models that support it. Unset leaves the choice to the model. |

## Database size and submission retention

The database can grow to `MATCH_MAX_DB_MB` plus writes already under way when it reaches the ceiling, plus the audit log at its bound. Up to three assessments are in flight, each under 1 MB, along with the questions being answered. The audit log can use up to 414 MB with 50 IDs in both lists of every row. With the defaults the total is about 920 MB, just under the 1 GB volume. The candidate's own claims add to that total, and the backup written before an upgrade needs space for another copy of the database.

The ceiling counts database pages in use, so deleting submissions makes space available for new ones. The volume also holds other files, including SQLite's write-ahead log and any backups. The server deletes expired submissions at startup, daily, and with each new submission. Backups keep their own copies.

## Highest number of model requests a day

The three totals bound model use across all callers.

(`MATCHES_PER_DAY_TOTAL` × 8 + `QUESTIONS_PER_DAY_TOTAL` × 2 + `QUERY_ANSWERS_PER_DAY_TOTAL` × 2) × 3 attempts

With the defaults of 50, 250 and 250, the formula budgets 1,400 requests and up to (400 + 500 + 500) × 3 = 4,200 attempts in 24 hours. An assessment needs three requests. It sends each again when an answer does not fit, and the last one again when a text quotes an entry that must not be quoted. A follow-up question or a model answer from `query_career` needs one request and may resend it once. The model client makes up to three attempts for a request when the service fails or cannot be reached. Two submissions that arrive together with the last one of a day can still start over the total of assessments.

Each answer holds at most 16,000 output tokens. A few addresses together can use up a total for everybody, so the totals protect the bill and not the availability. Set a spend limit at the provider as well.

## Variables of the model client

With a key set, the library that calls the model reads eight more variables by itself. The server does not check them. Leave them unset unless you mean to use them.

- `ANTHROPIC_BASE_URL`: requests, with their texts and the key, go to this address.
- `ANTHROPIC_CUSTOM_HEADERS`: headers added to every request, one `Name: value` per line.
- `ANTHROPIC_LOG`: how much the client writes to the console: `off`, `error`, `warn` (the default), `info` or `debug`. `debug` writes the address, headers and options of every request, with the key masked and the message texts shortened away.
- `ANTHROPIC_WEBHOOK_SIGNING_KEY`: read, but without effect here, because this server receives no webhooks.
- `ANTHROPIC_OPEN_TELEMETRY`: `false` switches off the trace spans of the client. Spans go somewhere only if the process registers an OpenTelemetry provider, which this server does not do.
- `ANTHROPIC_OPEN_TELEMETRY_PROPAGATION`: `false` sends no trace context with a request.
- `ANTHROPIC_OPEN_TELEMETRY_TRACES_CONTENT_MODE`: `content` puts the content of messages into the spans. Without it they hold metadata only.
- `ANTHROPIC_OPEN_TELEMETRY_TRACES_MAX_CONTENT_BYTES`: upper limit for that content, 750000 when unset.

`ANTHROPIC_AUTH_TOKEN` has no effect, because the server passes `ANTHROPIC_API_KEY` to the client.
