import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pickDailySource } from './collect_sources.mjs';
import { renderAccidentDiagramHtml, inferDiagramType } from './render_diagram.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const caseRoot = path.resolve(__dirname, '..');
const parentRoot = path.resolve(caseRoot, '..');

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

loadEnv(path.join(caseRoot, '.env'));
loadEnv(path.join(parentRoot, '.env'));

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('❌ GEMINI_API_KEY가 설정되지 않았습니다.');
  process.exit(1);
}

const args = process.argv.slice(2);
const forceRun = args.includes('--force');
const rerenderOnly = args.includes('--rerender');
const catArg = args.find((a) => a.startsWith('--category='))?.split('=')[1] || null;

const casesPath = path.join(caseRoot, 'data', 'cases.json');
const configPath = path.join(caseRoot, 'data', 'case_config.json');
const siteConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

let existingCases = [];
try {
  if (fs.existsSync(casesPath)) {
    existingCases = JSON.parse(fs.readFileSync(casesPath, 'utf-8'));
  }
} catch {
  existingCases = [];
}

// KST 오늘 날짜
const now = new Date();
const kst = new Date(now.getTime() + (now.getTimezoneOffset() + 540) * 60000);
const yyyy = kst.getFullYear();
const mm = String(kst.getMonth() + 1).padStart(2, '0');
const dd = String(kst.getDate()).padStart(2, '0');
const todayIso = `${yyyy}-${mm}-${dd}`;
const todayFormatted = `${yyyy}년 ${Number(mm)}월 ${Number(dd)}일`;

if (!forceRun && !rerenderOnly && existingCases.some((c) => c.date === todayIso)) {
  const existing = existingCases.find((c) => c.date === todayIso);
  console.log('CASE_RESULT_JSON:' + JSON.stringify({
    status: 'already_published',
    date: todayIso,
    id: existing.id,
    title: existing.title,
    url: `${siteConfig.siteUrl}/cases/${existing.id}/`,
  }));
  process.exit(0);
}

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
  return JSON.parse(cleaned);
}

