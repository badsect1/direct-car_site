import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const siteRoot = path.resolve(__dirname, '..');
const parentRoot = path.resolve(siteRoot, '..');

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
      const idx = trimmed.indexOf('=');
      const k = trimmed.slice(0, idx).trim();
      const v = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

loadEnv(path.join(siteRoot, '.env'));
loadEnv(path.join(parentRoot, '.env'));

const args = process.argv.slice(2);
const rerenderOnly = args.includes('--rerender');
const catArg = args.find((a) => a.startsWith('--category='))?.split('=')[1] || null;

const apiKey = process.env.GEMINI_API_KEY;
if (!rerenderOnly && !apiKey) {
  console.error('❌ GEMINI_API_KEY가 설정되지 않았습니다.');
  process.exit(1);
}

const configPath = path.join(siteRoot, 'data', 'site_config.json');
const topicsPath = path.join(siteRoot, 'data', 'topics.json');
const postsPath = path.join(siteRoot, 'data', 'posts.json');

const siteConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
const topicsData = JSON.parse(fs.readFileSync(topicsPath, 'utf-8'));

let existingPosts = [];
try {
  if (fs.existsSync(postsPath)) {
    existingPosts = JSON.parse(fs.readFileSync(postsPath, 'utf-8'));
  }
} catch {
  existingPosts = [];
}

// KST 현재 시각
const now = new Date();
const kst = new Date(now.getTime() + (now.getTimezoneOffset() + 540) * 60000);
const yyyy = kst.getFullYear();
const mm = String(kst.getMonth() + 1).padStart(2, '0');
const dd = String(kst.getDate()).padStart(2, '0');
const hh = String(kst.getHours()).padStart(2, '0');
const mi = String(kst.getMinutes()).padStart(2, '0');
const ss = String(kst.getSeconds()).padStart(2, '0');
const todayIso = `${yyyy}-${mm}-${dd}`;
const nowIsoKst = `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+09:00`;
const todayFormatted = `${yyyy}년 ${Number(mm)}월 ${Number(dd)}일`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function escHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonParse(text) {
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first !== -1 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1));
    }
    throw new Error('JSON 파싱 실패');
  }
}

