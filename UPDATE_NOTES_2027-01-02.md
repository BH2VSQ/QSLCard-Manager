# QSL Web Update Notes (2027-01-02)

## Label comment row

- Kept the QSL comment row left-aligned.
- Fixed the comment and satellite metadata font size at 4.6pt.
- Removed text-dependent font shrinking.
- Disabled wrapping and ellipsis. Long text is clipped at the metadata area's fixed label boundary so it cannot spill outside the label.

## Search wildcard

The `*` character now matches any sequence of characters in the web search fields for:

- Log management: own callsign, worked callsign, and QSL ID.
- Address book: callsign and name search.
- Card management: QSL ID and log ID local filtering.
- QSL search API prefix parameter.

Examples:

- `B*CRA` matches `B0CRA`, `B1CRA`, and `B9CRA`.
- `B*CRA` does not match `AB0CRA` or `B0CRAX`.
- Search strings without `*` preserve their previous contains or prefix behavior.
- SQL `%`, `_`, and backslash characters entered by the user are escaped and treated literally.

## Validation

Run the focused regression tests with:

```bash
npm run test:search
```

The tests use Node.js built-in test runner and require no additional packages.