async function generateWithGemini(sourceBundle) {
  const existingTitles = existingCases.slice(0, 20).map((c) => c.title).join(' | ');
  const prompt = `
당신은 대한민국 자동차보험 및 교통사고 손해사정·과실비율 전문 에디터입니다.
아래 실제 수집 원문 자료를 근거로 오늘의 "${siteConfig.siteName}" 데일리 리포트 1건을 작성해 주세요.

[수집 출처 정보]
- 분류: ${sourceBundle.categoryName} (${sourceBundle.category})
- 출처 라벨: ${sourceBundle.sourceLabel}
- 원문 제목: ${sourceBundle.sourceTitle}
- 원문 링크: ${sourceBundle.sourceUrl}

[수집된 실제 원문 내용]
${sourceBundle.rawFacts}

[기존 발행 제목 (중복 금지)]
${existingTitles || '없음'}

[작성 규칙 — 반드시 준수]
1. 반드시 위 [수집된 실제 원문 내용]과 손해보험협회 과실비율 인정기준을 바탕으로 사실에 근거해 작성하고, 근거 없는 허구 판결번호나 거짓 통계를 지어내지 마세요.
2. title은 "[오늘의 과실비율 쟁점] ..." 형식으로 검색 클릭률과 쟁점이 한눈에 드러나는 명확한 제목(30~58자)으로 작성하세요.
3. id는 영문 소문자, 숫자, 하이픈만 사용한 고유 URL slug(3~6단어, 예: lane-change-rear-straight-fault-70-30)로 만드세요.
4. vehicleA와 faultRatioA, vehicleB와 faultRatioB는 대표 분쟁 비율(합계 100, 예: A=30, B=70)을 숫자로 제시하세요.
5. tableRows는 정확히 3~5개 행으로 구성해 [핵심 상황 / 과실 비율 / 보험사 대응 팁] 표로 구조화하세요:
   - 1행: 기본 적용 상황 및 기본 과실비율
   - 2~4행: 가감(수정) 요소별 과실 변동 상황(예: 방향지시등 미점등, 급진로변경, 실선 침범, 블랙박스 입증 등)과 구체적인 보험사 대응 팁
6. contentHtml은 <div class="geo-summary-box">3줄 요약</div>, <h2>쟁점 분석</h2>, <h2>가감 요소 및 판례 포인트</h2>, <div class="notice-box tip">실전 보험사 대응 체크리스트</div> 등을 포함해 가독성 높게 작성하세요. (별도 텍스트 광고 배너나 비교견적 링크 버튼은 본문에 넣지 마세요.)
7. faqs는 실제 운전자가 검색하는 질문 3~4개와 명쾌한 답변으로 작성하세요.
`;

  let candidateModels = ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-pro'];
  try {
    const mRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, { signal: AbortSignal.timeout(10000) });
    if (mRes.ok) {
      const mData = await mRes.json();
      const avail = (mData.models || [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => m.name.replace('models/', ''))
        .filter((n) => n.includes('gemini') && !n.includes('tts') && !n.includes('image') && !n.includes('embedding'));
      candidateModels = [...new Set([...candidateModels.filter((m) => avail.includes(m)), ...avail])].slice(0, 6);
    }
  } catch {}
  let rawText = null;
  let lastErr = null;

  for (const model of candidateModels) {
    try {
      console.log(`🤖 Gemini 모델 시도: ${model}`);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                title: { type: 'STRING' },
                summary: { type: 'STRING' },
                keywords: { type: 'STRING' },
                vehicleA: { type: 'STRING' },
                faultRatioA: { type: 'INTEGER' },
                vehicleB: { type: 'STRING' },
                faultRatioB: { type: 'INTEGER' },
                diagramType: {
                  type: 'STRING',
                  description: 'intersection_signal, lane_change, rear_end, left_turn, roundabout, parking_lot, crosswalk 중 사고형태에 가장 가까운 1개',
                },
                diagramCaption: { type: 'STRING', description: '사고형태 도해도 아래에 표시할 A/B 진행방향 1줄 설명' },
                coreSituation: { type: 'STRING' },
                insurerTip: { type: 'STRING' },
                tableRows: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      situation: { type: 'STRING' },
                      faultRatio: { type: 'STRING' },
                      insurerTip: { type: 'STRING' },
                    },
                    required: ['situation', 'faultRatio', 'insurerTip'],
                  },
                },
                contentHtml: { type: 'STRING' },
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
              },
              required: [
                'id', 'title', 'summary', 'keywords',
                'vehicleA', 'faultRatioA', 'vehicleB', 'faultRatioB',
                'diagramType', 'diagramCaption',
                'coreSituation', 'insurerTip', 'tableRows', 'contentHtml', 'faqs',
              ],
            },
          },
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        const errBody = await res.text();
        console.warn(`⚠️ [${model}] HTTP ${res.status}: ${errBody.slice(0, 180)}`);
        lastErr = new Error(`Gemini HTTP ${res.status}: ${errBody.slice(0, 200)}`);
        continue;
      }
      const data = await res.json();
      rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) break;
    } catch (e) {
      console.warn(`⚠️ [${model}] 예외: ${e.message}`);
      lastErr = e;
    }
  }

  if (!rawText) throw lastErr || new Error('Gemini 호출 실패');
  return safeJsonParse(rawText);
}

function buildStructuredTableHtml(rows = []) {
  const trs = rows
    .map(
      (r) => `
          <tr>
            <td><strong>${escHtml(r.situation)}</strong></td>
            <td><span class="badge-ratio">${escHtml(r.faultRatio)}</span></td>
            <td>${escHtml(r.insurerTip)}</td>
          </tr>`
    )
    .join('\n');

  return `
      <h2>핵심 상황 · 과실 비율 · 보험사 대응 팁 요약표</h2>
      <div class="geo-table-wrapper">
        <table>
          <thead>
            <tr>
              <th style="width:32%">핵심 상황</th>
              <th style="width:22%">과실 비율</th>
              <th style="width:46%">보험사 대응 팁</th>
            </tr>
          </thead>
          <tbody>
${trs}
          </tbody>
        </table>
      </div>`;
}

