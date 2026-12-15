const rail = document.querySelector('.rail-nav');
const links = [...rail.querySelectorAll('.nav-item')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const selection = document.createElement('span');
selection.className = 'rail-selection';
selection.setAttribute('aria-hidden', 'true');
selection.hidden = true;
rail.prepend(selection);

let active = null;
let position = '';
let travel;
let mark;

function placeSelection(mayAnimate) {
 const next = links.find(link => link.getAttribute('aria-current') === 'page');
 if (!next || (mayAnimate && active === next)) return;

 const frame = rail.getBoundingClientRect();
 const target = next.getBoundingClientRect();
 const left = target.left - frame.left - rail.clientLeft + rail.scrollLeft;
 const top = target.top - frame.top - rail.clientTop + rail.scrollTop;
 const geometry = `${left}:${top}:${target.width}:${target.height}`;
 const changed = active !== next;
 if (!changed && position === geometry && !reduced.matches) return;
 const animate = mayAnimate && changed && active && !reduced.matches && !document.hidden;
 const previous = animate ? selection.getBoundingClientRect() : null;
 travel?.cancel();
 mark?.cancel();
 active = next;
 position = geometry;

 selection.style.left = `${left}px`;
 selection.style.top = `${top}px`;
 selection.style.width = `${target.width}px`;
 selection.style.height = `${target.height}px`;
 selection.hidden = false;
 rail.dataset.selection = 'ready';

 if (!previous || !target.width || !target.height) return;
 const dx = previous.left - target.left, dy = previous.top - target.top;
 const sx = previous.width / target.width, sy = previous.height / target.height;
 const easing = 'cubic-bezier(.16, 1, .3, 1)';
 travel = selection.animate(
  [{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transform: 'none' }],
  { duration: 290, easing },
 );
 const icon = next.querySelector('.icon');
 const x = Math.sign(dx) * 5, y = Math.sign(dy) * 5;
 mark = icon?.animate(
  [{ transform: `translate(${x}px, ${y}px) scale(.86)` }, { transform: 'none' }],
  { duration: 235, easing },
 );
}

placeSelection(false);
new MutationObserver(() => placeSelection(true)).observe(rail, {
 subtree: true,
 attributes: true,
 attributeFilter: ['aria-current'],
});
const layout = new ResizeObserver(() => placeSelection(false));
layout.observe(rail);
links.forEach(link => layout.observe(link));
reduced.addEventListener('change', () => placeSelection(false));
