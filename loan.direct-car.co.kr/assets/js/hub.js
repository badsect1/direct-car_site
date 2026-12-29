(function () {
  const toggleBtn = document.getElementById('mobileMenuToggle');
  const mobileMenu = document.getElementById('mobileMenu');
  if (toggleBtn && mobileMenu) {
    toggleBtn.addEventListener('click', function () {
      mobileMenu.classList.toggle('open');
    });
  }

  const filterBtns = document.querySelectorAll('.filter-btn');
  const searchInput = document.getElementById('postSearchInput');
  const cards = document.querySelectorAll('.post-card');
  const countEl = document.getElementById('visibleCount');

  if (!cards.length) return;

  let activeCat = 'all';

  function applyFilters() {
    const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
    let visible = 0;
    cards.forEach(function (card) {
      const cat = card.getAttribute('data-category') || '';
      const text = (card.textContent || '').toLowerCase();
      const matchCat = activeCat === 'all' || cat === activeCat;
      const matchQ = !q || text.includes(q);
      const show = matchCat && matchQ;
      card.style.display = show ? '' : 'none';
      if (show) visible++;
    });
    if (countEl) {
      countEl.textContent = '총 ' + visible + '건';
    }
  }

  filterBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      filterBtns.forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      activeCat = btn.getAttribute('data-category') || 'all';
      applyFilters();
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', applyFilters);
  }
})();