function renderAdSlotHtml() {
  return `
      <div class="ad-slot-wrap" aria-label="광고 영역">
        <div class="ad-slot">
          <span class="ad-slot-label">AD</span>
          <ins class="adsbygoogle"
               style="display:block;width:100%"
               data-ad-client="${siteConfig.adsenseClient}"
               data-ad-slot="1904271666"
               data-ad-format="auto"
               data-full-width-responsive="true"></ins>
          <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
        </div>
      </div>`;
}

function renderPromoBannerHtml(variant = 'light') {
  const isOrange = variant === 'orange';
  const name = isOrange ? 'adalba-banner-orange' : 'adalba-banner-light';
  const height = isOrange ? 297 : 479;
  const alt = isOrange
    ? '내 보험료 타사대비 적절할까요? 내 자동차보험료 확인하기 - AXA손해보험, DB손해보험, 한화손해보험, 현대해상, 흥국화재 손해보험협회 심의필 제178861호'
    : '내 보험료 타사대비 적절한지 궁금하시나요? 내 자동차보험료 알아보기 확인하기 - AXA손해보험, DB손해보험, 한화손해보험, 현대해상, 흥국화재 손해보험협회 심의필 제178808호';
  return `
      <div class="promo-banner-wrap">
        <a href="${siteConfig.ctaUrl}" target="_blank" rel="noopener noreferrer" class="promo-banner-link" aria-label="내 자동차보험료 확인하기">
          <picture>
            <source srcset="/assets/img/${name}.webp" type="image/webp" />
            <img src="/assets/img/${name}.png" width="1600" height="${height}" loading="lazy" decoding="async" alt="${escHtml(alt)}" class="promo-banner-img" />
          </picture>
        </a>
      </div>`;
}

function normalizeRatio(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 50;
}

function renderCasePage(item) {
  const ratioA = normalizeRatio(item.faultRatioA);
  const ratioB = 100 - ratioA;

  const faqSchema = (item.faqs || []).map((f) => ({
    '@type': 'Question',
    name: f.question,
    acceptedAnswer: { '@type': 'Answer', text: f.answer },
  }));

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: item.title,
      description: item.summary,
      keywords: item.keywords,
      image: `${siteConfig.siteUrl}/assets/img/adalba-banner-light.png`,
      datePublished: `${item.date}T09:00:00+09:00`,
      dateModified: `${item.date}T09:00:00+09:00`,
      author: { '@type': 'Organization', name: siteConfig.brandShort, url: siteConfig.mainSiteUrl },
      publisher: { '@type': 'Organization', name: siteConfig.brandShort, url: siteConfig.mainSiteUrl },
      mainEntityOfPage: { '@type': 'WebPage', '@id': `${siteConfig.siteUrl}/cases/${item.id}/` },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqSchema,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '오늘의 과실비율 쟁점', item: `${siteConfig.siteUrl}/` },
        { '@type': 'ListItem', position: 2, name: item.categoryName, item: `${siteConfig.siteUrl}/` },
        { '@type': 'ListItem', position: 3, name: item.title, item: `${siteConfig.siteUrl}/cases/${item.id}/` },
      ],
    },
  ];

  const faqHtml = (item.faqs || [])
    .map(
      (f) => `
      <div class="faq-item">
        <div class="faq-question">Q. ${escHtml(f.question)}</div>
        <div class="faq-answer">${escHtml(f.answer)}</div>
      </div>`
    )
    .join('\n');

  const tableHtml = buildStructuredTableHtml(item.tableRows);
  const cleanBodyHtml = String(item.contentHtml || '').replace(/<div class="intext-cta-banner">[\s\S]*?<\/div>/gi, '').trim();

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <title>${escHtml(item.title)} | ${escHtml(siteConfig.brandShort)}</title>
  <meta name="description" content="${escHtml(item.summary)}" />
  <meta name="keywords" content="${escHtml(item.keywords)}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />
  <meta name="naver-site-verification" content="1bb18c9dbf68d9f54ba7c9809bfdcee748944eed" />
  <meta name="google-adsense-account" content="${siteConfig.adsenseClient}" />
  <link rel="canonical" href="${siteConfig.siteUrl}/cases/${item.id}/" />

  <meta property="og:type" content="article" />
  <meta property="og:locale" content="ko_KR" />
  <meta property="og:site_name" content="${escHtml(siteConfig.siteName)}" />
  <meta property="og:url" content="${siteConfig.siteUrl}/cases/${item.id}/" />
  <meta property="og:title" content="${escHtml(item.title)}" />
  <meta property="og:description" content="${escHtml(item.summary)}" />
  <meta property="og:image" content="${siteConfig.siteUrl}/assets/img/adalba-banner-light.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escHtml(item.title)}" />
  <meta name="twitter:description" content="${escHtml(item.summary)}" />
  <meta name="twitter:image" content="${siteConfig.siteUrl}/assets/img/adalba-banner-light.png" />

  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" crossorigin />
  <link rel="stylesheet" href="/assets/css/style.css?v=20261126-2" />
  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${siteConfig.adsenseClient}" crossorigin="anonymous"></script>

  <script type="application/ld+json">
  ${JSON.stringify(jsonLd, null, 2)}
  </script>
