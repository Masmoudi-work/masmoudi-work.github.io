const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const mouse = matchMedia('(hover: hover) and (pointer: fine)');

/* ---------- Projects ---------- */

// Projects with more than one film. Every other project plays media/films/<id>.mp4.
const CUTS = {
  fekih: [['Jebbas', 'fekih'], ['Match cuts', 'fekih-match'], ['Suits', 'fekih-suits']],
  byou: [['16:9', 'byou'], ['1:1', 'byou-square'], ['9:16', 'byou-vertical']],
  logos: [['Babke', 'logo-babke'], ['Magic House', 'logo-magic-house'], ['Shpa9', 'logo-shpa9'], ['Ijeni', 'logo-ijeni']],
};
// Films without a sound track get no sound button
const SILENT = new Set(['logo-babke', 'logo-ijeni']);

const projects = [...document.querySelectorAll('[data-project]')].map((link) => ({
  id: link.dataset.project,
  title: link.querySelector('.title').textContent,
  line: link.querySelector('.line').textContent,
}));

/* ---------- Theatre: the address bar decides what is open, so every film has its own link ---------- */

const theatre = $('theatre');
const room = $('room');
const film = $('film');
const seek = $('seek');
let openedHere = false;

const byHash = () => {
  const id = location.hash.slice(1);
  return projects.find((p) => p.id === id);
};

// Films arrive in pieces of about four seconds, made from media/films. There is no video file to save.
let stopStream = () => {};
function stream(file) {
  const folder = `media/stream/${file}/`;
  if (!window.MediaSource) { film.src = `${folder}index.m3u8`; return; } // iPhones join the pieces themselves

  const AHEAD = 30; // seconds kept ready
  const source = new MediaSource();
  let stopped = false;
  let request; // the piece on its way
  const requests = new Set();
  let current = -1;
  film.src = URL.createObjectURL(source);

  async function get(name, as) {
    for (let tries = 1; ; tries++) {
      const control = request = new AbortController();
      requests.add(control);
      let stalled = false;
      let timer;
      const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { stalled = true; control.abort(); }, 8000);
      };
      alive();
      try {
        const answer = await fetch(folder + name, { signal: control.signal });
        if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
        const bits = [];
        for (const reader = answer.body.getReader(); ;) {
          const { done, value } = await reader.read();
          if (done) break;
          bits.push(value);
          alive();
        }
        return await new Response(new Blob(bits))[as]();
      } catch (error) {
        if (error.name === 'AbortError' && !stalled) throw error;
        if (tries === 3) throw stalled ? new Error(`${name}: no answer`) : error;
        await new Promise((done) => setTimeout(done, stalled ? 0 : tries * 700));
        if (stopped) throw error;
      } finally {
        clearTimeout(timer);
        requests.delete(control);
      }
    }
  }

  async function run() {
    await new Promise((done) => source.addEventListener('sourceopen', done, { once: true }));
    URL.revokeObjectURL(film.src);
    const firsts = [get('index.json', 'json'), get('start.mp4', 'arrayBuffer'), get('000.m4s', 'arrayBuffer')];
    let first = firsts[2];
    first.catch(() => {}); // dealt with where the piece is used
    const [{ type, parts, offset }, opening] = await Promise.all(firsts.slice(0, 2));
    if (stopped) return;
    const starts = [];
    let length = 0;
    for (const part of parts) { starts.push(length); length += part; }
    const track = source.addSourceBuffer(type);
    source.duration = length;
    const change = (act) => new Promise((done, fail) => {
      track.onupdateend = done;
      track.onerror = fail;
      act();
    });
    await change(() => track.appendBuffer(opening));
    track.timestampOffset = -offset; // the pieces are stamped a few frames late

    const pieceAt = (time) => Math.max(starts.findLastIndex((start) => start <= time + 0.05), 0);
    const ready = (i) => {
      const middle = starts[i] + parts[i] / 2;
      for (let k = 0; k < track.buffered.length; k++) {
        if (track.buffered.start(k) <= middle && middle <= track.buffered.end(k)) return true;
      }
      return false;
    };
    const jump = () => {
      const i = pieceAt(film.currentTime);
      if (current >= 0 && i !== current && !ready(i)) request.abort();
    };
    film.addEventListener('seeking', jump);
    const quit = stopStream;
    stopStream = () => { film.removeEventListener('seeking', jump); quit(); };

    let misses = 0;
    while (!stopped) {
      let i = pieceAt(film.currentTime);
      while (i < parts.length && ready(i)) i++;
      const all = i === parts.length;
      if (all && source.readyState === 'open') source.endOfStream();
      if (all || starts[i] > film.currentTime + AHEAD) {
        await new Promise((done) => {
          film.addEventListener('timeupdate', done, { once: true });
          film.addEventListener('seeking', done, { once: true });
        });
        continue;
      }
      try {
        current = i;
        const early = i === 0 && first;
        first = null;
        const piece = await (early || get(`${String(i).padStart(3, '0')}.m4s`, 'arrayBuffer'));
        if (stopped) return;
        await change(() => track.appendBuffer(piece));
        misses = ready(i) ? 0 : misses + 1;
        if (misses === 3) throw new Error(`${file}: piece ${i} is not usable`);
      } catch (error) {
        if (stopped) return;
        if (error.name === 'QuotaExceededError') {
          // Memory is full: let go of what was already watched
          const old = film.currentTime - 10;
          if (old > 0) await change(() => track.remove(0, old));
          else await new Promise((done) => film.addEventListener('timeupdate', done, { once: true }));
        } else if (error.name !== 'AbortError') throw error;
      } finally { current = -1; }
    }
  }

  stopStream = () => { stopped = true; for (const each of requests) each.abort(); stopStream = () => {}; };
  run().catch(() => { if (!stopped) { $('failed').hidden = false; wake(); } });
}
// No "Save video as" or "Save image as"
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('video, img, .frame, .room') || e.target.matches('.hero')) e.preventDefault();
});

