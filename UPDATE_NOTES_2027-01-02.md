# QSL Web Update Notes (2027-01-02)

## QSL label metadata

- The comment and satellite metadata use the archived 6pt font size.
- The `备注:` and `Satellite:` prefixes are removed.
- Satellite metadata is displayed as `via xxx` on the same line as the comment.
- Text is not dynamically shrunk or wrapped; content is clipped at the label boundary.

## Allocation year

- QSL allocation accepts an explicit four-digit year from 2000 through 2099.
- When all selected logs share one QSO year, the allocation dialog preselects that year.
- Mixed-year selections default to the current year and remain manually selectable.
- The existing QSL ID format is preserved: `YY + six-digit serial + TC/RC + 16 hexadecimal characters`.
- Each year and direction maintains an independent serial counter. Existing IDs and the serial watermark are both considered so reclaimed numbers are not reused.

## Recent activity

- Recent activity is grouped by physical QSL ID, so a card containing multiple logs appears once.
- Each item shows the sorted distinct callsigns, linked-log count, QSL ID, latest QSO date, and card status.

## Card and log details

- Card details include TX and RX band/frequency plus satellite name for each linked log.
- Log details show shortened TC and RC identifiers, retaining the year, serial, and direction while hiding the 16-character unique suffix.

## Search fields

- The existing `*` wildcard search remains functional.
- Search placeholders no longer include wildcard usage instructions.

## Validation

Run the focused checks with:

```bash
npm run test:search
npm run test:qsl-year
```

The tests use Node.js built-in test runner and require no additional packages.

## QSL creation-time repair and UTC timestamp standardization

- Added `POST /api/qsl/repair-created-at` for batch correction of QSL card creation timestamps.
- The endpoint rejects missing IDs and mixed TC/RC selections, then sorts by the existing `created_at` (ascending) with `qsl_id` as the deterministic tie-breaker.
- It assigns a one-second UTC sequence ending at the current UTC second and updates `updated_at` in the same database transaction. QSL IDs, links, card status, and `processed_at` are not changed.
- Card Management now offers a multi-select “修正创建时间” action and prevents selecting TC and RC cards together.
- QSL backfill now records `created_at` at actual creation time, independently from the selected inventory `processed_at` date.
- Server QSL timestamps and synced timestamps are normalized/interpreted as UTC. Web date-time formatting and inventory date pickers display/submit UTC 24-hour values.
- Mobile offline QSL creation now always uses the actual UTC creation time instead of the historical year-end placeholder. Notebook and scan-history timestamps display UTC.
- Existing historical timestamp values are not globally shifted because older timezone-less records do not contain enough information to determine their original timezone; use the new batch correction for affected QSL cards.