</head>
<body>
  <header class="site-nav">
    <div class="nav-container">
      <div class="nav-row">
        <a href="/" class="nav-brand">
          <div class="nav-logo-box">%</div>
          <span class="nav-brand-title">오늘의 과실비율 쟁점</span>
          <span class="nav-brand-sub">case.direct-car.co.kr</span>
        </a>
        <nav class="nav-links">
          <a href="/" class="nav-link active">과실비율 리포트</a>
          <a href="${siteConfig.mainSiteUrl}/posts/" class="nav-link">보험정보 칼럼</a>
          <a href="${siteConfig.affordUrl}/" class="nav-link">카푸어 판독기</a>
        </nav>
        <button id="mobileMenuToggle" class="mobile-menu-toggle" aria-label="메뉴 열기">
          <svg width="24" height="24" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>
        </button>
      </div>
    </div>
    <div id="mobileMenu" class="mobile-menu">
      <a href="/" class="mobile-nav-link active">과실비율 리포트</a>
      <a href="${siteConfig.mainSiteUrl}/posts/" class="mobile-nav-link">보험정보 칼럼</a>
      <a href="${siteConfig.affordUrl}/" class="mobile-nav-link">카푸어 판독기</a>
    </div>
  </header>

  <article class="article-container">
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="/">오늘의 과실비율 쟁점</a> &gt;
      <span>${escHtml(item.categoryName)}</span> &gt;
      <span>${escHtml(item.formattedDate)}</span>
    </nav>

    <header class="article-header">
      <div class="article-meta-tags">
        <span class="badge-cat">${escHtml(item.categoryName)}</span>
        <span class="badge-ratio">기준 과실 ${ratioA} : ${ratioB}</span>
        <span class="badge-tag">${escHtml(item.sourceLabel)}</span>
      </div>
      <h1 class="article-title">${escHtml(item.title)}</h1>
      <div class="article-meta-info">
        <span>${escHtml(item.formattedDate)}</span>
        <span>다이렉트자동차보험파트너 분쟁·판례 리서치</span>
      </div>
    </header>

    <section class="article-body">
      <div class="ratio-scoreboard">
        <div class="ratio-labels">
          <span class="ratio-a">A (${escHtml(item.vehicleA)}): ${ratioA}%</span>
          <span class="ratio-b">B (${escHtml(item.vehicleB)}): ${ratioB}%</span>
        </div>
        <div class="ratio-bar">
          <div class="ratio-fill-a" style="width:${ratioA}%"></div>
          <div class="ratio-fill-b" style="width:${ratioB}%"></div>
        </div>
      </div>

      ${renderAccidentDiagramHtml(item)}

      ${tableHtml}

      ${renderPromoBannerHtml('light')}
      ${renderAdSlotHtml()}

      <!-- CASE_CONTENT_START -->
      ${cleanBodyHtml}
      <!-- CASE_CONTENT_END -->

      <div class="source-callout">
        <strong>참고 원문 출처:</strong> ${escHtml(item.sourceTitle)}
        (<a href="${escHtml(item.sourceUrl)}" target="_blank" rel="noopener noreferrer nofollow">원문 보기 ↗</a>)
      </div>

      ${renderPromoBannerHtml('orange')}
      ${renderAdSlotHtml()}

      <div class="geo-faq-section">
        <h3 class="geo-faq-title">자주 묻는 질문 (FAQ)</h3>
        ${faqHtml}
      </div>

      <div class="compliance-box">
        <p>※ 해당 광고물은 한화손보, 흥국화재, 현대해상, KB손보, DB손보, AXA손보, 하나손보의 공동 광고물입니다.</p>
        <p>※ 보험계약 체결 전 반드시 상품설명서 및 약관을 확인하시기 바라며, 본 사례 해설은 참고용 정보로 실제 과실 판정은 사고 정황·블랙박스 증거에 따라 달라질 수 있습니다.</p>
        <p>※ 이 보험계약은 예금자보호법에 따라 해약환급금(또는 만기 시 보험금)에 기타지급금을 합한 금액이 1인당 “1억원까지”(본 보험회사의 여타 보호 상품과 합산) 보호됩니다.</p>
      </div>
    </section>
  </article>

  <footer class="site-footer">
    <div class="footer-container">
      <div class="footer-top">
        <div class="footer-brand">다이렉트자동차보험파트너 | 오늘의 과실비율 쟁점</div>
        <div>제휴사: 한화손보 · 흥국화재 · 현대해상 · KB손보 · DB손보 · AXA손보 · 하나손보</div>
      </div>
      <div class="footer-bottom">
        <div><strong>다이렉트자동차보험파트너</strong> | 대표자 : 김승규 | 사업자등록번호 : 265-19-00725 | 서울특별시 중구 퇴계로34길 16, 5층 2호(필동1가)</div>
        <div>Copyright ⓒ DirectCarPlus. All rights Reserved.</div>
      </div>
    </div>
  </footer>

  <script src="/assets/js/app.js?v=20261126"></script>
