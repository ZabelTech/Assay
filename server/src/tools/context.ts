// What one tool call or one identity read may use. Built per request by the transport, so that
// the subject and the caller are those of this request and never of the process start.
import type { AuthState } from "../domain/visibility.js";
import type { AuditRepo } from "../storage/audit.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { AnswerWriter } from "./career_answer.js";

export interface RequestAuth extends AuthState {
	token_id: string | null;
	audience_hint?: string;
	purpose?: string;
}

export interface ToolContext {
	subject: string;
	operatorUrl: string;
	claims: ClaimsRepo;
	audit: Pick<AuditRepo, "record">;
	auth: RequestAuth;
	requestId: string;
	ip: string;
	now: () => number;
	answers?: AnswerWriter;
}