async function fetchRssHeadlines(query) {
  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ko&gl=KR&ceid=KR:ko`;
    const res = await fetch(rssUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const titles = [];
    const re = /<item>[\s\S]*?<title>(.*?)<\/title>/gi;
    let m;
    while ((m = re.exec(xml))) {
      const t = m[1]
        .replace(/^<!\[CDATA\[|\]\]>$/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim();
      if (t) titles.push(t);
      if (titles.length >= 8) break;
    }
    return titles;
  } catch (e) {
    console.warn('⚠️ RSS 참고 헤드라인 수집 생략:', e.message);
    return [];
  }
}

function pickCategoryAndTopic() {
  const categories = siteConfig.categories;
  let chosenCat = categories[existingPosts.length % categories.length];
  if (catArg) {
    const found = categories.find((c) => c.id === catArg);
    if (found) chosenCat = found;
  }
  const pool = topicsData.topics[chosenCat.id] || [];
  const usedTopicIndexes = new Set(
    existingPosts
      .filter((p) => p.category === chosenCat.id && typeof p.topicIndex === 'number')
      .map((p) => p.topicIndex)
  );

  let chosenIdx = pool.findIndex((_, idx) => !usedTopicIndexes.has(idx));
  let angleHint = '핵심 조건·비교표·실전 신청/대응 전략 중심';
  if (chosenIdx === -1) {
    chosenIdx = Math.floor(Math.random() * Math.max(pool.length, 1));
    const angles = [
      '2026년 최신 제도 변경 포인트와 조건별 비교 시뮬레이션 중심',
      '초보자가 자주 실수하는 거절·불이익 사례와 예방법 중심',
      '소득·연령·상황별 실제 유리한 선택 시나리오 비교 중심',
      '신청/진행 단계별 필수 준비 서류와 체크리스트 중심',
    ];
    angleHint = angles[existingPosts.length % angles.length];
  }

  return {
    category: chosenCat.id,
    categoryName: chosenCat.name,
    topicIndex: chosenIdx,
    topicSeed: pool[chosenIdx] || chosenCat.name,
    angleHint,
  };
}

function renderAdSlotHtml() {
  return `
    <div class="ad-slot-wrap" aria-label="광고 영역">
      <div class="ad-slot">
        <span class="ad-slot-label">AD</span>
        <ins class="adsbygoogle"
             style="display:block;width:100%"
             data-ad-client="${siteConfig.adsenseClient}"
             data-ad-slot="${siteConfig.adsenseSlot}"
             data-ad-format="auto"
             data-full-width-responsive="true"></ins>
        <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
      </div>
    </div>`;
}

function injectMidArticleAd(html) {
  const matches = [...html.matchAll(/<h2\b[^>]*>/gi)];
  if (matches.length >= 2) {
    const idx = matches[1].index;
    return html.slice(0, idx) + renderAdSlotHtml() + '\n' + html.slice(idx);
  }
  return html;
}

function renderVerificationMeta() {
  const tags = [];
  if (siteConfig.naverVerification) {
    tags.push(`  <meta name="naver-site-verification" content="${escHtml(siteConfig.naverVerification)}" />`);
  }
  if (siteConfig.googleVerification) {
    tags.push(`  <meta name="google-site-verification" content="${escHtml(siteConfig.googleVerification)}" />`);
  }
  return tags.length ? '\n' + tags.join('\n') : '';
}

function renderHeaderHtml(activeCategory = '') {
  const navItems = [
    `<a href="/" class="nav-link${!activeCategory ? ' active' : ''}">전체 리포트</a>`,
    ...siteConfig.categories.map(
      (c) => `<a href="/#cat-${c.id}" class="nav-link${activeCategory === c.id ? ' active' : ''}">${escHtml(c.name)}</a>`
    ),
  ].join('\n          ');

  const mobileItems = [
    `<a href="/" class="mobile-nav-link${!activeCategory ? ' active' : ''}">전체 리포트</a>`,
    ...siteConfig.categories.map(
      (c) => `<a href="/#cat-${c.id}" class="mobile-nav-link${activeCategory === c.id ? ' active' : ''}">${escHtml(c.name)}</a>`
    ),
  ].join('\n      ');

  return `  <header class="site-nav">
    <div class="nav-container">
      <div class="nav-row">
        <a href="/" class="nav-brand">
          <div class="nav-logo-box">${escHtml(siteConfig.iconSymbol)}</div>
          <span class="nav-brand-title">${escHtml(siteConfig.brand)}</span>
          <span class="nav-brand-sub">${escHtml(siteConfig.domain)}</span>
        </a>
        <nav class="nav-links" aria-label="주요 메뉴">
          ${navItems}
        </nav>
        <button id="mobileMenuToggle" class="mobile-menu-toggle" aria-label="메뉴 열기">
          <svg width="22" height="22" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>
        </button>
      </div>
    </div>
    <div id="mobileMenu" class="mobile-menu">
      ${mobileItems}
    </div>
  </header>`;
}

function renderFooterHtml() {
  return `  <footer class="site-footer">
    <div class="footer-inner">
      <div class="footer-top">
        <div class="footer-brand">${escHtml(siteConfig.brand)} · ${escHtml(siteConfig.tagline)}</div>
        <div class="footer-links">
          <a href="/">홈</a>
          <a href="/rss.xml">RSS</a>
          <a href="/sitemap.xml">사이트맵</a>
          <a href="/llms.txt">LLMs.txt</a>
        </div>
      </div>
      <p class="footer-disclaimer">${escHtml(siteConfig.disclaimer)}</p>
      <p class="footer-copy">© ${yyyy} ${escHtml(siteConfig.brand)} (${escHtml(siteConfig.domain)}). All rights reserved.</p>
    </div>
  </footer>`;
}

function renderArticlePage(post, allPosts) {
  const canonical = `${siteConfig.siteUrl}/articles/${post.id}/`;
  const ogImg = `${siteConfig.siteUrl}/assets/img/og-cover.png`;

  const headers = Array.isArray(post.tableHeaders) && post.tableHeaders.length === 3
    ? post.tableHeaders
    : ['구분', '핵심 기준', '실전 포인트'];

  const tableRowsHtml = (post.tableRows || [])
    .map(
      (r) => `            <tr>
              <td><strong>${escHtml(r.col1 || '')}</strong></td>
              <td>${escHtml(r.col2 || '')}</td>
              <td>${escHtml(r.col3 || '')}</td>
            </tr>`
    )
    .join('\n');

  const tableBlock = tableRowsHtml
    ? `      <h2>핵심 기준 한눈에 비교표</h2>
      <div class="geo-table-wrapper">
        <table>
          <thead>
            <tr>
              <th style="width:26%">${escHtml(headers[0])}</th>
              <th style="width:36%">${escHtml(headers[1])}</th>
              <th style="width:38%">${escHtml(headers[2])}</th>
            </tr>
          </thead>
          <tbody>
${tableRowsHtml}
          </tbody>
        </table>
      </div>`
    : '';

  const checklistHtml = (post.checklist || []).length
    ? `      <div class="checklist-box">
        <h3>📋 진행 전 필수 체크리스트</h3>
        <ul class="checklist-list">
          ${post.checklist.map((item) => `<li>${escHtml(item)}</li>`).join('\n          ')}
        </ul>
      </div>`
    : '';

  const faqs = post.faqs || [];
  const faqHtml = faqs.length
    ? `      <section class="faq-section">
        <h2>자주 묻는 질문 (FAQ)</h2>
        ${faqs
          .map(
            (f) => `<div class="faq-item">
          <div class="faq-q">Q. ${escHtml(f.question)}</div>
          <div class="faq-a">A. ${escHtml(f.answer)}</div>
        </div>`
          )
          .join('\n        ')}
      </section>`
    : '';

  const sameCat = allPosts.filter((p) => p.id !== post.id && p.category === post.category);
  const otherCat = allPosts.filter((p) => p.id !== post.id && p.category !== post.category);
  const related = [...sameCat, ...otherCat].slice(0, 4);

  const relatedHtml = related.length
    ? `    <section class="related-section">
      <h2>함께 읽으면 좋은 리포트</h2>
      <div class="related-grid">
        ${related
          .map(
            (r) => `<a href="/articles/${r.id}/" class="related-card">
          <span class="badge-cat">${escHtml(r.categoryName)}</span>
          <div class="related-card-title">${escHtml(r.title)}</div>
          <div class="related-card-date">${escHtml(r.date)}</div>
        </a>`
          )
          .join('\n        ')}
      </div>
    </section>`
    : '';

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: post.title,
      description: post.summary,
      datePublished: post.publishedAt || `${post.date}T09:00:00+09:00`,
      dateModified: post.publishedAt || `${post.date}T09:00:00+09:00`,
      inLanguage: 'ko-KR',
      mainEntityOfPage: canonical,
      image: [ogImg],
      author: { '@type': 'Organization', name: siteConfig.brand, url: `${siteConfig.siteUrl}/` },
      publisher: { '@type': 'Organization', name: siteConfig.brand, url: `${siteConfig.siteUrl}/` },
      keywords: Array.isArray(post.keywords) ? post.keywords.join(', ') : (post.keywords || ''),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: siteConfig.brand, item: `${siteConfig.siteUrl}/` },
        { '@type': 'ListItem', position: 2, name: post.categoryName, item: `${siteConfig.siteUrl}/#cat-${post.category}` },
        { '@type': 'ListItem', position: 3, name: post.title, item: canonical },
      ],
    },
  ];

  if (faqs.length) {
    jsonLd.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((f) => ({
        '@type': 'Question',
        name: f.question,
        acceptedAnswer: { '@type': 'Answer', text: f.answer },
      })),
    });
  }

  const bodyWithMidAd = injectMidArticleAd(post.contentHtml || '');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(post.title)} | ${escHtml(siteConfig.brand)}</title>
  <meta name="description" content="${escHtml(post.summary)}" />
  <meta name="keywords" content="${escHtml(Array.isArray(post.keywords) ? post.keywords.join(', ') : (post.keywords || ''))}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />${renderVerificationMeta()}
  <link rel="canonical" href="${canonical}" />
  <link rel="alternate" type="application/rss+xml" title="${escHtml(siteConfig.brand)} RSS" href="${siteConfig.siteUrl}/rss.xml" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />

  <meta property="og:type" content="article" />
  <meta property="og:locale" content="ko_KR" />
  <meta property="og:site_name" content="${escHtml(siteConfig.brand)}" />
  <meta property="og:title" content="${escHtml(post.title)}" />
  <meta property="og:description" content="${escHtml(post.summary)}" />
  <meta property="og:url" content="${canonical}" />
  <meta property="og:image" content="${ogImg}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escHtml(post.title)}" />
  <meta name="twitter:description" content="${escHtml(post.summary)}" />
  <meta name="twitter:image" content="${ogImg}" />

  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" crossorigin />
  <link rel="stylesheet" href="/assets/css/style.css?v=20261229" />

  <meta name="google-adsense-account" content="${siteConfig.adsenseClient}" />
  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${siteConfig.adsenseClient}" crossorigin="anonymous"></script>

  <script type="application/ld+json">
  ${JSON.stringify(jsonLd, null, 2)}
  </script>
