// 0 = closed, 1 = half, 2 = expanded. A tap toggles the sheet.
export function sheetPosition(current, travel, viewportHeight) {
  if (Math.abs(travel) > viewportHeight * 0.5) return travel > 0 ? 2 : 0;
  if (Math.abs(travel) > 24) return Math.max(0, Math.min(2, current + Math.sign(travel)));
  return Math.abs(travel) < 6 ? (current ? 0 : 1) : current;
}

// One layout preference for desktop and a separate snap position for small screens.
export function setupControls() {
  const narrow = matchMedia('(max-width: 920px)');
  const toggle = document.querySelector('#panel-toggle');
  const template = document.querySelector('#controls-title');
  const expand = document.querySelector('#map-expand');
  const map = document.querySelector('#map-panel');
  const jump = document.createElement('button');
  jump.className = 'btn btn-secondary btn-small';
  jump.type = 'button';
  jump.textContent = 'Results';
  jump.hidden = true;
  let active;
  let desktopOpen = true;
  let snap = 0;
  let expanded = false;

  function render() {
    toggle.hidden = !active;
    if (!active) return;
    const open = narrow.matches ? snap > 0 : desktopOpen;
    const body = active.querySelector('.control-body');
    active.parentElement.classList.toggle('controls-closed', !open);
    active.dataset.snap = String(snap);
    body.hidden = !open;
    if (!open) jump.textContent = 'Results';
    else if (active.id === 'map-controls') body.onscroll();
    toggle.setAttribute('aria-controls', active.id);
    toggle.setAttribute('aria-expanded', String(open));
    const size = active.querySelector('.sheet-size');
    size.textContent = snap === 2 ? 'Half' : 'Expand';
    const hide = active.querySelector('.panel-hide');
    hide.textContent = open ? 'Hide' : 'Open';
    hide.setAttribute('aria-expanded', String(open));
    expand.setAttribute('aria-pressed', String(expanded));
    expand.textContent = expanded ? 'Restore' : 'Expand';
    map.classList.toggle('expanded', expanded);
  }

  function show(open) {
    if (narrow.matches) snap = open ? 1 : 0;
    else desktopOpen = open;
    render();
  }

  toggle.onclick = () => show(toggle.getAttribute('aria-expanded') !== 'true');
  for (const aside of document.querySelectorAll('.controls')) {
    const body = document.createElement('div');
    body.className = 'control-body';
    body.id = aside.id + '-body';
    body.append(...aside.childNodes);
    const title = template.content.firstElementChild.cloneNode(true);
    title.querySelector('strong').textContent = aside.getAttribute('aria-label');
    aside.append(title, body);
    if (aside.id === 'trend-controls') {
      title.querySelector('strong').after(body.querySelector('#verify-trends'));
    }
    if (aside.id === 'map-controls') {
      title.querySelector('strong').after(jump);
      let atResults = false;
      jump.onclick = () => {
        // Reopening the sheet can restore a previous scroll position.
        const returnToFilters = !body.hidden && atResults;
        if (body.hidden) show(true);
        if (returnToFilters) body.scrollTop = 0;
        else {
          const first = body.querySelector('#comp-results button');
          first?.focus({ preventScroll: true });
          body.scrollTop += body.querySelector('#comp-results').getBoundingClientRect().top -
            body.getBoundingClientRect().top - 10;
        }
      };
      body.onscroll = () => {
        const results = body.querySelector('#comp-results');
        atResults = !body.hidden && !results.hidden && body.scrollTop > 0 &&
          (results.getBoundingClientRect().top < body.getBoundingClientRect().top + body.clientHeight * 0.55 ||
           body.scrollTop + body.clientHeight >= body.scrollHeight - 1);
        jump.textContent = atResults ? 'Filters' : 'Results';
      };
    }
    title.querySelector('.panel-hide').setAttribute('aria-controls', body.id);
    title.querySelector('.panel-hide').onclick = () => {
      show(body.hidden);
      if (!narrow.matches) toggle.focus();
    };
    title.querySelector('.sheet-size').onclick = () => {
      snap = snap === 2 ? 1 : 2;
      render();
    };
    let drag;
    title.onpointerdown = event => {
      if (!narrow.matches || event.target.closest('button') || event.button !== 0) return;
      drag = { start: event.clientY, height: aside.offsetHeight, id: event.pointerId };
      title.setPointerCapture(event.pointerId);
    };
    title.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      const height = drag.height + drag.start - event.clientY;
      aside.style.height = Math.max(title.offsetHeight, height) + 'px';
      if (height > title.offsetHeight) body.hidden = false;
    };
    title.onlostpointercapture = title.onpointercancel = title.onpointerup = event => {
      if (drag?.id !== event.pointerId) return;
      const dy = drag.start - event.clientY;
      drag = null;
      aside.style.removeProperty('height');
      if (event.type === 'pointerup') snap = sheetPosition(snap, dy, innerHeight);
      render();
    };
  }
  function setExpanded(value) {
    expanded = value;
    render();
  }
  expand.onclick = () => setExpanded(!expanded);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (expanded) setExpanded(false);
    else if (active && narrow.matches && snap) {
      show(false);
      active.querySelector('.panel-hide').focus();
    }
  });
  narrow.addEventListener('change', render);
  return {
    select(panel) {
      const next = panel?.querySelector('.controls');
      if (active !== next) {
        setExpanded(false);
        snap = 0;
        active = next;
      }
      render();
    },
    setResults(available) {
      jump.hidden = !available;
      if (!available) jump.textContent = 'Results';
    },
    revealCard(card) {
      if (expanded) setExpanded(false);
      if (narrow.matches ? !snap : !desktopOpen) show(true);
      const body = card.closest('.control-body');
      const bounds = body.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
        body.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2;
      }
    }
  };
}
