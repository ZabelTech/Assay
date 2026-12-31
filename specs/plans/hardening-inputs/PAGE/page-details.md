# Details for polling, views and focus

The behaviour of the page script, what is not known about jsdom, and the cases of the tests. The brief says what to build. This file says how exactly.
Task ids (PAGETEST) are for you: no such id goes into code, a test, a document or a commit message.

## The helper

`server/test/helpers/page.ts`: `openPage` adds the text of `web/style.css` as a `style` element and records every `focus()` call in `focusCalls`: the element, and whether it or an ancestor had `hidden` at that moment. It also returns `pendingTimers()`.

## The page script `web/app.js`

- `api()` puts the HTTP status on the error it throws.
- One function, `answered(path)`, gives a request `REQUEST_MS` (15 seconds) and aborts it then. The poll and the entry request of `openPublic()` both go through it.
- Polling, with named constants: every `POLL_FAST_MS` (2.5 seconds) during the first `POLL_FAST_FOR_MS` (2 minutes), then every `POLL_SLOW_MS` (10 seconds). An answer with status 400 to 499, except 408 and 429, ends polling at once with the server's message. Every other failure is a miss, a poll without an answer too. `MAX_MISSES` (3) misses in a row end polling. After `POLL_LIMIT_MS` (10 minutes) the page stops and shows the `failed` view with the sentence 'This is taking much longer than it should. Reload this page later to see whether it has finished.'
- Each call of `openMatch()` is one visit. An older visit ends its loop and drops what arrives late: the answer to a poll, the answer to an entry request, and the error of a question that was asked before the visitor opened another view.
- `openPublic()` shows a new view `loading` at once. An entry request that fails or gets no answer shows `failed`.
- `show(view, text)`: on every change of view after the first one, un-hide the view, then focus its `h1`, then write `text` to the status element. Texts: `waiting` 'This takes about a minute.', `result` 'The assessment is ready: <score> out of 100.', `failed` the message shown in the view, `start` and `loading` empty.

## jsdom

- Nobody ran jsdom during planning. These 3 points are from memory; prove each before you rely on it. (a) `focus()` does nothing on an element that cannot take focus, so a heading needs `tabindex`; planted fault 14 proves it. (b) jsdom has no layout: it lets a script focus a heading inside a hidden view, a browser does not. Assert on the recorded `hidden` state, not on `document.activeElement` alone. Planted fault 10 is the proof of the record: under it `activeElement` and the markup end up right. (c) Do not use `getComputedStyle` to decide whether an element is hidden: jsdom may ignore specificity and `!important`, and `web/style.css` holds `form label { display: block; }` after the rules for `[hidden]` and `.visually-hidden`. An element is hidden when it or an ancestor has `hidden` or `aria-hidden="true"`, or matches a rule of the parsed sheet that sets `display: none` or `visibility: hidden`. Walk `document.styleSheets`, rules inside `@media` included, and test with `element.matches(rule.selectorText)`; a selector that jsdom cannot parse counts as no match. First assert that the sheet was parsed: it holds a rule that matches the status element. If jsdom cannot parse the sheet, stop and report. Proof: on the code as found the label matches `.hidden`, and planted faults 15 and 16 must go red.

## The code as found

The new tests fail on the code as found. The probe showed on 2026-12-30: a 404 on a poll costs 3 requests; a run that stays `running` gets 241 requests in 10 minutes and never stops; a poll or an entry request without an answer leaves its view for ever; leaving and returning within one interval doubles the loop (49 requests in 60 seconds); a late answer opens `result` over the start view; a late error of a question lands in another assessment; no change of view calls `focus()` or writes a status text; a `#job-` link shows `start` first; the label of `#question-text` has class `hidden`; 5 `.request` lines lack `aria-hidden`.

## The cases

With the fix:
- Polling (`polling.test.ts`): 1 request for each of 400, 403, 404, 410 and 499, with the server's message in the `failed` view. 408, 429, 500, 503 and a failed connection are misses: miss, miss, answer, miss, miss, answer keeps the run; 3 in a row end it. A run that stays `running` gets 25 requests in the first 60 seconds, at most 97 in 10 minutes and none in the next 50 minutes; then `pendingTimers()` is 0 and the stop sentence is shown. 3 polls without an answer end polling within 60 seconds. After leaving and returning within one interval: 25 requests in the next 60 seconds, no two less than 2.5 seconds apart. After leaving for good: no request.
- Late answers (`polling.test.ts`): hold a poll back, go to the start view, release the answer `done`: `start` stays and no `focus()` call follows. Hold a question back, open another assessment, let the question fail: no error text and no question text appear there.
- Views (`views.test.ts`): a `#job-` link shows `loading`, never `start`, until the entry arrives. A 404 for the entry shows `failed` with the server's message. An entry request without an answer shows `failed` after 15 seconds and leaves no timer. On each change of view after the first, `document.activeElement` is the `h1` of the new view, the record shows it un-hidden at the `focus()` call, and the status element holds the text named above for that view. On the first view `focusCalls` is empty.
- Markup (`views.test.ts`), each rule over the whole class: `web/index.html` holds exactly one `role="status"` element, a child of `main`, and it is not hidden by rule (c). No view element carries `aria-live`. Every view has exactly one `h1`, with `tabindex="-1"`. Every `.request` element has `aria-hidden="true"`. In the start view and in a finished assessment, every `input` and `textarea` of the shown view has a label that is not hidden by rule (c); the two states together cover every `input` and `textarea` of the page.
- Hostile text (`page.test.ts`): the message of a failed run now also reaches the status element. Planted fault 20 must turn the existing test red; extend the test only if it does not.

## Steps for the owner

Copy them into your report under the heading 'Open, not passed'. With a screen reader: each change of view is read once (heading and status text); the question field is named 'Your question'; the 5 decorative lines are skipped; an error under each form is read. With a browser and the keyboard only: from the form to the result, to a question, to a highscore entry and back; the focus ring around a heading; a `#job-` link on a slow connection (does the start view show before the script runs); the message after the server refuses a large upload with 503; a poll that hangs.