</head>
<body>
${renderHeaderHtml(post.category)}

  <main class="article-wrap">
    <nav class="breadcrumb" aria-label="경로">
      <a href="/">홈</a>
      <span>›</span>
      <a href="/#cat-${post.category}">${escHtml(post.categoryName)}</a>
      <span>›</span>
      <span>${escHtml(post.title)}</span>
    </nav>

    <article class="article-card">
      <div class="article-meta-row">
        <span class="badge-cat">${escHtml(post.categoryName)}</span>
        <time class="card-date" datetime="${escHtml(post.publishedAt || post.date)}">${escHtml(post.formattedDate || post.date)}</time>
      </div>

      <h1 class="article-title">${escHtml(post.title)}</h1>
      <p class="article-lead">${escHtml(post.summary)}</p>

      <div class="geo-summary-box">
        <div class="geo-summary-title">💡 핵심 요약 (Direct Answer)</div>
        <p class="geo-summary-desc">${escHtml(post.directAnswer || post.summary)}</p>
      </div>

${tableBlock}
${renderAdSlotHtml()}

      <div class="article-body">
        <!-- ARTICLE_CONTENT_START -->
${bodyWithMidAd}
        <!-- ARTICLE_CONTENT_END -->
      </div>

${checklistHtml}
${faqHtml}
${renderAdSlotHtml()}

      <div class="official-ref-box">
        <strong>공식 확인 안내:</strong> ${escHtml(post.officialRef || (siteConfig.agencies || []).join(' · '))}의 최신 공고 및 약관 기준을 함께 확인하시기 바랍니다.
      </div>
    </article>

