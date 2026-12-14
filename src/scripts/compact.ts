/** Enhance the native scrolling article in place. The reading view and desktop
 * flight keep their original markup, including all the long-form copy. */
export function prepareCompact(lang: 'en' | 'ar') {
  const ar = lang === 'ar';
  const labels = ar ? {
    facts: 'التخصص واللغات والتوقيت', highlights: 'عرض كل الإنجازات', more: 'اقرأ المزيد', less: 'عرض أقل',
    projects: 'مشاريع أخرى', prev: 'المشروع السابق', next: 'المشروع التالي',
  } : {
    facts: 'Focus, languages & time zone', highlights: 'Show all highlights', more: 'Read more', less: 'Show less',
    projects: 'More projects', prev: 'Previous project', next: 'Next project',
  };

  // Keep the button above the expanding part, so it stays under the reader's
  // finger and collapsing a long list never takes the button off screen.
  let id = 0;
  function fold(nodes: Element[], label: string) {
    if (!nodes.length) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'unfold';
    button.textContent = label;
    const extra = document.createElement('div');
    extra.className = 'extra';
    extra.id = 'details-' + ++id;
    extra.inert = true;
    button.setAttribute('aria-controls', extra.id);
    button.setAttribute('aria-expanded', 'false');
    const body = document.createElement('div');
    nodes[0].before(button, extra);
    body.append(...nodes);
    extra.append(body);
    button.addEventListener('click', () => {
      const open = extra.inert;
      extra.inert = !open;
      button.setAttribute('aria-expanded', String(open));
      button.textContent = open ? labels.less : label;
    });
  }

  // Split the long summary at a sentence boundary in either language.
  function lead(p: Element) {
    const text = p.textContent ?? '';
    const end = text.indexOf('. ');
    if (end < 0) return;
    const rest = document.createElement('p');
    rest.className = p.className;
    rest.textContent = text.slice(end + 2);
    p.textContent = text.slice(0, end + 1);
    p.after(rest);
    fold([rest], labels.more);
  }
  fold([...document.querySelectorAll('.about-text .facts')], labels.facts);
  document.querySelectorAll('.role-summary, .featured .project-desc').forEach(lead);
  for (const role of document.querySelectorAll('.role-body')) {
    const [first, ...others] = role.querySelectorAll('.role-group');
    if (!first) continue;
    // The original desktop disclosure shows two bullets per group. Here the
    // first result leads, followed by a single expansion for the whole role.
    role.querySelector('.more')?.remove();
    for (const extra of role.querySelectorAll('.extra')) {
      extra.previousElementSibling!.append(...extra.querySelectorAll('li'));
      extra.remove();
    }
    const [, ...later] = first.querySelectorAll('li');
    if (later.length) {
      const list = document.createElement('ul');
      list.className = 'bullets';
      list.append(...later);
      first.after(list);
      others.unshift(list);
    }
    fold(others, labels.highlights);
  }
  for (const degree of document.querySelectorAll('.degree')) {
    fold([...degree.querySelectorAll('.bullets')], labels.highlights);
  }

  // Keep the featured diagram in the open sky. The other projects share a
  // native, snapping strip with buttons as an alternative to a sideways swipe.
  const featured = document.querySelector('.project.featured');
  const diagram = featured?.querySelector('.council-wrap');
  if (diagram) featured!.before(diagram);
  const cards = [...document.querySelectorAll<HTMLElement>('.project-pair .project')];
  if (cards.length < 2) return;
  const strip = document.createElement('div');
  strip.className = 'work-strip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', labels.projects);
  const controls = document.createElement('div');
  controls.className = 'work-controls';
  const heading = document.createElement('h3');
  heading.textContent = labels.projects;
  const count = document.createElement('span');
  count.dir = 'ltr';
  count.setAttribute('aria-live', 'polite');
  let current = 0;
  function arrow(step: number, label: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => {
      const target = cards[current + step];
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const bounds = strip.getBoundingClientRect();
      const edge = ar ? 'right' : 'left';
      strip.scrollBy({ left: rect[edge] - bounds[edge], behavior: 'smooth' });
    });
    return button;
  }
  const back = arrow(-1, labels.prev);
  const next = arrow(1, labels.next);
  controls.append(heading, count, back, next);
  const pairs = document.querySelectorAll('.project-pair');
  pairs[0].before(controls, strip);
  strip.append(...cards);
  pairs.forEach(pair => pair.remove());
  function update() {
    const width = strip.scrollWidth - strip.clientWidth;
    current = width ? Math.round(Math.abs(strip.scrollLeft) / width * (cards.length - 1)) : 0;
    const text = `${current + 1} / ${cards.length}`;
    if (count.textContent === text) return;
    count.textContent = text;
    back.disabled = current === 0;
    next.disabled = current === cards.length - 1;
  }
  strip.addEventListener('scroll', update, { passive: true });
  update();
}
