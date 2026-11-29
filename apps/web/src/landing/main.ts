import '../styles/kiroween.css';
import './landing.css';
import { CAUSE_LABELS, CELL_SIZE_M, OCC, decodeRuns, parseBuildingModel, type BuildingModel, type RecordedRun } from '@exitus/model';
import { compile, type Compiled } from '@exitus/sim';
import { autoDetect, rasterise, type EditorState } from '@exitus/imaging';
import { detect, loadPlanFile, loadPlanUrl, type LoadedPlan } from '../import/load.ts';
import { putPlan } from '../import/handoff.ts';
import { PlanView, fmtTime, INK, ghostGlyph, roundRect } from './planview.ts';
import { heroFx } from './herofx.ts';
import { guestName } from './names.ts';
import { finale, type Finale } from './finale.ts';
import { prewarm } from '../sim/prewarm.ts';
import { handoffHref } from '../shell/links.ts';
import type { Hero } from './hero3d.tsx';

// a host may wrap this page in its own <html>/<body>, so the page sets what it relies on itself
document.body.classList.add('land');
document.documentElement.lang = 'en';
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const base = import.meta.env.BASE_URL;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let motion = !reduce;
const onMotion: ((on: boolean) => void)[] = [];
const GHOST_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V11a7 7 0 0 1 14 0v10l-2.3-1.6L14.4 21 12 19.4 9.6 21l-2.3-1.6z"/><circle cx="9.6" cy="11" r="1.2"/><circle cx="14.4" cy="11" r="1.2"/></svg>';

/* ---------- the hero's simulation gets a head start: its first run starts in the worker now ---------- */
const HERO_PLAN = 'blackthorn-manor';
prewarm(base, HERO_PLAN);