function load(file) {
  $('failed').hidden = true;
  $('glow').src = `media/stills/${file}.webp`;
  stopStream();
  stream(file);
  $('volume-box').hidden = SILENT.has(file);
  film.play().catch(() => {});
  for (const b of $('cuts').children) b.setAttribute('aria-pressed', b.dataset.file === file);
  drawTime();
  wake();
}
// One film shown in several shapes: the shape you click is the version that opens
let asked = null;
document.querySelectorAll('.shapes .frame').forEach((frame) => frame.addEventListener('click', (e) => {
  if (!e.ctrlKey && !e.metaKey && !e.shiftKey) asked = frame.dataset.file;
}));
function show(project) {
  $('film-title').textContent = project.title;
  $('film-line').textContent = project.line;
  const cuts = CUTS[project.id] ?? [];
  $('cuts').replaceChildren(...cuts.map(([label, file]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.file = file;
    b.addEventListener('click', () => load(file));
    return b;
  }));
  const next = projects[(projects.indexOf(project) + 1) % projects.length];
  $('next').href = `#${next.id}`;
  $('next-title').textContent = next.title;
  if (!theatre.open) theatre.showModal();
  syncAll();
  const version = cuts.find(([, file]) => file === asked) ?? cuts[0];
  asked = null;
  load(version?.[1] ?? project.id);
}
function route() {
  const project = byHash();
  if (project) show(project);
  else if (theatre.open) theatre.close();
}
function forget() { history.replaceState(null, '', location.pathname + location.search); }
function leave() {
  if (openedHere) history.back();
  else { forget(); route(); }
}
addEventListener('hashchange', () => { openedHere = true; route(); });
$('close').addEventListener('click', leave);
theatre.addEventListener('cancel', (e) => { e.preventDefault(); leave(); });
theatre.addEventListener('close', () => {
  if (byHash()) forget(); // the browser closed it by itself
  if (document.fullscreenElement) document.exitFullscreen();
  clearTimeout(idle);
  stopStream();
  film.removeAttribute('src');
  film.load();
  syncAll();
});
film.addEventListener('error', () => { if (film.getAttribute('src')) { $('failed').hidden = false; wake(); } });
// Replacing the entry keeps one step back to the page, however many projects were watched
$('next').addEventListener('click', (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  history.replaceState(null, '', e.currentTarget.hash);
  route();
});

/* Player controls */

