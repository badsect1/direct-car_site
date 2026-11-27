// render_diagram.mjs
// 사고 유형별 직관적인 조감도(Top-Down) SVG 사고형태 도해도 생성기

function esc(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function inferDiagramType(item = {}) {
  const explicit = item.diagramType;
  const valid = new Set([
    'intersection_signal',
    'lane_change',
    'rear_end',
    'left_turn',
    'roundabout',
    'parking_lot',
    'crosswalk',
  ]);
  if (explicit && valid.has(explicit)) return explicit;

  const txt = `${item.title || ''} ${item.coreSituation || ''} ${item.sourceTitle || ''}`;
  if (/주차장|후진|출차|차도가 아닌/.test(txt)) return 'parking_lot';
  if (/회전교차로/.test(txt)) return 'roundabout';
  if (/횡단보도|보행자|자전거횡단/.test(txt)) return 'crosswalk';
  if (/좌회전|비보호/.test(txt)) return 'left_turn';
  if (/추돌|급정거|후방/.test(txt)) return 'rear_end';
  if (/진로변경|차로변경|차선변경|끼어들/.test(txt)) return 'lane_change';
  return 'intersection_signal';
}

function defsBlock() {
  return `
    <defs>
      <marker id="arrowBlue" markerWidth="10" markerHeight="10" refX="7" refY="3.5" orient="auto">
        <polygon points="0 0, 8 3.5, 0 7" fill="#3b82f6" />
      </marker>
      <marker id="arrowRed" markerWidth="10" markerHeight="10" refX="7" refY="3.5" orient="auto">
        <polygon points="0 0, 8 3.5, 0 7" fill="#ef4444" />
      </marker>
    </defs>`;
}

function collisionBurst(cx, cy) {
  return `
    <g transform="translate(${cx},${cy})">
      <polygon points="0,-18 5,-6 17,-10 9,1 18,11 5,8 0,19 -5,8 -18,11 -9,1 -17,-10 -5,-6" fill="#facc15" stroke="#dc2626" stroke-width="2" />
      <text x="0" y="4" text-anchor="middle" font-size="11" font-weight="900" fill="#991b1b">충돌</text>
    </g>`;
}

function vehicleBadge(x, y, label, fill, angle = 0) {
  return `
    <g transform="translate(${x},${y}) rotate(${angle})">
      <rect x="-24" y="-14" width="48" height="28" rx="7" fill="${fill}" stroke="#ffffff" stroke-width="2.5" />
      <rect x="-12" y="-9" width="24" height="18" rx="4" fill="rgba(255,255,255,0.22)" />
      <text x="0" y="5" text-anchor="middle" font-size="13" font-weight="900" fill="#ffffff" transform="rotate(${-angle})">${esc(label)}</text>
    </g>`;
}

function sceneSvg(type) {
  switch (type) {
    case 'lane_change':
      return `
        <rect x="0" y="40" width="640" height="200" fill="#334155" />
        <line x1="0" y1="44" x2="640" y2="44" stroke="#facc15" stroke-width="4" />
        <line x1="0" y1="236" x2="640" y2="236" stroke="#f8fafc" stroke-width="4" />
        <line x1="0" y1="140" x2="640" y2="140" stroke="#e2e8f0" stroke-width="3" stroke-dasharray="22 14" />
        <path d="M 110 190 L 340 190" stroke="#3b82f6" stroke-width="5" fill="none" marker-end="url(#arrowBlue)" />
        <path d="M 150 92 Q 275 92 345 172" stroke="#ef4444" stroke-width="5" fill="none" marker-end="url(#arrowRed)" />
        ${vehicleBadge(115, 190, 'A', '#2563eb', 0)}
        ${vehicleBadge(165, 92, 'B', '#dc2626', 18)}
        ${collisionBurst(362, 184)}
      `;
    case 'rear_end':
      return `
        <rect x="0" y="55" width="640" height="170" fill="#334155" />
        <line x1="0" y1="59" x2="640" y2="59" stroke="#facc15" stroke-width="4" />
        <line x1="0" y1="221" x2="640" y2="221" stroke="#f8fafc" stroke-width="4" />
        <line x1="0" y1="140" x2="640" y2="140" stroke="#e2e8f0" stroke-width="3" stroke-dasharray="22 14" />
        <path d="M 115 180 L 295 180" stroke="#3b82f6" stroke-width="5" fill="none" marker-end="url(#arrowBlue)" />
        <path d="M 355 180 L 455 180" stroke="#ef4444" stroke-width="5" stroke-dasharray="8 6" fill="none" marker-end="url(#arrowRed)" />
        ${vehicleBadge(145, 180, 'A', '#2563eb', 0)}
        ${vehicleBadge(355, 180, 'B', '#dc2626', 0)}
        ${collisionBurst(316, 180)}
      `;
    case 'left_turn':
      return `
        <rect x="0" y="80" width="640" height="120" fill="#334155" />
        <rect x="245" y="0" width="150" height="280" fill="#334155" />
        <line x1="0" y1="140" x2="245" y2="140" stroke="#facc15" stroke-width="3" />
        <line x1="395" y1="140" x2="640" y2="140" stroke="#facc15" stroke-width="3" />
        <line x1="320" y1="0" x2="320" y2="80" stroke="#facc15" stroke-width="3" />
        <line x1="320" y1="200" x2="320" y2="280" stroke="#facc15" stroke-width="3" />
        <path d="M 120 172 L 325 172" stroke="#3b82f6" stroke-width="5" fill="none" marker-end="url(#arrowBlue)" />
        <path d="M 480 108 Q 350 108 350 170" stroke="#ef4444" stroke-width="5" fill="none" marker-end="url(#arrowRed)" />
        ${vehicleBadge(140, 172, 'A', '#2563eb', 0)}
        ${vehicleBadge(485, 108, 'B', '#dc2626', 180)}
        ${collisionBurst(348, 172)}
      `;
    case 'roundabout':
      return `
        <rect x="0" y="95" width="640" height="90" fill="#334155" />
        <rect x="275" y="0" width="90" height="280" fill="#334155" />
        <circle cx="320" cy="140" r="96" fill="#334155" stroke="#94a3b8" stroke-width="3" />
        <circle cx="320" cy="140" r="40" fill="#166534" stroke="#e2e8f0" stroke-width="3" />
        <path d="M 255 112 A 70 70 0 0 0 295 204" stroke="#3b82f6" stroke-width="5" fill="none" marker-end="url(#arrowBlue)" />
        <path d="M 342 260 L 342 198" stroke="#ef4444" stroke-width="5" fill="none" marker-end="url(#arrowRed)" />
        ${vehicleBadge(262, 118, 'A', '#2563eb', -55)}
        ${vehicleBadge(342, 248, 'B', '#dc2626', -90)}
        ${collisionBurst(326, 198)}
      `;
    case 'parking_lot':
      return `
        <rect x="0" y="0" width="640" height="280" fill="#475569" />
        <rect x="0" y="135" width="640" height="95" fill="#334155" />
        <rect x="90" y="18" width="95" height="105" fill="#1e293b" stroke="#f8fafc" stroke-width="3" />
        <rect x="200" y="18" width="95" height="105" fill="#1e293b" stroke="#f8fafc" stroke-width="3" />
        <rect x="310" y="18" width="95" height="105" fill="#1e293b" stroke="#f8fafc" stroke-width="3" />
        <rect x="420" y="18" width="95" height="105" fill="#1e293b" stroke="#f8fafc" stroke-width="3" />
        <path d="M 110 182 L 325 182" stroke="#3b82f6" stroke-width="5" fill="none" marker-end="url(#arrowBlue)" />
        <path d="M 358 84 Q 358 145 344 166" stroke="#ef4444" stroke-width="5" fill="none" marker-end="url(#arrowRed)" />
        ${vehicleBadge(130, 182, 'A', '#2563eb', 0)}
        ${vehicleBadge(358, 72, 'B', '#dc2626', 90)}
        ${collisionBurst(344, 178)}
      `;
    case 'crosswalk':
      return `
        <rect x="0" y="75" width="640" height="130" fill="#334155" />
        <line x1="0" y1="140" x2="640" y2="140" stroke="#facc15" stroke-width="3" />
        <g fill="#f8fafc">
          <rect x="310" y="83" width="44" height="12" /><rect x="310" y="103" width="44" height="12" />
          <rect x="310" y="123" width="44" height="12" /><rect x="310" y="143" width="44" height="12" />
          <rect x="310" y="163" width="44" height="12" /><rect x="310" y="183" width="44" height="12" />
        </g>
        <path d="M 332 238 L 332 182" stroke="#3b82f6" stroke-width="5" fill="none" marker-end="url(#arrowBlue)" />
        <path d="M 135 170 L 306 170" stroke="#ef4444" stroke-width="5" fill="none" marker-end="url(#arrowRed)" />
        ${vehicleBadge(332, 240, 'A', '#2563eb', -90)}
        ${vehicleBadge(145, 170, 'B', '#dc2626', 0)}
        ${collisionBurst(325, 170)}
      `;
    case 'intersection_signal':
    default:
      return `
        <rect x="0" y="80" width="640" height="120" fill="#334155" />
        <rect x="245" y="0" width="150" height="280" fill="#334155" />
        <line x1="0" y1="140" x2="245" y2="140" stroke="#facc15" stroke-width="3" />
        <line x1="395" y1="140" x2="640" y2="140" stroke="#facc15" stroke-width="3" />
        <line x1="320" y1="0" x2="320" y2="80" stroke="#facc15" stroke-width="3" />
        <line x1="320" y1="200" x2="320" y2="280" stroke="#facc15" stroke-width="3" />
        <line x1="245" y1="202" x2="320" y2="202" stroke="#f8fafc" stroke-width="4" />
        <line x1="243" y1="80" x2="243" y2="140" stroke="#f8fafc" stroke-width="4" />
        <!-- 녹색 신호 (A 측) -->
        <rect x="398" y="210" width="54" height="24" rx="12" fill="#16a34a" stroke="#ffffff" stroke-width="2" />
        <text x="425" y="226" text-anchor="middle" font-size="11" font-weight="800" fill="#ffffff">녹색신호</text>
        <!-- 적색 신호 (B 측) -->
        <rect x="176" y="48" width="54" height="24" rx="12" fill="#dc2626" stroke="#ffffff" stroke-width="2" />
        <text x="203" y="64" text-anchor="middle" font-size="11" font-weight="800" fill="#ffffff">적색신호</text>
        <path d="M 356 248 L 356 154" stroke="#3b82f6" stroke-width="5" fill="none" marker-end="url(#arrowBlue)" />
        <path d="M 135 170 L 328 170" stroke="#ef4444" stroke-width="5" fill="none" marker-end="url(#arrowRed)" />
        ${vehicleBadge(356, 244, 'A', '#2563eb', -90)}
        ${vehicleBadge(140, 170, 'B', '#dc2626', 0)}
        ${collisionBurst(348, 162)}
      `;
  }
}

export function renderAccidentDiagramHtml(item) {
  const type = inferDiagramType(item);
  const ratioA = Number.isFinite(Number(item.faultRatioA)) ? Number(item.faultRatioA) : 50;
  const ratioB = 100 - ratioA;
  const caption = item.diagramCaption || item.coreSituation || '사고 진행 방향 및 충돌 지점 도해도';

  return `
      <figure class="case-diagram-box" aria-label="사고형태 도해도">
        <div class="case-diagram-head">
          <span class="diagram-title">사고형태 시각 도해도</span>
          <span class="diagram-source-tag">출처 기반: ${esc(item.sourceLabel || '손해보험협회 기준')}</span>
        </div>
        <div class="case-diagram-canvas">
          <svg viewBox="0 0 640 280" width="100%" height="auto" role="img" aria-label="${esc(caption)}" xmlns="http://www.w3.org/2000/svg">
            <rect width="640" height="280" fill="#1e293b" rx="12" />
            ${defsBlock()}
            ${sceneSvg(type)}
          </svg>
        </div>
        <div class="diagram-legend">
          <span class="legend-item"><i class="dot-a"></i> <strong>A (${esc(item.vehicleA || '차량 A')})</strong> ${ratioA}%</span>
          <span class="legend-item"><i class="dot-b"></i> <strong>B (${esc(item.vehicleB || '차량 B')})</strong> ${ratioB}%</span>
        </div>
        <figcaption class="diagram-caption">${esc(caption)}</figcaption>
      </figure>`;
}
