document.addEventListener('DOMContentLoaded', () => {
  const toggleBtn = document.getElementById('mobileMenuToggle');
  const mobileMenu = document.getElementById('mobileMenu');
  if (toggleBtn && mobileMenu) {
    toggleBtn.addEventListener('click', () => {
      mobileMenu.classList.toggle('open');
    });
  }

  const catButtons = document.querySelectorAll('.cat-btn');
  const cards = document.querySelectorAll('.case-card');
  const searchInput = document.getElementById('caseSearchInput');
  const countEl = document.getElementById('visibleCaseCount');

  let activeCat = 'all';
  let searchQuery = '';

  function filterCards() {
    if (!cards.length) {
      if (countEl) countEl.textContent = '총 0건';
      return;
    }
    let visible = 0;
    cards.forEach((card) => {
      const cat = card.dataset.category || '';
      const text = card.innerText.toLowerCase();
      const matchCat = activeCat === 'all' || cat === activeCat;
      const matchSearch = !searchQuery || text.includes(searchQuery);
      const show = matchCat && matchSearch;
      card.style.display = show ? '' : 'none';
      if (show) visible++;
    });
    if (countEl) {
      countEl.textContent = `총 ${visible}건`;
    }
  }

  catButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      catButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCat = btn.dataset.category || 'all';
      filterCards();
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchQuery = (e.target.value || '').trim().toLowerCase();
      filterCards();
    });
  }

  filterCards();
});