let idle;
// Everything but the film fades away while it plays untouched
function wake() {
  room.classList.remove('idle');
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (film.paused || (mouse.matches && $('controls').querySelector(':hover'))) return;
    room.classList.add('idle');
  }, 2600);
}
const stamp = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function drawTime() {
  const length = film.duration || 0;
  const at = length ? film.currentTime / length : 0;
  seek.value = at * 1000;
  seek.style.setProperty('--at', `${at * 100}%`);
  const text = `${stamp(film.currentTime)} / ${stamp(length)}`;
  if ($('time').textContent !== text) {
    $('time').textContent = text;
    seek.setAttribute('aria-valuetext', text.replace('/', 'of'));
  }
}
function drawLoop() {
  drawTime();
  if (!film.paused) requestAnimationFrame(drawLoop);
}
function toggle() { film.paused ? film.play().catch(() => {}) : film.pause(); }
function drawState() {
  room.classList.toggle('paused', film.paused);
  $('toggle').setAttribute('aria-label', film.paused ? 'Play' : 'Pause');
  wake();
}

// Films start at half volume. What the visitor then picks is kept for the next film.
const HALF = 0.5;
film.volume = HALF;
$('volume').hidden = film.volume !== HALF; // iPhones only change volume with the side buttons
const isMuted = () => film.muted || film.volume === 0;
function drawSound() {
  const level = isMuted() ? 0 : Math.round(film.volume * 100);
  room.classList.toggle('muted', isMuted());
  $('sound').setAttribute('aria-label', isMuted() ? 'Unmute' : 'Mute');
  $('volume').value = level;
  $('volume').style.setProperty('--at', `${level}%`);
  $('volume').setAttribute('aria-valuetext', `${level}%`);
}
function setVolume(level) {
  film.volume = Math.min(Math.max(level, 0), 1);
  film.muted = false;
}
function toggleSound() {
  if (film.volume === 0) setVolume(HALF);
  else film.muted = !film.muted;
}
function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (room.requestFullscreen) room.requestFullscreen().catch(() => {});
  else film.webkitEnterFullscreen?.(); // iPhone
}
film.addEventListener('play', () => { drawState(); drawLoop(); });
film.addEventListener('pause', drawState);
film.addEventListener('volumechange', drawSound);
film.addEventListener('loadedmetadata', drawTime);
film.addEventListener('seeked', drawTime);
seek.addEventListener('input', () => {
  if (film.duration) film.currentTime = (seek.value / 1000) * film.duration;
  seek.style.setProperty('--at', `${seek.value / 10}%`);
  wake();
});
$('toggle').addEventListener('click', toggle);
$('sound').addEventListener('click', toggleSound);
$('volume').addEventListener('input', () => { setVolume($('volume').value / 100); wake(); });
drawSound();
$('full').addEventListener('click', fullscreen);
document.addEventListener('fullscreenchange', () => $('full').setAttribute('aria-label', document.fullscreenElement ? 'Leave full screen' : 'Full screen'));
film.addEventListener('click', () => {
  // On a touch screen the first tap only brings the controls back
  if (!mouse.matches && room.classList.contains('idle')) wake();
  else toggle();
});
room.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') wake(); });
room.addEventListener('focusin', wake);
theatre.addEventListener('keydown', (e) => {
  wake();
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target === $('volume') && e.key.startsWith('Arrow'))) return;
  const key = e.key.toLowerCase();
  const skip = key === 'arrowleft' ? -5 : key === 'arrowright' ? 5 : 0;
  if (skip) film.currentTime = Math.min(Math.max(film.currentTime + skip, 0), film.duration || 0);
  else if (key === ' ' && !e.target.closest('button, a')) toggle();
  else if (key === 'arrowup') setVolume(film.volume + 0.1);
  else if (key === 'arrowdown') setVolume(film.volume - 0.1);
  else if (key === 'm') toggleSound();
  else if (key === 'f') fullscreen();
  else return;
  e.preventDefault();
});

/* ---------- Backdrop: one scene, made in two shapes ---------- */

const backdrop = $('backdrop');
const upright = matchMedia('(orientation: portrait)');
function dress() {
  const name = upright.matches ? 'backdrop-tall' : 'backdrop';
  backdrop.poster = `media/stills/${name}.webp`;
  backdrop.src = `media/${name}.mp4`;
}
dress();
upright.addEventListener('change', () => { dress(); syncAll(); });

/* ---------- Silent previews play only while on screen ---------- */

let paused = calm.matches;
const visible = new Set();
const previews = [backdrop, ...document.querySelectorAll('.card video')];
function sync(video) {
  if (visible.has(video) && !paused && !theatre.open) {
    if (!video.src) video.src = video.dataset.loop;
    video.play().catch(() => {});
  } else video.pause();
}
function syncAll() {
  previews.forEach(sync);
  $('pause').textContent = paused ? 'Play motion' : 'Pause motion';
}
const watcher = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    isIntersecting ? visible.add(target) : visible.delete(target);
    sync(target);
  }
}, { threshold: 0.1 });
previews.forEach((v) => watcher.observe(v));
$('pause').addEventListener('click', () => { paused = !paused; syncAll(); });
calm.addEventListener('change', () => { paused = calm.matches; syncAll(); });

