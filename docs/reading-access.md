# Reader access and ad privacy

## Engineering council review · 17 December 2026

This review used the project's engineering reference cards as design prompts. The findings come from NHI's code and Chromium tests. The people named on the cards did not participate.

The product goal is to help a reader understand an event while preserving the difference between the original story, a preview and other coverage. A subscription controls what the publisher makes available to a particular session. A verification screen asks the visitor to complete a separate check. Neither establishes what the missing article says. Advertising controls operate independently of both.

## Reading decisions

| What the browser can read | Reader action | What the reader can verify |
| --- | --- | --- |
| An open story or a complete story in an authorized session | Apply the usual article decision. Keep the switch to Original available. | The original and the extracted article can be compared. |
| A public introduction followed by an access prompt | Keep Original initially. Offer Read preview. Limit article analysis and exports to the readable lead. | The word count, preview label and extracted paragraphs are visible together. |
| A challenge or a page with no readable article | Leave the access check with the publisher. Offer an editable topic search. | No article enters chat, highlights or export. Public results can be saved separately. |
| A podcast or video without a transcript | Label the page description and offer other reporting. | No transcript is inferred from a description. |
| The scope changes while the panel is open | Stop the stale action, refresh the scope and require another click. | A preview request cannot silently become a full-page model request after sign-in. |

## Decisions from the council

- **Reader control, using the Geoffrey Litt card.** Show the exact topic before search. Suggest shorter terms once for long headlines. Keep all reader edits. Selecting a numbered citation focuses the source in the panel. The headline alone opens a new tab.
- **Reliability, using the Cindy Sridharan card.** Check the active document and the available text again when taking an action. Separate previews from challenges. For cookie tests, first prove the test browser sends and stores the test cookies with protection off.
- **Evidence, using the Simon Willison card.** Keep the original, news results and AI interpretation separate. Show the destination hostname as well as the outlet, mark headline-only results, and drop claims with invalid source numbers. A valid citation number cannot establish the truth of a claim.
- **Untrusted input, using the Nicholas Carlini card.** Treat article text and news snippets as data. A feed item cannot make NHI fetch another article or invoke an agent. The optional summary receives only topic, source labels, dates, headlines and excerpts. Render plain text and validate outbound links.
- **Ad privacy.** Use local browser rules before page rendering in both views. Block known third-party ad requests, target only the advertising paths on shared services and remove cookie headers on selected third-party tag resources. Preserve ordinary navigation, first-party sessions and consent controls. No AI, cookie database access or new permissions are required.

## Evidence and next checks

1. [Preview fixtures](../tests/preview.test.mjs) cover visibility, clipping, subscription boundaries and verification. [Panel tests](../tests/panel.test.mjs) cover sign-in at the same URL, source inspection, export and the settings switch.
2. [News search](../tests/coverage.test.mjs), [model transport](../tests/coverage-ai.test.mjs) and [export tests](../tests/coverage-export.test.mjs) separate search from paid processing, check unsafe input and reject unsupported references.
3. [Ad privacy tests](../tests/ad-privacy.test.mjs) use a disposable profile and local HTTPS server with protection off and on. Check both network delivery and cookie updates. Include a signed-in test page, an unrelated service and login and payment URLs as controls.
4. Before expanding coverage, compare public or authorized examples against what a reader actually sees. Record missed public paragraphs, false preview labels, search relevance, incorrect citations and any broken interactive controls. Add minimized fixtures for failures. Keep publisher text, credentials, cookies and private browsing history out of the repository.

These checks establish behavior on the tested pages. They do not guarantee complete extraction, accurate summaries, or protection against every tracker. First-party tracking, scripts writing their own storage and fingerprinting remain outside the cookie rules.
