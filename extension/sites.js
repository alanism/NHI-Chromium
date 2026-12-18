// Shared by the panel and content scripts. A missing key uses the starter
// lists. Explicitly empty lists stay empty across restarts.
(() => {
  // Keep the directory local. Each domain includes its subdomains.
  // Each starter domain has one access hint. Only membership drives site rules.
  const groups = {
    "US news & politics": {
      "abcnews.go.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/abc-news/","checked":"2026-12-18","note":"Three November samples found no paywall or sign-in prompt for new mobile readers. Sample-based hint."},
      "apnews.com": {"model":"open","source":"https://apnews.com/purpose/","checked":"2026-12-18","note":"AP says it relaunched its consumer website without a subscription or paywall."},
      "axios.com": {"model":"mixed","source":"https://help.axios.com/hc/en-us/articles/36222603919515-Are-Axios-articles-free-or-do-I-need-a-subscription","checked":"2026-12-18","note":"The help center distinguishes free articles requiring registration from paid Axios Pro. No licensed translation verified."},
      "boston.com": {"model":"open","source":"https://www.boston.com/about/","checked":"2026-12-18","note":"The publisher distinguishes its accessible coverage from the separate subscription site BostonGlobe.com."},
      "cbsnews.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/cbs-news/","checked":"2026-12-18","note":"November and December samples found no article gates for new mobile readers. Sample-based hint."},
      "chicagotribune.com": {"model":"metered","source":"https://www.mediapost.com/publications/article/269418/chicago-tribune-replaces-premium-subscription-wi.html","checked":"2026-12-18","note":"The Tribune introduced a metered subscription in 2016. Its current free allowance is unverified."},
      "cnn.com": {"model":"metered","source":"https://help.cnn.com/Answer/Detail/000001009","checked":"2026-12-18","note":"CNN describes a limited number of free articles per month. Regional plans may differ."},
      "foxnews.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/fox-news/","checked":"2026-12-18","note":"Independent November samples found no sign-in or paid gate for new mobile readers. Other visits may prompt registration."},
      "huffpost.com": {"model":"open","source":"https://www.aol.com/articles/never-more-important-help-us-210333000.html","checked":"2026-12-18","note":"HuffPost says its stories are free on the web in this fundraising letter carried by AOL."},
      "latimes.com": {"model":"metered","source":"https://www.latimes.com/lat-ios-app-faq","checked":"2026-12-18","note":"The Times documents a monthly app meter and bundled unlimited website access. Web limits can vary."},
      "nbcnews.com": {"model":"mixed","source":"https://nbcnews.zendesk.com/hc/en-us/articles/47059840172819-If-I-don-t-enroll-in-an-NBC-News-subscription-will-there-still-be-free-content-available","checked":"2026-12-18","note":"NBC News offers free web articles and videos alongside a subscription."},
      "newsnationnow.com": {"model":"unknown","source":"https://www.nexstar.tv/nexstar-names-joe-ruffolo-svp-gm-for-the-hill-and-newsnation-digital/","checked":"2026-12-18","note":"Nexstar identifies the web service. Its public materials on free apps did not establish a sitewide article policy."},
      "newsweek.com": {"model":"mixed","source":"https://nowallnews.com/paywall-tracker/newsweek/","checked":"2026-12-18","note":"November samples found gates on all tested stories, while December samples opened freely. Gate type varies or is unclear."},
      "npr.com": {"model":"unknown","source":"https://npr.com/","checked":"2026-12-18","note":"Could not verify this host directly. The audit keeps it separate from npr.org."},
      "npr.org": {"model":"open","source":"https://www.niemanlab.org/2023/09/a-paywall-not-nprs-style-a-new-pop-up-asks-for-donations-anyway/","checked":"2026-12-18","note":"NPR solicits reader donations while keeping news stories publicly accessible."},
      "nypost.com": {"model":"mixed","source":"https://alley.com/wp-content/uploads/2025/06/Alley-Three-Cases-in-the-New-Web-Scale.pdf#page=12","checked":"2026-12-18","note":"The publication platform provider documents a Post Sports+ paywall for exclusive coverage."},
      "nytimes.com": {"model":"metered","source":"https://s23.q4cdn.com/152113917/files/doc_events/2026/Mar/The-New-York-Times-Company-2025-Annual-Report.pdf#page=9","checked":"2026-12-18","note":"The company describes limits on free news access for registered readers and occasional exceptions."},
      "pbs.org": {"model":"open","source":"https://www.pbs.org/video/a-conversation-with-jeffrey-goldberg-amna-nawaz-joe-kahn-and-more-p76q0m/","checked":"2026-12-18","note":"PBS News describes news coverage without a paywall. Passport video access is separate."},
      "politico.com": {"model":"mixed","source":"https://www.eenews.net/articles/a-note-to-our-readers/","checked":"2026-12-18","note":"POLITICO publishes public coverage alongside a paid Pro service."},
      "propublica.org": {"model":"open","source":"https://www.propublica.org/propublicans","checked":"2026-12-18","note":"ProPublica explains its donation-supported free publication model."},
      "thehill.com": {"model":"mixed","source":"https://finance.yahoo.com/media-advertising/articles/hill-launches-hill-insider-premium-141101500.html","checked":"2026-12-18","note":"The July 2026 Insider announcement describes exclusive paid features alongside regular coverage."},
      "time.com": {"model":"open","source":"https://time.com/6274886/the-next-chapter-in-times-digital-transformation/","checked":"2026-12-18","note":"TIME announced free web and archive access in 2023. Separate magazine subscriptions are available."},
      "usatoday.com": {"model":"mixed","source":"https://www.niemanlab.org/2021/07/usa-today-is-getting-a-paywall-whos-the-audience-for-it/","checked":"2026-12-18","note":"The publisher introduced selected subscriber-only premium stories alongside free coverage."},
      "vox.com": {"model":"mixed","source":"https://nowallnews.com/paywall-tracker/vox/","checked":"2026-12-18","note":"December mobile samples found both gated and freely accessible stories."},
      "washingtonpost.com": {"model":"metered","source":"https://helpcenter.washingtonpost.com/hc/en-us/articles/115000443968-Compare-subscription-packages","checked":"2026-12-18","note":"The Post documents a monthly free article allowance."},
    },
    "International": {
      "abc.net.au": {"model":"open","source":"https://help.abc.net.au/hc/en-us/articles/10140177202447-What-can-I-do-on-the-ABC-NEWS-app","checked":"2026-12-18","note":"ABC Help says general news is available without login in the news app. Personalisation requires an account."},
      "aljazeera.com": {"model":"open","source":"https://www.aljazeera.com/user-accounts-help","checked":"2026-12-18","note":"Al Jazeera says readers can browse and read without signing in."},
      "bbc.co.uk": {"model":"open","source":"https://www.tvlicensing.co.uk/do-you-need-a-licence/what-can-i-watch-without","checked":"2026-12-18","note":"UK readers can read BBC News articles without a TV licence. Live television has different rules."},
      "bbc.com": {"model":"mixed","source":"https://help.bbc.com/hc/en-us/articles/50329168037267-I-have-a-UK-TV-Licence-fee-why-am-I-seeing-a-paywall-on-BBC-com-or-the-BBC-app","checked":"2026-12-18","note":"The international service offers selected free news alongside subscription access in the US and Canada. Location matters."},
      "cbc.ca": {"model":"open","source":"https://ncrnow.ca/2025/08/19/reliable-news-sources-canada/","checked":"2026-12-18","note":"NCR Now reports that most CBC news articles are free. This hint excludes streaming products."},
      "channelnewsasia.com": {"model":"open","source":"https://www.vietnam.vn/en/hang-tin-cna-xay-long-trung-thanh-tu-nhung-lan-doc-gia-quay-lai","checked":"2026-12-18","note":"A 2026 report on CNA’s audience strategy describes its news site as free of a paywall."},
      "dailymaverick.co.za": {"model":"open","source":"https://www.dailymaverick.co.za/about-us/","checked":"2026-12-18","note":"Daily Maverick says contributions are voluntary. Readers may encounter a registration prompt."},
      "dw.com": {"model":"open","source":"https://www.allsides.com/news-source/deutsche-welle-media-bias","checked":"2026-12-18","note":"AllSides lists DW online news as having no paywall."},
      "elpais.com": {"model":"mixed","source":"https://web.inma.org/blogs/reader-revenue/post.cfm/how-el-pais-became-a-digital-subscription-powerhouse","checked":"2026-12-18","note":"INMA documents a switch from a meter to selective subscriber access in 2022."},
      "france24.com": {"model":"open","source":"https://nowallnews.com/outlets/france-24/","checked":"2026-12-18","note":"No Wall News reports free access to the France 24 news articles it checks."},
      "japantimes.co.jp": {"model":"mixed","source":"https://support.japantimes.co.jp/hc/en-us/articles/900005593123-What-kinds-of-stories-pages-can-I-read-for-free","checked":"2026-12-18","note":"The Japan Times identifies selected registered-reader safety coverage as free and offers paid access to more articles."},
      "lemonde.fr": {"model":"mixed","source":"https://www.lemonde.fr/le-monde-et-vous/live/2026/04/01/le-monde-repond-a-vos-questions-sur-sa-ligne-editoriale-sa-gouvernance-et-la-vie-de-sa-redaction_6675862_6065879.html","checked":"2026-12-18","note":"The editors describe a free section alongside reporting and investigations for subscribers."},
      "reuters.com": {"model":"metered","source":"https://www.zawya.com/en/press-release/companies-news/reuters-continues-global-expansion-of-digital-subscriptions-launching-in-eight-new-countries-501729","checked":"2026-12-18","note":"A Reuters announcement describes a monthly article allowance in subscription markets. Access varies by country."},
      "scmp.com": {"model":"metered","source":"https://help.scmp.com/hc/en-gb/articles/900004387023-Digital-subscriptions","checked":"2026-12-18","note":"SCMP describes a monthly free allowance and separately available public service articles."},
      "spiegel.de": {"model":"mixed","source":"https://de.linkedin.com/pulse/warum-wir-uns-von-der-one-size-fits-all-paywall-beim-spiegel-hgajf","checked":"2026-12-18","note":"SPIEGEL describes moving from fixed premium articles toward a dynamic paywall in November 2026."},
      "straitstimes.com": {"model":"mixed","source":"https://www.straitstimes.com/tech/faq-help","checked":"2026-12-18","note":"The Straits Times distinguishes subscriber exclusives from other articles available without a subscription."},
      "theguardian.com": {"model":"open","source":"https://www.theguardian.com/media/2026/dec/01/everyone-is-entitled-to-the-truth-not-everyone-can-afford-to-contribute","checked":"2026-12-18","note":"The editor describes web news as free to read. Regular readers may see free sign-in requests. App limits differ."},
      "thehindu.com": {"model":"metered","source":"https://wan-ifra.org/2023/08/deep-dive-how-the-hindu-built-its-subscription-business/","checked":"2026-12-18","note":"WAN-IFRA documents the meter in an interview with the digital business head. The current quota is unknown."},
      "vietnamnews.vn": {"model":"open","source":"https://www.perspectify.com/publications/75253/vietnam-news","checked":"2026-12-18","note":"Perspectify lists the politics and law section as open. This hint excludes the paid e-paper."},
      "vnexpress.net": {"model":"open","source":"https://nhandan.vn/special/phongvankinhtebaochi-vnexpress/index.html","checked":"2026-12-18","note":"In an editorial interview VnExpress describes paid journalism as a longer-term plan. Paid courses are a separate offering."},
    },
    "Business & finance": {
      "barrons.com": {"model":"subscriber-only","source":"https://www.niemanlab.org/reading/ranked-the-best-newsbrands-at-converting-readers-to-paying-subscribers/","checked":"2026-12-18","note":"Reported hard paywall for investment journalism. Public market pages can differ."},
      "bloomberg.com": {"model":"metered","source":"https://www.bloombergmedia.com/press/launch-subscription-business-redesign/","checked":"2026-12-18","note":"Bloomberg announced a monthly allowance. The current threshold can vary."},
      "businessinsider.com": {"model":"mixed","source":"https://businessinsider.zendesk.com/hc/en-us/articles/360055833372-Standard-Subscription","checked":"2026-12-18","note":"Subscriber access supplements public reporting."},
      "cnbc.com": {"model":"mixed","source":"https://fm.cnbc.com/applications/cnbc.com/resources/files/2024/05/01/WB_GUIDE_TO_INVESTING_WHITEPAPER_UPDATE_050124.pdf","checked":"2026-12-18","note":"CNBC Pro includes premium editorial coverage in addition to public news."},
      "economist.com": {"model":"metered","source":"https://myaccount.economist.com/s/article/How-do-I-register-for-an-account","checked":"2026-12-18","note":"Registered readers receive limited access."},
      "fastcompany.com": {"model":"mixed","source":"https://www.fastcompany.com/premium","checked":"2026-12-18","note":"Subscriber Exclusives are a distinct section."},
      "forbes.com": {"model":"metered","source":"https://help.forbes.com/support/solutions/articles/73000598774-how-many-articles-can-i-read-without-having-to-pay-","checked":"2026-12-18","note":"Publisher describes limited nonmember previews."},
      "fortune.com": {"model":"mixed","source":"https://www.fortune.com/2020/03/04/a-big-day-for-fortune-ceo-daily/","checked":"2026-12-18","note":"Fortune announced restrictions on selected in-depth reporting."},
      "ft.com": {"model":"subscriber-only","source":"https://www.ft.com/content/7ec715e0-e1f3-42d4-89d1-d5ee9f63baa0","checked":"2026-12-18","note":"FT subscription screen observed for the Brin article. Individual shared or promotional links can differ."},
      "hbr.org": {"model":"metered","source":"https://planning-org-uploaded-media.s3.amazonaws.com/documents/Feb_2020_Newsletter_ov1kPVE.pdf#page=7","checked":"2026-12-18","note":"Documented limited free articles. The current quota is unknown."},
      "marketwatch.com": {"model":"metered","source":"https://digiday.com/media/media-briefing-publishers-are-switching-up-their-paywalls/","checked":"2026-12-18","note":"Industry reporting describes a meter. Its current threshold is unknown."},
      "nikkei.com": {"model":"subscriber-only","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"Five of five Nikkei Asia articles gated in the December 16 sample. Other regional sites can differ."},
      "qz.com": {"model":"open","source":"https://qz.com/2154695/quartz-is-taking-down-the-paywall-on-qz-com","checked":"2026-12-18","note":"Quartz announced the removal of its general article wall. Membership extras can differ."},
      "theinformation.com": {"model":"subscriber-only","source":"https://www.theinformation.com/aff-subscribe","checked":"2026-12-18","note":"Articles and briefings sold with a subscription. Newsletter previews can differ."},
      "wsj.com": {"model":"mixed","source":"https://www.niemanlab.org/2018/02/after-years-of-testing-the-wall-street-journal-has-built-a-paywall-that-bends-to-the-individual-reader/","checked":"2026-12-18","note":"Dynamic subscription prompts vary by reader and article."},
    },
    "Technology & AI": {
      "404media.co": {"model":"mixed","source":"https://www.404media.co/membership/","checked":"2026-12-18","note":"Free members can read selected posts. Other articles require a paid membership."},
      "arstechnica.com": {"model":"open","source":"https://arstechnica.com/subscribe/","checked":"2026-12-18","note":"Ars Pro lists optional ad-free browsing, full-text feeds and forum perks. No general article subscription requirement identified."},
      "engadget.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"No Wall News found no gate on five recent stories on Dec 16. A small public sample cannot exclude a meter."},
      "geekwire.com": {"model":"open","source":"https://www.geekwire.com/2020/geekwire-update-new-month-new-beginning/","checked":"2026-12-18","note":"GeekWire describes journalism without a paywall and voluntary membership. Its 2026 membership page still promotes event benefits."},
      "gizmodo.com": {"model":"unknown","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"The tracker could not test Gizmodo. No clear publisher statement on general access found."},
      "hackernoon.com": {"model":"open","source":"https://help.hackernoon.com/is-hacker-noon-free-to-read","checked":"2026-12-18","note":"HackerNoon confirms reading is free and supports browsing without an account."},
      "mashable.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"No Wall News found no gate on five recent stories on Dec 16. A small public sample cannot exclude a meter."},
      "pcmag.com": {"model":"unknown","source":"https://www.ziffdavis.com/terms-of-use/","checked":"2026-12-18","note":"The parent company mentions a paid PCMag service. It does not establish which web articles, if any, require it."},
      "techcrunch.com": {"model":"open","source":"https://techcrunch.com/extra-crunch-partner-perks/","checked":"2026-12-18","note":"TechCrunch says its subscription product and article paywall ended in February 2024."},
      "technologyreview.com": {"model":"mixed","source":"https://www.technologyreview.com/help","checked":"2026-12-18","note":"Digital subscribers get unlimited access. Public articles coexist with a paywall, with no fixed web quota confirmed."},
      "theregister.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"No Wall News found no gate on five recent stories on Dec 16. A small public sample cannot exclude a meter."},
      "theverge.com": {"model":"metered","source":"https://www.voxmedia.com/2024/12/3/24312010/the-verge-launches-its-first-sitewide-subscription-product/","checked":"2026-12-18","note":"The publisher announced a variable meter for selected features and free core news."},
      "venturebeat.com": {"model":"unknown","source":"https://venturebeat.com/about","checked":"2026-12-18","note":"The publisher describes its reporting but does not establish general web access terms."},
      "wired.com": {"model":"metered","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"No Wall News flags a meter even when a first visit is free. WIRED’s FAQ confirms unlimited digital subscriptions."},
      "zdnet.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"No Wall News found no gate on five recent stories on Dec 16. A small public sample cannot exclude a meter."},
    },
    "Science & research": {
      "livescience.com": {"model":"mixed","source":"https://www.livescience.com/premium","checked":"2026-12-18","note":"Live Science Pro reserves selected features and interviews for members alongside free news."},
      "nationalgeographic.com": {"model":"mixed","source":"https://www.nationalgeographic.com/pages/article/digitalaccess","checked":"2026-12-18","note":"Unlimited story access requires a linked subscription. No single free quota verified."},
      "nature.com": {"model":"mixed","source":"https://www.nature.com/nature/our-publishing-models","checked":"2026-12-18","note":"The journal publishes both open-access and subscription research."},
      "newscientist.com": {"model":"mixed","source":"https://ui.newscientist.com/website-landing-page/","checked":"2026-12-18","note":"Publisher examples distinguish free news from subscriber-only analysis."},
      "quantamagazine.org": {"model":"open","source":"https://www.quantamagazine.org/about/","checked":"2026-12-18","note":"Foundation-funded Quanta states its reporting is freely accessible."},
      "science.org": {"model":"mixed","source":"https://advertising.science.org/wp-content/uploads/2026/04/2026_Science_MediaKit_Final_links.pdf#page=2","checked":"2026-12-18","note":"The journal family includes subscription titles and the open-access Science Advances."},
      "sciencenews.org": {"model":"metered","source":"https://www.sciencenews.org/about-science-news/frequently-asked-questions","checked":"2026-12-18","note":"Monthly free allowance, additional articles with registration and unlimited subscriber access."},
      "scientificamerican.com": {"model":"mixed","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"The Dec 16 sample found a gate on four of five articles. No current fixed quota confirmed."},
      "smithsonianmag.com": {"model":"mixed","source":"https://www.smithsonianmag.com/contact/faqs/","checked":"2026-12-18","note":"Current web stories can be read publicly. Complete archival access is a digital membership benefit."},
      "statnews.com": {"model":"mixed","source":"https://www.statnews.com/faq/","checked":"2026-12-18","note":"STAT distinguishes free stories from reporting reserved for STAT+ subscribers."},
    },
    "Culture & long reads": {
      "aeon.co": {"model":"open","source":"https://aeon.co/about","checked":"2026-12-18","note":"Aeon describes its editorial content as free to read."},
      "foreignaffairs.com": {"model":"subscriber-only","source":"https://nowallnews.com/paywall-tracker/","checked":"2026-12-18","note":"Five of five articles required access in the December 16 sample."},
      "lrb.co.uk": {"model":"metered","source":"https://www.lrb.co.uk/faq","checked":"2026-12-18","note":"FAQ describes a monthly allowance for non-subscribers."},
      "newyorker.com": {"model":"metered","source":"https://www.newyorker.com/about/us","checked":"2026-12-18","note":"About page describes a monthly article allowance."},
      "nybooks.com": {"model":"mixed","source":"https://substack.nybooks.com/about","checked":"2026-12-18","note":"Free selections accompany a paid archive."},
      "nymag.com": {"model":"metered","source":"https://www.mediapost.com/publications/article/327908/new-york-media-offers-digital-subscriptions-across.html","checked":"2026-12-18","note":"Dynamic meter shared by New York Media publications."},
      "rollingstone.com": {"model":"open","source":"https://nowallnews.com/paywall-tracker/rolling-stone/","checked":"2026-12-18","note":"Five public stories tested on December 16. Premium or overseas content can differ."},
      "slate.com": {"model":"metered","source":"https://www.niemanlab.org/2020/03/slate-launches-a-metered-paywall-to-draw-more-membership-revenue-from-readers-not-just-listeners/","checked":"2026-12-18","note":"Reported Slate Plus article meter. Current threshold unconfirmed."},
      "theatlantic.com": {"model":"metered","source":"https://digiday.com/media/media-briefing-publishers-are-switching-up-their-paywalls/","checked":"2026-12-18","note":"Reported meter. The free allowance can change."},
      "vulture.com": {"model":"metered","source":"https://www.mediapost.com/publications/article/327908/new-york-media-offers-digital-subscriptions-across.html","checked":"2026-12-18","note":"Included in the New York Media shared meter."},
    },
    "Publishing platforms": {
      "beehiiv.com": {"model":"mixed","source":"https://www.beehiiv.com/support/article/9363839870743-how-to-create-and-apply-standard-paywalls","checked":"2026-12-18","note":"Publishers choose which posts to paywall. No platform-wide syndication partner verified."},
      "ghost.io": {"model":"mixed","source":"https://ghost.org/help/post-settings/","checked":"2026-12-18","note":"Ghost offers public, member and paid tiers per post. Publisher rights vary by site."},
      "medium.com": {"model":"mixed","source":"https://help.medium.com/hc/en-us/articles/360017581433-About-the-paywall","checked":"2026-12-18","note":"Authors can publish inside or outside the membership paywall. No platform-wide translation partner verified."},
      "substack.com": {"model":"mixed","source":"https://support.substack.com/hc/en-us/articles/4407989020308-How-do-I-publish-a-free-preview-of-a-paid-post-on-Substack","checked":"2026-12-18","note":"Individual publications can offer public posts and paywalled posts with previews. Syndication rights vary by publication."},
      "wordpress.com": {"model":"mixed","source":"https://wordpress.com/support/newsletter/subscribe-to-a-newsletter/","checked":"2026-12-18","note":"Site owners can reserve posts for free or paying subscribers. Syndication rights vary by site."},
    },
  };
  const audit = Object.freeze(Object.assign({},...Object.values(groups)));
  const categories = Object.freeze(Object.fromEntries(Object.entries(groups).flatMap(
    ([group, domains]) => Object.keys(domains).map(domain => [domain, group]))));
  const defaults = Object.freeze({
    original: Object.freeze(['reddit.com']),
    reader: Object.freeze(Object.keys(categories).sort()),
    publisherVersion: 2,
  });
  const previous = new Set([
    'apnews.com', 'bbc.co.uk', 'bbc.com', 'bloomberg.com', 'cnn.com',
    'economist.com', 'ft.com', 'npr.com', 'npr.org', 'nytimes.com',
    'reuters.com', 'substack.com', 'theatlantic.com', 'theguardian.com',
    'washingtonpost.com', 'wired.com', 'wsj.com',
  ]);

  // Use the browser's IDNA conversion. A pasted page address stores only its
  // hostname, with no path, query string, port or credentials.
  function normalize(input) {
    if (typeof input !== 'string') return null;
    const value = input.trim();
    if (!value || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
    const address = /^https?:\/\//i.test(value);
    const authority = value.replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0];
    if (!authority || /[@%*]/.test(authority) || authority.endsWith(':')) return null;
    let host;
    try {
      host = new URL(address ? value : 'https://' + value).hostname.replace(/\.$/, '');
    } catch { return null; }
    if (host === 'localhost' || host.startsWith('[')) return host;
    if (host.length > 253 || !host.includes('.')) return null;
    if (/^\d+(?:\.\d+){3}$/.test(host)) {
      // Reject ambiguous shorthand and alternate-base numeric addresses.
      return authority.split(':')[0].replace(/\.$/, '') === host ? host : null;
    }
    const labels = host.split('.');
    return labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : null;
  }

  function additions(rules) {
    if (rules.publisherVersion !== 1 || !rules.reader.length) return [];
    return defaults.reader.filter(domain => !previous.has(domain) && !lookup(domain, rules));
  }

  function upgrade(rules) {
    return { ...rules, reader:[...rules.reader, ...additions(rules)].sort(), publisherVersion:defaults.publisherVersion };
  }

  function clean(rules) {
    const list = mode => Array.isArray(rules?.[mode]) ? rules[mode] : defaults[mode];
    const domains = mode => new Set(list(mode).map(domain =>
      typeof domain === 'string' && Object.hasOwn(categories, domain) ? domain : normalize(domain)).filter(Boolean));
    const original = domains('original');
    const reader = domains('reader');
    const unchanged = rules?.publisherVersion == null && reader.size === previous.size &&
      [...reader].every(domain => previous.has(domain));
    // Resolve malformed stored ties conservatively. Editing a domain moves it.
    for (const host of original) reader.delete(host);
    const next = { original:[...original].sort(), reader:[...reader].sort(),
      publisherVersion:rules?.publisherVersion ?? (Array.isArray(rules?.reader) ? 1 : defaults.publisherVersion) };
    // Old panels saved both lists even when only Original changed. Expand an
    // untouched starter list once. Customized lists can opt in from Sites.
    return unchanged ? upgrade(next) : next;
  }

  function match(hostname, rules) {
    const host = normalize(hostname);
    if (!host) return null;
    return lookup(host, !rules || rules === defaults ? defaults : clean(rules));
  }

  function lookup(host, lists) {
    const exact = host.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(host);
    let domain = host;
    while (domain) {
      for (const mode of ['original', 'reader']) {
        if (lists[mode].includes(domain)) return { mode, domain };
      }
      if (exact || !domain.includes('.')) break;
      domain = domain.slice(domain.indexOf('.') + 1);
    }
    return null;
  }

  function assign(rules, value, mode) {
    const domain = normalize(value);
    if (!domain || !['original', 'reader', null].includes(mode)) throw new Error('Invalid site rule.');
    const next = clean(rules);
    for (const key of ['original', 'reader']) next[key] = next[key].filter(item => item !== domain);
    if (mode) {
      next[mode].push(domain);
      next[mode].sort();
    }
    return next;
  }

  const resolve = (hostname, rules) => match(hostname, rules)?.mode ?? null;
  globalThis.NHISites = Object.freeze({ defaults, categories, audit, normalize, clean, match, resolve, assign, additions, upgrade });
})();
