# Admin API

Use the admin API to manage the profile, send subject verification and endorsement mail, issue reader tokens, and inspect the two audit logs.

For deployment, backups, and recovery, see [Operations](operations.md).

## Get an admin token

Run the bootstrap command against the same database as the server. Use the address configured as `SUBJECT` for the server. If the database already has a subject, omit `--subject` or use its current address.

- Docker, inside a running container named `<container>` — `docker exec <container> node /app/server/dist/cli/index.js admin bootstrap --subject you@example.com`
- Fly, from the directory containing the app's `fly.toml` — `fly ssh console -C "node /app/server/dist/cli/index.js admin bootstrap --subject you@example.com"`
- Local, in the checkout with the server's `DB_PATH` in the environment — `npm run cli -- admin bootstrap --subject you@example.com`

These invoke `cairn admin bootstrap`. Save the printed `admin_token` securely. It is shown once and expires 90 days after creation. Send `Authorization: Bearer <admin-token>` over HTTPS when the server is remote. Supply an admin credential for this header. Reader tokens grant access to a separate surface.

`cairn admin list` shows IDs, creation and expiry times, and the states `active`, `expired`, or `revoked`. `cairn admin rotate` revokes the existing admin tokens and prints a replacement. `cairn admin revoke` revokes all admin tokens. Run these commands in the same environment as bootstrap. Bootstrap refuses to run while an active admin token exists.

## Routes

All paths under `/admin/api/` require the admin token, including unknown paths. Admin write bodies are JSON objects. The open mail pages use URL-encoded forms for POST. In the table, `—` means there are no body fields.

| Method | Path | Access | Purpose | Body fields |
| --- | --- | --- | --- | --- |
| GET | `/admin/api/whoami` | admin token | Return `subject` and `verified` (200). | — |
| GET | `/admin/api/subject` | admin token | Return `email`, `verified`, `verified_at` and `challenge_method` (200). The last two are null before verification. | — |
| POST | `/admin/api/subject/verify/start` | admin token | Mail a new link to the current subject (202). Return 400 for an invalid address or method. | Optional `email` (must match the current subject) and `method` (`click_through_link`). |
| POST | `/admin/api/subject/verify/resend` | admin token | Replace the newest pending subject link (202, or 400 if none is pending). | — |
| POST | `/admin/api/subject/change-email` | admin token | Mail a link to the requested address (202). Confirmation moves the subject's claims and removes endorsements and pending solicitations for the old subject. | `new_email` |
| GET | `/admin/api/claims` | admin token | List claims (200). Optional query parameters `type`, `limit` and `cursor`. | — |
| POST | `/admin/api/claims` | admin token | Create a self-attested claim for the current subject (201). Visibility defaults to `private` for compensation and `permissioned` otherwise. | `type`, `value`. Optional `visibility`, `disclosure`. |
| GET | `/admin/api/claims/:claim_id` | admin token | Read one claim (200 or 404). | — |
| PUT | `/admin/api/claims/:claim_id` | admin token | Replace the supplied fields on one claim (200 or 404). Use `disclosure: null` to remove it. | At least one of `value`, `visibility`, `disclosure`. |
| DELETE | `/admin/api/claims/:claim_id` | admin token | Delete one claim (204 or 404). | — |
| GET | `/admin/api/endorsement` | admin token | List solicitations (200). Each has `solicitation_id`, `endorser_email`, optional `endorser_name`, `state` (`pending` or `completed`) and `solicited_at`. Pending rows include `link_expires_at`. | — |
| POST | `/admin/api/endorsement/solicit` | admin token | Mail an endorsement link and return its `solicitation_id` (202). Requires a verified subject (412). | `endorser_email`, `value` with `endorser_name`. Optional top-level `endorser_name` must match the name in `value` if supplied. |
| POST | `/admin/api/endorsement/:solicitation_id/resolicit` | admin token | Replace the link for a pending solicitation (202, 404 for unknown ID, 400 for completed). | — |
| GET | `/admin/api/tokens` | admin token | List reader token records (200), including expired and revoked records. | — |
| POST | `/admin/api/tokens` | admin token | Issue a reader token and return its secret once (201). Requires a verified subject (412). | Optional strings `expires_at`, `audience_hint`, `purpose`. |
| DELETE | `/admin/api/tokens/:token_id` | admin token | Revoke a reader token (204, or 404 for an unknown ID). | — |
| GET | `/admin/api/audit` | admin token | Page through the claim access log (200). Optional query parameters `token_id`, `tool`, `since`, `limit` and `cursor`. | — |
| GET | `/admin/api/admin_audit` | admin token | Page through the admin action log (200). Optional query parameters `action`, `since`, `limit` and `cursor`. | — |
| POST | `/admin/api/cv/compose` | admin token | Return `cv_text` and `derived_from_claim_ids` (200). Return 400 when the description is blank or no eligible claim fits. | `job_description` |
| GET | `/admin/api/stats` | admin token | Read server and database counters (200). | — |
| GET | `/verify/subject` | open | Show the subject verification or address change form using query parameter `challenge` (200 or 400). | — |
| POST | `/verify/subject` | open | Confirm the address or apply the change (200 or 400). | Form field `challenge`. |
| GET | `/verify/endorsement` | open | Preview the endorsement and show the form using query parameter `challenge` (200 or 400). | — |
| POST | `/verify/endorsement` | open | Record the endorsement (200 or 400). | Form field `challenge`. Optional `disclose_local=1` includes the part of the endorser address before the @. |