/* ---------- the opening: the line, word by word; the minutes running down from 17 to 3; then everything else ---------- */
let landed: () => void = () => {};
const introLanded = new Promise<void>((r) => (landed = r));
function runIntro() {
  const root = document.documentElement;
  const copy = document.querySelector<HTMLElement>('.hero-copy')!;
  const kick = copy.querySelector<HTMLElement>('.kick')!;
  const h1 = copy.querySelector<HTMLElement>('h1')!;
  const big = h1.querySelector<HTMLElement>('.big')!;
  const num = $('hero-num');
  const timers: number[] = [];
  const at = (ms: number, f: () => void) => timers.push(window.setTimeout(f, ms));
  const ease = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
  let finished = false;
  let started = false;
  let w3 = 0;
  let bar: HTMLElement | null = null;
  const anims: Animation[] = [];
  const play = (el: Element, k: Keyframe[], o: KeyframeAnimationOptions) => anims.push(el.animate(k, o));
  let burn: Finale | null = null;
  scrollTo(0, 0);

  function start() {
    if (finished || started) return;
    started = true;
    const wide = innerWidth > 1000;
    // the line arrives word by word
    const words = (kick.textContent ?? '').trim().split(/\s+/);
    const line = document.createElement('span');
    words.forEach((w, i) => {
      if (i) line.append(' ');
      const s = document.createElement('span');
      s.className = 'kw';
      s.textContent = w;
      line.append(s);
    });
    kick.replaceChildren(line);
    kick.style.opacity = '1';
    // the number holds two digits' room until it drops below 10
    const width = (t: string) => {
      num.textContent = t;
      return num.getBoundingClientRect().width;
    };
    w3 = width('3');
    const w17 = width('17');
    num.style.width = `${w17}px`;
    const range = document.createRange();
    range.selectNodeContents(big);
    const bigR = range.getBoundingClientRect();
    // the time you have, as a line under the number that burns down with the count
    bar = document.createElement('i');
    bar.className = 'tbar';
    bar.setAttribute('aria-hidden', 'true');
    const full = bigR.width;
    bar.style.width = `${full}px`;
    big.append(bar);
    // the line and the number, larger, centred on the screen's height; the photo keeps the other side
    const cr = copy.getBoundingClientRect();
    const top = kick.getBoundingClientRect().top;
    const gcy = (top + bigR.bottom) / 2;
    const S = wide ? 1.14 : 1;
    copy.style.transformOrigin = `0px ${gcy - cr.top}px`;
    copy.style.transform = `translateY(${innerHeight * (wide ? 0.5 : 0.72) - gcy}px) scale(${S})`;

    line.querySelectorAll('.kw').forEach((w, i) => play(w, [{ opacity: 0, transform: 'translateY(0.5em)', filter: 'blur(10px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }], { duration: 760, delay: 120 + i * 62, easing: ease, fill: 'both' }));
    play(big, [{ opacity: 0, transform: 'translateY(0.16em) scale(0.97)', filter: 'blur(18px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }], { duration: 1000, delay: 1000, easing: ease, fill: 'both' });
    play(bar, [{ transform: 'scaleX(0)', opacity: 0 }, { transform: 'scaleX(1)', opacity: 1 }], { duration: 900, delay: 1350, easing: 'cubic-bezier(0.6, 0, 0.2, 1)', fill: 'both' });
    // the less time is left, the hotter the number burns
    const heat = (n: number) => {
      const k = (17 - n) / 14;
      big.style.textShadow = `0 0 ${36 + k * 64}px rgba(255, 122, 26, ${(0.3 + k * 0.45).toFixed(2)}), 0 0 2px rgba(255, 200, 140, 0.6)`;
    };
    heat(17);
    // the count: slow at first, then faster, as the minutes run out
    const T0 = 2100;
    const T = 1350;
    for (let i = 1; i <= 14; i++) {
      at(T0 + T * Math.pow(i / 14, 0.55), () => {
        const n = 17 - i;
        num.textContent = String(n);
        if (n === 9) num.style.width = `${w3}px`;
        if (bar) bar.style.width = `${(full * n) / 17}px`;
        heat(n);
        num.animate([{ transform: 'translateY(-0.14em)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 140, easing: 'ease-out' });
      });
    }
    // it lands on 3: the number flares, the line left under it turns red
    at(T0 + T + 50, () => {
      big.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.09)', offset: 0.22 }, { transform: 'scale(0.985)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 640, easing: 'cubic-bezier(0.3, 0.8, 0.4, 1)', composite: 'add' });
      big.animate([{ color: '#FFF4E6' }, { color: '#FFB070', textShadow: '0 0 80px rgba(255, 110, 30, 0.95), 0 0 2px rgba(255, 220, 180, 0.9)', offset: 0.2 }, { color: '#FFD9B0', textShadow: '0 0 90px rgba(255, 90, 20, 0.9), 0 0 2px rgba(255, 220, 180, 0.9)' }], { duration: 700, easing: 'ease-out', fill: 'forwards' });
      bar?.classList.add('hot');
    });
    // then a slight red glow, which burns away in large patches across the screen as the page arrives
    at(T0 + T + 300, () => {
      const bg = document.querySelector<HTMLElement>('.hero-bg');
      const from = bg?.querySelector<HTMLImageElement>('.hb-intro');
      const to = bg?.querySelector<HTMLImageElement>('.hb-page');
      burn = bg && from && to ? finale(bg, from, to, reveal, () => {
        burn = null;
        landed();
      }) : null;
      if (!burn) reveal();
      else if (import.meta.env.DEV) (window as unknown as { __burn?: Finale }).__burn = burn;
    });
  }

  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
  const skip = (e: Event) => {
    // a click that ends the opening shouldn't also land on whatever fades in under it
    if (e.type === 'pointerdown') {
      const eat = (c: Event) => {
        c.preventDefault();
        c.stopPropagation();
      };
      addEventListener('click', eat, { capture: true, once: true });
      window.setTimeout(() => removeEventListener('click', eat, true), 700);
    }
    if (burn) burn.stop();
    else reveal();
  };
  function reveal() {
    if (finished) return;
    finished = true;
    timers.forEach((t) => clearTimeout(t));
    events.forEach((ev) => removeEventListener(ev, skip, true));
    anims.forEach((a) => a.finish());
    num.textContent = '3';
    if (w3) num.style.width = `${w3}px`;
    big.style.textShadow = '';
    const b = bar;
    b?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: 'forwards' }).finished.then(() => b.remove(), () => b.remove());
    // the title settles into its place as everything else arrives
    root.classList.add('reveal');
    root.classList.remove('intro');
    copy.style.transform = '';
    // the 3D scene waits until the finale is over, so its loading never stutters it
    if (!burn) landed();
    window.setTimeout(() => {
      root.classList.remove('reveal');
      copy.style.transformOrigin = '';
      num.style.width = '';
      kick.style.opacity = '';
      b?.remove();
      anims.forEach((a) => a.cancel());
      big.getAnimations().forEach((a) => a.cancel());
    }, 2600);
  }
  events.forEach((ev) => addEventListener(ev, skip, { capture: true, passive: true }));
  // the photo opens first while the type loads; never wait on fonts for long
  const fonts = Promise.all([document.fonts.load('640 120px Fraunces'), document.fonts.load('400 13px "Fragment Mono"')]);
  void Promise.race([fonts, new Promise((r) => setTimeout(r, 1400))]).then(() => setTimeout(start, 250), () => setTimeout(start, 250));
  // whatever happens, never leave the page hidden
  window.setTimeout(() => (burn ? burn.stop() : reveal()), 12000);
}
if (document.documentElement.classList.contains('intro')) runIntro();
else landed();

/* ---------- the headline lands word by word (the opening does its own entrance) ---------- */
if (!document.documentElement.classList.contains('intro')) document.querySelectorAll<HTMLElement>('.land h1 .ln').forEach((ln, li) => {
  let i = 0;
  for (const node of [...ln.childNodes]) {
    if (node.nodeType !== Node.TEXT_NODE) continue;
    const frag = document.createDocumentFragment();
    for (const part of (node.textContent ?? '').split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { frag.append(part); continue; }
      const s = document.createElement('span');
      s.className = 'w';
      s.textContent = part;
      s.style.animationDelay = `${100 + li * 380 + i++ * 60}ms`;
      frag.append(s);
    }
    node.replaceWith(frag);
  }
});

/* ---------- sections ease in as they arrive ---------- */
const revealIO = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target as HTMLElement;
      el.classList.remove('rv-wait');
      el.classList.add('rv-in');
      el.dispatchEvent(new Event('arrive'));
      revealIO.unobserve(el);
    }
  },
  { threshold: 0.15 },
);
for (const el of document.querySelectorAll<HTMLElement>('.band-in, .row, .pipe, .kpanel, .close')) {
  if (el.getBoundingClientRect().top > innerHeight * 0.9) el.classList.add('rv-wait');
  revealIO.observe(el);
}
// the Kiro circuit lights node by node when it arrives
{
  const pipe = $('pipe');
  pipe.querySelectorAll<HTMLElement>('li').forEach((li, k) => li.style.setProperty('--k', String(k)));
  pipe.addEventListener('arrive', () => pipe.classList.add('on'), { once: true });
  if (reduce) pipe.classList.add('on');
}

/* ---------- one chapter at a time ----------
   On a desktop, a wheel gesture, a key or a link moves exactly one section, in one eased glide; a section taller
   than the screen scrolls normally until its edge. Phones keep their own scrolling with a gentle snap.
   The section across the middle of the screen is in focus; the rest dim. */
{
  const chaps = [...document.querySelectorAll<HTMLElement>('main > section')];
  chaps.forEach((c) => c.classList.add('chap'));
  const BAR = 66;
  const desk = matchMedia('(min-width: 900px) and (min-height: 600px) and (pointer: fine)');
  const root = document.documentElement;
  let cur: HTMLElement | null = null;
  let held: HTMLElement | null = null;
  let queued = false;
  const dots: HTMLButtonElement[] = [];
  const focus = (next: HTMLElement) => {
    if (next === cur) return;
    cur?.classList.remove('in-focus');
    next.classList.add('in-focus');
    cur = next;
    next.dispatchEvent(new Event('chapfocus'));
    const k = chaps.indexOf(next);
    dots.forEach((d, j) => {
      d.classList.toggle('cur', j === k);
      d.classList.toggle('past', j < k);
      if (j === k) d.setAttribute('aria-current', 'true');
      else d.removeAttribute('aria-current');
    });
  };
  const maxY = () => root.scrollHeight - innerHeight;
  const pick = () => {
    queued = false;
    if (held) return focus(held);
    const mid = BAR + (innerHeight - BAR) / 2;
    if (scrollY >= maxY() - 4) return focus(chaps[chaps.length - 1]);
    for (const c of chaps) {
      const r = c.getBoundingClientRect();
      if (r.top <= mid && r.bottom > mid) return focus(c);
    }
  };
  const ask = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(pick);
  };
  addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', ask);
  addEventListener('load', ask);
  void document.fonts?.ready.then(ask);
  pick();

  const topOf = (el: HTMLElement) => el.getBoundingClientRect().top + scrollY - BAR;
  // the section whose top has reached the bar
  const index = () => {
    let k = 0;
    chaps.forEach((c, i) => {
      if (c.getBoundingClientRect().top <= BAR + 8) k = i;
    });
    return k;
  };
  let raf = 0;
  let lockUntil = 0;
  const glide = (to: number, target: HTMLElement | null) => {
    to = Math.max(0, Math.min(maxY(), Math.round(to)));
    const from = scrollY;
    const d = to - from;
    if (Math.abs(d) < 2) return;
    cancelAnimationFrame(raf);
    const ms = reduce ? 0 : Math.min(1000, 620 + Math.abs(d) * 0.12);
    const t0 = performance.now();
    lockUntil = t0 + ms + 260;
    held = target;
    if (target) focus(target);
    const step = (now: number) => {
      const k = ms ? Math.min(1, (now - t0) / ms) : 1;
      const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      scrollTo(0, from + d * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else {
        held = null;
        ask();
      }
    };
    raf = requestAnimationFrame(step);
  };
  // move one section: down lands on the next section's top; up lands on the previous one's last screen
  const move = (dir: number) => {
    const i = index();
    const last = chaps.length - 1;
    if (dir > 0) {
      if (i === last) return glide(maxY(), chaps[last]);
      return glide(topOf(chaps[i + 1]), chaps[i + 1]);
    }
    if (i === last && scrollY >= maxY() - 2 && topOf(chaps[last]) < scrollY - 2) return glide(topOf(chaps[last]), chaps[last]);
    if (i === 0) return glide(0, chaps[0]);
    const prev = chaps[i - 1];
    const room = innerHeight - BAR;
    return glide(topOf(prev) + Math.max(0, prev.offsetHeight - room), prev);
  };
  // is there more of this section to read in that direction?
  const inside = (dir: number) => {
    const r = chaps[index()].getBoundingClientRect();
    return dir > 0 ? r.bottom > innerHeight + 6 : r.top < BAR - 6;
  };
  let acc = 0;
  let accT = 0;
  window.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (!desk.matches || e.ctrlKey || root.classList.contains('intro') || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const dir = Math.sign(e.deltaY);
      if (!dir) return;
      const now = performance.now();
      if (now < lockUntil) {
        // the tail of the same gesture (a trackpad keeps sending it) is swallowed, not turned into another move
        e.preventDefault();
        lockUntil = Math.max(lockUntil, now + 180);
        return;
      }
      if (inside(dir)) return;
      e.preventDefault();
      if (now - accT > 240) acc = 0;
      accT = now;
      acc += e.deltaY;
      if (Math.abs(acc) < 24) return;
      acc = 0;
      move(dir);
    },
    { passive: false },
  );
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!desk.matches || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || root.classList.contains('intro')) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable="true"], [role="tablist"]')) return;
    const down = e.key === 'PageDown' || e.key === 'ArrowDown' || (e.key === ' ' && !e.shiftKey);
    const up = e.key === 'PageUp' || e.key === 'ArrowUp' || (e.key === ' ' && e.shiftKey);
    if (e.key === ' ' && t.closest('button, a, summary')) return;
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      if (e.key === 'Home') glide(0, chaps[0]);
      else glide(maxY(), chaps[chaps.length - 1]);
      return;
    }
    if (!down && !up) return;
    const dir = down ? 1 : -1;
    if (inside(dir) && e.key.startsWith('Arrow')) return;
    e.preventDefault();
    if (performance.now() < lockUntil) return;
    move(dir);
  });
  // links to a section glide there too
  document.addEventListener('click', (e: MouseEvent) => {
    if (!desk.matches || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href')!.slice(1);
    const el = id ? document.getElementById(id) : null;
    if (!el) return;
    const sec = el.closest<HTMLElement>('main > section') ?? (el.id === 'main' ? chaps[0] : null);
    e.preventDefault();
    glide(sec ? topOf(sec) : topOf(el), sec);
    history.replaceState(null, '', `#${id}`);
  });

  // on the right: a dot per section, and a hint that there is more below. The hint comes up when you stop
  // scrolling, and goes as soon as you move or reach the last section
  const NAMES = ['Start', 'Why it matters', 'This run', 'How it works', 'Built with Kiro', 'Your floor plan', 'Practise it'];
  const rail = document.createElement('div');
  rail.className = 'rail';
  const list = document.createElement('nav');
  list.className = 'rail-dots';
  list.setAttribute('aria-label', 'Sections');
  chaps.forEach((c, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rail-dot';
    b.innerHTML = `<i aria-hidden="true"></i><span>${NAMES[i] ?? `Section ${i + 1}`}</span>`;
    b.setAttribute('aria-label', NAMES[i] ?? `Section ${i + 1}`);
    b.addEventListener('click', () => (desk.matches ? glide(topOf(c), c) : c.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' })));
    dots.push(b);
    list.append(b);
  });
  const more = document.createElement('div');
  more.className = 'more';
  more.setAttribute('aria-hidden', 'true');
  more.innerHTML = '<span>More below</span><i></i>';
  rail.append(list, more);
  document.body.append(rail);
  const was = cur;
  cur = null;
  if (was) focus(was);
  let idleT = 0;
  const hush = () => {
    more.classList.remove('show');
    clearTimeout(idleT);
    idleT = window.setTimeout(() => {
      const last = chaps.indexOf(cur as HTMLElement) === chaps.length - 1 || scrollY >= maxY() - 4;
      more.classList.toggle('show', !last && !root.classList.contains('intro'));
    }, 1600);
  };
  for (const ev of ['scroll', 'wheel', 'touchmove', 'keydown']) addEventListener(ev, hush, { passive: true });
  hush();
  // after the opening, the hint waits its turn like any other pause
  new MutationObserver(() => !root.classList.contains('intro') && hush()).observe(root, { attributes: true, attributeFilter: ['class'] });
}

/* ---------- the top bar: the fuse burns down as you read; the current chapter is lit ---------- */
{
  const fuse = document.querySelector<HTMLElement>('.fuse')!;
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.nav a')];
  const dot = document.querySelector<HTMLElement>('.nav-dot')!;
  const sections = links.map((a) => document.querySelector<HTMLElement>(a.hash));
  let current = -1;
  const place = (i: number) => {
    if (i === current) return;
    current = i;
    links.forEach((a, k) => a.classList.toggle('on', k === i));
    if (i < 0) {
      dot.style.opacity = '0';
      return;
    }
    const a = links[i];
    dot.style.opacity = '1';
    dot.style.width = `${a.offsetWidth}px`;
    dot.style.transform = `translateX(${a.offsetLeft}px)`;
  };
  const top = document.querySelector<HTMLElement>('.top')!;
  const heroEl = document.querySelector<HTMLElement>('.hero')!;
  const onScroll = () => {
    top.classList.toggle('at-hero', heroEl.getBoundingClientRect().bottom > innerHeight * 0.25);
    const max = document.documentElement.scrollHeight - innerHeight;
    fuse.style.setProperty('--p', String(max > 0 ? Math.min(1, scrollY / max) : 0));
    const mid = innerHeight * 0.35;
    let i = -1;
    sections.forEach((s, k) => { if (s && s.getBoundingClientRect().top < mid) i = k; });
    place(i);
  };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', () => { current = -2; onScroll(); });
  onScroll();
}

/* ---------- one loop drives every canvas scene on screen ---------- */
interface Scene { el: HTMLElement; on: boolean; draw(now: number, dt: number): void; resize(): void }
const scenes: Scene[] = [];
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const s = scenes.find((x) => x.el === e.target);
    if (s) s.on = e.isIntersecting;
  }
});
const ro = new ResizeObserver((entries) => {
  for (const e of entries) {
    const s = scenes.find((x) => x.el === e.target);
    if (!s) continue;
    s.resize();
    s.draw(frozen, 0);
  }
});
const addScene = (s: Scene) => {
  scenes.push(s);
  seen.observe(s.el);
  ro.observe(s.el);
};
let last = performance.now();
let frozen = last;
const tick = (now: number) => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (motion) frozen = now;
  for (const s of scenes) if (s.on) s.draw(frozen, motion ? dt : 0);
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
// development only: step every scene forward by hand (a hidden preview pane pauses animation frames)
if (import.meta.env.DEV) {
  Object.assign(window, {
    __landing: {
      step(seconds: number) {
        const n = Math.ceil(seconds / 0.05);
        for (let i = 0; i < n; i++) {
          frozen += 50;
          for (const s of scenes) s.draw(frozen, 0.05);
        }
        document.getAnimations().forEach((a) => {
          if (a.effect?.getComputedTiming().iterations === Infinity) return;
          a.finish();
        });
      },
    },
  });
}

