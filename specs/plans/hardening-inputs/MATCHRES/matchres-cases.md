# Cases for admission, daily totals, model adapter and deadline

Every case below belongs to the brief. Where the text and the code of an earlier task differ in a function name, that code wins; the behaviour stays.

## Admission

(1) three PDFs held by a waiting parser, the fourth answers 503; after release all three answer 202 and, with 4 per address, one more is accepted.

(2) The same with a waiting model.

(3) Three submissions the parser rejects answer 422, a fourth 202; passes today.

(4) With three slots held a request whose body never ends answers 503; today it never answers.

## Totals

(5) with a total of 1 the url 'nope' answers 400, a valid one from a second address 202, one from a third 503 and uncharged.

(6) With the clock parameter the total stops every address, frees after 24 hours, and a second `IpGuardRepo` on the same database sees it.

(7) `EXPLAIN QUERY PLAN` of the count names the new index.

(8) Junk values stop `loadConfig`.

## Adapter, against the local stand-in

(9) a `max_tokens` answer gives 1 request;

(10) a stand-in that never answers and an abort after 50 ms give 1;

(11) a 500 answer with the header `retry-after-ms: 1` gives 3, passes today;

(12) an answer that does not fit the schema, then one that does, give two log lines, each with `ref`, `step`, `model`, all four token counts and no prompt text;

(13) every request carries `cache_control` and `max_tokens` 16000, passes today.

## Deadline, `mountMatch` with 30 ms

(14) the stub hangs in extract, judge, explain in turn: failed with 'took too long', the signal of that call aborted, no later step ran.

(15) Hanging in `chat`: 502 with 'took too long', signal aborted, `messages` unchanged.

## Probes

Run the three probes on the built server, each with nothing else running, and report the numbers.

- `upload_burst.probe.mjs`: 3 answers 202, 17 answers 503.
- `stalled_uploads.probe.mjs`: at least 27 of 30 are answered 503 within 4 s.
- `mixed_uploads.probe.mjs`, three runs of 60 seconds: ordinary and inflating 5 MB files arrive alternately from many addresses. The peak of the resident memory of the server and its child processes together stays under 450 MB in every run; the probe exits with 1 when it does not. Where the machine allows it, run it once more with 512 MB of memory and no swap for the server. What planning measured is in the brief.