${relatedHtml}
  </main>

${renderFooterHtml()}
  <script src="/assets/js/hub.js?v=20261229"></script>
</body>
</html>
`;
}

function renderHubIndex(posts) {
  const ogImg = `${siteConfig.siteUrl}/assets/img/og-cover.png`;
  const latest = posts[0] || null;

  const featuredHtml = latest
    ? `    <section class="featured-card">
      <div class="featured-top">
        <span class="featured-pill">최신 리포트 · ${escHtml(latest.date)}</span>
        <span class="badge-cat">${escHtml(latest.categoryName)}</span>
      </div>
      <h2 class="featured-title"><a href="/articles/${latest.id}/">${escHtml(latest.title)}</a></h2>
      <p class="featured-summary">${escHtml(latest.summary)}</p>
      <a href="/articles/${latest.id}/" class="featured-cta">전체 분석 및 비교표 보기 →</a>
    </section>`
    : '';

  const filterButtons = [
    `<button type="button" class="filter-btn active" data-category="all">전체보기</button>`,
    ...siteConfig.categories.map(
      (c) => `<button type="button" class="filter-btn" id="cat-${c.id}" data-category="${c.id}">${escHtml(c.name)}</button>`
    ),
  ].join('\n        ');

  const cardsHtml = posts.length
    ? posts
        .map(
          (p) => `      <article class="post-card" data-category="${p.category}">
        <div class="card-top">
          <span class="badge-cat">${escHtml(p.categoryName)}</span>
          <time class="card-date" datetime="${escHtml(p.date)}">${escHtml(p.date)}</time>
        </div>
        <h3 class="card-title"><a href="/articles/${p.id}/">${escHtml(p.title)}</a></h3>
        <p class="card-summary">${escHtml(p.summary)}</p>
        <div class="card-footer">
          <a href="/articles/${p.id}/">자세히 읽기 →</a>
        </div>
      </article>`
        )
        .join('\n')
    : `      <div class="empty-state">첫 번째 리포트를 준비 중입니다.</div>`;

  const hubJsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: siteConfig.brand,
      url: `${siteConfig.siteUrl}/`,
      description: siteConfig.description,
      inLanguage: 'ko-KR',
    },
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${siteConfig.brand} | ${siteConfig.tagline}`,
      url: `${siteConfig.siteUrl}/`,
      description: siteConfig.description,
      inLanguage: 'ko-KR',
      publisher: { '@type': 'Organization', name: siteConfig.brand, url: `${siteConfig.siteUrl}/` },
    },
  ];

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(siteConfig.brand)} | ${escHtml(siteConfig.tagline)}</title>
  <meta name="description" content="${escHtml(siteConfig.description)}" />
  <meta name="keywords" content="${escHtml(siteConfig.keywords)}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />${renderVerificationMeta()}
  <link rel="canonical" href="${siteConfig.siteUrl}/" />
  <link rel="alternate" type="application/rss+xml" title="${escHtml(siteConfig.brand)} RSS" href="${siteConfig.siteUrl}/rss.xml" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />

  <meta property="og:type" content="website" />
  <meta property="og:locale" content="ko_KR" />
  <meta property="og:site_name" content="${escHtml(siteConfig.brand)}" />
  <meta property="og:title" content="${escHtml(siteConfig.brand)} | ${escHtml(siteConfig.tagline)}" />
  <meta property="og:description" content="${escHtml(siteConfig.description)}" />
  <meta property="og:url" content="${siteConfig.siteUrl}/" />
  <meta property="og:image" content="${ogImg}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escHtml(siteConfig.brand)} | ${escHtml(siteConfig.tagline)}" />
  <meta name="twitter:description" content="${escHtml(siteConfig.description)}" />
  <meta name="twitter:image" content="${ogImg}" />

  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" crossorigin />
  <link rel="stylesheet" href="/assets/css/style.css?v=20261229" />

  <meta name="google-adsense-account" content="${siteConfig.adsenseClient}" />
  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${siteConfig.adsenseClient}" crossorigin="anonymous"></script>

  <script type="application/ld+json">
  ${JSON.stringify(hubJsonLd, null, 2)}
  </script>