// the hero's backdrop: the manor's plan under a wandering torch, smoke and embers, mirroring the live run
let heroBg: ReturnType<typeof heroFx> | null = null;
{
  const heroEl = document.querySelector<HTMLElement>('.hero')!;
  heroBg = heroFx(heroEl);
  addScene({ el: heroEl, on: true, draw: heroBg.draw, resize: heroBg.resize });
}

const fontsReady = Promise.race([document.fonts.load('500 11px "Fragment Mono"').then(() => undefined), new Promise<void>((r) => setTimeout(r, 2500))]);

async function loadSample(id: string): Promise<{ model: BuildingModel; C: Compiled }> {
  const res = await fetch(`${base}samples/${id}/model.json`);
  const model = parseBuildingModel(await res.json());
  return { model, C: compile(model) };
}

/* ---------- the hero: the simulator itself, in 3D, with the director's camera ---------- */
let hero: Hero | null = null;
/** The run the hero is showing, so the simulator links can open that same run where the visitor left it. */
let heroRun: RecordedRun | null = null;
let introDone = !document.documentElement.classList.contains('intro');
async function startHero() {
  const wait = $('hero-wait');
  try {
    const { mountHero } = await import('./hero3d.tsx');
    hero = await mountHero($('hero-3d'), { stage: $('stage'), t: $('hud-t'), out: $('hud-out'), ghosts: $('hud-ghosts'), ghostsWord: $('hud-gl'), hint: $('hero-hint'), wait, toast: $('hero-toast') }, reduce, !introDone);
    if (introDone) hero.setMotion(motion);
    onMotion.push((on) => hero?.setMotion(on));
    hero.onRun((run, C) => {
      heroRun = run;
      $('hud-all').textContent = String(run.occupantCount);
      tally(run, C);
      ledger(run, C);
    });
  } catch (e) {
    console.error(e);
    wait.textContent = 'The 3D view couldn’t load here. The simulator also has a flat plan view.';
  }
}
/* "Start simulation" (hero and close) and "Open simulator" open the run the hero is showing: the same building, crowd
   type, fire and crowd, at the moment it has reached. The address is built as the link is used; without a run (or
   without JavaScript) they open the simulator's front door. */