</body>
</html>
`;
}

function updateHubIndex(cases) {
  const indexPath = path.join(caseRoot, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf-8');

  if (cases.length > 0) {
    const latest = cases[0];
    const tablePreviewRows = (latest.tableRows || []).slice(0, 3).map(
      (r) => `
          <tr>
            <td><strong>${escHtml(r.situation)}</strong></td>
            <td><span class="badge-ratio">${escHtml(r.faultRatio)}</span></td>
            <td>${escHtml(r.insurerTip)}</td>
          </tr>`
    ).join('\n');

    const featuredHtml = `
    <div class="featured-card">
      <div class="featured-top">
        <span class="featured-pill">오늘의 과실비율 쟁점 · ${escHtml(latest.date)}</span>
        <span class="badge-cat">${escHtml(latest.categoryName)}</span>
      </div>
      <h2 class="featured-title"><a href="/cases/${latest.id}/">${escHtml(latest.title)}</a></h2>
      <p class="featured-summary">${escHtml(latest.summary)}</p>
      <div class="ratio-scoreboard">
        <div class="ratio-labels">
          <span class="ratio-a">A (${escHtml(latest.vehicleA)}): ${latest.faultRatioA}%</span>
          <span class="ratio-b">B (${escHtml(latest.vehicleB)}): ${latest.faultRatioB}%</span>
        </div>
        <div class="ratio-bar">
          <div class="ratio-fill-a" style="width:${latest.faultRatioA}%"></div>
          <div class="ratio-fill-b" style="width:${latest.faultRatioB}%"></div>
        </div>
      </div>
      ${renderAccidentDiagramHtml(latest)}
      <div class="geo-table-wrapper">
        <table>
          <thead>
            <tr>
              <th>핵심 상황</th>
              <th>과실 비율</th>
              <th>보험사 대응 팁</th>
            </tr>
          </thead>
          <tbody>
