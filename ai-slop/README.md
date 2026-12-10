# AI slop version (do not deploy)

This folder keeps the **unreviewed** AI output that the course asks for (section 8 of the ELEC3 guide).
It was generated from one short prompt and kept as-is, so it can be compared with the engineered system.
It is not used by the real app, is never deployed, and `npm test` does not run it.

**Prompt used (single prompt, output accepted without review):**

> Make a capstone defense scheduler dashboard and a function to schedule a defense with panelists, Node.js Express.

| File | What it is |
|---|---|
| `index.html` | The "before" dashboard screen |
| `scheduler.js` | The "before" scheduling feature (pick panelists, check overlaps) |
| `server.js` | The "before" Express endpoint |
| `compare-tests.js` | Runs the same business-logic test cases against the slop and the engineered code |

Run the comparison:

```powershell
npm run test:slop
```

What is wrong with it (found in review):
- **Ignores panelist availability**, so panelists with classes still get booked. This was the original problem in the case study.
- Uses `<=` when comparing times, so back-to-back defenses (9-10 then 10-11) count as a clash.
- Takes the first three panelists every time, so the same people get every defense.
- No input validation: an end time before the start time is accepted.
- Data lives in memory and disappears on restart. The JWT secret is hard-coded.
- Dashboard: fake numbers, a "Get started" button that does nothing, purple gradient, low-contrast text, no loading or error states, and it breaks on phones.