for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href="app.html"]')) {
  const point = () => {
    const r = heroRun;
    a.href = handoffHref(r && hero ? { planId: HERO_PLAN, preset: r.config.preset, cell: r.config.ignitionCell, seed: r.config.seed, t: hero.time() } : null);
  };
  for (const ev of ['pointerdown', 'focus', 'click', 'auxclick', 'contextmenu']) a.addEventListener(ev, point);
}

const runKey = (run: RecordedRun) => run.config.ignitionCell + run.config.seed * 7;
const causeText = (c: string) => CAUSE_LABELS[c as keyof typeof CAUSE_LABELS] ?? c;

/* the run's losses: one ghost per guest, coloured by what the simulation recorded */
const CAUSE_COLOR: Record<string, string> = {
  SMOKE: '#B9AEDA', LATE_START: '#FFD66B', FAMILIAR_EXIT: '#C59EFF', CROWD: '#FF9F45', WENT_BACK: '#7FD6C2', CUT_OFF: '#FF7A5C', TRAPPED: '#FF8FA3',
};
const roomAt = (C: Compiled, x: number, y: number) => {
  const r = C.room[Math.floor(y / CELL_SIZE_M) * C.w + Math.floor(x / CELL_SIZE_M)];
  const l = r >= 0 ? C.rooms[r]?.label : undefined;
  return l ? (/^the /i.test(l) ? `in ${l}` : `in the ${l.toLowerCase()}`) : '';
};
function tally(run: RecordedRun, C: Compiled) {
  $('tl-n').textContent = String(run.ghosts.length);
  $('tl-all').textContent = String(run.occupantCount);
  const counts = new Map<string, number>();
  run.ghosts.forEach((g) => counts.set(g.causes[0], (counts.get(g.causes[0]) ?? 0) + 1));
  const rank = [...counts].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const order = run.ghosts.map((g, i) => ({ g, i })).sort((a, b) => rank.indexOf(a.g.causes[0]) - rank.indexOf(b.g.causes[0]) || a.g.timeS - b.g.timeS);
  const box = $('tl-ghosts');
  box.innerHTML = '';
  order.forEach(({ g, i }, k) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tg';
    const label = `${guestName(i, runKey(run))} · ${causeText(g.causes[0])} · lost at ${fmtTime(g.timeS)} ${roomAt(C, g.x, g.y)}`.trim();
    b.setAttribute('aria-label', label);
    b.dataset.tip = label;
    b.style.setProperty('--c', CAUSE_COLOR[g.causes[0]] ?? '#8B8199');
    b.style.setProperty('--k', String(k));
    b.innerHTML = GHOST_SVG;
    b.addEventListener('click', () => hero?.showGhost(i));
    box.append(b);
  });
  $('tl-key').innerHTML = run.ghosts.length
    ? rank.map((c) => `<span style="--c:${CAUSE_COLOR[c] ?? '#8B8199'}"><i></i>${causeText(c)} <b>${counts.get(c)}</b></span>`).join('')
    : '<span class="none">Everyone got out. Move the fire to try another start.</span>';
}

