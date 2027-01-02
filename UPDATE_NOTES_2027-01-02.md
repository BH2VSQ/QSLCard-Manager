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
