# Reading data flow

| Action | Recipient | Data |
| --- | --- | --- |
| Open an article while signed in | Publisher | Article URL and the browser’s session credentials. The publisher receives the request before Reader opens. |
| Switch to Reader | Local extension | Title and rendered article text. The original tab stays loaded. |
| Translate to English | Selected Ask AI provider | Reader headline, byline and prose in ordered batches. The request omits page and link metadata, code blocks, history and presets. |
| Show original text or Show English | Local extension | Switches between the two copies in memory while Reader is open. |
| Run automatic Decisions | OpenAI | Structural counts and yes/no signals. Turn off **Use OpenAI Decisions** to classify pages locally. |
| Ask AI or analyze | Selected Ask AI provider | Page title, URL origin and path, page text, prompt, selected preset and up to ten prior messages. |
| Run Highlighter | Selected Highlighter provider | Article title, URL origin and path, and extracted article text. |
| Find other reporting | Bing News | The edited search terms. |
| Find licensed editions | Local extension | Looks up the publisher, article identity and reviewed partners in the bundled map. No network request. |
| Check editions | Displayed partner hosts and, when shown, Bing News | Bing receives only the displayed headline and optional author. Each partner receives a request for its own edition path. Requests expose your IP address and omit cookies, referrer, original URL and query parameters from the article. |
| Open source | Edition publisher | Normal navigation in a new tab without a referrer. Your browser can send that publisher’s cookies. |
| Read in NHI | Local extension | Displays permitted public paragraphs and source links. |
| Translate a licensed edition | Selected Ask AI provider | Permitted public headline and paragraphs only. Translation requires its own click. |
| Summarize results | Selected Ask AI provider | Topic, headlines, outlets, publication dates and excerpts. |
| Export | Local file | Article or preview, selected reporting, highlights, notes and completed answers. |
| Read full article from the page | Local extension | Prose already delivered to the browser. No request is made. |
| Read full article from an archive | Internet Archive | Cleaned article address. The Internet Archive sees the request and your IP address. The publisher is not contacted. |
| Google Translate copy (chosen under Other sources) | Google Translate proxy | Cleaned article address. Google sees the article address and your IP address; the publisher sees a request from Google’s network and returns a proxy copy. |
| Direct copy (chosen under Other sources) | Publisher | One request for the cleaned article address without cookies, referrer, cache or script execution. Your IP address and request timing are visible to the publisher. |

**Read full article** runs only the page-text and Internet Archive steps. The Google Translate copy and the direct copy each require their own click in **Other sources**, where the recipient disclosure is shown before the request.

NHI saves reader preferences, site rules, model choices and the selected preset. It keeps the article, chat and annotations in memory during use. The browser manages its own history. Publisher account records live on the publisher’s systems.

## Network controls

Chromium applies [base ad rules](../extension/ads.json) and [additional tracking rules](../extension/privacy.json) to third-party requests. The additional rules cover scripts, pixels and identifier matching on article, subscription and account pages.

The optional [Global Privacy Control header](../extension/gpc.json) sends a do-not-sell-or-share preference. The recipient handles the request.

## Verification

- The [licensed editions panel test](../tests/editions-panel.test.mjs) inspects the search and partner requests with seeded cookies and a private article URL, exercises a gated result and checks the optional translation with an offline provider.
- [Reader](../tests/preview.test.mjs) and [panel](../tests/panel.test.mjs) tests cover preview boundaries, article changes after sign-in and source citations.
- [Search](../tests/coverage.test.mjs), [summary](../tests/coverage-ai.test.mjs) and [export](../tests/coverage-export.test.mjs) tests verify which fields reach each destination.
- [Full-text](../tests/fulltext.test.mjs) tests cover local, archived, Google Translate and anonymous copies, rejected preview-only copies, fetch option values (omit credentials and referrer, no cache, reject redirects), stripped scripts and pixels, and the absence of tracker image requests. Wire-level header absence was checked with a separate probe; the test suite stubs fetch and does not capture network headers.
- [Tracker](../tests/ad-privacy.test.mjs) and [header](../tests/gpc.test.mjs) tests use temporary Chromium profiles and local servers to check request delivery, script execution, session cookies and header changes.
