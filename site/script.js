'use strict';

/**
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {string} [suffix]
 * @returns {HTMLElementTagNameMap[T]}
 */
function element(tag, suffix = '') {
  const found = [...document.getElementsByTagName(tag)].find(
    (node) => !suffix || node.matches(suffix),
  );
  if (!found) {
    throw new Error('Missing page element ' + tag + suffix);
  }
  return found;
}

function setupNavigation() {
  const menu = element('button', '#menu');
  const links = element('nav');
  /** @param {boolean} open */
  function toggle(open) {
    menu.setAttribute('aria-expanded', String(open));
    links.classList.toggle('open', open);
    if (open) links.querySelector('a')?.focus({ preventScroll: true });
  }
  menu.addEventListener('click', () => toggle(!links.classList.contains('open')));
  document.addEventListener('click', (event) => {
    if (event.target instanceof Node && !menu.contains(event.target)) toggle(false);
  });
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof Node && !links.contains(event.target) && event.target !== menu)
      toggle(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && links.classList.contains('open')) {
      toggle(false);
      menu.focus();
    }
  });
}

function setupCopy() {
  const notice = element('div', '.notice');
  let reset = 0;
  document.querySelectorAll('button.copy').forEach((button) => {
    const code = button.closest('.command')?.querySelector('code') ?? element('code', '#yaml');
    button.addEventListener('click', async () => {
      const container = button.closest('dialog') ?? document.body;
      if (notice.parentNode !== container) container.append(notice);
      try {
        const text = code.textContent ?? '';
        await navigator.clipboard.writeText(
          code.id === 'yaml' ? text : text.trim().replace(/\s+/g, ' '),
        );
        notice.textContent = code.id === 'yaml' ? 'YAML copied' : 'Command copied';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        notice.textContent = 'Selected. Use your device’s Copy command.';
      }
      window.clearTimeout(reset);
      reset = window.setTimeout(() => {
        notice.textContent = '';
      }, 2400);
    });
  });
}

/** @param {HTMLButtonElement[]} stops */
function setupHandoffs(stops) {
  const trail = element('div', '.trail');
  const motion = element('button', '#motion');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const jobs = [...trail.querySelectorAll('.job')];
  const resting = jobs.map((job) => job.textContent);
  const paths = [...trail.querySelectorAll('.trail-line')].map((leg) => {
    const curve = leg.querySelector('path');
    const page = leg.querySelector('.parcel');
    if (!curve || !(page instanceof SVGSVGElement)) throw new Error('Missing handoff drawing');
    const length = curve.getTotalLength();
    return { curve, page, length };
  });

  // Hold each stop long enough to read it, then send its output along the
  // existing ink line. A short rest after review separates consecutive runs.
  const work = 2100;
  const travel = 1500;
  const stride = work + travel;
  const reviewEnd = stride * paths.length + work;
  const cycle = reviewEnd + 2900;
  let elapsed = 0;
  let frame = 0;
  let wake = 0;
  let lastTime = 0;
  let visible = false;
  let paused = false;
  let inspecting = false;

  function paint() {
    stops.forEach((stop, i) => {
      const time = elapsed - i * stride;
      const phase = time < 0 ? 'waiting' : time < work ? 'working' : 'done';
      if (stop.dataset.phase !== phase) {
        stop.dataset.phase = phase;
        jobs[i].textContent = phase === 'waiting' ? resting[i] : releaseTeam[i][phase];
      }
      const leg = paths[i];
      if (!leg) return;
      const progress = (time - work) / travel;
      if (progress <= 0 || progress >= 1) {
        if (leg.page.style.opacity) leg.page.removeAttribute('style');
        return;
      }
      // Both SVGs use a 100 × 60 viewBox. Percent positions follow the
      // responsive curve without stretching the paper on small screens.
      const t = (1 - Math.cos(Math.PI * progress)) / 2;
      const point = leg.curve.getPointAtLength(leg.length * t);
      const scale = Math.min(1, progress * 6, (1 - progress) * 6);
      const style = leg.page.style;
      style.left = point.x + '%';
      style.top = (point.y / 60) * 100 + '%';
      style.opacity = String(scale);
      style.transform =
        'translate(-50%, -50%) rotate(' + (t * 24 - 12) + 'deg) scale(' + (0.6 + 0.4 * scale) + ')';
    });
  }

  /** @param {number} time */
  function tick(time) {
    if (lastTime) elapsed = (elapsed + time - lastTime) % cycle;
    lastTime = time;
    paint();
    // Only a moving page needs a frame-by-frame update.
    const withinStep = elapsed % stride;
    const hold = elapsed >= reviewEnd ? cycle - elapsed : work - withinStep;
    if (hold > 0) {
      wake = window.setTimeout(() => {
        frame = requestAnimationFrame(tick);
      }, hold);
    } else {
      frame = requestAnimationFrame(tick);
    }
  }

  function update() {
    cancelAnimationFrame(frame);
    window.clearTimeout(wake);
    if (lastTime) elapsed = (elapsed + performance.now() - lastTime) % cycle;
    lastTime = 0;
    const manual = inspecting || reduced.matches;
    motion.hidden = manual;
    const action = paused ? 'Resume animation' : 'Pause animation';
    motion.title = action;
    motion.setAttribute('aria-label', action);
    motion.querySelector('use')?.setAttribute('href', paused ? '#play' : '#pause');
    if (manual) {
      elapsed = 0;
      paths.forEach(({ page }) => page.removeAttribute('style'));
      stops.forEach((stop, i) => {
        delete stop.dataset.phase;
        jobs[i].textContent = resting[i];
      });
    } else if (visible && !document.hidden) {
      if (paused) paint();
      else frame = requestAnimationFrame(tick);
    }
  }

  motion.addEventListener('click', () => {
    paused = !paused;
    update();
  });
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  });
  observer.observe(trail);
  document.addEventListener('visibilitychange', update);
  reduced.addEventListener('change', update);
  return (/** @type {boolean} */ manual) => {
    inspecting = manual;
    update();
  };
}

