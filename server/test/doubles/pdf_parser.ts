// Test double: reads the bytes as UTF-8, so a test can post plain text as a "PDF".
import { createHash } from "node:crypto";
import type { PdfParser } from "../../src/adapters/pdf_parser.js";

export class MockPdfParser implements PdfParser {
	private fixtures = new Map<string, string>();

	register(contentHashHex: string, text: string): void {
		this.fixtures.set(contentHashHex, text);
	}

	async extractText(buffer: Buffer): Promise<string> {
		const fix = this.fixtures.get(createHash("sha256").update(buffer).digest("hex"));
		return fix ?? buffer.toString("utf8");
	}
}
