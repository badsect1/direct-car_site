// collect_sources.mjs
// 손해보험협회 과실비율정보포털(accident.knia.or.kr) + 최신 교통 판례/커뮤니티 화제 사고 RSS 수집기

function decodeHtmlEntities(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function stripTags(html = '') {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchText(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

function extractKniaContentSection(html) {
  const rawAfterNav = html.includes('<!-- //header -->')
    ? html.split('<!-- //header -->').slice(1).join(' ')
    : html;
  const clean = stripTags(rawAfterNav);
  const arrowEnd = clean.indexOf('(4시간)] -->');
  const sliced = arrowEnd !== -1 ? clean.slice(arrowEnd + '(4시간)] -->'.length) : clean;
  const sitIdx = sliced.indexOf('사고 상황');
  const start = sitIdx !== -1 ? Math.max(0, sitIdx - 40) : 0;
  const footerIdx = sliced.indexOf('Copyrightⓒ');
  const end = footerIdx > start ? Math.min(footerIdx, start + 3500) : start + 3500;
  return sliced.slice(start, end).trim();
}

async function collectKniaCommitteePool() {
  const candidates = [];

  // 1. 손해보험협회 비정형 과실비율(분쟁심의위원회 심의사례 참고기준) 목록
  try {
    const res = await fetch('https://accident.knia.or.kr/selectSpecialList', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent': 'Mozilla/5.0',
      },
      body: '{}',
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const list = await res.json();
      for (const item of list) {
        if (!item.chartNo) continue;
        candidates.push({
          sourceId: `knia-special-${item.chartNo}`,
          sourceType: 'committee',
          sourceLabel: `손해보험협회 분쟁심의 비정형 기준 (${item.chartNo})`,
          sourceTitle: `[분심위 비정형 기준 ${item.chartNo}] ${item.acdNtty || ''}`.trim(),
          sourceUrl: `https://accident.knia.or.kr/special-content?chartNo=${encodeURIComponent(item.chartNo)}`,
          fetchDetail: async () => {
            const html = await fetchText(`https://accident.knia.or.kr/special-content?chartNo=${encodeURIComponent(item.chartNo)}`);
            return extractKniaContentSection(html);
          },
        });
      }
    }
  } catch (e) {
    console.warn('⚠️ KNIA selectSpecialList 조회 실패:', e.message);
  }

  // 2. 손해보험협회 최빈도 분쟁 과실도표 Top 20
  try {
    const res = await fetch('https://accident.knia.or.kr/selectRankList', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent': 'Mozilla/5.0',
      },
      body: '{}',
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const list = await res.json();
      for (const item of list) {
        if (!item.chartNo) continue;
        const chartType = item.acdNttySeCode2 === '3' ? 3 : item.acdNttySeCode2 === '1' ? 1 : 1;
        candidates.push({
          sourceId: `knia-rank-${item.chartNo}`,
          sourceType: 'committee',
          sourceLabel: `손해보험협회 과실비율 인정기준 (${item.chartNo})`,
          sourceTitle: `[도표 ${item.chartNo}] ${item.acdNtty || ''} - ${item.acdNtty2 || ''}`.trim(),
          sourceUrl: `https://accident.knia.or.kr/myaccident-content?chartNo=${encodeURIComponent(item.chartNo)}&chartType=${chartType}`,
          fetchDetail: async () => {
            const html = await fetchText(`https://accident.knia.or.kr/myaccident-content?chartNo=${encodeURIComponent(item.chartNo)}&chartType=${chartType}`);
            return extractKniaContentSection(html);
          },
        });
      }
    }
  } catch (e) {
    console.warn('⚠️ KNIA selectRankList 조회 실패:', e.message);
  }

  return candidates;
}

function parseRssItems(xmlText) {
  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(xmlText))) {
    const block = m[1];
    const pick = (tag) => {
      const r = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
      if (!r) return '';
      return decodeHtmlEntities(r[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim();
    };
    const title = pick('title');
    const link = pick('link');
    const pubDate = pick('pubDate');
    const desc = stripTags(pick('description'));
    const source = pick('source');
    if (title && link) {
      items.push({ title, link, pubDate, desc, source });
    }
  }
  return items;
}

async function collectNewsPool(category) {
  const query =
    category === 'precedent'
      ? '손해보험협회 분쟁심의 OR 교통사고 과실비율 판례'
      : '과실비율 논란 OR 한문철 과실비율 OR 보배드림 사고';
  const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ko&gl=KR&ceid=KR:ko`;
  const candidates = [];

  try {
    const xml = await fetchText(rssUrl);
    const caseRe = /판결|선고|역주행|급선회|추돌|교차로|주차장|신호위반|우회전|좌회전|진로변경|보행자|킥보드|전동휠|중앙선|과실비율/;
    const items = parseRssItems(xml).sort((a, b) => Number(caseRe.test(b.title)) - Number(caseRe.test(a.title)));
    for (const it of items) {
      // 제목 정규화해 sourceId 생성
      const key = it.title.replace(/\s+-\s+[^-]+$/, '').trim();
      const hash = Buffer.from(key, 'utf8').toString('base64url').slice(0, 18);
      candidates.push({
        sourceId: `${category}-${hash}`,
        sourceType: category,
        sourceLabel: category === 'precedent' ? `최신 교통 판례·심의 (${it.source || '뉴스'})` : `화제 사고 사례 (${it.source || '커뮤니티 이슈'})`,
        sourceTitle: it.title,
        sourceUrl: it.link,
        publishedAt: it.pubDate,
        fetchDetail: async () => {
          // 관련 공식 KNIA 참고 사례 1건을 함께 제공해 과실비율 수치 정확성 보강
          let kniaRef = '';
          try {
            const rankRes = await fetch('https://accident.knia.or.kr/selectRankList', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
              body: '{}',
              signal: AbortSignal.timeout(10000),
            });
            if (rankRes.ok) {
              const ranks = await rankRes.json();
              const matched = ranks.find((r) =>
                key.includes('진로') || key.includes('차선') ? r.chartNo.includes('43') :
                key.includes('추돌') || key.includes('급정거') ? r.chartNo.includes('41') :
                key.includes('교차로') || key.includes('좌회전') ? r.chartNo.includes('12') || r.chartNo.includes('16') :
                key.includes('주차') ? r.chartNo.includes('51') : false
              ) || ranks[0];
              if (matched?.chartNo) {
                const detailHtml = await fetchText(`https://accident.knia.or.kr/myaccident-content?chartNo=${encodeURIComponent(matched.chartNo)}&chartType=1`);
                kniaRef = `\n\n[손해보험협회 참고 인정기준 도표 ${matched.chartNo}]\n${extractKniaContentSection(detailHtml).slice(0, 1500)}`;
              }
            }
          } catch {}
          return `기사 제목: ${it.title}\n발행일: ${it.pubDate}\n출처: ${it.source || '언론 보도'}\n요약 내용: ${it.desc}${kniaRef}`;
        },
      });
    }
  } catch (e) {
    console.warn(`⚠️ ${category} RSS 수집 실패:`, e.message);
  }
  return candidates;
}

