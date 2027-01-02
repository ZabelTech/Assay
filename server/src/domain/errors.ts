// Cairn-specific JSON-RPC error codes. See spec §10.4.

export const ERROR_CODES = {
	token_invalid: -32001,
	token_expired: -32002,
	token_revoked: -32003,
	token_mismatch: -32004,
	claim_not_visible: -32005,
	claim_not_found: -32006,
	subject_unverified: -32007,
	malformed_input: -32008,
	rate_limited: -32009,
	unauthorized_admin: -32010,
	precondition_failed_verification: -32011,
	immutable_field: -32012,
	mail_unavailable: -32013,
	// JSON-RPC 2.0: the message itself is wrong, before any tool or resource is looked at.
	parse_error: -32700,
	invalid_request: -32600,
	method_not_found: -32601,
	// JSON-RPC 2.0: a fault of the server itself, never a mistake of the caller.
	internal_error: -32603,
} as const;

// Codes that the spec does not define carry a namespace (§10.4).
const isOwnCode = (code: number) => code <= -32010 && code >= -32099;

export type ErrorSymbol = keyof typeof ERROR_CODES;

// The one place that picks an HTTP status. Errors inside a JSON-RPC answer keep HTTP 200.
export const HTTP_STATUS: Record<ErrorSymbol, number> = {
	token_invalid: 401,
	token_expired: 401,
	token_revoked: 401,
	token_mismatch: 400,
	claim_not_visible: 404,
	claim_not_found: 404,
	subject_unverified: 403,
	malformed_input: 400,
	rate_limited: 429,
	unauthorized_admin: 401,
	precondition_failed_verification: 412,
	immutable_field: 409,
	mail_unavailable: 503,
	parse_error: 400,
	invalid_request: 400,
	method_not_found: 404,
	internal_error: 500,
};

export class CairnError extends Error {
	readonly code: number;
	readonly symbol: ErrorSymbol;
	readonly data?: Record<string, unknown>;

	constructor(symbol: ErrorSymbol, message?: string, data?: Record<string, unknown>) {
		super(message ?? symbol);
		this.symbol = symbol;
		this.code = ERROR_CODES[symbol];
		this.data = data;
	}

	toRpcError(): { code: number; message: string; data?: Record<string, unknown> } {
		return {
			code: this.code,
			message: this.message,
			data: {
				symbol: this.symbol,
				...(isOwnCode(this.code) && { namespace: "assay" }),
				...(this.data ?? {}),
			},
		};
	}
}
