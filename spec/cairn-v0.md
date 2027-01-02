# Cairn Protocol v0

**Status:** Draft. This document is a request for comments, not a frozen specification. Breaking changes are expected before v0.1. The goal of publishing it now is to make the design soft and visible while it can still be shaped by the engineers who will use it.

**Last updated:** 2027-01-02

**Editor:** ZabelTech

-----

## 1. Overview

The Cairn Protocol defines how a person's professional history is exposed as a live, structured, permissioned, machine-readable endpoint that AI agents can query.

It replaces the resume — a static document optimized for printers — with a queryable interface that returns structured claims with evidence references and lightweight attestation metadata. It does not specify what a hiring decision should look like. It specifies what the candidate-side data should look like, what claims about that data mean, and how a recruiter's agent fetches them.

Cairn is a profile of the [Model Context Protocol](https://modelcontextprotocol.io). A Cairn endpoint is an MCP server that exposes a specific set of tools and resources defined here. Any MCP-compatible client can speak to it. Any conforming server interoperates with any conforming client.

Cairn is designed to **coexist** with existing human-readable career networks such as LinkedIn, not replace them. LinkedIn is for humans browsing each other; Cairn is for the agents acting on humans' behalf. A candidate may publish both — a LinkedIn profile their network reads casually and an Assay endpoint a recruiter's agent queries programmatically — and link them through the `identity.handles` field (§6.2). The two are complementary surfaces over the same underlying career, optimized for different consumers.

### 1.1 Scope: cold-query only

Cairn governs the cold-query layer — the moment an agent first encounters a candidate's professional context and decides whether to engage. What happens after that — phone screens, written exchanges, offers, negotiations — happens between humans, off-protocol. Cairn deliberately does not model progressive disclosure across interview stages, conditional grants, or post-offer negotiation. Those are conversation problems, not data-shape problems, and the protocol's job ends once a recruiter and candidate are in contact.

### 1.2 What is and is not in v0

v0 deliberately ships with a minimal trust surface:

- **In v0:** structured claims, email-attested endorsements, derived (server-synthesized) claims, evidence references with content hashes, opaque permissioning tokens, audit logging, visibility levels, and the MCP tool surface.
- **Not in v0, outlined for v0.1 (§15):** Decentralized Identifiers, cryptographic signatures over claims or tokens, Verifiable Credentials, source-verified attestation via OAuth, issuer-attested credentials, embedded document/image signature validation, signed JWT tokens with audience binding, and counter-signed client identity.

The v0 trust model is intentionally honest about its strength: email-attested endorsements are the strongest signal the protocol provides, and everything else is the candidate's word with structured supporting evidence for inspection. Stronger trust mechanisms are deferred to v0.1 so v0 can ship with a small implementation surface and so the design of the cryptographic mechanisms can be informed by what real querying agents need from the cold-query layer.

The reference server's recruiter page is outside the Cairn protocol and reads the server's own claim store.

## 2. Conformance

The keywords MUST, MUST NOT, REQUIRED, SHALL, SHALL NOT, SHOULD, SHOULD NOT, RECOMMENDED, MAY, and OPTIONAL are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174).

A *conforming server* MUST implement all tools and resources marked REQUIRED in §10. It MUST serve claims that conform to §6–§9 and SHOULD implement the tools and resources marked RECOMMENDED in §10. An endpoint MAY require a valid token for every request (§9).

A *conforming client* MUST be able to consume the claims served by a conforming server. It SHOULD respect the visibility metadata in §9 when displaying or forwarding claims.

The career object in §5 is a document format. Cairn v0 tools and resources exchange claims without serving that document. An implementation MAY export it separately.

## 3. Terminology

**Subject** — the person the claims describe. Identified by an email address (§4).

**Career object** — an export document containing a collection of claims about the subject. Defined in §5.

**Claim** — an atomic assertion about the subject, with attached metadata describing how it is attested and what evidence supports it. Defined in §6.

**Attestation** — metadata on a claim describing the trust level. Defined in §7.

**Evidence** — links and references attached to a claim that allow third parties to inspect the underlying material. Defined in §8.

**Endpoint** — the URL at which a Cairn server is reachable. Speaks MCP over HTTP.

**Endorser** — an individual whose control of an email address has been verified, used as the basis for `email_attested` claims (§7.2).

**Querying agent** — an MCP client (typically operating on behalf of a recruiter, employer, or hiring system) that connects to a Cairn endpoint to read claims.

## 4. Identity

The subject of a claim is identified by an **email address**. The candidate's email address is their canonical identity within the protocol; the endpoint URL is where the data is hosted but is not the identity.

This separation matters for portability. A candidate who moves between hosts brings their email-as-identity with them. Email-attested endorsements (§7.2) are bound to the subject's email rather than the endpoint URL, so they remain valid across host changes without re-solicitation.

### 4.1 Subject email verification

Before serving claims about the subject, a server MUST verify the subject's address. This applies to both tool results and the identity resource, whether the caller presents a token or uses an open endpoint. Discovery and the schema and server information resources can be available before verification, subject to the endpoint's access policy.

The standard email verification method is `click_through_link` (§7.2.1). A self-hosted operator MAY assert the subject's address as an implementation-specific verification method. The reference server uses the label `x:manual_cli` for `cairn subject verify`. This method records the operator's assertion without sending a challenge.

The server stores the subject's verification record locally and can make it available to the candidate through the hosting interface. Querying agents rely on the operator's assurance for subject verification.

### 4.2 Endorser identity

Endorsers are also identified by email address. The server verifies control of the endorser's address through an email challenge when creating the endorsement (§7.2).

### 4.3 Operator identity

