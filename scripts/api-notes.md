## Conventions

- Sign in with `POST /auth/login`. The session is an HttpOnly cookie. Send the `csrf` value from the answer as `X-CSRF-Token` with every request that is not a `GET`.
- Money is a whole number of paisa. Quantities are whole numbers in the smallest step of the unit.
- Lists take `page` and `pageSize` (50 by default, at most 200) and always answer `items`, `total`, `page` and `pageSize`.
- The server works out identity, prices, tax, stock and limits itself. A total sent by the browser is never trusted.

## Doing something exactly once

Requests marked "Key" need an `Idempotency-Key` header: a fresh random value for each thing the person does, sent again unchanged when a request is repeated.

- Same key, same request: the first result comes back. Nothing happens twice, even after a restart.
- Same key, different request: `409 IDEMPOTENCY_REUSE`.
- No answer arrived: ask `GET /operations/{key}` whether it was recorded.
- Before sending it again under a **new** key, call `POST /operations/{key}/close`. The answer is either `COMMITTED` with the receipt, or `CLOSED`: the old request can then never be recorded, even if it still arrives.

## Changing something another person may have changed

Edits carry `expectedVersion`, the `version` you last saw. If the record has moved on, the answer is `409` and nothing is saved.

## Selling

1. `POST /quotes` prices the cart and lists missing stock and needed approvals.
2. `POST /approvals` gives an admin's approval for that exact cart. It works once and expires after a few minutes.
3. `POST /sales` with the `quoteId` posts the sale. If a price, offer, tax or stock has changed since the quote, it is refused and the till shows the new total.

## News for open pages

- **Store in files:** `GET /events` is a connection that stays open and names the kinds of records that changed.
- **Store in a database:** ask `GET /changes?since=<sequence>` every few seconds. The answer has the new `seq` and the `topics`; `null` means that everything may have changed. Answers to your own changes carry the same in the header `x-pos-changes`.

`store` in `GET /auth/me` says which one applies.

## Errors

Every error is `{ code, message, requestId, fields?, details? }`. Programs should test `code`. `message` is written for the person at the till. Internal details are only in the server log, under the same `requestId`.