/* ---------- Motion ---------- */

// Fade in and up, once
const revealer = new IntersectionObserver((entries) => {
  // Films that swipe arrive together, including those still off to the side
  const arriving = entries.filter((e) => e.isIntersecting).flatMap(({ target }) => [target, ...(target.parentElement.closest('.strip')?.children ?? [])]);
  [...new Set(arriving)].forEach((el, i) => {
    el.style.setProperty('--wait', `${i * 90}ms`);
    el.classList.add('in');
    revealer.unobserve(el);
  });
}, { rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll('.reveal').forEach((el) => revealer.observe(el));

// Something that eases toward a point and stops when it arrives
function follower(el, ease) {
  let x = 0, y = 0, tx = 0, ty = 0, running = false;
  const draw = () => { el.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`; };
  function step() {
    x += (tx - x) * ease; y += (ty - y) * ease;
    if (Math.abs(tx - x) + Math.abs(ty - y) < 0.2) { x = tx; y = ty; running = false; } else requestAnimationFrame(step);
    draw();
  }
  return (nx, ny, jump) => {
    tx = nx; ty = ny;
    if (jump) { x = nx; y = ny; }
    if (!running) { running = true; requestAnimationFrame(step); }
  };
}

// Without a mouse, or with motion turned off, every picture carries the label itself
if (!mouse.matches || calm.matches) {
  document.querySelectorAll('.card').forEach((card) => {
    const label = $('cursor').cloneNode(true);
    label.removeAttribute('id');
    card.querySelector('.frame').append(label);
  });
}

if (mouse.matches && !calm.matches) {
  // Over a project picture the play label is the cursor
  const cursor = $('cursor');
  const chase = follower(cursor, 0.22);
  const aim = (e, jump) => chase(e.clientX - cursor.offsetWidth / 2, e.clientY - cursor.offsetHeight / 2, jump);
  document.querySelectorAll('.frame').forEach((frame) => {
    frame.addEventListener('pointerenter', (e) => { aim(e, true); cursor.classList.add('on'); });
    frame.addEventListener('pointermove', (e) => aim(e));
    frame.addEventListener('pointerleave', () => cursor.classList.remove('on'));
  });

  // Buttons lean toward the pointer
  document.querySelectorAll('[data-magnet]').forEach((el) => {
    const lean = follower(el, 0.2);
    el.addEventListener('pointermove', (e) => {
      const b = el.getBoundingClientRect();
      lean((e.clientX - b.left - b.width / 2) * 0.18, (e.clientY - b.top - b.height / 2) * 0.28);
    });
    el.addEventListener('pointerleave', () => lean(0, 0));
  });
}

/* ---------- Small things ---------- */

document.querySelectorAll('#menu a').forEach((a) => a.addEventListener('click', () => $('menu').hidePopover()));

document.querySelectorAll('.copy').forEach((button) => {
  const text = button.querySelector('span');
  const label = text.textContent;
  let timer;
  button.addEventListener('click', async () => {
    const { email } = button.dataset;
    let done = true;
    try { await navigator.clipboard.writeText(email); } catch {
      // Older browsers, or no clipboard permission
      const box = document.createElement('textarea');
      box.value = email;
      box.style.cssText = 'position:fixed;opacity:0';
      document.body.append(box);
      box.select();
      done = document.execCommand('copy');
      box.remove();
      button.focus({ preventScroll: true });
    }
    button.style.minWidth = `${button.offsetWidth}px`;
    button.classList.toggle('done', done);
    text.textContent = done ? 'Email copied' : email;
    $('copy-hint').textContent = done ? 'Copied' : 'Couldn\u2019t copy. Please type the address.';
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.classList.remove('done');
      button.style.minWidth = '';
      text.textContent = label;
      $('copy-hint').textContent = 'Click to copy';
    }, 2400);
  });
});

const tunis = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tunis', hour: '2-digit', minute: '2-digit', second: '2-digit' });
(function tick() {
  $('clock').textContent = tunis.format(new Date());
  setTimeout(tick, 1000 - (Date.now() % 1000));
})();

syncAll();
route();