### Errors and limits

Admin API errors have the shape `{"error":{"code":-32010,"message":"missing admin bearer","data":{"symbol":"unauthorized_admin","namespace":"assay"}}}`. The `namespace` field accompanies Cairn's extension codes. An unexpected fault returns `internal_error` with `error.data.request_id`, which also appears in the server log. An unauthenticated request to an unknown admin path gets 401. With a valid admin token, an unknown path gets 404 and `claim_not_found`.

| HTTP status | Error symbols or cause |
| --- | --- |
| 400 | `malformed_input`, `token_mismatch`, `parse_error`, `invalid_request` |
| 401 | `unauthorized_admin`, `token_invalid`, `token_expired`, `token_revoked` |
| 403 | `subject_unverified` |
| 404 | `claim_not_found`, `claim_not_visible`, `method_not_found` |
| 409 | `immutable_field` |
| 412 | `precondition_failed_verification` |
| 413 | `malformed_input` for an admin body larger than 128 KiB. The server checks the admin token before the size. |
| 429 | `rate_limited` |
| 500 | `internal_error` |
| 503 | `mail_unavailable` |

The table includes the shared error-to-status mapping. Each verification form has a separate 10,000-byte body limit (413). An expired, used, replaced, or unknown mail link shows an HTML page with 400. GET and HEAD leave both kinds of links unused (§7.2). Subject links last 24 hours and endorsement links last 30 days. Sending a replacement invalidates the prior link for the same verification or solicitation.

### Claims and the CV page

The admin claim list accepts `type`, `limit` and `cursor`. Use the two audit routes below to filter audit entries with `since`. To find stored highscore entries after a claim edit, run `cairn match list` and use the submission ID with `cairn match show <match_id>`. A PUT that changes the claim text leaves eligible highscore entries with their earlier text. Deleting a claim or making it less visible can hide submissions that depended on it.

The `/cv` page calls `POST /admin/api/cv/compose` with the admin token the candidate types in. The server writes the CV from matching public or permissioned narrative, employment, project, education, credential, publication and skill claims. It uses words shared with the job description to select entries. When at least one entry matches, it adds the name and headline from a visible identity claim if present. The response lists the IDs of the claims it printed.

### Mail settings

Set `MAILER=smtp`, `SMTP_HOST` and the public `OPERATOR_URL` that recipients should open. Set `SMTP_PORT`, `SMTP_SECURE`, and `SMTP_FROM` for your provider as needed. Set `SMTP_USER` and `SMTP_PASS` together if SMTP requires login. With `MAILER=off`, endpoints that send mail return 503. Previously mailed links can still be confirmed. [Configuration](configuration.md)

The endorsement mail and form tell the endorser that the candidate may show the text, name and mail domain to people who hold an access token or publicly to everyone. They also say that an AI service may read it to compare the profile with a job.

### Audit logs

Both logs return `entries` oldest first. Set `limit` to a whole number from 1 to 1,000 (default 100). Pass `next_cursor` from one response as the `cursor` on the next request, keeping the same filters. The last page omits `next_cursor`. An optional `since` selects entries with timestamps at or after that value.

The claim access log (§9.4) retains the newest 100,000 rows. Each row includes the server's `request_id`, `timestamp`, `tool`, `token_id`, optional `audience_hint` and `purpose`, and lists of claim IDs in `claim_ids_returned` and, when set, `claim_ids_consulted`. Each list keeps up to 50 IDs, followed by `+<number> more` if truncated. Token-authenticated identity reads appear as `resource:identity`. Completed assessments and answered recruiter questions appear as `match` and `match_question` with a null token ID.

The admin action log records a `timestamp`, `action` and, when present, `target` and `details`. For authenticated HTTP mutations, `details` includes the admin token ID and client IP. The table describes the action-specific fields.

| Action | Target | Action-specific details |
| --- | --- | --- |
| `claim.create` | Claim ID | `type`, `visibility` |
| `claim.update` | Claim ID | `type`, `visibility`, `value_changed` |
| `claim.delete` | Claim ID | — |
| `token.issue` | Reader token ID | `expires_at`, optional `audience_hint` and `purpose` |
| `token.revoke` | Reader token ID | — |
| `subject.verify_requested` | Address to which the link was sent | — |
| `subject.verify` | Verified address | — |
| `subject.change` | New subject address | `old`, `claims_rewritten`, `claims_deleted`, `solicitations_deleted` |
| `endorsement.solicit`, `endorsement.resolicit` | Solicitation ID | — |
| `endorsement.complete` | New claim ID | — |
| `admin_token.bootstrap` | New admin token ID | `via: "cli"` |
| `admin_token.rotate` | Replacement admin token ID | `via: "cli"`, `revoked` (count) |
| `admin_token.revoke` | — | `via: "cli"`, `revoked` (count) |