/* the run's own numbers, beside the real fires */
function ledger(run: RecordedRun, C: Compiled) {
  const n = run.occupantCount;
  const used = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    for (let k = 1; k < run.frameCount; k++) {
      if (run.states[k * n + i] !== OCC.out || run.states[(k - 1) * n + i] === OCC.out) continue;
      const x = run.xs[(k - 1) * n + i];
      const y = run.ys[(k - 1) * n + i];
      let best = '';
      let bd = Infinity;
      for (const e of C.exits) {
        const d = Math.hypot(e.cx - x, e.cy - y);
        if (d < bd) { bd = d; best = e.name; }
      }
      used.set(best, (used.get(best) ?? 0) + 1);
      break;
    }
  }
  const top = [...used].sort((a, b) => b[1] - a[1])[0];
  const first = [...run.ghosts].sort((a, b) => a.timeS - b.timeS)[0];
  const late = run.ghosts.filter((g) => g.causes.includes('LATE_START')).length;
  const put = (id: string, text: string) => {
    const b = $(id);
    if (b.textContent === text) return;
    b.textContent = text;
    if (motion) {
      b.classList.remove('roll-in');
      void b.offsetWidth;
      b.classList.add('roll-in');
    }
  };
  put('lv-first', first ? fmtTime(first.timeS) : 'None');
  $('lv-first').nextElementSibling!.textContent = first ? 'first guest lost' : 'everyone got out';
  put('lv-late', `${late} of ${run.ghosts.length}`);
  const out = [...used.values()].reduce((a, b) => a + b, 0);
  put('lv-door', top ? `${top[1]} of ${out}` : '0');
  const others = C.exits.length - 1;
  $('lv-door-l').textContent = top ? (others ? `chose the ${top[0].toLowerCase()}, 1 of ${C.exits.length} exits` : 'used the only exit') : 'got out';
  // the heading says where this run's fire is and where its crowd went; it holds for any fire
  const room = C.rooms[C.fireRoom[run.config.ignitionCell]]?.label;
  if (room && top) {
    const the = (r: string) => (/^the /i.test(r) ? r : `the ${r.toLowerCase()}`);
    const exit = top[0].toLowerCase();
    const share = out ? top[1] / out : 0;
    const who = share >= 0.7 ? 'Most of the guests' : share >= 0.55 ? 'More than half the guests' : share >= 0.45 ? 'Half the guests' : share >= 0.38 ? 'Nearly half the guests' : '';
    const a = `The fire starts in ${the(room)}.`;
    const b = others === 0 ? `There is one way out, the ${exit}.` : who ? `${who} still leave by the ${exit}.` : `The busiest way out is the ${exit}, with ${top[1]} guests.`;
    if ($('why-a').textContent !== a) $('why-a').textContent = a;
    if ($('why-b').textContent !== b) $('why-b').textContent = b;
  }
}
// each row's line beats, goes flat, then turns red with the run's number beside it; pointing at it beats again
const beat = (li: HTMLElement) => {
  if (li.classList.contains('beat') && !li.classList.contains('dead')) return;
  li.classList.remove('beat', 'dead');
  void li.offsetWidth;
  li.classList.add('beat');
  window.clearTimeout(Number(li.dataset.t ?? 0));
  li.dataset.t = String(window.setTimeout(() => li.classList.add('dead'), reduce ? 0 : 2500));
};
document.querySelectorAll<HTMLElement>('.ledger li').forEach((li) => li.addEventListener('pointerenter', () => li.classList.contains('lit') && beat(li)));
// the rows beat when this section is the one in focus (not while it is still sliding in, dimmed), and again each
// time it comes back; the real-world numbers count up the first time
{
  const rows = [...document.querySelectorAll<HTMLElement>('.ledger li')];
  const sec = document.querySelector<HTMLElement>('.why');
  const count = (li: HTMLElement) => {
    const span = li.querySelector<HTMLElement>('.num span[data-to]');
    if (!span || !motion || span.dataset.counted) return;
    span.dataset.counted = '1';
    const to = Number(span.dataset.to);
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 700);
      span.textContent = String(Math.round(to * (1 - (1 - k) ** 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    step();
    setTimeout(() => (span.textContent = String(to)), 800);
  };
  let timers: number[] = [];
  const play = () => {
    timers.forEach((t) => clearTimeout(t));
    timers = rows.map((li, i) =>
      window.setTimeout(() => {
        li.classList.add('lit');
        beat(li);
        count(li);
      }, 350 + i * 420),
    );
  };
  if (reduce || !sec) rows.forEach((r) => (r.classList.add('lit'), beat(r)));
  else {
    sec.addEventListener('chapfocus', play);
    if (sec.classList.contains('in-focus')) play();
  }
}

/* ---------- the detector, live: Apartment 13B first, then any plan dropped on it ---------- */
interface Job {
  plan: LoadedPlan;
  ink: HTMLCanvasElement;
  walls: HTMLCanvasElement | null;
  rooms: HTMLCanvasElement[];
  boxes: { x0: number; y0: number; x1: number; y1: number }[];
  auto: ReturnType<typeof autoDetect>;
}

function readPlan(plan: LoadedPlan, preset: 'residential-night' | 'office', name: string): Job {
  const d = detect(plan);
  const auto = autoDetect(d.mask, plan.w, plan.h, d.stroke, preset, { raw: d.raw });
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = plan.w;
    c.height = plan.h;
    return c;
  };
  const ink = mk();
  {
    const g = ink.getContext('2d')!;
    const img = g.createImageData(plan.w, plan.h);
    for (let i = 0; i < plan.grey.length; i++) img.data.set([196, 186, 214, Math.round((255 - plan.grey[i]) * 0.55)], i * 4);
    g.putImageData(img, 0, 0);
  }
  if (!auto) return { plan, ink, walls: null, rooms: [], boxes: [], auto };
  const walls = mk();
  {
    const g = walls.getContext('2d')!;
    const img = g.createImageData(plan.w, plan.h);
    for (let i = 0; i < auto.wall.length; i++) if (auto.wall[i]) img.data.set([197, 158, 255, 255], i * 4);
    g.putImageData(img, 0, 0);
  }
  const state: EditorState = { imgW: plan.w, imgH: plan.h, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale };
  const grid = rasterise(state, name, preset).grid;
  const tints = ['144, 70, 255', '197, 158, 255'];
  const boxes: Job['boxes'] = [];
  const rooms = auto.rooms.map((room, ri) => {
    const c = mk();
    if (!grid) return c;
    const g = c.getContext('2d')!;
    const cell = Math.floor(room.seed[1] / grid.pxPerCell) * grid.w + Math.floor(room.seed[0] / grid.pxPerCell);
    const target = grid.room[cell];
    if (target < 0) return c;
    g.fillStyle = `rgba(${tints[ri % 2]}, ${ri % 2 ? 0.16 : 0.24})`;
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (let i = 0; i < grid.room.length; i++) {
      if (grid.room[i] !== target) continue;
      const x = i % grid.w;
      const y = (i - x) / grid.w;
      g.fillRect(x * grid.pxPerCell, y * grid.pxPerCell, grid.pxPerCell + 0.5, grid.pxPerCell + 0.5);
      box.x0 = Math.min(box.x0, x * grid.pxPerCell);
      box.y0 = Math.min(box.y0, y * grid.pxPerCell);
      box.x1 = Math.max(box.x1, (x + 1) * grid.pxPerCell);
      box.y1 = Math.max(box.y1, (y + 1) * grid.pxPerCell);
    }
    boxes[ri] = box;
    return c;
  });
  return { plan, ink, walls, rooms, boxes, auto };
}

async function detector() {
  const canvas = $<HTMLCanvasElement>('detect-scene');
  const fig = canvas.parentElement!;
  const found = $('detect-found');
  const go = $<HTMLButtonElement>('detect-go');
  const input = $<HTMLInputElement>('detect-file');
  let job: Job;
  let mine: File | null = null;
  const tell = (j: Job, name: string) => {
    const a = j.auto;
    if (!a) {
      found.textContent = `No building outline found in ${name}. You can draw it in the simulator.`;
      return;
    }
    const n = (k: number | string, w: string, cls = '') => `<span class="fs${cls}"><b>${k}</b><span>${w}</span></span>`;
    const plural = (k: number, w: string) => (k === 1 ? w : `${w}s`);
    found.innerHTML = n(a.rooms.length, plural(a.rooms.length, 'room')) + n(a.doors.length, plural(a.doors.length, 'doorway')) + n(a.exits.length, plural(a.exits.length, 'exit'), ' ex') + n(`≈${a.scale.meters} m`, 'wide');
  };
  try {
    const plan = await loadPlanUrl(`${base}samples/apartment-13b/plan.png`);
    job = readPlan(plan, 'residential-night', 'Apartment 13B');
    tell(job, 'Apartment 13B');
  } catch (e) {
    console.error(e);
    found.textContent = 'The plan reader couldn’t load. Try reloading the page.';
    return;
  }

  const ctx = canvas.getContext('2d')!;
  let fit = { s: 1, ox: 0, oy: 0, w: 1, h: 1, dpr: 1 };
  const resize = () => {
    const b = canvas.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(b.width * dpr);
    canvas.height = Math.round(b.height * dpr);
    const pad = 32;
    const s = Math.min((b.width - 2 * pad) / job.plan.w, (b.height - 2 * pad) / job.plan.h);
    fit = { s, ox: (b.width - job.plan.w * s) / 2, oy: (b.height - job.plan.h * s) / 2, w: b.width, h: b.height, dpr };
  };
  resize();
  const CYCLE = 6;
  let t = reduce ? 9 : 0;

  // a dropped plan is read right here, in the browser, then can go on to the simulator
  const take = async (file: File | undefined) => {
    if (!file) return;
    found.textContent = `Reading ${file.name}…`;
    try {
      const plan = await loadPlanFile(file);
      await new Promise((r) => setTimeout(r, 30)); // let the line paint before the heavy read
      const name = file.name.replace(/\.[a-z]+$/i, '');
      job = readPlan(plan, 'office', name);
      mine = file;
      resize();
      t = reduce ? 9 : 0;
      tell(job, name);
      go.hidden = false;
    } catch (e) {
      found.textContent = e instanceof Error ? e.message : String(e);
    }
  };
  input.addEventListener('change', () => void take(input.files?.[0]));
  fig.addEventListener('click', () => (t = 0));
  fig.style.cursor = 'pointer';
  fig.addEventListener('dragover', (e) => {
    e.preventDefault();
    fig.classList.add('over');
  });
  fig.addEventListener('dragleave', () => fig.classList.remove('over'));
  fig.addEventListener('drop', (e) => {
    e.preventDefault();
    fig.classList.remove('over');
    void take(e.dataTransfer?.files[0]);
  });
  go.addEventListener('click', async () => {
    if (mine) await putPlan(mine);
    location.href = `${base}app.html#import`;
  });

  const P = (p: [number, number]): [number, number] => [fit.ox + p[0] * fit.s, fit.oy + p[1] * fit.s];
  const back = (u: number) => 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;
  addScene({
    el: fig,
    on: false,
    resize,
    draw(_now, dt) {
      t = Math.min(CYCLE, t + dt);
      const { plan, ink, walls, rooms, boxes, auto } = job;
      const g = ctx;
      const W = plan.w * fit.s;
      const H = plan.h * fit.s;
      g.setTransform(fit.dpr, 0, 0, fit.dpr, 0, 0);
      g.clearRect(0, 0, fit.w, fit.h);
      g.strokeStyle = 'rgba(197, 158, 255, 0.05)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = (fit.ox % 24) + 0.5; x < fit.w; x += 24) { g.moveTo(x, 0); g.lineTo(x, fit.h); }
      for (let y = (fit.oy % 24) + 0.5; y < fit.h; y += 24) { g.moveTo(0, y); g.lineTo(fit.w, y); }
      g.stroke();
      // the drawing drops in like a file
      const u = Math.min(1, t / 0.45);
      g.save();
      g.globalAlpha = Math.min(1, u * 1.6);
      g.translate(fit.ox + W / 2, fit.oy + H / 2 - (1 - back(u)) * 40);
      g.rotate((1 - back(u)) * -0.06);
      g.drawImage(ink, -W / 2, -H / 2, W, H);
      g.restore();
      if (!auto || !walls) return;
      // the walls it kept, swept in from the top
      if (t > 0.45) {
        const k = Math.min(1, (t - 0.45) / 0.7);
        g.save();
        g.beginPath();
        g.rect(fit.ox - 4, fit.oy - 4, W + 8, (H + 8) * k);
        g.clip();
        g.shadowColor = 'rgba(197, 158, 255, 0.7)';
        g.shadowBlur = 8;
        g.drawImage(walls, fit.ox, fit.oy, W, H);
        g.restore();
        if (k < 1) {
          const by = fit.oy + H * k;
          const beam = g.createLinearGradient(0, by - 46, 0, by);
          beam.addColorStop(0, 'rgba(168, 102, 255, 0)');
          beam.addColorStop(1, 'rgba(168, 102, 255, 0.28)');
          g.fillStyle = beam;
          g.fillRect(fit.ox - 6, by - 46, W + 12, 46);
          g.shadowColor = 'rgba(197, 158, 255, 1)';
          g.shadowBlur = 12;
          g.fillStyle = '#E9DCFF';
          g.fillRect(fit.ox - 10, by - 1, W + 20, 2);
          g.shadowBlur = 0;
        }
      }
      // rooms, one by one
      rooms.forEach((layer, i) => {
        const at = 1.15 + i * 0.12;
        if (t < at) return;
        const u = Math.min(1, (t - at) / 0.22);
        g.globalAlpha = u;
        g.drawImage(layer, fit.ox, fit.oy, W, H);
        const bx = boxes[i];
        if (bx && Number.isFinite(bx.x0)) {
          const pad = (1 - u) * 10 + 3;
          const x0 = fit.ox + bx.x0 * fit.s - pad;
          const y0 = fit.oy + bx.y0 * fit.s - pad;
          const x1 = fit.ox + bx.x1 * fit.s + pad;
          const y1 = fit.oy + bx.y1 * fit.s + pad;
          const L = Math.min(12, (x1 - x0) / 4, (y1 - y0) / 4);
          g.strokeStyle = 'rgba(233, 220, 255, 0.85)';
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(x0, y0 + L); g.lineTo(x0, y0); g.lineTo(x0 + L, y0);
          g.moveTo(x1 - L, y0); g.lineTo(x1, y0); g.lineTo(x1, y0 + L);
          g.moveTo(x1, y1 - L); g.lineTo(x1, y1); g.lineTo(x1 - L, y1);
          g.moveTo(x0 + L, y1); g.lineTo(x0, y1); g.lineTo(x0, y1 - L);
          g.stroke();
        }
        g.globalAlpha = 1;
      });
      // doorways
      const dAt = 1.3 + rooms.length * 0.12;
      if (t > dAt) {
        g.strokeStyle = `rgba(197, 158, 255, ${Math.min(1, (t - dAt) / 0.3)})`;
        g.lineWidth = 3;
        g.lineCap = 'round';
        const swing = Math.min(1, (t - dAt) / 0.35);
        for (const d of auto.doors) {
          const [ax, ay] = P(d.a);
          const [bx, by] = P(d.b);
          const r = Math.hypot(bx - ax, by - ay);
          const a0 = Math.atan2(by - ay, bx - ax);
          g.beginPath();
          g.moveTo(ax, ay);
          g.lineTo(ax + Math.cos(a0 - swing * Math.PI / 2) * r, ay + Math.sin(a0 - swing * Math.PI / 2) * r);
          g.stroke();
          g.save();
          g.setLineDash([2, 3]);
          g.lineWidth = 1;
          g.beginPath();
          g.arc(ax, ay, r, a0 - swing * Math.PI / 2, a0);
          g.stroke();
          g.restore();
        }
      }
      // exits, by name
      const eAt = dAt + 0.45;
      if (t > eAt) {
        g.globalAlpha = Math.min(1, (t - eAt) / 0.3);
        for (const e of auto.exits) {
          const [ax, ay] = P(e.a);
          const [bx, by] = P(e.b);
          g.strokeStyle = INK.exit;
          g.shadowColor = 'rgba(182, 243, 106, 0.9)';
          g.shadowBlur = 10;
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(ax, ay);
          g.lineTo(bx, by);
          g.stroke();
          g.shadowBlur = 0;
          g.font = '400 12px "Fragment Mono", ui-monospace, monospace';
          g.fillStyle = INK.exit;
          const left = (ax + bx) / 2 < fit.w / 2;
          g.textAlign = left ? 'left' : 'right';
          g.textBaseline = 'middle';
          g.fillText(e.name, (ax + bx) / 2 + (left ? 10 : -10), (ay + by) / 2 - 14);
        }
        g.globalAlpha = 1;
      }
      // the scale it read, as a dimension along the top
      const sAt = eAt + 0.45;
      if (t > sAt) {
        const k = Math.min(1, (t - sAt) / 0.4);
        const [ax, ay] = P(auto.scale.a);
        const [bx] = P(auto.scale.b);
        const y = Math.max(14, ay - 10);
        g.strokeStyle = INK.lilac;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(ax, y);
        g.lineTo(ax + (bx - ax) * k, y);
        g.moveTo(ax, y - 5);
        g.lineTo(ax, y + 5);
        if (k === 1) {
          g.moveTo(bx, y - 5);
          g.lineTo(bx, y + 5);
        }
        g.stroke();
        if (k === 1) {
          g.fillStyle = INK.lilac;
          g.font = '400 12px "Fragment Mono", ui-monospace, monospace';
          g.textAlign = 'center';
          g.textBaseline = 'bottom';
          g.fillText(`${auto.scale.meters} m`, (ax + bx) / 2, y - 3);
        }
      }
    },
  });
}

/* ---------- Kiro: four steps over one panel. It walks itself through once when it arrives; after that the tabs are yours ---------- */
function kiro() {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('#pipe [role="tab"]')];
  const pipe = $('pipe');
  const term = $('term');
  const panes = [$('kp-spec'), $('kp-steer'), term, term];
  const cap = $('kcap');
  const lines = [...term.querySelectorAll<HTMLElement>('.tl')];
  const first = lines[0].querySelector<HTMLElement>('.cmd')!;
  const cmd = first.textContent ?? '';
  const nums = [...term.querySelectorAll<HTMLElement>('.n')];
  const last = tabs.length - 1;
  let token = 0;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const show = (k: number) => {
    tabs.forEach((t, j) => {
      t.setAttribute('aria-selected', String(j === k));
      t.tabIndex = j === k ? 0 : -1;
      t.parentElement!.classList.toggle('cur', j === k);
      t.parentElement!.classList.toggle('done', j < k || k === last);
    });
    pipe.style.setProperty('--prog', String(k / last));
    for (const p of new Set(panes)) p.hidden = p !== panes[k];
    const c = tabs[k].dataset.cap ?? '';
    if (cap.textContent !== c) cap.textContent = c;
  };
  const filled = () => {
    first.textContent = cmd;
    lines.forEach((l) => l.classList.add('on'));
    nums.forEach((n) => (n.textContent = n.dataset.n ?? ''));
  };
  // the hook's run, replayed: the save, the hook, each check counting up, then the verdict
  const runTerm = async (my: number) => {
    lines.forEach((l) => l.classList.remove('on'));
    nums.forEach((n) => (n.textContent = '0'));
    lines[0].classList.add('on');
    for (let i = 0; i <= cmd.length; i++) {
      if (my !== token) return;
      first.textContent = cmd.slice(0, i);
      await wait(22);
    }
    for (const l of lines.slice(1)) {
      await wait(l.classList.contains('ok') ? 380 : 520);
      if (my !== token) return;
      l.classList.add('on');
      if (l.classList.contains('sum')) show(last);
      const n = l.querySelector<HTMLElement>('.n');
      if (!n) continue;
      const to = Number(n.dataset.n);
      const t0 = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 340);
        n.textContent = String(Math.round(to * k));
        if (k < 1 && my === token) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      setTimeout(() => (n.textContent = String(to)), 420);
    }
  };
  const play = async (from: number) => {
    const my = ++token;
    if (reduce) {
      filled();
      show(from);
      return;
    }
    for (let k = from; k < 2; k++) {
      show(k);
      await wait(3200);
      if (my !== token) return;
    }
    show(2);
    await runTerm(my);
  };
  const pick = (k: number) => {
    if (k === 2) return void play(2);
    ++token;
    if (k === last) filled();
    show(k);
  };
  tabs.forEach((t, k) => t.addEventListener('click', () => pick(k)));
  pipe.addEventListener('keydown', (e) => {
    const k = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (k < 0) return;
    const to = e.key === 'ArrowRight' ? Math.min(last, k + 1) : e.key === 'ArrowLeft' ? Math.max(0, k - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (to < 0) return;
    e.preventDefault();
    tabs[to].focus();
    pick(to);
  });
  $('term-replay').addEventListener('click', () => void play(0));
  term.addEventListener('click', () => void play(2));
  first.textContent = '';
  term.classList.add('armed');
  show(0);
  $('kpanel').addEventListener('arrive', () => void play(0), { once: true });
}