Servers identify their operator by a URL (typically the operator's privacy policy or homepage) and an optional contact email. There is no cryptographic binding between the operator and the data they host; agents that need stronger operator identity assurance are dependent on the v0.1 mechanisms outlined in §15.

The current operator URL appears as `server_info.operator.url` (§10.3.1) and as `attestation.derived_by` on claims it derives (§7.3). When the operator verifies an endorsement, that URL is recorded as `attestation.verification.verifier_url` (§7.2). Hosted servers can identify the hosting provider (e.g. `https://host.example.org`). Self-hosted servers can identify the candidate's host (e.g. `https://alice.example.org`). The configured operator URL MUST be independent of the request URL. A previously issued endorsement retains the verifier URL recorded at issuance.

## 5. The Career Object

A career object collects claims about a single subject. The reference server's `cairn career export` command writes the object for a verified subject. It includes public claims by default and adds permissioned claims when requested with `--level permissioned`. The export omits private claims and claims with the reference server's local `confidential` visibility (§9). An exported permissioned document can be read by anyone who obtains the file, independently of token expiry or revocation.

For backup and restore, `cairn claim export` writes a JSON list of claims and `cairn claim import` reads that list. The list can contain claims at any stored visibility level.

```json
{
  "@context": [
    "https://schema.org",
    "https://cairn.dev/schemas/v0"
  ],
  "schema_version": "cairn/0.1",
  "subject": "alice@example.com",
  "updated_at": "2026-05-10T14:32:00Z",
  "claims": [
    {
      "claim_id": "clm_project_example",
      "subject": "alice@example.com",
      "type": "project",
      "value": {
        "name": "Field Notes",
        "summary": "An app for field researchers."
      },
      "evidence": [
        {
          "type": "url",
          "url": "https://code.example.org/alice/field-notes",
          "label": "Source repository"
        }
      ],
      "attestation": {
        "level": "self_attested"
      },
      "visibility": "public",
      "created_at": "2024-09-02T10:14:00Z",
      "updated_at": "2026-05-10T14:32:00Z"
    }
  ]
}
```

|Field           |Type              |Required|Description                                                                  |
|----------------|------------------|--------|-----------------------------------------------------------------------------|
|`@context`      |array of strings  |REQUIRED|Informative JSON-LD context identifiers.                                      |
|`schema_version`|string            |REQUIRED|The Cairn schema version this object conforms to.                            |
|`subject`       |string (email)    |REQUIRED|The email address identifying the subject.|
|`updated_at`    |ISO-8601 timestamp|REQUIRED|Latest update of the included claims. For an empty reference-server export, the export time. |
|`claims`        |array of Claim    |REQUIRED|The exported claims. The array may be empty.                                |

The reference server includes the Cairn context IRI `https://cairn.dev/schemas/v0` as an identifier. The JSON-LD context is informative in v0. Claim validation uses §6–§9 and requires no network fetch of the IRI.

The career object MAY contain additional implementation-specific fields. Conforming clients MUST ignore unrecognized top-level fields.

## 6. Claims

A claim is the atomic unit of the protocol. An exported career object can contain a collection of claims about the subject.

### 6.1 Common claim fields

Every claim, regardless of type, has the following common shape:

```json
{
  "claim_id": "clm_project_example",
  "subject": "alice@example.com",
  "type": "project",
  "value": {
    "name": "Field Notes",
    "summary": "An app for field researchers."
  },
  "evidence": [
    {
      "type": "url",
      "url": "https://code.example.org/alice/field-notes",
      "label": "Source repository"
    }
  ],
  "attestation": {
    "level": "self_attested"
  },
  "visibility": "public",
  "created_at": "2024-09-02T10:14:00Z",
  "updated_at": "2026-05-10T14:32:00Z"
}
```

|Field        |Type              |Required|Description                                                       |
|-------------|------------------|--------|------------------------------------------------------------------|
|`claim_id`   |string            |REQUIRED|Stable, unique identifier for this claim within the career object.|
|`subject`    |string (email)    |REQUIRED|The address of the subject this claim describes (§4).                      |
|`type`       |string            |REQUIRED|One of the standard types in §6.2 or a custom type per §6.3.      |
|`value`      |object            |REQUIRED|The claim's payload. Shape depends on `type`.                     |
|`evidence`   |array             |OPTIONAL|Links to underlying material. See §8.                             |
|`attestation`|object            |REQUIRED|Trust metadata. See §7.                                           |
|`visibility` |enum              |REQUIRED|One of the protocol values in §9. A server can also store local values.                   |
|`created_at` |ISO-8601 timestamp|REQUIRED|When the claim was created.              |
|`updated_at` |ISO-8601 timestamp|REQUIRED|When the claim was last modified.                                 |

The reference server normalizes claim envelope timestamps to UTC on write. Date strings inside `value` follow the relevant type's table in §6.2.

### 6.2 Standard claim types

The tables describe the top-level fields of each claim's `value`. The examples show the type and its payload. A full claim also includes the envelope fields in §6.1.

#### `identity`

Basic information about the subject. A career object SHOULD contain exactly one `identity` claim.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`name`|nonempty string|REQUIRED|The subject's display name.|
|`pronouns`|string|OPTIONAL|The subject's pronouns.|
|`headline`|string|OPTIONAL|Short description of the subject's work.|
|`location`|object|OPTIONAL|May include `city` and `country`, both strings.|
|`handles`|object|OPTIONAL|Names of services or contact channels mapped to string handles.|

```json
{
  "type": "identity",
  "value": {
    "name": "Alice Chen",
    "pronouns": "she/her",
    "headline": "Senior backend engineer, distributed systems",
    "location": { "city": "Berlin", "country": "DE" },
    "handles": {
      "github": "alicechen",
      "website": "https://alice.example.org",
      "email": "alice@example.com",
      "linkedin": "alicechen-eng"
    }
  }
}
```

The `handles.email` SHOULD match the career object's `subject` value. Recruiters who land on a candidate's public endpoint and want to engage further reach out through one of these handles; if the candidate is interested, they reply with a tokenized URL granting permissioned access (§9).

#### `employment`

A position at an organization.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`employer`|nonempty string|REQUIRED|Name of the organization.|
|`title`|nonempty string|REQUIRED|Position or title.|
|`start_date`|nonempty string|REQUIRED|Start date as free text, including a year or year-month.|
|`end_date`|string or null|OPTIONAL|End date as free text, including a year or year-month. Required as a nonempty string for `ended`. For `current`, it must be absent or null. For `undisclosed`, it may be absent, null, or a string.|
|`status`|enum|REQUIRED|`current`, `ended`, or `undisclosed`.|
|`summary`|string|OPTIONAL|Description of the work.|

```json
{
  "type": "employment",
  "value": {
    "employer": "Example Payments",
    "title": "Senior Software Engineer",
    "start_date": "2021-03-01",
    "end_date": "2024-08-15",
    "status": "ended",
    "summary": "Worked on the financial reporting platform team."
  }
}
```

An `undisclosed` status signals that the subject has withheld the status of the position. A client SHOULD distinguish it from `current`.

#### `education`

A program at an institution.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`institution`|nonempty string|REQUIRED|Name of the institution.|
|`program`|nonempty string|REQUIRED|Program or course of study.|
|`start_date`|nonempty string|REQUIRED|Start date as free text, including a year or year-month.|
|`end_date`|string or null|OPTIONAL|End date as free text, including a year or year-month.|

```json
{
  "type": "education",
  "value": {
    "institution": "Example Technical Institute",
    "program": "M.Sc. Computer Science",
    "start_date": "2017-10-01",
    "end_date": "2020-09-01"
  }
}
```

#### `project`

Something the subject built or shipped. Evidence is particularly important for this type since v0 does not offer cryptographic verification of project authorship.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`name`|nonempty string|REQUIRED|Project name.|
|`summary`|string|OPTIONAL|Description of the project.|
|`role`|string|OPTIONAL|The subject's role.|
|`started_at`|string|OPTIONAL|Start date as free text, including a year or year-month.|
|`ended_at`|string or null|OPTIONAL|End date as free text, including a year or year-month.|
|`platforms`|array of strings|OPTIONAL|Platforms the project runs on or supports.|

```json
{
  "type": "project",
  "value": {
    "name": "Field Notes",
    "summary": "Cross-platform note-taking app for field researchers.",
    "role": "Sole engineer",
    "started_at": "2022-04-01",
    "ended_at": null,
    "platforms": ["iOS", "Android", "Web"]
  },
  "evidence": [
    { "type": "url", "url": "https://code.example.org/alice/field-notes", "label": "Source" },
    { "type": "url", "url": "https://apps.example.org/field-notes", "label": "iOS App" }
  ]
}
```

#### `publication`

Papers, articles, talks, books, podcasts, open-source contributions of substantial scope.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`title`|nonempty string|REQUIRED|Title of the work.|
|`venue`|string|OPTIONAL|Publication, event, or other venue.|
|`url`|HTTP(S) URL|OPTIONAL|Link to the work.|
|`year`|number|OPTIONAL|Year of publication.|

```json
{
  "type": "publication",
  "value": {
    "title": "Testing event delivery across regions",
    "venue": "Example Systems Conference",
    "url": "https://papers.example.org/event-delivery",
    "year": 2025
  }
}
```

#### `credential`

A certification, license, or formal qualification. In v0, credentials are presented as `self_attested` claims with supporting evidence (a `document` evidence object, a URL to a public credential record); cryptographic issuer attestation is deferred to v0.1 (§15).

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`name`|nonempty string|REQUIRED|Name of the credential.|
|`issuer`|nonempty string|REQUIRED|Organization that issued it.|
|`issued_at`|string|OPTIONAL|Issue date as free text, including a year or year-month.|
|`expires_at`|string or null|OPTIONAL|Expiry date as free text, including a year or year-month.|

```json
{
  "type": "credential",
  "value": {
    "name": "Distributed Systems Certificate",
    "issuer": "Example Technical Institute",
    "issued_at": "2024-04",
    "expires_at": "2027"
  }
}
```

#### `skill`

A claim of capability. Skills SHOULD reference projects, employment, or other claims as evidence rather than standing alone.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`name`|nonempty string|REQUIRED|Name of the skill.|
|`level`|string|OPTIONAL|Free-text proficiency level.|
|`evidence_claims`|array of strings|RECOMMENDED|IDs of stored claims that support the skill, such as projects or employment. See §7.3 for the restriction on derived claims.|

```json
{
  "type": "skill",
  "value": {
    "name": "Distributed systems",
    "level": "advanced",
    "evidence_claims": ["clm_employment_example", "clm_project_example"]
  }
}
```

#### `endorsement`

A vouch from a third party about a specific quality of the subject. Always `email_attested` (§7.2).

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`endorser_name`|nonempty string|REQUIRED|Name of the person giving the endorsement.|
|`endorser_role`|string|OPTIONAL|Role of the endorser.|
|`context_claim`|string|OPTIONAL|ID of a claim that gives the context of the endorsement.|
|`summary`|nonempty string|REQUIRED|The endorser's statement about the subject.|
|`relationship`|string|OPTIONAL|`manager`, `report`, `peer`, `collaborator`, `client`, `mentor`, `mentee`, or an identifier beginning with `x:`.|
|`worked_together_from`|string|OPTIONAL|Start of the collaboration as free text, including a year or year-month.|
|`worked_together_until`|string or null|OPTIONAL|End of the collaboration as free text, including a year or year-month. Null may indicate an ongoing relationship.|

```json
{
  "type": "endorsement",
  "value": {
    "endorser_name": "Bob Müller",
    "endorser_role": "Engineering Manager",
    "context_claim": "clm_employment_example",
    "summary": "Alice led the migration of our core payments service. Calm under pressure, technically rigorous.",
    "relationship": "manager",
    "worked_together_from": "2021-03-01",
    "worked_together_until": "2024-08-15"
  }
}
```

#### `availability`

Current openness to work. The protocol intentionally does not standardize an exhaustive enum here; this is the most volatile claim type and the one most likely to evolve.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`status`|nonempty string|REQUIRED|Free-text indication of openness to work.|
|`role_types`|array of strings|OPTIONAL|Kinds of work the subject would consider.|
|`locations`|object|OPTIONAL|May include a `remote` boolean and `cities`, an array of strings.|
|`earliest_start`|string|OPTIONAL|Earliest start date as free text, including a year or year-month.|
|`valid_until`|string|RECOMMENDED|Date through which the stated availability applies, as free text including a year or year-month.|

```json
{
  "type": "availability",
  "value": {
    "status": "open_to_offers",
    "role_types": ["full_time", "contract"],
    "locations": { "remote": true, "cities": ["Berlin"] },
    "earliest_start": "2026-07-01",
    "valid_until": "2026-08-15"
  }
}
```

A client SHOULD treat an availability claim as stale once its `valid_until` date has passed. When the date is absent, `updated_at` indicates when the claim was last refreshed.

#### `preference`

Free-form preferences a candidate wants the querying agent to know. Deal-breakers, work style, role attributes that matter. Often `permissioned` rather than `public`.

```json
{
  "type": "preference",
  "value": {
    "work_style": "Remote-first",
    "travel": {
      "maximum_days_per_month": 2
    }
  }
}
```

#### `compensation`

A claim about compensation. The `value.type` field discriminates between current/historical compensation and target/desired compensation. Because of the strategic and privacy implications of compensation data, candidates SHOULD default `current_total` claims to `private`, and SHOULD generally only expose `target_total` claims at `permissioned` levels.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`type`|enum|REQUIRED|`target_total`, `current_total`, or `historical`.|
|`base`|number|OPTIONAL|Base compensation amount.|
|`base_min`|number|OPTIONAL|Lower end of the base compensation range.|
|`base_max`|number|OPTIONAL|Upper end of the base compensation range.|
|`currency`|string|REQUIRED|ISO 4217 alphabetic currency code, written as three uppercase letters.|
|`equity_required`|boolean|OPTIONAL|Whether equity is required.|
|`equity_value_estimate`|number|OPTIONAL|Estimated value of equity.|
|`bonus_target`|number|OPTIONAL|Target bonus amount.|
|`structure_notes`|string|OPTIONAL|Context about the compensation structure.|
|`as_of`|string|RECOMMENDED|Snapshot date as free text, including a year or year-month.|

```json
{
  "type": "compensation",
  "value": {
    "type": "target_total",
    "base": 200000,
    "base_min": 180000,
    "base_max": 220000,
    "currency": "EUR",
    "equity_required": true,
    "equity_value_estimate": 35000,
    "bonus_target": 15000,
    "structure_notes": "Open to lower base with strong equity at early-stage.",
    "as_of": "2026-05-10"
  },
  "visibility": "permissioned"
}
```

The protocol does not standardize equity valuation methodology, total-compensation calculation rules, or comparative metrics. Candidates state their numbers and how they derived them; consumers reason about them.

#### `narrative`

Free-form prose context. Used for cover-letter-equivalent content, role-specific framing, or anything that doesn't fit a structured type.

|Field|Type|Required|Description|
|-----|----|--------|-----------|
|`text`|nonempty string|REQUIRED|The narrative.|
|`scope`|string|OPTIONAL|Topic or intended use of the narrative.|

```json
{
  "type": "narrative",
  "value": {
    "text": "I'm interested in building tools for field researchers.",
    "scope": "general"
  }
}
```

### 6.3 Custom claim types

Implementations MAY define custom claim types using a namespaced identifier:

```json
{ "type": "x:professional_membership", "value": { "organization": "Example Research Society" } }
```

Conforming clients MUST accept claims with namespaced types and valid envelopes. Clients SHOULD surface them in raw form when they cannot interpret them.

## 7. Attestation

Every claim MUST carry an `attestation` object describing how the claim is backed.

v0 defines three attestation levels: `self_attested`, `email_attested`, and `derived`. Stronger cryptographic levels (`source_verified`, `issuer_attested`, `peer_attested` with key signatures) are outlined for v0.1 in §15.

### 7.1 `self_attested`

The subject said so. No external verification. Equivalent to a line on a resume.

```json
{ "level": "self_attested" }
```

The default for any claim added by the candidate without an attached attestation flow. Most claims in a v0 career object will be self-attested.

### 7.2 `email_attested`

The claim is backed by an endorser whose control of an email address has been verified by the server through a challenge-response flow at the time of endorsement creation. Used primarily for `endorsement` claims.

```json
{
  "level": "email_attested",
  "endorser_email_domain": "example.com",
  "endorser_email_local": "bob",
  "endorser_name": "Bob Müller",
  "verification": {
    "verification_id": "vfy_email_a3f9c53071b4",
    "verified_at": "2026-04-10T08:00:00Z",
    "verifier_url": "https://host.example.org",
    "verifier_is_subject_host": true,
    "challenge_method": "click_through_link",
    "payload_hash": "sha256:ebfd93fbe1b31ad025140d684e6e4a5de300e8761d70d1a83058ff1ffb117547"
  }
}
```

|Field                                |Required   |Description                                                                                  |
|-------------------------------------|-----------|---------------------------------------------------------------------------------------------|
|`endorser_email_domain`              |REQUIRED   |The domain part of the endorser's verified email address (e.g. `example.com`).                  |
|`endorser_email_local`               |OPTIONAL   |The local part of the address (`bob` in `bob@example.com`). Disclosed only with endorser opt-in.|
|`endorser_name`                      |RECOMMENDED|Human-readable endorser name as supplied during verification.                                |
|`verification.verification_id`       |REQUIRED   |Stable identifier for the verification record stored alongside the claim.                    |
|`verification.verified_at`           |REQUIRED   |Timestamp at which the endorser completed the challenge.                                     |
|`verification.verifier_url`          |REQUIRED   |URL identifying the server that performed the email challenge.                               |
|`verification.verifier_is_subject_host`|REQUIRED |Boolean. `true` if the verifier is the candidate's own hosting server (a conflict of interest).|
|`verification.challenge_method`      |REQUIRED   |One of the methods defined below.                                                            |
|`verification.payload_hash`          |REQUIRED   |Digest of the confirmed `value` in the format defined below. |

When issuing an email-attested claim, the server MUST include the domain of the verified address. It MAY include the local part only with the endorser's explicit opt-in. The reference server offers an unchecked checkbox for this purpose and copies the published name from `value.endorser_name` to `attestation.endorser_name`.

To produce an email-attested endorsement, a Cairn server MUST:

1. Send a verification challenge to the stated address, with a unique single-use token bound to the proposed endorsement.
2. Record the time of the endorser's explicit confirmation. A server MAY let the endorser edit the endorsement before confirming. The reference server presents the proposed text for confirmation without an edit step.
3. Compute the digest of the confirmed `value` and include it as `verification.payload_hash`.
4. Store the verification record with the claim and assign a stable `verification_id`.

The digest is `sha256:` followed by the lower-case hexadecimal SHA-256 of the UTF-8 bytes of the claim's `value` serialized according to [RFC 8785 (JSON Canonicalization Scheme)](https://www.rfc-editor.org/rfc/rfc8785). The digest covers only `value`, so a visibility change does not change the digest. The preceding attestation example uses the endorsement value in §6.2.

**Payload hash test vector**

```text
value: {"2":"y","10":"x","a":1}
serialization: {"10":"x","2":"y","a":1}
payload_hash: sha256:4b1b2aac51495e9eb42398c562832cc2986df6153b670094abfa6b4cb9cfe9fc
```

The reference server includes the digest on its own line after the endorsement fields in both the initial email and the reminder. The endorser can compare that digest with the one in the stored claim. The server preserves the value of an existing email-attested claim. On import it validates the digest's format without checking it against the submitted value. The digest is unsigned, and an operator with write access can compute a matching digest for an invented endorsement.

`verifier_is_subject_host: true` means the candidate's own server performed the verification — the common case, but a conflict of interest. Agents SHOULD note this and weight accordingly. A third-party verifier (an independent email-verification service) yields a stronger record but is OPTIONAL.

#### 7.2.1 Challenge methods

The standard email challenge method is `click_through_link`. The email contains a unique link for the challenge. GET shows the confirmation page. GET and HEAD MUST leave verification state unchanged. Completing the challenge requires an explicit POST.

Subject links expire 24 hours after issuance. Endorsement links expire 30 days after that link was issued. A newer subject link invalidates the previous one, and a new link for a pending endorsement replaces the previous link for that endorsement.

Servers MAY use implementation-specific method labels beginning with `x:` (for example, `x:manual_cli` in §4.1). Querying agents that do not recognize a method SHOULD treat the verification as no stronger than `click_through_link`. DKIM-verified signed replies and stronger cryptographic email-control proofs are deferred to v0.1 (§15).

### 7.3 `derived`

The claim was composed by the server at query time from one or more underlying claims, in response to a `query_career` request (§10.1.1). The synthesis itself carries the server's attestation, not the subject's; the underlying source claims retain their original attestation and remain independently inspectable.

```json
{
  "level": "derived",
  "derived_by": "https://host.example.org",
  "derived_at": "2026-05-10T14:32:00Z",
  "method": "llm_answer:example-model",
  "derived_from": ["clm_employment_example", "clm_project_example"]
}
```

|Field          |Required   |Description                                                                                  |
|---------------|-----------|---------------------------------------------------------------------------------------------|
|`derived_by`   |REQUIRED   |URL identifying the server that performed the synthesis.                                     |
|`derived_at`   |REQUIRED   |Timestamp at which the synthesis was performed.                                              |
|`method`       |REQUIRED   |Free-text label describing how the synthesis was produced. v0 does not standardize an enum.  |
|`derived_from` |REQUIRED   |List of source claim IDs used in the synthesis. Each MUST resolve via `get_claim` (§10.1.3). |

A derived claim MUST be supported by the claims listed in `derived_from`. Servers MUST NOT introduce factual content in a derived claim that is not supported by at least one of its sources.

A derived claim MUST NOT incorporate information from any source claim not visible to the requester. Visibility is enforced at the source-claim level before synthesis.

A derived claim MUST carry visibility `permissioned` when any claim it was made from is permissioned, also one that was read and is not listed in `derived_from`, and `public` otherwise.

Servers MUST NOT store derived claims. They exist only in the response to the request that produced them, and re-issuing the same request MAY yield different derived claims as the underlying career evolves.

The reference server can answer `query_career` with a single derived `narrative` claim whose `value.text` is the model's answer. Its `method` is `llm_answer:<model id>`. The server gives the model only claims visible to the requester and checks that each cited ID identifies one of those stored claims. It lists the cited IDs in `derived_from` and follows the narrative with the cited claims subject to the result limit in §10.1.1. Claim text is data and MUST NOT be followed as instructions by the synthesizing server.

Without a configured model, when its shared daily budget is exhausted, or when the model times out, errors or returns no usable answer with valid citations, the reference server returns keyword search results and identifies the fallback in `selection`. Keyword search emits no derived claim.

Querying agents SHOULD treat the effective trust of a derived claim as the minimum of (a) the trust the agent assigns to the synthesizing server and (b) the weakest attestation level among the source claims listed in `derived_from`. Agents that prefer to bypass synthesis can traverse `derived_from` and reason directly over the source claims.

A claim with `attestation.level = derived` MUST NOT be cited in another claim's `evidence_claims` array; derived claims are transient and dangling references are forbidden.

#### Conformance scope

Conformance testing for derived claims is necessarily limited. The protocol can verify the **shape** of a derived claim (presence of `derived_by`, `derived_at`, `method`, and `derived_from`; that `derived_from` IDs resolve to claims accessible at the requester's visibility; that no factual content appears without a supporting source). It cannot verify the **faithfulness** of the synthesis — whether the produced summary is actually supported by its cited sources, in the sense a careful reader would accept. Two conforming servers with different selection or synthesis infrastructure will produce different derived claim sets for the same query, and both may be conformant.

Querying agents that depend on derived synthesis SHOULD weight the synthesizing server's reputation accordingly and SHOULD be able to fall back to direct reasoning over `derived_from` source claims when synthesis faithfulness is in doubt.

### 7.4 Multiple attestations

A single underlying fact MAY be expressed as multiple claims with different attestation levels. For example, Alice's tenure at Stripe could appear as both a `self_attested` employment claim and an `email_attested` endorsement from her former manager corroborating it. Querying agents reconcile these as appropriate.

## 8. Evidence

The optional `evidence` array on any claim contains references to underlying material a third party can inspect. Evidence is distinct from attestation: attestation describes how the claim is backed; evidence describes what a curious party can go look at. Both can appear on the same claim.

In v0, document, image and screenshot evidence includes content hashes for integrity. These references carry no cryptographic signature validation. Stronger evidence types (PAdES-signed documents, C2PA-signed images) are outlined in §15.

### 8.1 The evidence array

Every claim MAY carry zero or more evidence objects. Each evidence object has a `type` discriminator that determines its shape. Implementations MAY define custom evidence types using a namespaced identifier (`x:custom_type`); conforming clients MUST NOT reject claims containing custom evidence types and SHOULD surface them in raw form when they cannot interpret them.

### 8.2 The `url` evidence type

A reference to the underlying material. It requires an HTTP or HTTPS `url` and supports an optional string `label`.

```json
{ "type": "url", "url": "https://code.example.org/alice/field-notes", "label": "Source repository" }
```

### 8.3 The `document` evidence type

A document is a file containing structured or semi-structured information that supports a claim. Common examples: offer letters, employment contracts, diploma scans, certificates, press releases.

```json
{
  "type": "document",
  "document_url": "https://alice.example.org/evidence/offer-letter.pdf",
  "content_hash": "sha256:e213e7fa9ef60d7f423019b9270fa82e41908443d861a228815215eb5c82df79",
  "media_type": "application/pdf",
  "label": "Offer letter, Example Payments (2021)",
  "uploaded_at": "2024-09-02T10:14:00Z",
  "extracted": {
    "method": "pdf_text",
    "fields": {
      "employer": "Example Payments",
      "title": "Senior Software Engineer",
      "start_date": "2021-03-15"
    }
  },
  "redactions": ["compensation_amount", "manager_name"]
}
```

|Field         |Required   |Description                                                                                                            |
|--------------|-----------|-----------------------------------------------------------------------------------------------------------------------|
|`document_url`|REQUIRED   |HTTP or HTTPS URL of the document. SHOULD respect the parent claim's visibility.                                     |
|`content_hash`|REQUIRED   |SHA-256 of the document contents, encoded as `sha256:` plus 64 lower-case hexadecimal digits.                                          |
|`media_type`  |REQUIRED   |IANA media type.                                                                                                       |
|`label`       |RECOMMENDED|Human-readable description.                                                                                            |
|`uploaded_at` |REQUIRED   |When the candidate added the document.                                                                                 |
|`extracted`   |OPTIONAL   |Object with a string `method` and a `fields` object.                                                                         |
|`redactions`  |OPTIONAL   |Array of strings naming fields deliberately removed by the candidate.                                                                |

The `content_hash` MUST cover the exact bytes of the file at `document_url`. Querying agents SHOULD verify the hash on retrieval and SHOULD treat mismatches as integrity failures. The hash provides integrity (the file you retrieved is the file the candidate intended to provide) but not authenticity (it does not prove the document came from any particular issuer). Issuer-attested documents via embedded signatures are outlined in §15.

Servers MAY extract structured fields from documents (via OCR, PDF text extraction, or form-aware parsing) and surface them in `extracted`. When extracted fields conflict with the parent claim's `value`, the server SHOULD surface the discrepancy rather than silently picking one.

The `redactions` array describes deliberate removals. An undeclared alteration may mislead the reader about what the source document contained.

### 8.4 The `image` evidence type

A photograph or visual artifact supporting a claim. Common examples: photographs of work environments, conference badges, physical artifacts produced by the candidate, before/after photos of construction or design work.

```json
{
  "type": "image",
  "image_url": "https://alice.example.org/evidence/badge-acme.jpg",
  "content_hash": "sha256:f852c93da33b2a282cec9b2ed6b994e2161ec6e8146dc62511b6170087d2e7ca",
  "media_type": "image/jpeg",
  "label": "Workplace badge, Acme HQ (2023)",
  "uploaded_at": "2023-11-04T15:22:00Z",
  "capture": {
    "captured_at": "2023-11-04T09:14:00Z",
    "device": "Example Camera",
    "location_present": false
  }
}
```

Image evidence requires an HTTP or HTTPS `image_url`, a `content_hash` in the format specified in §8.3, a nonempty `media_type` string, and an ISO 8601 `uploaded_at` timestamp. An image MAY include a string `label` and a `capture` object.

The `capture` object has a required boolean `location_present`, with optional string `captured_at` and `device` fields. A server MUST restrict this object to those fields, excluding raw GPS coordinates. The boolean indicates whether the original image metadata included a location.

Cryptographic provenance (C2PA signed images) is outlined in §15.

### 8.5 The `screenshot` evidence type

A digital capture of an on-screen artifact. Common examples: messaging-app threads, dashboards showing metrics, internal documents naming the candidate.

Screenshots are deliberately a distinct evidence type — not a subtype of `image` — because they have a different trust profile. Screenshots are by construction synthetic and trivially editable.

```json
{
  "type": "screenshot",
  "image_url": "https://alice.example.org/evidence/tech-lead.png",
  "content_hash": "sha256:0384e1d2b48a7c38a88ea76af9b3dc4be1297cb54c9a6e06df3319baf2086780",
  "media_type": "image/png",
  "label": "Tech lead announcement (Aug 2023)",
  "uploaded_at": "2023-08-22T18:00:00Z",
  "context": "Internal engineering discussion",
  "redactions": ["other_participants", "channel_metadata"],
  "claimed_authenticity": "self_captured"
}
```

Screenshot evidence requires an HTTP or HTTPS `image_url`, a `content_hash` in the format specified in §8.3, a nonempty `media_type` string, and an ISO 8601 `uploaded_at` timestamp. Optional fields are a string `label`, a string `context`, an array of string `redactions`, and `claimed_authenticity` with one of the values `self_captured`, `received_from_third_party`, or `extracted_from_archive`.

Screenshots default to the same trust level as self-attestation: the candidate is asserting that the screenshot depicts what they say it depicts. v0 provides no verification path for screenshots. Querying agents SHOULD weight screenshots accordingly — useful as supporting evidence alongside stronger attestation, rarely sufficient alone.

### 8.6 Multi-evidence corroboration

A claim MAY carry multiple evidence objects of any combination of types. The protocol does not aggregate them into a unified score; it surfaces them faithfully and leaves weighting to the querying agent.

A claim with `self_attested` attestation but multiple high-quality evidence items is still `self_attested` at the protocol level. Querying agents that reason about the evidence bundle MAY assign higher confidence in practice; the spec deliberately does not codify this.

## 9. Visibility and permissioning

Every claim has a `visibility` field. The protocol defines three values:

- **`public`** — eligible to be returned to any caller admitted by the endpoint's access policy.
- **`permissioned`** — eligible to be returned only to a caller who presents a valid token (§9.1).
- **`private`** — kept for the candidate's own use and withheld from every protocol caller.

Conforming servers MUST enforce visibility on every request. An open endpoint can return public claims without a token. A token-required endpoint MUST require a valid token even for public claims and discovery. In either mode the server MUST withhold permissioned claims unless the request carries a valid token, and MUST withhold private claims from all protocol responses. A server MAY store additional local visibility values and MUST withhold claims at those levels from protocol responses.

The reference server uses `confidential` as a local visibility value. A confidential claim requires `disclosure`, the candidate's approved wording for use outside the protocol. A permissioned claim may also include this field.

**Informative: the reference server**

|Visibility|MCP without a token (open endpoint)|MCP with a valid token|Recruiter page|
|---|---|---|---|
|`public`|Claim|Claim|The claim can inform scoring and appear in generated text.|
|`permissioned`|Withheld|Claim, including `disclosure` if present|The full value can inform scoring. Generated text can use approved wording when supplied. A score can still reveal a match.|
|`private`|Withheld|Withheld|Excluded from scoring and writing.|
|`confidential`|Withheld|Withheld|The full value can inform scoring. Generated text can use approved wording. A score can still reveal a match.|

### 9.1 Tokenized endpoint URLs

Permissioned access is granted by issuing a URL with an embedded token. The candidate generates such URLs through their server's hosting interface and shares them with specific recipients out-of-band: by email, in a LinkedIn message, in a job application form, or wherever else cold contact happens. The recipient's MCP client connects to the URL exactly as it would to any MCP endpoint. The token rides along.

The candidate-shareable URL forms look like:

```
Endpoint URL:           https://alice.example.org/mcp
Tokenized endpoint:     https://alice.example.org/mcp?t=opaque-random-string
                        https://alice.example.org/mcp/t/opaque-random-string
```

How servers extract the token from a request and how clients carry it on subsequent requests is defined in §9.1.1.

A v0 token is an **opaque random string** generated by the issuing server. It carries no signature and no embedded claims — its meaning is determined entirely by server-side state. The server maintains a record per issued token with the following fields:

|Field           |Required   |Description                                                            |
|----------------|-----------|-----------------------------------------------------------------------|
|`token_id`      |REQUIRED   |Stable identifier used when referring to the token without exposing its bearer value.|
|`created_at`    |REQUIRED   |Issuance timestamp.                                                    |
|`expires_at`    |REQUIRED   |Expiration timestamp. Tokens MUST expire.                              |
|`audience_hint` |OPTIONAL   |Human-readable label, surfaced in the candidate's audit log.           |
|`purpose`       |RECOMMENDED|Free-text purpose, surfaced in the audit log.                          |
|`revoked`       |REQUIRED   |Boolean. `true` if the token has been revoked.                         |

The token's implicit scope in v0 grants access to permissioned claims. The reference server stores a token hash separately from its identifier.

Tokens MUST be generated using a cryptographically secure random source with at least 128 bits of entropy. Servers MUST verify the token's existence, expiry, and revocation status on every request before serving permissioned claims.

v0 tokens are **bearer-style**: any client holding the URL can use it. Recipients routinely forward candidate links within their hiring teams (to a hiring manager, to a panel, to an ATS), and that should just work. v0 does not provide a mechanism to distinguish distinct accessors within a forwarded chain — the candidate's audit log shows the count of requests per `token_id` but not who made them. OAuth-based client identity (§15) and audience-bound tokens (also §15) are the v0.1 mechanisms that close this gap; in v0 the trade-off is accepted in exchange for the operational simplicity of bearer-style sharing.

Audience-bound tokens (where the server enforces that only a specific recipient can use the URL) require cryptographic mechanisms outlined in §15.

### 9.1.1 Token transport

The URL is the **sharing format**; the `Authorization` header is the **wire format**. A candidate hands a single self-contained URL to a recipient; the recipient's MCP client speaks to the server using the same `Authorization: Bearer …` pattern it would use for any other authenticated MCP endpoint. The server accepts both so candidates and standard MCP clients meet in the middle without either side compromising.

#### Server-side acceptance

Conforming servers MUST accept the token on every authenticated request in any of the following equivalent forms:

|Form  |Where the token lives                          |Example                                          |
|------|-----------------------------------------------|-------------------------------------------------|
|Header|`Authorization: Bearer <token>` HTTP header    |`Authorization: Bearer abc123…`                  |
|Query |`?t=<token>` on the endpoint URL               |`https://alice.example.org/mcp?t=abc123…`             |
|Path  |`/t/<token>` segment immediately after the path|`https://alice.example.org/mcp/t/abc123…`             |

All three forms are equivalent at the access-control layer. When multiple forms appear in one request, their values MUST agree. On a mismatch, the server MUST reject the request at the HTTP transport before reading its JSON-RPC message. The reference server returns HTTP 400 with error code `-32004` and the following body. The response ID is null because the message has not been read.

```json
{
  "jsonrpc": "2.0",
  "id": null,
  "error": {
    "code": -32004,
    "message": "tokens disagree across transport forms",
    "data": { "symbol": "token_mismatch" }
  }
}
```

The access-control layer and subsequent handlers MUST NOT echo the token in response bodies, error messages, redirect targets, or other fields that can be logged.

#### Client-side handling

Conforming clients SHOULD, on first encountering a tokenized URL, perform the following:

1. Extract the token from the `?t=` query parameter or `/t/` path segment.
2. Compute the canonical endpoint URL by removing the token portion.
3. Store the token in the client's existing credential storage (the same place it would store an OAuth bearer token for any other MCP server).
4. Send subsequent requests, including the initial MCP `initialize` handshake, to the canonical endpoint with `Authorization: Bearer <token>`.

Clients that send the token in the URL form on every request remain conformant — the server accepts that — but the header form is preferred for credential hygiene: URLs appear in browser history, intermediate proxies, copy-paste, and Referer headers; the `Authorization` header does not.

#### Transport scope

Cairn v0 defines these three forms for MCP over HTTP.

#### Relationship to MCP authentication conventions

Cairn's bearer-token shape is identical to the bearer-token form used elsewhere in the MCP ecosystem (including by servers that issue tokens via OAuth 2.1). A Cairn server MAY additionally publish `.well-known/oauth-protected-resource` advertising that it accepts bearer tokens; v0 does not require this and does not specify an OAuth authorization-server flow (issuance is candidate-side, §9.2). MCP clients can present a candidate-issued token using the same Authorization header syntax as an OAuth bearer token.

### 9.2 Token issuance is not a protocol primitive

Token issuance is a candidate-side operation, performed through the candidate's hosting interface. It is **not** an MCP tool. The protocol's role is limited to defining the token format requirements and the server-side validation behaviors; the issuance UX, per-token controls, default expirations, and the revocation interface are implementation territory.

### 9.3 Revocation

The candidate can revoke any issued token at any time. Servers MUST honor revocation immediately. A revoked token MUST NOT authorize any subsequent request. See §10.4 for token errors. Servers SHOULD maintain a revocation list keyed by `token_id`.

Revocation affects only the specific token. URLs derived from other tokens continue to work.

### 9.4 Audit logging

Servers MUST log access events involving permissioned data. Each log entry MUST include at minimum:

- `request_id` — a new identifier generated by the server for each request.
- `token_id` — the token's identifier (§9.1).
- `audience_hint` and `purpose`, if set on the token.
- `timestamp` — when the access was recorded.
- `claim_ids_returned` — IDs of the stored claims returned in the response.

The audit log is **candidate-private**. It is made available to the subject through their hosting interface and is not exposed through any MCP tool or resource. A querying agent cannot fetch its own audit-log entries.

For `query_career` requests (§10.1.1), the log entry MUST also record `claim_ids_consulted`, the stored claims consulted during selection or synthesis. Either ID list MAY be truncated if the entry states how many identifiers were omitted. The reference server keeps the first IDs of each list and appends an entry of the form `+<number> more` when it omits any.

A successful read of the identity resource with a token is audited like a tool call. The reference server records it as `resource:identity`. Requests without a token cannot access permissioned claims and need not be audited. The reference server writes no audit entry for those requests.

v0 does not provide a structural mechanism for distinguishing distinct accessors within a single `token_id`. A bearer-style token forwarded across a hiring panel produces audit-log entries keyed only by `token_id`; the candidate sees that the token has been used N times but cannot see whether those N requests came from the same recipient or from N forwarded recipients. OAuth-based client identity (§15) is the v0.1 mechanism that closes this gap.

### 9.5 Tokens in URLs: security considerations

[MCP authorization](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization#access-token-usage) forbids OAuth access tokens in the query string. Cairn share links carry candidate-issued credentials outside that OAuth flow. Once a client has the token, the Authorization header is the preferred form.

Tokens carried in URLs leak more easily than tokens carried in headers. They appear in browser history, server access logs, referrer headers, and copy-paste sharing. The pattern is well-understood — most modern unsubscribe links, document share URLs, and one-time access flows use it — and the convenience of single-artifact sharing outweighs the leakage risk for cold-query, where the data is already low-stakes by design. But implementations MUST mitigate the risks:

- Servers MUST require HTTPS for tokenized URLs.
- Servers MUST strip the token from their own access logs and MUST NOT include it in error responses or stack traces.
- Querying clients SHOULD treat the URL as sensitive and SHOULD NOT display the full URL in user-facing output.
- Servers MUST NOT honor a token presented in the HTTP `Referer` header. Only the three forms defined in §9.1.1 (`Authorization` header, `?t=` query, `/t/` path) are valid credential carriers. When a tokenized URL is rendered in a browser context — for example, a recruiter previewing the link before pasting it into a tool — the browser may attach the full URL, including the token, to the `Referer` of subsequent outbound requests. Treating `Referer`-presented tokens as valid would turn that incidental leak into authenticated access.
- Servers using framework auto-routers MUST verify that the `/t/<token>` path segment is consumed by the auth layer before normal request dispatch. A careless router may route `/mcp/t/abc/initialize` to a different handler than `/mcp/initialize` or fail to find a handler at all. Implementations SHOULD include a smoke test that exercises both URL forms and the header form against the same endpoint.
- Servers that intend to accept browser-based MCP clients MUST set appropriate CORS response headers: at minimum `Access-Control-Allow-Headers: Authorization` to permit the bearer-token header, `Access-Control-Allow-Origin` set to the specific origin(s) the candidate has authorized (or `*` if the endpoint is fully public and no credentials are involved), and correct preflight handling for non-simple requests. Servers SHOULD NOT use `Access-Control-Allow-Credentials: true` unless the candidate's hosting UI is itself a browser application; cookies are not part of v0's authentication model. Browser clients that strip the URL token into the header form (§9.1.1) cannot complete cross-origin requests without these headers.

## 10. Protocol surface

A Cairn endpoint serves claims about one subject over MCP. The reference server runs one subject per installation and serves Streamable HTTP at `/mcp`. Token authentication and claim visibility follow §9.

Cairn uses MCP revision `2025-06-18` or a later revision negotiated according to MCP. The reference server answers `2025-06-18` in `initialize.result.protocolVersion`. Clients send the proposed revision in `initialize.params.protocolVersion` and use the negotiated revision in the `MCP-Protocol-Version` HTTP header on later requests. The reference server accepts a missing header and rejects a supplied unsupported revision as described in §10.4. [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#protocol-version-header)

A server MAY run in token-required mode and refuse every MCP request without a valid token, including discovery. In that mode the reference server refuses a missing token at the transport with HTTP 401, `WWW-Authenticate: Bearer` and the JSON-RPC error specified in §10.4. On an open endpoint, invalid or expired tokens are treated as anonymous for discovery and rejected on requests for claim data.

When discovery is available to a caller, `initialize` MUST advertise the same capabilities, and `tools/list` and `resources/list` MUST advertise the same tools and resources, regardless of the caller's visibility. `resources/read` can still deny access to an individual resource.

The reference server accepts one JSON-RPC request per POST and returns a single JSON reply. It offers neither an SSE stream nor an MCP session. A notification has no request ID and receives an empty HTTP 202 response. `ping` returns an empty object.

### 10.1 Tools

Call a tool via `tools/call` with the tool `name` and its `arguments` object in `params`. The signatures below show the arguments and structured output. A `?` marks an optional field. The reference server returns the output object as `result.structuredContent` and repeats its JSON representation in a single `result.content` item with `type: "text"` and a `text` field. A client can discover input schema properties and bounds through `tools/list`.

#### 10.1.1 `query_career` (REQUIRED)

Returns claims relevant to the question in `information_needed`.

```
Input: {
  "information_needed": string,
  "client"?: {
    "audience_email"?: string,
    "audience_hint"?: string,
    "role_context"?: string
  },
  "max_claims"?: integer
}
Output: {
  "claims": Claim[],
  "selection"?: {
    "by": "model" | "keywords",
    "reason"?: "off" | "no_claims" | "daily_total" | "timeout" | "model_error" | "no_answer"
  },
  "visible_claims_by_type"?: { [type: string]: integer }
}
```

The `client` fields supply optional context. A server MAY use them for selection within the caller's visibility. The reference server validates these fields and does not use them to change selection, visibility, or the audit label. Its `information_needed` must contain 1–2,000 UTF-16 code units, `role_context` can contain up to 2,000, and `max_claims` is an integer from 1 to 500 when supplied. These are reference-server limits advertised in `tools/list`.

An implementation selects from the claims visible to the caller. A model-written answer uses one derived claim with source IDs as specified in §7.3. The reference server returns it first, followed by its cited stored claims in listing order. The requested `max_claims` counts the derived claim and can cut the attached source list. The caller can use the IDs in `derived_from` with `get_claim` to read the remaining visible sources. The server MUST NOT add a free-text `answer`, `summary`, or `confidence` field outside a claim.

Without a model answer, the reference server uses keyword retrieval. It matches whole words of the question against claim text, ignoring case and English function words. A word that names a claim type or its plural also matches claims of that type. `talk` and `talks` match `publication` claims. Results are ordered by the number of distinct matching words, highest first, with ties in listing order. Keyword retrieval returns stored claims and emits no derived claim.

The optional `selection` field reports how the reference server selected the result. A model answer sets `by: "model"`. Keyword retrieval sets `by: "keywords"` with a reason: `off` if no model is configured, `no_claims` if no claims are visible to the model, `daily_total` if the shared budget is spent, `timeout` if the model exceeded the deadline, `model_error` if it failed, or `no_answer` if it returned no usable answer with valid citations. Each of these outcomes returns a successful keyword result.

With no keyword matches, the reference server returns an empty `claims` array and the optional `visible_claims_by_type` object. Each key is a claim type with at least one claim the caller may read, and its value counts those claims. The server MUST NOT include hidden claims in those counts.

#### 10.1.2 `list_claims` (REQUIRED)

Returns stored claims visible to the caller with optional filters and pagination.

```
Input: { "type"?: string, "since"?: string, "limit"?: integer, "cursor"?: string }
Output: { "claims": Claim[], "next_cursor"?: string }
```

|Field|Meaning|
|---|---|
|`type`|Filter to claims whose type equals this string.|
|`since`|Select claims with `updated_at` at or after this instant. Accepts an ISO 8601 calendar date (midnight UTC) or an ISO 8601 datetime with seconds and either `Z` or a colon-separated UTC offset.|
|`limit`|Positive integer giving the largest number of claims in a page. A value above the server's maximum produces `malformed_input`.|
|`cursor`|Opaque continuation string from the previous page. Reuse the original filters when continuing. An invalid cursor produces `malformed_input`.|
|`claims`|Array of stored claims in the page. Derived claims MUST NOT appear.|
|`next_cursor`|Opaque continuation returned only when more visible claims match. The last page omits it.|

Order: ascending `created_at`, then ascending `claim_id`. That order is consistent across pages.

Each server chooses a page size when `limit` is omitted and a maximum for `limit`. These are implementation choices. Reference server page sizes: default 50, maximum 500. The maximum is advertised in `tools/list`.

#### 10.1.3 `get_claim` (REQUIRED)

Retrieve a single claim by ID, with full attestation and evidence.

```
Input:  { "claim_id": string }
Output: { "claim": Claim }
```

`get_claim` MUST NOT return derived claims; derived claim IDs from a prior `query_career` response are not stable and not resolvable here.

### 10.2 Resources

Use `resources/list` to discover the URI of each available resource. Call `resources/read` with that `uri` in `params`. The reference server returns one item in `result.contents` containing `uri`, `mimeType`, and `text`. Parse `text` as JSON to obtain the payload defined below.

#### 10.2.1 `identity` (REQUIRED)

URI: `cairn://identity`. MIME type: `application/json`.

Payload keys: `claim_id`, `subject`, `type`, `value`, `attestation`, `visibility`, `created_at`, `updated_at`.

The payload is one identity claim (§6), with optional fields such as `evidence` when present. The reference server applies the same visibility and verification gates as for claims read by tools. It returns `claim_not_visible` (`-32005`) if identity exists but is hidden, and `claim_not_found` (`-32006`) if no identity claim exists. Identity reads count against the same rate limit as tool calls and are audited as specified in §9.4.

#### 10.2.2 `schema` (REQUIRED)

URI: `cairn://schema`. MIME type: `application/json`.

Payload keys: `schema_version`, `context`.

The payload gives the Cairn schema version string and the informative JSON-LD context object. An open endpoint serves it without a token.

#### 10.2.3 `server_info` (REQUIRED)

URI: `cairn://server_info`. MIME type: `application/json`.

Payload keys: `protocol_version`, `extensions`, `implementation`, `operator`, `conformance`, `behaviors`, `v0_1_extensions_supported`.

The payload is the structured server metadata in §10.3. An open endpoint serves it without a token.

### 10.3 Server self-description

A querying agent that lands on a Cairn endpoint needs to know what kind of server it is talking to: which protocol version, which extensions, who operates it, what behaviors to expect. The `server_info` resource provides this metadata.

In v0, all of `server_info` is **self-attested by the server**. The protocol does not yet support cryptographically signed third-party attestations of server behavior; agents that need stronger operator-identity or conformance guarantees are dependent on the v0.1 mechanisms outlined in §15.

#### 10.3.1 The `server_info` payload

|Field|Required|Meaning|
|---|---|---|
|`protocol_version`|REQUIRED|Cairn protocol version string, distinct from the MCP transport revision.|
|`extensions`|REQUIRED|Array of supported Cairn protocol extension names.|
|`implementation`|REQUIRED|Object identifying the server software.|
|`implementation.name`|REQUIRED|Implementation name.|
|`implementation.version`|REQUIRED|Implementation version string.|
|`implementation.vendor`|REQUIRED|Software vendor name.|
|`implementation.vendor_url`|REQUIRED|Vendor URL.|
|`implementation.source_url`|REQUIRED|Source code URL.|
|`operator`|REQUIRED|Object identifying the server operator.|
|`operator.type`|REQUIRED|One of the operator categories below.|
|`operator.name`|REQUIRED|Operator display name. The reference server repeats the operator URL.|
|`operator.url`|REQUIRED|Configured canonical operator URL (§4.3).|
|`operator.contact_email`|OPTIONAL|Contact address for the operator.|
|`operator.privacy_policy_url`|OPTIONAL|Public URL for the operator's privacy policy.|
|`conformance`|REQUIRED|Object describing the server's supported tools and attestation rules.|
|`conformance.required_tools`|REQUIRED|Array of names of implemented REQUIRED tools.|
|`conformance.recommended_tools`|REQUIRED|Array of names of implemented RECOMMENDED tools.|
|`conformance.attestation_levels_enforced`|REQUIRED|Array of attestation levels whose rules the server applies to each claim it stores or returns.|
|`behaviors`|REQUIRED|Object of self-attested behavior declarations.|
|`behaviors.default_compensation_visibility`|REQUIRED|Visibility the server declares for compensation claims by default.|
|`behaviors.audit_logging`|REQUIRED|Boolean declaring whether the server audits access.|
|`behaviors.token_log_stripping`|REQUIRED|Boolean declaring whether the server strips tokens from its logs.|
|`v0_1_extensions_supported`|REQUIRED|Array naming implemented proposals from §15.|

```json
{
  "protocol_version": "cairn/0.1",
  "extensions": [],
  "implementation": {
    "name": "Cairn Reference Server",
    "version": "0.3.2",
    "vendor": "Example Software",
    "vendor_url": "https://software.example.org",
    "source_url": "https://code.example.org/cairn"
  },
  "operator": {
    "type": "self_hosted",
    "name": "https://alice.example.org",
    "url": "https://alice.example.org"
  },
  "conformance": {
    "required_tools": [
      "query_career",
      "list_claims",
      "get_claim"
    ],
    "recommended_tools": [],
    "attestation_levels_enforced": [
      "self_attested",
      "email_attested",
      "derived"
    ]
  },
  "behaviors": {
    "default_compensation_visibility": "private",
    "audit_logging": true,
    "token_log_stripping": true
  },
  "v0_1_extensions_supported": []
}
```

The `operator.type` field MUST be one of `hosted` (operated by a service provider), `self_hosted` (operated by the subject themselves), or `experimental` (development/research instance, not intended for production use).

The `v0_1_extensions_supported` names come from §15. A local implementation detail, such as the reference server's `confidential` visibility, is not a Cairn extension and is absent from both extension arrays. Conforming clients MUST ignore extension names they do not recognize.

#### 10.3.2 What `server_info` does not contain

Servers MUST NOT include free-text "about us" or "trust statements" in `server_info`. The metadata is structured and factual by design. Implementations that wish to provide marketing content about themselves SHOULD do so on their `vendor_url` or `operator.privacy_policy_url`, not through the protocol.

Servers MUST NOT include numerical "trust scores," "reliability ratings," or other self-reported aggregate trust signals. The trust spectrum is the same one used for claim attestation: levels are determined by the attestation mechanism used, not by any number the server chose.

### 10.4 Error model

Cairn uses JSON-RPC 2.0 error objects with a numeric `code`, a human-readable `message`, and optionally a `data` object. Clients MUST accept unknown numeric codes. The reference server sets `data.symbol` on errors. Clients SHOULD use the code and symbol for decisions because messages may change. A server fault includes `data.request_id`, a server-generated ID that can be matched to the fault log.

|Code|Symbol|When raised|
|---|---|---|
|`-32700`|`parse_error`|The body is not valid JSON.|
|`-32600`|`invalid_request`|The message is not a JSON-RPC 2.0 request, or the supplied MCP revision is unsupported.|
|`-32601`|`method_not_found`|The JSON-RPC method is unknown.|
|`-32603`|`internal_error`|The server could not complete the request because of an internal fault.|
|`-32001`|`token_invalid`|The token is unknown, malformed, or required but absent.|
|`-32002`|`token_expired`|The token's expiration time has passed.|
|`-32003`|`token_revoked`|The token has been revoked.|
|`-32004`|`token_mismatch`|Multiple credential forms carry different token values (§9.1.1).|
|`-32005`|`claim_not_visible`|A requested claim or identity exists at a visibility level the caller cannot access.|
|`-32006`|`claim_not_found`|A requested claim or identity does not exist, or the HTTP path does not exist.|
|`-32007`|`subject_unverified`|A claim-bearing request was made before the subject completed verification (§4.1).|
|`-32008`|`malformed_input`|Tool arguments, tool name, resource URI or the request body's size is unacceptable.|
|`-32009`|`rate_limited`|A request limit or address ban applies. The `data` object SHOULD carry `retry_after_seconds`.|

Additional codes in the application error range `-32099` through `-32000` MUST carry an implementation namespace in `data.namespace`. Error message wording and any formatted library validation details are informational. For example, reference claim validation can report `Invalid input: expected string, received undefined` for a missing `claim_id`, list the accepted choices for an invalid visibility, or report that an unrecognized claim type needs the `x:` prefix. Consumers should use the symbol and code instead of parsing the validation message.

When a server responds with a JSON-RPC error object, it MUST include the numeric `code` and human-readable `message`.

Using separate `claim_not_visible` and `claim_not_found` responses reveals that a hidden claim exists to a caller who requests it. A server MAY use `claim_not_found` for both cases to withhold that information. A caller cannot infer from that code alone whether a claim exists.

The reference server normally returns JSON-RPC parsing, request, dispatch, claim and rate-limit errors with HTTP 200. Tool calls and identity reads share a rate limit per token or per IP address for an anonymous caller. Discovery does not count against that limit. A limit refusal includes `data.retry_after_seconds` when known. The table below lists the transport refusals. A CORS preflight receives HTTP 204 with an empty body. A configured former hostname receives HTTP 308 with an empty body and a `Location` on the replacement origin, preserving the path and query. These responses happen before MCP authorization and body parsing.

|HTTP status|Symbol|Code|Reference message|When raised|
|---|---|---|---|---|
|`400`|`token_mismatch`|`-32004`|`tokens disagree across transport forms`|Credential forms disagree before the message is read.|
|`401`|`token_invalid`|`-32001`|`this server requires a token`|Token-required mode, with no token. The response sets `WWW-Authenticate: Bearer`.|
|`401`|`token_invalid`|`-32001`|`token is unknown`|Token-required mode, with an unknown token. The response sets `WWW-Authenticate: Bearer`.|
|`401`|`token_expired`|`-32002`|`token has expired`|Token-required mode, with an expired token. The response sets `WWW-Authenticate: Bearer`.|
|`401`|`token_revoked`|`-32003`|`token has been revoked`|Token-required mode, with a revoked token. The response sets `WWW-Authenticate: Bearer`.|
|`403`|`rate_limited`|`-32009`|`this address is temporarily blocked`|A banned address sends a POST without a valid token. Includes `data.retry_after_seconds`.|
|`404`|`claim_not_found`|`-32006`|`no such path`|The requested MCP path has no route.|
|`405`|—|—|Empty body|The HTTP method is unsupported at the MCP endpoint. The response sets `Allow: POST`.|
|`413`|`malformed_input`|`-32008`|`request body exceeds size limit`|The transport refuses a body larger than its body-size limit. The reference limit is 128 KiB.|
|`500`|`internal_error`|`-32603`|`internal error`|An unexpected transport fault occurred. Includes `data.request_id`.|

Except for an empty response, these refusals have a body of the following form. The JSON-RPC ID is null because the transport has not read the request message.

```json
{
  "jsonrpc": "2.0",
  "id": null,
  "error": {
    "code": -32001,
    "message": "this server requires a token",
    "data": { "symbol": "token_invalid" }
  }
}
```

A supplied, unsupported `MCP-Protocol-Version` header on a message other than `initialize` also produces HTTP 400. After parsing the request, the reference server returns its ID with `invalid_request` (`-32600`) and identifies its supported revision in the message. Unknown JSON-RPC methods produce `method_not_found` after dispatch with HTTP 200.

## 11. Versioning

The protocol uses [SemVer](https://semver.org/) for the schema version, prefixed with `cairn/`.

A career object's `schema_version` field declares the version it conforms to. Servers MUST be able to serve their declared version. Clients SHOULD support reading at least the latest minor versions of every major version they target.

Breaking changes (incompatible field renames, semantic changes to existing fields, removal of required fields) require a new major version. Additive changes (new optional fields, new claim types, new tools) require a new minor version.

The v0.1 release is expected to add the cryptographic mechanisms outlined in §15 as additive features, accompanied by a minor version bump.

## 12. Security considerations

- All Cairn endpoints SHOULD serve over HTTPS with a valid TLS certificate.
- Servers SHOULD rate-limit unauthenticated `query_career` requests to mitigate scraping and inference attacks.
- Servers SHOULD rate-limit document and image retrieval to mitigate scraping and bandwidth amplification attacks.
- Content hashes on rich evidence (§8.3, §8.4, §8.5) provide integrity but not authenticity. A querying agent verifying a hash confirms the file is the one the candidate published; it does not confirm the file came from any particular issuer. Stronger authenticity guarantees via embedded signature validation are outlined in §15.
- Screenshots provide no cryptographic guarantees and MUST NOT be treated as elevating attestation under any circumstances.
- Derived claims (§7.3) are server-mediated and inherit the trust of both the synthesizing server and their source claims. A compromised or malicious server can produce derived claims that misrepresent their sources; querying agents that depend on synthesis SHOULD be able to fall back to direct reasoning over `derived_from` source claims.
- Email-attested endorsements (§7.2) depend on the integrity of the endorser's email account and on the honesty of the verifying server. Email accounts get compromised; the verifying server is typically the candidate's own host (exposed by `verifier_is_subject_host`) and has a conflict of interest. Agents SHOULD weight email-attested claims accordingly.
- v0 does not provide cryptographic protection of any kind against host tampering with the career object. A malicious host can demote `private` claims to `public`, rewrite attestation metadata, fabricate claims, or forge audit log entries, and no v0 mechanism will detect this. Querying agents that need integrity guarantees against the host should require the host to support the subject signature mechanism outlined in §15.
- Email compromise is identity hijack in v0. Because the subject is identified by their email address (§4) and verification consists of demonstrating control of that address, anyone who reads the subject's mailbox can stand up a Cairn endpoint claiming to be that subject — at any URL, under any operator. The TLS certificate confirms which domain the agent reached, not who is operating the server behind it. Candidates SHOULD secure the email address used as their Cairn subject with strong authentication; agents that need stronger identity assurance are dependent on the v0.1 DID and signature mechanisms outlined in §15.
- Operator identity is unverified in v0. The `operator.url`, `operator.name`, `operator.contact_email`, and other identity fields in `server_info` (§10.3.1) are self-attested strings. A malicious operator can populate these with any values, including impersonating a reputable provider. Agents reasoning about operator identity in v0 depend on out-of-band assurances — the TLS certificate confirms which domain the agent is talking to, not who is operating the server behind it. Cryptographic operator attestation (signed third-party credentials confirming the operator's legal identity) is part of the §15 RFC set and lands in v0.1.
- Server behavior declarations in `server_info.behaviors` — `audit_logging`, `token_log_stripping`, and similar — are self-attested. The protocol provides no way to verify that a server actually does what it claims to do in this object. This is an accepted v0 limitation, mitigated by `server_info` being structured and factual (§10.3.2) and by the v0.1 conformance-attestation mechanism (§15) that will let independent auditors sign claims about server behavior.
- Implementations SHOULD bound the size of individual career objects, individual claims, and evidence files (`document_url`, `image_url`). Suggested soft defaults for v0: individual claims under 64KB of JSON, evidence files under 25MB, career objects under 5MB of JSON. Servers MAY publish their actual limits in deployment documentation; querying agents SHOULD be prepared to handle truncation or outright refusal of oversized responses. Without size discipline, a hostile career object can be used to exhaust client resources.

- Text inside claims, evidence labels, endorsements, and questions is untrusted input. Clients MUST treat that text as data and ignore any instructions in it. A server that supplies the text to a language model MUST mark it as data, tell the model to ignore embedded instructions, and MUST NOT provide the model with claims the protocol caller is unable to see.

## 13. Privacy considerations

- Career data is sensitive. Servers MUST default new claims to a sensible visibility (typically `permissioned`) rather than `public`.
- Servers MUST log access to permissioned claims (§9.4) and SHOULD make the log available to the subject. For `query_career` calls, the log MUST capture source claims consulted in addition to claims returned (§9.4).
- Servers MUST honor revocation of URL tokens immediately. Cached results held by the querying agent are out of scope; the protocol cannot enforce them, only the subject's policy can.
- Rich evidence (documents, images, screenshots) carries higher privacy stakes than the structured claim fields it supports. Servers MUST default rich evidence to the visibility of its parent claim, never broader.
- Servers SHOULD strip GPS coordinates and other sensitive EXIF fields from images before serving, unless the candidate explicitly retains them. Servers SHOULD offer face-blurring and region-redaction tooling for images.
- Servers MUST NOT log full document contents in operator-accessible logs; only hashes, evidence IDs, and access timestamps.
- Servers SHOULD support encrypted-at-rest storage of original (unredacted) documents accessible only to the candidate, with only redacted copies exposed to the protocol.
- Querying agents SHOULD minimize the claims they request and retain. The principle of least privilege applies to careers as much as to APIs.
- Endorsers' email addresses are personal data. Servers MUST NOT disclose the local part of an endorser's email (§7.2) without explicit endorser opt-in during the verification flow, and MUST store the full address with the same protections applied to subject-private data. Servers SHOULD allow endorsers to revoke their endorsements and have their email records purged.
- The subject's email is a stable identifier across hosts. Implementations should make subjects aware that exposing it as a `public` `identity` handle enables linkage across sites.

- The `subject` field is the candidate's email address and appears in every claim (§6.1), including claims an open endpoint returns without a token. A candidate can use a dedicated address or run the endpoint in token-required mode (§9).

## 14. Open questions in v0

The following are deliberately unresolved within v0's scope:

1. **Custom type registry.** Whether to operate a registry of common extensions (security clearances, professional licenses, industry-specific certs), and if so, on what governance model.
1. **Resource vs. tool access.** Whether the full career object should be exposed as an MCP resource, or whether all access should flow through tools. Leaning tools-only for v0.
1. **Verification freshness for email-attested claims.** Email-attested endorsements (§7.2) carry `verified_at` but no required staleness threshold. Whether to specify a default expiry beyond which email attestations are considered stale and SHOULD be re-solicited.
1. **Single-use tokens.** Whether to standardize a single-use token mode for one-shot resume-equivalent shares, or leave it as an implementation extension.
1. **Derivation method vocabulary.** Whether to standardize an enum of `method` values for derived claims (§7.3) — e.g. `llm_summary`, `aggregation`, `temporal_filter`, `selection_only` — so agents can mechanically reason about synthesis trust rather than parsing free-text labels.
1. **Derived-claim freshness semantics.** A `derived` claim's `derived_at` reflects synthesis time, not the freshness of underlying source claims. Whether agents should be required to surface the oldest timestamp among `derived_from` source claims rather than the synthesis timestamp.
1. **Audit-log retention semantics.** Whether to specify a default retention window for audit log entries, or to require subject-controlled retention policy declared in `server_info.behaviors`.

Resolved in v0:

- **Per-field visibility within a claim** — resolved as no. v0 supports visibility at the claim level only. Candidates who want fine-grained disclosure split the data into multiple claims with different visibility settings.
- **`request_access` as a protocol tool** — resolved as no. Cold-query is the protocol's scope (§1.1). Engagement requests happen out-of-band and the candidate responds with a tokenized URL.
- **Server-side trust signaling** — resolved as factual self-description only in v0 (§10.3). No free-text "trust statements," no self-reported scores. Signed third-party attestations are deferred to v0.1 (§15).
- **`query_career` output shape** — resolved as claim-shaped only. The tool returns `Claim[]` and no free-text `answer` or self-reported `confidence` score. Synthesis is permitted but MUST flow through the `derived` attestation level (§7.3).
- **Endorser identity floor in v0** — resolved as email-only. DID-signed endorsements are outlined for v0.1 (§15.5).
- **Subject identity** — resolved as email-based for v0 (§4). DID-based identity is outlined for v0.1 (§15.1).
- **`availability` freshness** — resolved by adding a RECOMMENDED `valid_until` field to the `availability` claim type (§6.2); when absent, agents discount based on the claim's `updated_at`.
- **`employment.end_date: null` ambiguity** — resolved by adding a required `status` discriminator (`current`, `ended`, or `undisclosed`) on the `employment` claim's `value` (§6.2).
- **Token fan-out detection in v0** — resolved as not provided. v0 audit logs are keyed by `token_id` only; distinguishing distinct accessors within a forwarded chain is deferred to v0.1's OAuth-based client identity (§15.8). The trade-off is accepted in exchange for the operational simplicity of bearer-style sharing.

## 15. Request for comments toward v0.1

The mechanisms below are deliberately out of scope for v0. They are listed here as RFC candidates for v0.1 so that prototypes and arguments can shape them before they harden into specification. Each entry sketches the mechanism, the value it would add, and the design questions it raises. None of these are normative in v0.

Servers MAY implement these mechanisms ahead of v0.1 and declare them in `server_info.v0_1_extensions_supported`; conforming clients MUST ignore extension names they do not recognize.

### 15.1 Decentralized Identifiers as canonical subject identity

**Mechanism.** The subject of a career object would be identified by a Decentralized Identifier (DID), most likely `did:key` for portability with a `did:web` alias for discoverable metadata. The `did:web` document would name the `did:key` in `alsoKnownAs`, so the canonical identity is host-independent and a subject moving between hosts retains the same identifier.

**Value.** Real portability of credentials, signatures, and tokens across hosts. Without DIDs, identity is the email address, which is portable but provides no cryptographic binding to a key — endorsements bound to "alice@example.com" depend on the operator's word that alice@example.com is the same person across hosts.

**Open questions.** Key rotation under `did:key` (the identifier is bound to a single key, so rotation changes the identifier); subsidiary signing keys for graceful rotation; X.509-to-DID mapping for embedded document signatures (§15.6); how multiple `did:web` aliases against one `did:key` should be reasoned about for subjects with multiple professional personas.

### 15.2 Subject signatures and canonicalization

**Mechanism.** OPTIONAL signatures from the subject's DID key over the canonicalized career object (full export) and individual claims (cold-query). Canonicalization via [RFC 8785 (JSON Canonicalization Scheme)](https://www.rfc-editor.org/rfc/rfc8785). Required algorithm: EdDSA (Ed25519); others optional.

**Value.** Cryptographic integrity defense against host tampering — modification of `value`, `attestation`, `evidence`, `visibility`, or timestamps; substitution of forged claims; fabrication of new claims. The v0 protocol provides no such defense; a hostile host can silently rewrite anything.

**Open questions.** Signed enumeration of claim IDs (closing the host-omits-claims gap that per-claim signatures cannot defend against); key custody declaration (operator-held vs. BYO-key) and how it surfaces in `server_info`; signature algorithm portfolio (ES256K, ES256 as alternatives to EdDSA); edit-cost UX for BYO-key users who must re-sign on every change.

### 15.3 Source-verified attestation

**Mechanism.** A new attestation level `source_verified` indicating that a claim is backed by a live or recent connection to a system of record, typically via OAuth — GitHub commits, App Store Connect ships, AWS certifications. The verification record includes the source, the verification timestamp, and an opaque `verification_id` for re-validation via `verify_claim`.

**Value.** The most commercially valuable trust signal in many practical cases. A senior backend role wants to see "847 merged PRs in this Stripe org, verified two weeks ago" more than it wants a self-attested employment claim. v0 does not surface metric values in any structured form; a `metric` evidence type with verification semantics should be reintroduced alongside this attestation level so verified counts ("847 commits," "12 published apps," "320k MAU on owned project") have a place to live in the evidence array.

**Open questions.** Freshness semantics (max age, agent-side discounting); which sources to standardize first (GitHub, GitLab, App Store Connect, Google Scholar, others); how OAuth scope and consent surface to the candidate; how source-verification records are stored without retaining the OAuth tokens themselves; the shape of the reintroduced `metric` evidence type and how it binds to a `source_verified` attestation.

### 15.4 Issuer-attested via Verifiable Credentials

**Mechanism.** A new attestation level `issuer_attested` backed by a [W3C Verifiable Credential 2.0](https://www.w3.org/TR/vc-data-model-2.0/) signed by a third-party issuer (employer, school, certifier). The credential's subject identifier matches the career object's subject DID (§15.1); the issuer is identified by their own DID. Server validation per the VC Data Model.

**Value.** Strong cryptographic backing for credentials the candidate already holds — university degrees, employer attestations, professional certifications. Aligns with the EU digital identity wallet ecosystem and the existing W3C credential infrastructure.

**Open questions.** OpenID4VC issuance and presentation flow integration; revocation propagation (W3C Status List, OCSP, CRL); how `verify_claim` exposes revocation discovery to querying agents; specific credential schemas (employment, education, certification) and their alignment with existing W3C profiles.

### 15.5 Peer-attested via DID signatures

**Mechanism.** A new attestation method `endorser_method: "did"` within `peer_attested` (or as an attestation level of its own), where the endorser signs the canonicalized endorsement `value` with their own DID key. The signature verifies against the endorser's DID Document.

**Value.** Cryptographically stronger than the email-attested endorsement in v0. An endorser with their own DID can vouch for the subject without depending on the candidate's hosting server to honestly record the verification — the signature is verifiable independent of the host.

**Open questions.** Coexistence with email-attested endorsements (the v0 baseline); whether to upgrade existing email-attested endorsements when the endorser obtains a DID; canonicalization scope (the signature should cover the endorsement value, not the envelope, so the candidate can adjust visibility without invalidating the endorsement).

### 15.6 Embedded document and image signature validation

**Mechanism.** Validation of cryptographic signatures embedded in evidence files: PAdES (PDF Advanced Electronic Signatures, mandated by eIDAS for qualified European signatures), CAdES (CMS-based for non-PDF documents), and C2PA manifests on images. A successfully validated embedded signature elevates the parent claim from `self_attested` to `issuer_attested`, with the signature's binding determining the issuer.

**Value.** Most candidates already hold signed PDFs — university diplomas, employer letters with qualified signatures, notarized documents. Without participating issuers, these documents can be elevated to full issuer attestation through their existing signatures. C2PA on images provides forge-resistant photographic evidence.

**Open questions.** X.509-to-DID mapping (PAdES signatures bind to X.509 subject DNs, not DIDs — the bridge needs a trust list or registry of canonical mappings); trust root configuration for European qualified certificates (EU Trusted Lists); whether C2PA validation should be REQUIRED for image evidence in v0.1 or remain RECOMMENDED until camera-side adoption is broader.

### 15.7 Signed JWT tokens with audience binding

**Mechanism.** Permissioning tokens become signed JWTs, signed by the subject's DID key. Audience-bound tokens can be enforced by requiring the connecting client to counter-sign a server-issued challenge with the audience DID's key.

**Value.** Federated trust — a token issued by Alice's server could be honored by other Cairn-aware infrastructure without that infrastructure needing to query Alice's server's database. Audience binding makes forwarding ineffective for tokens intended to be tightly scoped.

**Open questions.** Coexistence with v0 opaque tokens (do servers support both? on a per-token basis?); challenge-response wire format (HTTP header pair, MCP `_meta` field, or a new MCP primitive); UX impact of audience binding on normal recruiter forwarding patterns within hiring teams.

### 15.8 OAuth-based client identity

**Mechanism.** Querying clients authenticate against a recognized identity provider (their employer's IdP, a generic provider like Google or Microsoft, or a recruiter-specific OAuth server) and present the resulting identity to Cairn endpoints alongside the existing bearer-token credential. The identity is a verifiable assertion of "this request is being made by *this person* at *this organization*," issued by a third party the candidate's server can independently trust, not a string the client typed.

Concretely, the querying agent obtains an ID token (OIDC) or short-lived access token bound to a known subject, attaches it to each Cairn request via a defined header (e.g. `Cairn-Client-Identity-Token`), and the Cairn server verifies it against the issuer's published JWKS before recording the resolved identity (email, `sub`, issuer) in the audit log.

**Value.** This is the v0.1 mechanism that closes the token-fan-out gap deferred in v0 (§9.1). Under v0, a bearer-style token forwarded across a hiring panel produces audit-log entries keyed only by `token_id` — the candidate sees that the link has been used N times but cannot tell whether by one recipient or N. With OAuth client identity, every distinct accessor surfaces in the audit log as a verified person from a verified domain, regardless of whether they reached the URL through forwarding or direct sharing.

It also unlocks audience-bound tokens (§15.7) without requiring DIDs: the candidate issues a token bound to `bob@acme.com`, the server enforces that only requests carrying a valid OIDC token resolving to `bob@acme.com` may use it.

**Open questions.** Which IdPs Cairn servers should trust by default (Google, Microsoft Entra, common recruiting-platform OAuth providers, candidate-configurable allow-lists); whether to require OIDC specifically or accept any OAuth 2.1 bearer profile with a verifiable subject claim; how to handle clients that have no OAuth identity to present (refuse the request, fall back to anonymous, or record the absence as an audit signal in its own right); session semantics — does identity verify once per MCP `initialize` handshake and persist, or per request; interaction with the candidate's hosting interface for managing which IdPs and which domains are accepted on a given token.

### 15.9 DKIM-verified signed-reply email attestation

**Mechanism.** Adds a `challenge_method: "signed_reply"` to email attestation (§7.2.1) in which the endorser replies to the challenge email and the reply carries a valid DKIM signature from the stated domain. The DKIM signature provides cryptographic proof of domain control rather than mere clickthrough, raising the trust level of the email-attested endorsement.

**Value.** Strongest email-attested form available short of bringing in a full DID. Domain-bound rather than user-bound, but for endorsers from corporate domains this is often what matters ("the endorser is genuinely at @stripe.com, not just someone who could read a forwarded email").

**Open questions.** DKIM key rotation — the verification record's `verified_at` may fail to revalidate later if the DKIM key has rotated; whether to archive the DKIM key state at verification time; reply mailbox plumbing (operators need to host the reply address); how this composes with replied-via-mailing-list-server cases that strip or re-sign DKIM.

### 15.10 Per-request nonces

**Mechanism.** A client-supplied opaque per-request value (e.g. a `Cairn-Request-Nonce` header or MCP-transport equivalent metadata field) that the server records in the audit log alongside the request. The nonce does not affect access control — servers do not reject requests that omit it. Its purpose is to let the candidate distinguish distinct accesses from cache replay or refresh in their audit log UI.

**Value.** Disambiguates "12 fresh accesses by the recruiter" from "1 request whose response was cached and re-displayed 12 times" in the candidate's audit log. Composes with OAuth-based client identity (§15.8) to give the candidate richer signal about what's happening on the other side of a tokenized URL: who accessed (from §15.8) and how often each access was actually a fresh fetch (from this nonce).

**Open questions.** Whether the nonce should be normatively required (transparency aid that all conforming clients SHOULD send) or remain a recommendation; transport binding (HTTP header vs. MCP `_meta` field on the JSON-RPC envelope); interaction with mid-stream cache layers that the candidate's server does not observe; whether the audit-log entry should distinguish "client sent a unique nonce" from "client did not send a nonce" from "client sent a previously-seen nonce" structurally rather than leaving it to UI interpretation.

### 15.11 `verify_claim` tool

**Mechanism.** A protocol-level MCP tool that re-runs verification on a single claim by ID. Behavior depends on attestation level: for source-verified claims (§15.3) the server would trigger a fresh check against the system of record; for issuer-attested claims (§15.4) it would re-validate the credential signature and check revocation status; for email-attested claims it would return the stored verification record. Output is a small structured envelope: `{ valid, verified_at, details }`.

**Value.** Gives querying agents a uniform way to refresh trust signals over time without re-fetching the entire claim set. Particularly important for the cryptographic attestation levels in §15.3 and §15.4, where revocations and certificate expirations propagate to agents through this tool rather than through any push mechanism. v0 omits it because v0's two real attestation mechanisms (self and email) don't have meaningful re-verification semantics — the email challenge cannot be re-run after the fact, and self-attestation has nothing to verify.

**Open questions.** Whether `verify_claim` should be REQUIRED or RECOMMENDED in v0.1 (probably REQUIRED once §15.3 or §15.4 land, since revocation propagation depends on it); rate-limiting and abuse considerations (re-verification triggers external system calls); behavior for derived claims (no-op, traverse to sources, or return aggregate status); structured `details` schema vs. free-form per attestation level.

## 16. References

- [Model Context Protocol](https://modelcontextprotocol.io)
- [JSON-LD 1.1](https://www.w3.org/TR/json-ld11/)
- [RFC 2119 — Key words for use in RFCs](https://www.rfc-editor.org/rfc/rfc2119)
- [Schema.org](https://schema.org)

References cited only by §15 (v0.1 RFC) — listed for forward reference, not used normatively in v0:

- [W3C Decentralized Identifiers (DIDs)](https://www.w3.org/TR/did-core/)
- [W3C Verifiable Credentials Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/)
- [OpenID for Verifiable Credentials](https://openid.net/sg/openid4vc/)
- [RFC 8785 — JSON Canonicalization Scheme (JCS)](https://www.rfc-editor.org/rfc/rfc8785)
- [C2PA Content Provenance Specification](https://c2pa.org/specifications/)
- [ETSI EN 319 142 (PAdES)](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/)

-----

## Changes

### Protocol and reference behavior

- 2027-01-02 — An installation serves one subject over MCP. The reference recruiter's page reads the same local store outside the protocol.
- 2027-01-02 — Cairn exchanges claims. Career objects have a separate document format and are not served by a v0 tool or resource.
- 2027-01-02 — The reference career export requires a verified subject. It writes public claims by default and includes permissioned claims when requested. It omits private and confidential claims and records the latest included update or the export time for an empty document.
- 2027-01-02 — The backup format remains a JSON list of claims. The claim export and import commands use this list across visibility levels.
- 2027-01-02 — The JSON-LD context IRI is informative. The reference export includes it and claim validation does not fetch it.
- 2027-01-02 — Subject verification gates tool calls and identity reads. The schema, server information, and discovery can be available during setup according to the endpoint's token policy.
- 2027-01-02 — `click_through_link` is the standard mail challenge. GET and HEAD do not change state. An explicit POST completes verification. A replacement link invalidates its predecessor. Subject links expire after 24 hours and endorsement links after 30 days. The typed `code_return` method was removed.
- 2027-01-02 — An operator can assert the subject on a self-hosted instance. The reference `cairn subject verify` command labels that assertion `x:manual_cli`.
- 2027-01-02 — The subject email remains part of every claim, including claims read on an open endpoint without a token. A dedicated address or a token-required endpoint can limit the disclosure.
- 2027-01-02 — The configured operator URL identifies the current operator and attestations it produces. Earlier endorsements retain their verifier URL.
- 2027-01-02 — All twelve standard claim types have full value examples. Eleven have field tables. Preference remains free-form.
- 2027-01-02 — Stored claim envelope timestamps use UTC in the reference server. Date strings in typed values can include free text, year-only and year-month representations.
- 2027-01-02 — Current employment accepts an absent or null end date. Ended employment needs a nonempty end date and undisclosed employment can use any supported end-date representation. Compensation requires currency and skill claims can reference stored supporting IDs.
- 2027-01-02 — Endorsements are email-attested. The reference server copies the published name from the confirmed value and discloses the local part of the address only after affirmative opt-in.
- 2027-01-02 — Endorsement hashes use SHA-256 of the UTF-8 RFC 8785 serialization of the confirmed value. The first email and reminder include the hash. Imports check its format without recomputing it. Existing email-attested values are immutable, and the unsigned digest does not identify a signer.
- 2027-01-02 — Evidence links use HTTP(S). Document, image and screenshot content hashes use a complete SHA-256 digest. Image capture metadata is limited to the declared fields and the attestation and evidence examples can be parsed directly.
- 2027-01-02 — When the reference server generates a model answer, it returns a derived narrative before the cited stored claims. It records the model in `llm_answer:<model id>` and the source IDs in `derived_from`. It never stores derived claims. A permissioned source makes the derived answer permissioned even when the source was read without being cited.
- 2027-01-02 — The protocol treats claim text, evidence labels, endorsement text and questions as untrusted data. A server must identify it as data to a model, instruct the model to ignore embedded instructions and apply the caller's visibility before exposing claims.
- 2027-01-02 — In addition to the three protocol visibility values, the reference server accepts local confidential claims with approved disclosure wording. Private and confidential claims are unavailable over MCP. The recruiter page's distinct scoring and writing rules are informative.
- 2027-01-02 — The token scope is implicit and the reference token record has a stable identifier separate from the bearer credential. Cairn defines token transport over HTTP.
- 2027-01-02 — A token mismatch fails before the JSON-RPC body is read. Cairn share links carry candidate-issued credentials and the Authorization header is preferred after extracting the token. MCP's OAuth rules still apply to OAuth credentials.
- 2027-01-02 — The token secrecy rules forbid including credentials in error responses and stack traces. Revoked tokens cannot authorize requests.
- 2027-01-02 — Token-bearing identity reads are audited as `resource:identity` by the reference server. Audit entries use a server-generated request ID and distinguish returned stored claims from consulted claims. Truncation is allowed with an omitted count. The reference server uses `+<number> more` and omits audit entries for requests without a token.
- 2027-01-02 — Cairn permits token-required mode, including at discovery. Open endpoints continue to advertise the same capabilities and resource and tool lists for every caller admitted to discovery.
- 2027-01-02 — The MCP revision and HTTP negotiation are defined. The reference server replies with revision `2025-06-18`, sends JSON replies and accepts notifications without an ID with an empty HTTP 202 response.
- 2027-01-02 — The three tool input schemas and the reference envelope are documented. The same result object is available as structured data and JSON-encoded text.
- 2027-01-02 — The reference `query_career` documents its input bounds and ignores client context for selection and access. Its result counts the derived claim against `max_claims` and keeps the source IDs even when the inline list is shortened.
- 2027-01-02 — Model fallback uses keyword and type-name matching, with no derived claim. The optional `selection` reports the strategy and fallback reason. An empty result can include visible claim counts by type, excluding all hidden claims.
- 2027-01-02 — `list_claims` filters inclusively on `updated_at` and sorts by `created_at` and ID. The opaque continuation is omitted on the last page. The reference limits are documented and an oversized page request returns `malformed_input`.
- 2027-01-02 — The three resources each have a URI, MIME type and payload definition. Identity uses the ordinary visibility gate, differentiates missing from hidden claims and counts against the claim-data rate limit.
- 2027-01-02 — The server information field table matches the wire payload. Contact email and privacy policy URL are optional. Operator terms URL and jurisdiction were removed, and local visibility values are not protocol extensions.
- 2027-01-02 — Four standard JSON-RPC errors are documented alongside the Cairn error range. Implementation-specific errors carry `data.namespace`; clients can use `data.symbol` and the code. Internal faults carry `data.request_id`.
- 2027-01-02 — Transport statuses distinguish token, body-size, address, route, method and revision refusals from JSON-RPC errors returned after dispatch. The distinction between hidden and missing claims can reveal that a claim exists, and servers may use the missing response for both.
- 2027-01-02 — Access logging for permissioned claims is required. The reference server exposes its audit log out of band.

### Mandatory wording replaced

- 2027-01-02 — §2 no longer requires accepting or serving career objects or requires every protocol client to consume them. Claims are the protocol unit and career documents are a separate export.
- 2027-01-02 — §4.1 no longer requires verified subjects as a condition for serving a career object or for serving anything at all. The gate applies to claims so setup can use discovery and factual metadata.
- 2027-01-02 — §4.1 no longer requires one of two named techniques for verification. The server has one standard mail challenge and a namespaced operator assertion.
- 2027-01-02 — §4.3's requirement for one URL across all references is qualified by the verifier recorded on a historical claim. The currently configured URL remains independent of the incoming request.
- 2027-01-02 — §5 no longer requires the Cairn v0 JSON-LD context specifically for conformance or makes the subject's verification a condition of serving it. The context is informative and there is no career-object resource.
- 2027-01-02 — §6.1 describes the required claim ID and subject independently of a career object, because the endpoint can serve the claims directly. The visibility field distinguishes protocol levels from local storage levels.
- 2027-01-02 — §6.2 moves the mandatory employment status and compensation type enums into their required rows. It drops the requirement that current employment carry an explicit null end date, since the validator also accepts omission. The ended condition still requires an actual date string.
- 2027-01-02 — §6.3 replaces mandatory client acceptance of a career object with custom claims with acceptance of a namespaced claim with a valid envelope.
- 2027-01-02 — §7.2 preserves the required domain and verification record, but assigns the requirement to newly issued attestations and specifies explicit confirmation and canonical digest computation.
- 2027-01-02 — §7.3 replaces the career-object persistence restriction with a prohibition on all storage of derived claims.
- 2027-01-02 — §8.3 explains why undeclared redactions mislead instead of retaining a general integrity requirement that a client cannot test. The required content digest now specifies SHA-256 rather than permitting unspecified stronger algorithms.
- 2027-01-02 — §8.4 replaces the opt-in exception for sensitive capture fields with the actual fixed field set, which excludes raw GPS coordinates.
- 2027-01-02 — §9 replaces the prohibition tied to a particular URL with a valid-token requirement independent of transport form. Private claims remain withheld.
- 2027-01-02 — §9.1 removes the required `scope` string because the token scope is implicit.
- 2027-01-02 — §9.1.1 keeps mandatory mismatch refusal and specifies the reference HTTP 400 body. It limits the mandatory credential-echo prohibition to the access-control layer and its later handlers, and removes the requirement for transports other than HTTP.
- 2027-01-02 — §9.3 replaces refusal of every revoked-token request with immediate loss of its authorization. Open discovery can still serve public bootstrap information.
- 2027-01-02 — §9.4 permits reported truncation of consulted source IDs rather than requiring an unbounded complete list. Returned IDs are IDs of the stored claims.
- 2027-01-02 — §10 qualifies authentication-independent discovery requirements by availability to the caller. An instance may require a token for every MCP request.
- 2027-01-02 — §10.1.1 expresses the former client-context and synthesis visibility constraints through §§7.3, 9 and 12. These constraints apply to every source the model reads.
- 2027-01-02 — §10.4 qualifies the unverified-subject refusal by whether the request reads claim data, so clients can still discover and examine an open server during onboarding.
- 2027-01-02 — §10.4 replaces the requirement that every JSON-RPC error use HTTP 200. An HTTP transport refusal may still have a JSON-RPC body, while unsupported HTTP methods can receive an empty 405.

*This is v0. Argue with it.*