When an authenticated mutation reaches the audit middleware and has no named action, it gets a row with the HTTP method and route pattern as `action`, the request path as `target`, and the response `status` in `details`. Requests refused by the gate or body limit and read-only requests, including CV composition, skip this fallback. Rows contain no bearer secrets, mail challenges, claim text or request bodies. Completed mail link rows carry no token ID or client address. The solicitation list includes the endorser's address.

### Server stats

`GET /admin/api/stats` returns:

- `version` and `uptime_seconds`.
- `since_start.requests` with counts by status class (`2xx`, `3xx`, `4xx`, `5xx`), `since_start.faults` and `since_start.model` with `calls`, `failed`, `input_tokens`, `output_tokens`, `cache_read_tokens` and `cache_write_tokens`.
- `last_24_hours` with `assessments`, `questions` and `answers`, each with `used` and `limit` for the rolling window.
- `submissions` with `running`, `failed`, `published` and `hidden` counts.
- `database` with `used_bytes`, `file_bytes` and `limit_bytes`.

## First start

After bootstrapping, set `ADMIN_TOKEN` to the printed secret, `BASE_URL` to your server origin without the trailing slash (for example, `https://profile.example.com`), and `SUBJECT_EMAIL` to your profile address. Run each command separately. The comments give the expected HTTP statuses.

```sh
# flow: first start
curl -sS -X GET "$BASE_URL/admin/api/whoami" # 401
curl -sS -X GET "$BASE_URL/admin/api/whoami" -H "Authorization: Bearer $ADMIN_TOKEN" # 200
curl -sS -X GET "$BASE_URL/admin/api/subject" -H "Authorization: Bearer $ADMIN_TOKEN" # 200
```

## Verify the subject by mail

After the first command, set `MAIL_LINK` to the full link from the new mail and `CHALLENGE` to the value of its `challenge` query parameter. The GET displays the form and the POST confirms it. The final response shows the updated verification record.

```sh
# flow: verify the subject by mail
curl -sS -X POST "$BASE_URL/admin/api/subject/verify/start" -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" --data-raw "{\"email\":\"$SUBJECT_EMAIL\",\"method\":\"click_through_link\"}" # 202 mail
curl -sS -X GET "$MAIL_LINK" # 200
curl -sS -X POST "$BASE_URL/verify/subject" -H "Content-Type: application/x-www-form-urlencoded" --data-raw "challenge=$CHALLENGE" # 200
curl -sS -X GET "$BASE_URL/admin/api/subject" -H "Authorization: Bearer $ADMIN_TOKEN" # 200
```

## Solicit an endorsement

After verifying the subject, set `ENDORSER_EMAIL` to the recipient's address and replace the example name and summary. The endorser opens the new link and confirms the preview themselves. For the command-line equivalent, the endorser sets `MAIL_LINK` to their full mailed link and `CHALLENGE` to its `challenge` parameter before running the second and third commands. The admin can then list solicitations.

```sh
# flow: solicit an endorsement
curl -sS -X POST "$BASE_URL/admin/api/endorsement/solicit" -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" --data-raw "{\"endorser_email\":\"$ENDORSER_EMAIL\",\"value\":{\"endorser_name\":\"Example Endorser\",\"summary\":\"Example endorsement text.\"}}" # 202 mail
curl -sS -X GET "$MAIL_LINK" # 200
curl -sS -X POST "$BASE_URL/verify/endorsement" -H "Content-Type: application/x-www-form-urlencoded" --data-raw "challenge=$CHALLENGE" # 200
curl -sS -X GET "$BASE_URL/admin/api/endorsement" -H "Authorization: Bearer $ADMIN_TOKEN" # 200
```

## Issue and revoke a reader token

After verifying the subject, issue a reader token. Save `token` securely and set `TOKEN_ID` to `token_id` from the same response. The expiry defaults to 90 days. When supplied, `expires_at` must be a future ISO 8601 timestamp within 365 days. The three expiry validation messages are `expires_at must be an ISO 8601 timestamp`, `expires_at must be in the future`, and `expires_at must be within 365 days`.

Revoke the token by its ID when access should end. The list shows `revoked: true` after revocation. An unrevoked token with a past `expires_at` is expired. Only an unrevoked, unexpired reader token can grant access.

```sh
# flow: issue and revoke a reader token
curl -sS -X POST "$BASE_URL/admin/api/tokens" -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" --data-raw '{}' # 201 TOKEN_ID=token_id
curl -sS -X DELETE "$BASE_URL/admin/api/tokens/$TOKEN_ID" -H "Authorization: Bearer $ADMIN_TOKEN" # 204
curl -sS -X GET "$BASE_URL/admin/api/tokens" -H "Authorization: Bearer $ADMIN_TOKEN" # 200
```