</head>
<body>
${renderHeaderHtml()}

  <section class="hub-hero">
    <div class="hub-hero-inner">
      <span class="hub-hero-badge">${escHtml(siteConfig.heroBadge)}</span>
      <h1 class="hub-hero-title">${siteConfig.heroTitle}</h1>
      <p class="hub-hero-desc">${escHtml(siteConfig.heroDesc)}</p>
      <div class="hub-search-box">
        <input type="text" id="postSearchInput" class="hub-search-input" placeholder="${escHtml(siteConfig.searchPlaceholder)}" />
        <span class="hub-search-icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        </span>
      </div>
    </div>
  </section>

  <main class="main-wrap">
${featuredHtml}
${renderAdSlotHtml()}

    <div class="filter-bar">
      <div class="filter-pills">
        ${filterButtons}
      </div>
      <div class="posts-count" id="visibleCount">총 ${posts.length}건</div>
    </div>

    <section class="posts-grid">
${cardsHtml}
    </section>

${renderAdSlotHtml()}
  </main>

${renderFooterHtml()}
  <script src="/assets/js/hub.js?v=20261229"></script>
</body>
</html>
`;

  fs.writeFileSync(path.join(siteRoot, 'index.html'), html, 'utf-8');
}

function updateFeeds(posts) {
  const baseUrl = siteConfig.siteUrl;

  // sitemap.xml
  let sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  sitemap += `  <url>\n    <loc>${baseUrl}/</loc>\n    <lastmod>${todayIso}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>\n`;
  for (const p of posts) {
    sitemap += `  <url>\n    <loc>${baseUrl}/articles/${p.id}/</loc>\n    <lastmod>${p.date || todayIso}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.85</priority>\n  </url>\n`;
  }
  sitemap += `</urlset>\n`;
  fs.writeFileSync(path.join(siteRoot, 'sitemap.xml'), sitemap, 'utf-8');

  // rss.xml
  const rssItems = posts
    .slice(0, 30)
    .map(
      (p) => `  <item>
    <title><![CDATA[${p.title}]]></title>
    <link>${baseUrl}/articles/${p.id}/</link>
    <guid isPermaLink="true">${baseUrl}/articles/${p.id}/</guid>
    <pubDate>${new Date(p.publishedAt || `${p.date}T09:00:00+09:00`).toUTCString()}</pubDate>
    <description><![CDATA[${p.summary}]]></description>
  </item>`
    )
    .join('\n');

  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>${escHtml(siteConfig.brand)}</title>
  <link>${baseUrl}/</link>
  <description>${escHtml(siteConfig.description)}</description>
  <language>ko</language>
${rssItems}
</channel>
</rss>
`;
  fs.writeFileSync(path.join(siteRoot, 'rss.xml'), rss, 'utf-8');

  // llms.txt (GEO 최적화)
  const llmsLines = [
    `# ${siteConfig.brand}`,
    '',
    `> ${baseUrl}/ — ${siteConfig.tagline}. ${siteConfig.description}`,
    '',
    '## 카테고리',
    ...siteConfig.categories.map((c) => `- ${c.name} (${baseUrl}/#cat-${c.id})`),
    '',
    '## 최신 리포트',
    ...posts.slice(0, 20).map((p) => `- [${p.title}](${baseUrl}/articles/${p.id}/): ${p.summary}`),
  ];
  fs.writeFileSync(path.join(siteRoot, 'llms.txt'), llmsLines.join('\n') + '\n', 'utf-8');
}

