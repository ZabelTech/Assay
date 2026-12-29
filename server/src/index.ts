// Entrypoint: load config, wire dependencies, start Hono on @hono/node-server.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { LocalEvidenceStore } from "./adapters/evidence_store.js";
import { CaptureMailer, SmtpMailer } from "./adapters/mailer.js";
import { isAdminAuthBypassed } from "./admin/auth.js";
import { MockOAuthProvider } from "./adapters/oauth.js";
import { selectLlm } from "./adapters/llm.js";
import { UnpdfParser } from "./adapters/pdf_parser.js";
import { createPublicFetch } from "./adapters/public_fetch.js";
import {
	GithubNormalizer,
	LinkedinNormalizer,
	PasteNormalizer,
	PdfNormalizer,
	type SourceNormalizerRegistry,
	UrlSnapshotNormalizer,
} from "./adapters/source_normalizer.js";
import { selectStructurer } from "./adapters/structurer.js";
import { selectSynthesizer } from "./adapters/synthesizer.js";
import { selectVerifier } from "./adapters/verifier.js";
import { MockWebSearch } from "./adapters/web_search.js";
import { loadConfig } from "./config.js";
import { CorpusStore } from "./corpus/store.js";
import { buildApp } from "./mcp/transport.js";
import { ImportPipeline } from "./pipeline/import_pipeline.js";
import { AdminAuditRepo } from "./storage/admin_audit.repo.js";
import { AdminTokensRepo } from "./storage/admin_tokens.repo.js";
import { AuditRepo } from "./storage/audit.repo.js";
import { ClaimDraftsRepo } from "./storage/claim_drafts.repo.js";
import { ClaimsRepo } from "./storage/claims.repo.js";
import { ConflictsRepo } from "./storage/conflicts.repo.js";
import { CorpusMetadataRepo } from "./storage/corpus_metadata.repo.js";
import { openDatabase } from "./storage/db.js";
import { HandlesRepo } from "./storage/handles.repo.js";
import { IpGuardRepo } from "./storage/ip_guard.repo.js";
import { MatchesRepo } from "./storage/matches.repo.js";
import { PendingWikiProposalsRepo } from "./storage/pending_wiki_proposals.repo.js";
import { SubjectRepo } from "./storage/subject.repo.js";
import { TokensRepo } from "./storage/tokens.repo.js";
import { WikiPageUsesRepo } from "./storage/wiki_page_uses.repo.js";
import { EmptyWikiReader, FsWikiReader, type WikiReader } from "./wiki/reader.js";
import { WikiRepo } from "./wiki/repo.js";

const cfg = loadConfig();

if (!cfg.subject) {
	console.error("SUBJECT env var is required. Set it to the candidate's email address.");
	process.exit(1);
}

const db = openDatabase(cfg.dbPath);

const mailer =
	cfg.mailer === "smtp"
		? new SmtpMailer({
				host: cfg.smtp.host ?? "localhost",
				port: cfg.smtp.port ?? 25,
				secure: cfg.smtp.secure,
				user: cfg.smtp.user,
				pass: cfg.smtp.pass,
				from: cfg.smtp.from ?? `no-reply@${new URL(cfg.operatorUrl).host}`,
			})
		: new CaptureMailer();

// Resolve the bundled wiki linter CLI path. In the Dockerfile prod layout the
// CLI sits at server/dist/wiki/page_lint_cli.js next to this entrypoint. The
// pre-commit hook script invokes `node <path> <repoDir>`.
const HERE = dirname(fileURLToPath(import.meta.url));
const linterCliJs = resolve(HERE, "wiki/page_lint_cli.js");
const wikiRepo = new WikiRepo({
	repoDir: cfg.wikiRepoDir,
	seedDir: cfg.wikiSeedDir,
	linterCommand: `node ${linterCliJs}`,
	authorEmail: cfg.subject,
});
await wikiRepo.initIfMissing();

// #15 / #16 wiki reader — loads pages from the local wiki repo (seeded from
// the bundled wiki/ on first boot via WikiRepo.initIfMissing).
let wikiReader: WikiReader;
try {
	wikiReader = await FsWikiReader.load(cfg.wikiRepoDir);
} catch {
	wikiReader = new EmptyWikiReader();
}

const claims = new ClaimsRepo(db);
const drafts = new ClaimDraftsRepo(db);
const conflictsRepo = new ConflictsRepo(db);
const wikiProposals = new PendingWikiProposalsRepo(db);
const wikiPageUses = new WikiPageUsesRepo(db);
const corpusMetadata = new CorpusMetadataRepo(db);
const corpusStore = new CorpusStore(cfg.corpusDir);
const evidenceStore = new LocalEvidenceStore(cfg.evidenceDir);
const pdfParser = new UnpdfParser();
const structurer = selectStructurer(process.env);
const synthesizer = selectSynthesizer(process.env);
const web = new MockWebSearch();
const verifier = selectVerifier(process.env);

const normalizers: SourceNormalizerRegistry = {
	paste: new PasteNormalizer(),
	pdf: new PdfNormalizer(pdfParser),
	linkedin: new LinkedinNormalizer(),
	github: new GithubNormalizer(),
	"url-snapshot": new UrlSnapshotNormalizer(),
};

const pipeline = new ImportPipeline({
	db,
	corpusStore,
	corpusMetadata,
	evidenceStore,
	claims,
	drafts,
	conflicts: conflictsRepo,
	wikiProposals,
	wikiPageUses,
	wikiReader,
	web,
	normalizers,
	structurer,
	verifier,
});

const matches = new MatchesRepo(db);
matches.failInterrupted();
const llm = selectLlm(process.env);
if (!llm) console.warn("Assessments are off: set ANTHROPIC_API_KEY and LLM_MODEL to turn them on.");

const app = buildApp({
	subject: cfg.subject,
	operatorUrl: cfg.operatorUrl,
	operatorType: cfg.operatorType,
	db,
	claims,
	tokens: new TokensRepo(db),
	audit: new AuditRepo(db),
	subjects: new SubjectRepo(db),
	adminTokens: new AdminTokensRepo(db),
	adminAudit: new AdminAuditRepo(db),
	handles: new HandlesRepo(db),
	drafts,
	evidenceStore,
	wikiProposals,
	wikiRepo,
	conflicts: conflictsRepo,
	pipeline,
	structurer,
	pdfParser,
	oauthProviders: new Map([
		["linkedin", new MockOAuthProvider("linkedin")],
		["github", new MockOAuthProvider("github")],
	]),
	mailer,
	synthesizer,
	wikiReader,
	rateLimit: cfg.rateLimit,
	corsOrigins: cfg.corsOrigins,
	matches,
	ipGuard: new IpGuardRepo(db, cfg.ipLimits),
	clientIpHeader: cfg.clientIpHeader,
	mcpPublic: cfg.mcpPublic,
	llm,
	publicFetch: createPublicFetch(),
});

if (isAdminAuthBypassed()) {
	console.warn(
		"WARNING: DEV_BYPASS_ADMIN_AUTH is set — /admin/api/* is unauthenticated. Local development only.",
	);
}

serve({ fetch: app.fetch, port: cfg.port }, (info) => {
	console.log(`Cairn server listening on http://localhost:${info.port}`);
});