${tablePreviewRows}
          </tbody>
        </table>
      </div>
      <div style="text-align:right; margin-top:12px;">
        <a href="/cases/${latest.id}/" class="btn-header-cta">전체 분석 및 대응 팁 자세히 보기 →</a>
      </div>
    </div>`;

    const fsMarker = '<!-- FEATURED_CASE_START -->';
    const feMarker = '<!-- FEATURED_CASE_END -->';
    const fsIdx = html.indexOf(fsMarker);
    const feIdx = html.indexOf(feMarker);
    if (fsIdx !== -1 && feIdx !== -1) {
      html = html.slice(0, fsIdx + fsMarker.length) + '\n' + featuredHtml + '\n  ' + html.slice(feIdx);
    }
  }

  const cardsHtml = cases
    .map(
      (c) => `
      <article class="case-card" data-category="${escHtml(c.category)}">
        <div>
          <div class="card-top">
            <span class="badge-cat">${escHtml(c.categoryName)}</span>
            <span class="badge-ratio">${c.faultRatioA} : ${c.faultRatioB}</span>
            <span class="card-date">${escHtml(c.date)}</span>
          </div>
          <h3 class="card-title"><a href="/cases/${c.id}/">${escHtml(c.title)}</a></h3>
          <p class="card-summary">${escHtml(c.summary)}</p>
        </div>
        <div class="card-footer">
          <a href="/cases/${c.id}/">핵심 상황·대응 팁 보기</a>
          <span>→</span>
        </div>
      </article>`
    )
    .join('\n');

  const csMarker = '<!-- CASES_CONTAINER_START -->';
  const ceMarker = '<!-- CASES_CONTAINER_END -->';
  const csIdx = html.indexOf(csMarker);
  const ceIdx = html.indexOf(ceMarker);
  if (csIdx !== -1 && ceIdx !== -1) {
    html = html.slice(0, csIdx + csMarker.length) + '\n' + cardsHtml + '\n    ' + html.slice(ceIdx);
  }

  fs.writeFileSync(indexPath, html, 'utf-8');
}

function updateFeeds(cases) {
  const baseUrl = siteConfig.siteUrl;

  // sitemap.xml
  let sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  sitemap += `  <url>\n    <loc>${baseUrl}/</loc>\n    <lastmod>${todayIso}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>\n`;
  for (const c of cases) {
    sitemap += `  <url>\n    <loc>${baseUrl}/cases/${c.id}/</loc>\n    <lastmod>${c.date || todayIso}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.85</priority>\n  </url>\n`;
  }
  sitemap += `</urlset>\n`;
  fs.writeFileSync(path.join(caseRoot, 'sitemap.xml'), sitemap, 'utf-8');

  // rss.xml
  const rssItems = cases
    .slice(0, 30)
    .map(
      (c) => `  <item>
    <title><![CDATA[${c.title}]]></title>
    <link>${baseUrl}/cases/${c.id}/</link>
    <guid isPermaLink="true">${baseUrl}/cases/${c.id}/</guid>
    <pubDate>${new Date(`${c.date}T09:00:00+09:00`).toUTCString()}</pubDate>
    <description><![CDATA[${c.summary}]]></description>
  </item>`
    )
    .join('\n');
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>${escHtml(siteConfig.siteName)}</title>
  <link>${baseUrl}/</link>
  <description>손해보험협회 분쟁심의 결정례·최신 교통 판례·화제 사고 유형 매일 분석</description>
  <language>ko</language>
${rssItems}
</channel>
</rss>
`;
  fs.writeFileSync(path.join(caseRoot, 'rss.xml'), rss, 'utf-8');

  // llms.txt
  const llmsLines = [
    `# ${siteConfig.siteName}`,
    '',
    `> ${baseUrl}/ — 매일 발행되는 자동차사고 과실비율 쟁점 리포트 (분심위 결정례 · 최신 교통 판례 · 화제 사고 유형)`,
    '',
    '## 최근 리포트',
    ...cases.slice(0, 15).map((c) => `- [${c.title}](${baseUrl}/cases/${c.id}/): ${c.summary}`),
  ];
  fs.writeFileSync(path.join(caseRoot, 'llms.txt'), llmsLines.join('\n') + '\n', 'utf-8');
}