function setupExample() {
  const stops = [...element('div', '.trail').querySelectorAll('button')];
  const inspect = setupHandoffs(stops);
  const story = element('div', '.story');
  const route = element('strong', '#sample-model');
  const caption = element('p', '#sample-text');
  const advance = element('button', '#advance');
  const link = element('a', '#try-workflow');
  const close = element('button', '#reset-example');
  let index = -1;

  /** @param {number} step */
  function show(step) {
    index = step;
    const sample = releaseTeam[index];
    inspect(!!sample);
    stops.forEach((stop, i) => stop.setAttribute('aria-pressed', String(i === index)));
    story.classList.toggle('reading', !!sample);
    route.textContent = sample ? 'Example ' + (index + 1) + '/3 · ' + sample.route : '';
    caption.textContent = sample?.handoff ?? '';
    close.hidden = !sample;
    advance.hidden = !sample || index === releaseTeam.length - 1;
    link.hidden = !advance.hidden;
  }

  stops.forEach((stop, i) => stop.addEventListener('click', () => show(index === i ? -1 : i)));
  advance.addEventListener('click', () => {
    show(index + 1);
    if (advance.hidden) link.focus({ preventScroll: true });
  });
  function dismiss() {
    const previous = stops[index];
    show(-1);
    previous.focus({ preventScroll: true });
  }
  close.addEventListener('click', dismiss);
  element('section', '.hero').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && index >= 0) dismiss();
  });
  show(-1);
}