/* ---------- one switch stops every animation on the page ---------- */
{
  const btn = $<HTMLButtonElement>('pause');
  if (reduce) btn.hidden = true;
  btn.addEventListener('click', () => {
    motion = !motion;
    btn.setAttribute('aria-pressed', String(!motion));
    btn.setAttribute('aria-label', motion ? 'Pause motion' : 'Resume motion');
    document.body.classList.toggle('still', !motion);
    onMotion.forEach((f) => f(motion));
  });
}

/* ---------- motion that says something ---------- */
// section headings land word by word as their chapter arrives
if (!reduce) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('go');
        io.unobserve(e.target);
      }
    },
    { threshold: 0.4 },
  );
  document.querySelectorAll<HTMLElement>('main h2').forEach((h) => {
    let i = 0;
    const split = (el: HTMLElement) => {
      for (const node of [...el.childNodes]) {
        if (node.nodeType === Node.TEXT_NODE) {
          const frag = document.createDocumentFragment();
          for (const part of (node.textContent ?? '').split(/(\s+)/)) {
            if (!part) continue;
            if (/^\s+$/.test(part)) { frag.append(part); continue; }
            const w = document.createElement('span');
            w.className = 'w';
            w.textContent = part;
            w.style.setProperty('--i', String(i++));
            frag.append(w);
          }
          node.replaceWith(frag);
        } else if (node instanceof HTMLElement) {
          // a gradient line lands whole, so its colours stay continuous
          if (node.classList.contains('burn')) {
            node.classList.add('w');
            node.style.setProperty('--i', String(i++));
          } else split(node);
        }
      }
    };
    split(h);
    h.classList.add('split');
    io.observe(h);
  });
}
// chapter tags pulse and draw their line when reached
{
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('lit');
        io.unobserve(e.target);
      }
    },
    { threshold: 1 },
  );
  document.querySelectorAll<HTMLElement>('.chapter').forEach((c) => io.observe(c));
}
// the main buttons lean toward the pointer
if (!reduce && matchMedia('(pointer: fine)').matches) {
  document.querySelectorAll<HTMLElement>('.btn.pri').forEach((b) => {
    b.classList.add('mag');
    b.addEventListener('pointermove', (e) => {
      const r = b.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
      const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
      b.style.transform = `translate(${(dx * 10).toFixed(1)}px, ${(dy * 6).toFixed(1)}px)`;
    });
    b.addEventListener('pointerleave', () => (b.style.transform = ''));
  });
}
// diagrams tilt a little under the pointer
if (!reduce && matchMedia('(pointer: fine)').matches) {
  document.querySelectorAll<HTMLElement>('.pic, .term, .tree').forEach((el) => {
    el.classList.add('tilt');
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      el.classList.add('held');
      el.style.setProperty('--ry', `${((x - 0.5) * 5).toFixed(2)}deg`);
      el.style.setProperty('--rx', `${((0.5 - y) * 4).toFixed(2)}deg`);
      el.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
      el.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
    });
    el.addEventListener('pointerleave', () => {
      el.classList.remove('held');
      el.style.setProperty('--rx', '0deg');
      el.style.setProperty('--ry', '0deg');
    });
  });
}

// the 3D scene mounts straight away, out of sight and at rest behind the opening, so the run is on screen and ready
// the moment the opening hands over; it starts playing then
setTimeout(() => void startHero(), 60);
void introLanded.then(() => {
  introDone = true;
  hero?.setMotion(motion);
});
void fontsReady.then(detector);
kiro();