async function generateWithGemini(picked, headlines) {
  const existingTitles = existingPosts.slice(0, 35).map((p) => p.title).join(' | ');
  const prompt = `
당신은 ${siteConfig.expertRole}입니다.
독립 전문 미디어 "${siteConfig.brand}"(${siteConfig.siteUrl})에 발행할 구글 SEO 및 AI 검색(GEO: Perplexity, ChatGPT Search, Google AI Overviews) 최적화 심층 실전 리포트 1편을 작성해 주세요.

[오늘 날짜]: ${todayFormatted}
[선정 카테고리]: ${picked.categoryName} (${picked.category})
[핵심 주제]: ${picked.topicSeed}
[작성 관점]: ${picked.angleHint}
[참고할 공식 기관]: ${(siteConfig.agencies || []).join(', ')}
[최근 관련 뉴스 동향 참고(소재 참고용)]:
${headlines.length ? headlines.map((h) => `- ${h}`).join('\n') : '- 최신 공식 제도 및 기준 적용'}

[기존 발행된 글 제목 (중복 및 유사 제목 절대 금지)]:
${existingTitles || '없음'}

[절대 준수 규칙]:
1. 자동차보험이나 타 사이트 링크·브랜드는 절대 언급하지 마세요. 오직 "${siteConfig.brand}"의 해당 주제 전문 콘텐츠만 작성하세요.
2. 근거 없는 허위 법령·허구 통계·가짜 기관명을 지어내지 말고, 대한민국 현행 제도 및 실무 기준을 명확하고 정확하게 설명하세요.
3. title: 검색 클릭률(CTR)과 의도가 명확한 권위 있는 제목 (28~56자, 숫자·연도·핵심 키워드 자연스럽게 포함).
4. id: 영문 소문자·숫자·하이픈(-)만 사용한 3~6단어 URL slug (예: mortgage-refinance-break-even-guide).
5. summary: 2문장(95~140자)의 검색 스니펫용 요약.
6. directAnswer: AI 검색엔진이 그대로 인용할 수 있는 3줄 분량(160~240자)의 핵심 결론.
7. tableHeaders: 비교표 헤더 3개 배열 (참고 형태: ${siteConfig.tableColHint}).
8. tableRows: 4~5개 행 배열({col1, col2, col3}), 구체적 수치·조건·실전 팁 포함.
9. contentHtml: 공백 제외 순수 한국어 2,000자 이상의 심층 본문 HTML.
   - 반드시 3~4개의 <h2> 섹션과 필요한 <h3> 소제목 사용 (<h1> 금지)
   - <div class="notice-box tip"><div class="notice-title">💡 실전 핵심 팁</div><p>...</p></div> 1개 이상 포함
   - <div class="notice-box warning"><div class="notice-title">⚠️ 신청·진행 시 주의사항</div><p>...</p></div> 1개 이상 포함
   - 구체적인 계산 예시, 상황별 시나리오, 단계별 절차를 명확하게 제시
10. checklist: 독자가 바로 점검할 수 있는 실전 체크리스트 4~5개 문장 배열.
11. faqs: 실제 검색자가 자주 묻는 질문 3~4개({question, answer}), 각 답변은 2~3문장.
12. officialRef: 이 주제와 관련해 확인해야 할 공식 기관명 2~3곳(예: 국세청 홈택스, 복지로).
`;

  let candidateModels = [
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-flash-lite-latest',
    'gemini-flash-latest',
  ];

  try {
    const mRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (mRes.ok) {
      const mData = await mRes.json();
      const avail = (mData.models || [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => m.name.replace('models/', ''))
        .filter((n) => n.includes('gemini') && !/-(tts|image|transcribe|embedding|robotics|computer-use)/i.test(n) && !/^gemini-1\./.test(n));
      const prioritized = candidateModels.filter((m) => avail.includes(m));
      const merged = [...new Set([...prioritized, ...avail])].slice(0, 6);
      if (merged.length) candidateModels = merged;
    }
  } catch {}

  let rawText = null;
  let lastErr = null;

  for (const model of candidateModels) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`🤖 [${siteConfig.slug}] Gemini 호출: ${model} (시도 ${attempt})`);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.45,
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  id: { type: 'STRING' },
                  title: { type: 'STRING' },
                  summary: { type: 'STRING' },
                  directAnswer: { type: 'STRING' },
                  keywords: { type: 'ARRAY', items: { type: 'STRING' } },
                  tableHeaders: { type: 'ARRAY', items: { type: 'STRING' } },
                  tableRows: {
                    type: 'ARRAY',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        col1: { type: 'STRING' },
                        col2: { type: 'STRING' },
                        col3: { type: 'STRING' },
                      },
                      required: ['col1', 'col2', 'col3'],
                    },
                  },
                  contentHtml: { type: 'STRING' },
                  checklist: { type: 'ARRAY', items: { type: 'STRING' } },
                  faqs: {
                    type: 'ARRAY',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        question: { type: 'STRING' },
                        answer: { type: 'STRING' },
                      },
                      required: ['question', 'answer'],
                    },
                  },
                  officialRef: { type: 'STRING' },
                },
                required: [
                  'id', 'title', 'summary', 'directAnswer', 'keywords',
                  'tableHeaders', 'tableRows', 'contentHtml', 'checklist', 'faqs', 'officialRef',
                ],
              },
            },
          }),
          signal: AbortSignal.timeout(90000),
        });

        if (res.status === 429 || res.status === 503) {
          const waitMs = attempt * 4000;
          console.warn(`⏳ [${model}] HTTP ${res.status}, ${waitMs}ms 후 재시도...`);
          await sleep(waitMs);
          continue;
        }
        if (!res.ok) {
          const errTxt = await res.text();
          throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
        }

        const data = await res.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          rawText = text;
          break;
        }
        throw new Error('빈 응답 반환');
      } catch (e) {
        lastErr = e;
        console.warn(`⚠️ [${model}] 실패: ${e.message}`);
        if (attempt < 2) await sleep(2000);
      }
    }
    if (rawText) break;
  }

  if (!rawText) {
    throw lastErr || new Error('모든 Gemini 모델 호출 실패');
  }
  return safeJsonParse(rawText);
}