export async function pickDailySource(existingCases = [], preferredCategory = null) {
  const usedIds = new Set(existingCases.map((c) => c.sourceId).filter(Boolean));
  const rotation = ['committee', 'precedent', 'community'];
  const startIdx = existingCases.length % rotation.length;
  const order = preferredCategory
    ? [preferredCategory, ...rotation.filter((c) => c !== preferredCategory)]
    : [...rotation.slice(startIdx), ...rotation.slice(0, startIdx)];

  const categoryNames = {
    committee: '분심위 결정례',
    precedent: '최신 교통 판례',
    community: '화제 사고 유형',
  };

  for (const cat of order) {
    const pool = cat === 'committee' ? await collectKniaCommitteePool() : await collectNewsPool(cat);
    const picked = pool.find((item) => !usedIds.has(item.sourceId));
    if (picked) {
      const rawFacts = await picked.fetchDetail();
      if (rawFacts && rawFacts.length >= 60) {
        return {
          category: cat,
          categoryName: categoryNames[cat],
          sourceId: picked.sourceId,
          sourceLabel: picked.sourceLabel,
          sourceTitle: picked.sourceTitle,
          sourceUrl: picked.sourceUrl,
          publishedAt: picked.publishedAt || '',
          rawFacts,
        };
      }
    }
  }

  throw new Error('수집 가능한 신규 과실비율 사례를 찾지 못했습니다.');
}