function setupPlayground() {
  const tasks = [...document.querySelectorAll('.tasks button')];
  const agents = [...document.querySelectorAll('.agents li')];
  const selectors = [...element('ol', '.agents').querySelectorAll('select')];
  const duties = [...document.querySelectorAll('.duty')];
  const run = element('button', '#run');
  const action = element('span', '#action');
  const cancel = element('button', '#cancel');
  const phase = element('strong', '#phase');
  const result = element('p', '#result');
  const history = element('details', '.trace');
  const log = element('ol', '#log');
  const local = element('p', '.local-note');
  const dialog = element('dialog');
  const download = element('a', '#download-yaml');
  const roles = agents.map((agent) => agent.querySelector('h3')?.textContent);
  let scenario = scenarios[0];
  let timer = 0;
  let waiting = false;

  const selectedTeam = () =>
    selectors.map((select) => {
      const chosen = models.find((model) => model.id === select.value);
      if (!chosen) throw new Error('Unknown model in playground');
      return chosen;
    });
  /** @param {string} title @param {string} text */
  function display(title, text) {
    phase.textContent = title;
    result.textContent = text;
  }

  /** @param {boolean} busy */
  function lock(busy) {
    for (const select of selectors) select.disabled = busy;
    run.setAttribute('aria-disabled', String(busy));
    cancel.hidden = !busy;
    cancel.textContent = 'Stop';
    run.querySelector('svg')?.toggleAttribute('hidden', busy);
    action.textContent = busy ? 'Running…' : 'Run demo';
  }

  function reset() {
    window.clearTimeout(timer);
    waiting = false;
    lock(false);
    history.open = false;
    history.hidden = true;
    log.replaceChildren();
    agents.forEach((agent) => agent.classList.remove('active'));
    local.hidden = !selectedTeam().some((model) => model.provider === 'ollama');
    display('Your request', scenario.task);
  }

  /** @param {number} index */
  function selectScenario(index) {
    scenario = scenarios[index];
    tasks.forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)));
    duties.forEach((item, i) => {
      item.textContent = scenario.duties[i];
    });
    reset();
  }
  tasks.forEach((button, index) => {
    button.addEventListener('click', () => {
      if (scenario !== scenarios[index]) selectScenario(index);
    });
  });
  selectors.forEach((select, index) => {
    // The local example does not assume a tool-capable server for Scout.
    for (const model of models) {
      if (index === 0 && model.provider === 'ollama') continue;
      select.add(new Option(model.label, model.id));
    }
    select.addEventListener('change', reset);
  });
  function loadExample() {
    selectors.forEach((select, i) => {
      select.value = releaseTeam[i].model;
    });
    selectScenario(0);
  }
  element('a', '#try-workflow').addEventListener('click', loadExample);

  /** @param {number} index */
  function play(index) {
    agents.forEach((agent, i) => agent.classList.toggle('active', i === index));
    if (index === agents.length) {
      waiting = true;
      run.setAttribute('aria-disabled', 'false');
      action.textContent = 'Approve';
      cancel.textContent = 'Reject';
      history.hidden = false;
      display('Your approval needed', scenario.result);
      return;
    }
    const model = selectedTeam()[index];
    const tool = index === 0 ? ' · MCP / ' + scenario.tool : '';
    const title = roles[index] + ' · ' + model.label + tool;
    display(title, scenario.steps[index]);
    const entry = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = title;
    entry.append(heading, scenario.steps[index]);
    log.append(entry);
    timer = window.setTimeout(() => play(index + 1), 2300);
  }

  /** @param {boolean} approved */
  function decide(approved) {
    lock(false);
    waiting = false;
    action.textContent = 'Run again';
    const verdict = approved ? 'Approved' : 'Rejected';
    const decision = document.createElement('li');
    decision.textContent = 'Your decision · ' + verdict;
    log.append(decision);
    display(
      verdict + ' · Demo complete',
      approved
        ? scenario.result
        : 'The workflow stopped at your review. Choose another model or try a different task.',
    );
  }

  run.addEventListener('click', () => {
    if (run.getAttribute('aria-disabled') === 'true') return;
    if (waiting) return decide(true);
    reset();
    lock(true);
    play(0);
  });
  cancel.addEventListener('click', () => {
    if (waiting) decide(false);
    else reset();
    run.focus({ preventScroll: true });
  });

  element('button', '#show-yaml').addEventListener('click', () => {
    const yaml = buildWorkflow(scenario, selectedTeam());
    const file = scenario.id + '.relavium.yaml';
    element('h3', '#filename').textContent = file;
    element('p', '#local-warning').hidden = local.hidden;
    element('code', '#yaml').textContent = yaml;
    download.href = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' }));
    download.download = file;
    dialog.showModal();
    element('pre').scrollTop = 0;
    element('pre').scrollLeft = 0;
  });
  dialog.addEventListener('close', () => {
    URL.revokeObjectURL(download.href);
    download.removeAttribute('href');
  });
  loadExample();
}

setupNavigation();
setupCopy();
setupExample();
setupPlayground();
document.documentElement.classList.add('ready');
