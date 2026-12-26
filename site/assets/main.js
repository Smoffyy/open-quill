import { startScene } from './scene.js';
import { startArchive } from './archive.js';

const root = document.documentElement;
const all = (selector) => [...document.querySelectorAll(selector)];

function showTheme() {
  for (const button of all('[data-theme-choice]')) button.setAttribute('aria-pressed', button.dataset.themeChoice === root.dataset.theme);
}

for (const button of all('[data-theme-choice]')) {
  button.addEventListener('click', () => {
    root.dataset.theme = button.dataset.themeChoice;
    try { localStorage.setItem('oq-site-theme', root.dataset.theme); } catch {}
    showTheme();
  });
}
for (const group of all('.themes')) group.hidden = false;
showTheme();

for (const button of all('.copy')) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.closest('.code').querySelector('code').textContent);
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = 'Copy'; }, 1400);
  });
}

const where = document.querySelector('[data-where]');
const sight = new IntersectionObserver((entries) => {
  const entered = entries.find(e => e.isIntersecting);
  if (!entered) return;
  const number = document.createElement('span');
  number.textContent = entered.target.dataset.section;
  where.replaceChildren(number, ` ${entered.target.dataset.title}`);
}, { rootMargin: '-30% 0px -65%' });
for (const section of all('[data-section]')) sight.observe(section);

const film = document.querySelector('.film');
if (film) startScene(film);

const archive = document.querySelector('.archive');
if (archive) startArchive(archive);