async function main() {
  if (rerenderOnly) {
    for (const p of existingPosts) {
      const htmlPath = path.join(siteRoot, 'articles', p.id, 'index.html');
      if (!fs.existsSync(htmlPath)) continue;
      let bodyHtml = p.contentHtml || '';
      if (!bodyHtml) {
        const oldHtml = fs.readFileSync(htmlPath, 'utf-8');
        const m = oldHtml.match(/<!-- ARTICLE_CONTENT_START -->([\s\S]*?)<!-- ARTICLE_CONTENT_END -->/);
        bodyHtml = m ? m[1].replace(/<div class="ad-slot-wrap"[\s\S]*?<\/div>\s*<\/div>/g, '').trim() : '';
      }
      fs.writeFileSync(htmlPath, renderArticlePage({ ...p, contentHtml: bodyHtml }, existingPosts), 'utf-8');
    }
    renderHubIndex(existingPosts);
    updateFeeds(existingPosts);
    console.log(`✅ [${siteConfig.domain}] 재렌더링 완료 (${existingPosts.length}편)`);
    return;
  }

  const picked = pickCategoryAndTopic();
  const headlines = await fetchRssHeadlines(siteConfig.rssQuery);
  const generated = await generateWithGemini(picked, headlines);

  const existingSlugs = new Set(existingPosts.map((p) => p.id));
  let slug = (generated.id || `${siteConfig.slug}-guide-${Date.now()}`)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!slug || existingSlugs.has(slug)) {
    slug = `${slug || siteConfig.slug}-${Date.now().toString().slice(-4)}`;
  }

  const postEntry = {
    id: slug,
    date: todayIso,
    publishedAt: nowIsoKst,
    formattedDate: todayFormatted,
    category: picked.category,
    categoryName: picked.categoryName,
    topicIndex: picked.topicIndex,
    title: generated.title,
    summary: generated.summary,
    directAnswer: generated.directAnswer,
    keywords: generated.keywords || [],
    tableHeaders: generated.tableHeaders || [],
    tableRows: generated.tableRows || [],
    contentHtml: generated.contentHtml || '',
    checklist: generated.checklist || [],
    faqs: generated.faqs || [],
    officialRef: generated.officialRef || '',
    url: `/articles/${slug}/`,
  };

  const metaEntry = { ...postEntry };
  delete metaEntry.contentHtml;
  const updatedPosts = [metaEntry, ...existingPosts.filter((p) => p.id !== slug)];

  const outDir = path.join(siteRoot, 'articles', slug);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), renderArticlePage(postEntry, updatedPosts), 'utf-8');

  fs.writeFileSync(postsPath, JSON.stringify(updatedPosts, null, 2), 'utf-8');
  renderHubIndex(updatedPosts);
  updateFeeds(updatedPosts);

  console.log(`🎉 [${siteConfig.domain}] 발행 생성 완료: ${postEntry.title}`);
  console.log(`🔗 ${siteConfig.siteUrl}/articles/${slug}/ (총 ${updatedPosts.length}편)`);
}

main().catch((err) => {
  console.error('❌ 생성 실패:', err);
  process.exit(1);
});
