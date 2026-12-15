const paths = {
 // The mark of the product: a sieve, three meshes that each let less through.
 sieve:'<path d="M3 6h18M6.5 12h11M10 18h4"/>',
 brand:'<path d="M3 6h18M6.5 12h11M10 18h4"/>',
 card:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/>',
 // A need nobody covers: an outline with nothing inside it yet.
 need:'<circle cx="12" cy="12" r="8.5" stroke-dasharray="3.2 3.2"/><circle cx="12" cy="12" r="1.6"/>',
 overview:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
 people:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M15 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
 conversation:'<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/><path d="M8 11h8m-8 4h5"/>',
 chart:'<path d="M3 3v18h18M7 16v-5m5 5V7m5 9v-8"/>',
 leaf:'<path d="M20 4c-6-2-15 0-15 8a6 6 0 0 0 6 6c8 0 10-8 9-14ZM3 21 15 9"/>',
 settings:'<path d="m9 3-.5 3a7 7 0 0 0-2 1L4 6l-2 4 2.5 2v2L2 16l2 4 2.5-1a7 7 0 0 0 2 1l.5 2h5l.5-2a7 7 0 0 0 2-1l2.5 1 2-4-2.5-2v-2L22 10l-2-4-2.5 1a7 7 0 0 0-2-1L15 3H9Z"/><circle cx="12" cy="12.5" r="3"/>',
 'arrow-right':'<path d="M4 12h16m-6-6 6 6-6 6"/>',
 'arrow-left':'<path d="M20 12H4m6-6-6 6 6 6"/>',
 pin:'<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',
 minus:'<path d="M5 12h14"/>',
 pause:'<path d="M8 5v14M16 5v14"/>',
 play:'<path d="m8 5 11 7-11 7V5Z"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
 moon:'<path d="M20.5 14A8 8 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>',
 close:'<path d="m6 6 12 12M6 18 18 6"/>',
 calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18m-13 4h2m4 0h2m-8 3h2"/>',
 tool:'<path d="M14 6a5 5 0 0 0-6 6L3 17a3 3 0 0 0 4 4l5-5a5 5 0 0 0 6-6l-4 3-3-3 3-4Z"/>',
 external:'<path d="M15 3h6v6m0-6L10 14M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
 home:'<path d="m3 10 9-7 9 7v10H3V10Zm6 10v-7h6v7"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 // Thinking: three dots in a row, nothing more.
 thinking:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
 wallet:'<path d="M3 6a2 2 0 0 1 2-2h14v4M3 6v13a2 2 0 0 0 2 2h16V8H5a2 2 0 0 1-2-2Zm18 6h-6v5h6"/>',
 activity:'<path d="M2 12h5l3-9 4 18 3-9h5"/>',
 check:'<path d="m5 12 4 4L20 5"/>',
 search:'<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
 heart:'<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
 energy:'<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
 food:'<path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v19M20 3c-5 2-5 9 0 10V3Zm0 10v9"/>',
 book:'<path d="M12 5c-3-2-7-2-10-1v15c3-1 7-1 10 1m0-15c3-2 7-2 10-1v15c-3-1-7-1-10 1V5Z"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
 chevron:'<path d="m9 5 7 7-7 7"/>',
 eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
 code:'<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 20"/>',
 refresh:'<path d="M21 3v6h-6M3 21v-6h6M5 7a8 8 0 0 1 13-2l3 4M3 15l3 4a8 8 0 0 0 13-2"/>',
 // Back to the starting view: one turn of an arrow.
 reset:'<path d="M4.5 9a8.25 8.25 0 1 1 .15 6M4.5 3v6h6"/>',
 arrowup:'<path d="m7 17 10-10M7 7h10v10"/>',
 signal:'<circle cx="12" cy="12" r="2"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4m8.4 0a6 6 0 0 1 0 8.4M4.9 19.1a10 10 0 0 1 0-14.2m14.2 0a10 10 0 0 1 0 14.2"/>',
 bulb:'<path d="M9 18h6m-5 3h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3Z"/>',
 flask:'<path d="M9 3h6m-5 0v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9"/>',
 alert:'<path d="M12 4 2.5 20h19L12 4Z"/><path d="M12 10v4m0 3v.5"/>',
 tag:'<path d="M3 4v7.6l9.4 9.4a1.4 1.4 0 0 0 2 0l6.6-6.6a1.4 1.4 0 0 0 0-2L11.6 3H4a1 1 0 0 0-1 1Z"/><circle cx="8" cy="8" r="1.5"/>',
 lock:'<rect x="4.5" y="11" width="15" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
 // Out of reach: only whoever owns the app or the service can fix it.
 ban:'<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
 help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.6 2.6 0 1 1 3.7 2.4c-.8.4-1.2 1-1.2 1.9m0 3v.3"/>'
};
// A name that is not in the set draws nothing: a typo shows as a gap, never as some other drawing.
export function icon(name, extra='') { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="icon ${extra}">${Object.hasOwn(paths, name) ? paths[name] : ''}</svg>`; }
export function mountIcons(root=document) { root.querySelectorAll('[data-icon]').forEach(el => {el.innerHTML = icon(el.dataset.icon); el.removeAttribute('data-icon');}); }
