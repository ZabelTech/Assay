# Cases for the public entry, the claim rule, the gate and the audit rows

Every case below belongs to the brief. Where the text and the code of an earlier task differ in a function name, that code wins; the behaviour stays.

## `publication.test.ts`

(1) Right after an assessment finished, the list shows it and its public id opens. A running and a failed one are in neither view.

(2) A second submission with the same title and company takes the line in the list, and the first one still opens by its public id. After `remove()` of the second the first is in the list again.

(3) A question asked afterwards and its answer are in the public entry too, at once.

(4) `remove()` by match id, and in a second run by public id: the entry is gone from the list, and the public id and the private link answer 404.

(5) A marker in the job text and one in a question are in `show()`, also for an entry that the claim rule hides. `show()` of a failed match gives its error.

(6) Table over claim changes: hidden after delete, `deleteByAttestationLevel` and a stricter level; public after a value edit, a new claim, the same insert, a more open level; back when the claim is back. `list()` gives published, hidden, published; running and failed have no state. `publishedWith(claim_id)` counts 1 while the entry is public and 0 while it is hidden.

(7) After a used claim is deleted, a new submission with the same title is public, and the old one stays hidden.

(8) Add a public claim after the assessment, ask, make it private: the entry is hidden, because the question used the claim. The same with a delete. With a claim that was confidential during the assessment, public during the question and is confidential again: hidden, because the more open level counts.

(9) Unverified subject, identity claim 'Alice Example': the profile is exactly `{ ready: false }`, both POSTs and the three reads answer 503, no prompt seen, `GET /` and `/app.js` 200.

(10) Two audit rows with the consulted ids only.

(11) Extra fields in `result_json` at three levels appear in neither view; the public result equals the stored one without `claim_ids`.

(12) `GET /` holds the retention days and no `{{`. The element with the id `notice` stands inside the form `#job`, and its text holds the words "public" and "at once" and the days. The submit button and the textarea of the question name their notices in `aria-describedby`. `/app.js` holds no `/pdf`.

(13) Of three finished matches, one is hidden by the claim rule: `published()` returns two rows, and each has exactly the four keys id, title, company and score. Two assessments of the same profile store the same text in `used_claims_json`, also when the claims were stored in another order.

(14) The step on a database with a finished and a running match from before it, and one claim of each level: the finished one holds the three claims that are not private, in the order of their ids, and stays public. It is hidden when one of them gets a stricter level. The running one holds no list.

(15) A finished match without a list (set to NULL by hand) is never public, and its private link is refused.

(16) The private link follows the same claim rule. A claim that the assessment was given is deleted, and in a second run made less visible: `GET /api/match/:id` answers 404 with the sentence of the brief and without title, result or messages; the question route answers 404 with it, the stub saw no prompt and the count of questions of that address did not rise. After the claim is back both answer 200 again. A value edit, a new claim and a more open level change nothing. The same for a claim that only a question used. A running and a failed match, which hold no list, still give their status.
