// The capturing mailer tests pass to the server. It still lives in server/src until the server stops
// using it as its default; the harness imports it from here so that move needs no edit there.
export { CaptureMailer } from "../../src/adapters/mailer.js";