async function main() {
  if (rerenderOnly) {
    for (const c of existingCases) {
      const htmlPath = path.join(caseRoot, 'cases', c.id, 'index.html');
      if (!fs.existsSync(htmlPath)) continue;
      const oldHtml = fs.readFileSync(htmlPath, 'utf-8');
      let bodyHtml = c.contentHtml || '';
      if (!bodyHtml) {
        const mMarker = oldHtml.match(/<!-- CASE_CONTENT_START -->([\s\S]*?)<!-- CASE_CONTENT_END -->/);
        const mFallback = oldHtml.match(/<\/table>\s*<\/div>\s*([\s\S]*?)\s*<div class="source-callout">/);
        bodyHtml = (mMarker ? mMarker[1] : (mFallback ? mFallback[1] : '')).trim();
      }
      fs.writeFileSync(htmlPath, renderCasePage({ ...c, contentHtml: bodyHtml }), 'utf-8');
    }
    updateHubIndex(existingCases);
    updateFeeds(existingCases);
    console.log('CASE_RESULT_JSON:' + JSON.stringify({ status: 'rerendered', totalCases: existingCases.length }));
    return;
  }

  const sourceBundle = await pickDailySource(existingCases, catArg);
  const generated = await generateWithGemini(sourceBundle);

  const existingSlugs = new Set(existingCases.map((c) => c.id));
  let slug = (generated.id || `fault-case-${todayIso}`)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!slug || existingSlugs.has(slug)) {
    slug = `${slug || 'fault-case'}-${todayIso.replace(/-/g, '')}`;
  }
  if (existingSlugs.has(slug)) {
    slug = `${slug}-${Date.now().toString().slice(-4)}`;
  }

  const ratioA = normalizeRatio(generated.faultRatioA);
  const ratioB = 100 - ratioA;

  const caseEntry = {
    id: slug,
    date: todayIso,
    formattedDate: todayFormatted,
    category: sourceBundle.category,
    categoryName: sourceBundle.categoryName,
    sourceId: sourceBundle.sourceId,
    sourceLabel: sourceBundle.sourceLabel,
    sourceTitle: sourceBundle.sourceTitle,
    sourceUrl: sourceBundle.sourceUrl,
    title: generated.title,
    summary: generated.summary,
    keywords: generated.keywords,
    vehicleA: generated.vehicleA,
    faultRatioA: ratioA,
    vehicleB: generated.vehicleB,
    faultRatioB: ratioB,
    diagramType: inferDiagramType({ ...generated, title: generated.title, sourceTitle: sourceBundle.sourceTitle }),
    diagramCaption: generated.diagramCaption || generated.coreSituation,
    coreSituation: generated.coreSituation,
    insurerTip: generated.insurerTip,
    tableRows: generated.tableRows,
    contentHtml: generated.contentHtml,
    faqs: generated.faqs,
    url: `/cases/${slug}/`,
  };

  const outDir = path.join(caseRoot, 'cases', slug);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), renderCasePage(caseEntry), 'utf-8');

  const metaEntry = { ...caseEntry };
  delete metaEntry.contentHtml;
  const updatedCases = [metaEntry, ...existingCases.filter((c) => c.id !== slug)];
  fs.writeFileSync(casesPath, JSON.stringify(updatedCases, null, 2), 'utf-8');

  updateHubIndex(updatedCases);
  updateFeeds(updatedCases);

  console.log('CASE_RESULT_JSON:' + JSON.stringify({
    status: 'ok',
    date: todayIso,
    category: caseEntry.categoryName,
    id: slug,
    title: caseEntry.title,
    ratio: `${ratioA}:${ratioB}`,
    sourceTitle: caseEntry.sourceTitle,
    url: `${siteConfig.siteUrl}/cases/${slug}/`,
    totalCases: updatedCases.length,
  }));
}

main().catch((err) => {
  console.error('❌ 생성 실패:', err);
  console.log('CASE_RESULT_JSON:' + JSON.stringify({ status: 'error', message: err.message }));
  process.exit(1);
});
