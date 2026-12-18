# Licensed editions · verification report

Checked December 18, 2026 in a temporary profile of system Chromium. The test builds the unpacked extension with Plex fonts and drives its native side panel. The original pages are gated fixtures. Two opt-in checks use live partner pages.

## Results

Both builds succeeded. All 162 tests passed, including the offline panel test. The separate run against both live edition pages also passed.

| Input | Result in Other sources |
| --- | --- |
| [FT’s Google article](https://www.ft.com/content/7ec715e0-e1f3-42d4-89d1-d5ee9f63baa0) | [Diario Financiero, Spanish](https://www.df.cl/internacional/ft/la-transformacion-de-google-de-la-mano-de-sergey-brin) credits Financial Times, dated December 17. Subscription required. Completeness unverified. Link only. |
| [404 Media original](https://www.404media.co/leaked-palantirs-plan-to-help-ice-deport-people/) | [Spanish edition](https://www.404media.co/filtracion-revela-el-plan-de-palantir-para-ayudar-al-ice-a-deportar-personas/) explicitly offers free access. Open, completeness unverified. Link only. |
| Controlled fixtures | A permitted open full edition ranks before a credited excerpt and an unverified result. The reading view and offline provider translation retain the credit and links. A shorter excerpt with reading rights alone omits Translate. Both overlay fixtures stay link-only even with body text and a conflicting free flag. |
| Negative and privacy checks | Rejected an unrelated headline, mismatched authors, dates, languages, credits and unexpected destinations. Empty and failed searches display different states. No edition traffic before confirmation. Seeded cookies, private URL parameters, fragment, history marker, original URL and referrer were absent from the inspected lookup requests. |

[DF documents its Chilean syndication rights](https://www.df.cl/empresas/industria/financial-times-alcanza-meta-historica-de-1-millon-de-suscriptores). The Brin article uses a corporate byline in Spanish. The [local map](../extension/licensed-editions.json) records the bilingual title pair and the independently checked original byline. The test uses that mapping and rechecks DF directly. It does not depend on a search engine indexing the article.

![Native NHI panel showing the credited, gated Spanish edition](images/licensed-edition-df.png)

## Coverage and limits

The [audit](publisher-audit.md) documents all 100 unchanged starter domains. Of 52 publishers with foreign-edition evidence, 29 have an enabled destination. The map indexes 17 specific pairs. A credited article authorizes a lookup only for its own reviewed URL. A broader agreement still requires separate host evidence and reviewed article paths. Disabled records remain available for research.

For unindexed stories with eligible partners, the panel asks before sending just the displayed headline and optional author to Bing News. It filters candidate links locally and checks at most three per partner. These searches used a controlled RSS feed in the tests. Discovery depends on which editions are indexed and whether publishers expose original titles, dates, bylines and credits. Manually paired articles can have different release dates or translated titles. Other translations without matching metadata can be missed. Missing access evidence stays **Unknown**. Publication length and HTTP success never establish completeness.

**Read in NHI** is a panel reading view for explicitly approved public, static paragraphs. Translation also requires its own grant. No production pair has verified reuse rights in this audit. Both controls were tested with a test-only grant and an offline translation provider. No paid model was used. **Open source** is ordinary browser navigation and can use the destination’s existing session. See [reading data flow](reading-access.md).

## Reproduce

Run these commands in a source checkout with the development dependencies installed. The final command contacts only the two live edition pages for the partner checks. It keeps the original pages, RSS service and model offline.

```sh
node scripts/audit-editions.mjs --check
node --test tests/editions*.test.mjs
NHI_LIVE_DF=1 NHI_LIVE_404=1 node --test tests/editions-panel.test.mjs
```
