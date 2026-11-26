import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const base = fileURLToPath(new URL('.', import.meta.url));
const template = (await readFile(new URL('../skill/viewer/template.html', import.meta.url), 'utf8')).replace(/\r\n?/g, '\n');
const sample = JSON.parse(await readFile(new URL('../examples/sample-library.json', import.meta.url), 'utf8'));
let browser;
for (const candidate of [process.env.CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean)) {
  try { await access(candidate); browser = candidate; break; } catch {}
}

async function fixture(t, library, checks = '', before = '') {
  const root = await mkdtemp(join(base, '.librarify-viewer-'));
  t.after(async () => {
    assert.equal(dirname(resolve(root)), resolve(base));
    assert.ok(root.includes('.librarify-viewer-'));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  await mkdir(join(root, 'skill/scripts'), { recursive: true });
  await mkdir(join(root, 'skill/viewer'));
  const folder = join(root, 'output'); await mkdir(folder);
  await copyFile(new URL('../skill/scripts/build.mjs', import.meta.url), join(root, 'skill/scripts/build.mjs'));
  await copyFile(new URL('../skill/viewer/three.module.min.js', import.meta.url), join(root, 'skill/viewer/three.module.min.js'));
  let page = template;
  if (checks) {
    page = page.replace("'use strict';", `'use strict';
      var violations = [];
      window.addEventListener('securitypolicyviolation', function (e) { violations.push(e.violatedDirective); });
      ${before}`);
    page = page.replace('applyTheme(); render();\n})();', `applyTheme(); render();
      function check(ok, message) { if (!ok) throw new Error(message); }
      try {
        ${checks}
        setTimeout(function () {
          try {
            check(violations.length === 0, 'CSP violations: ' + violations.join(', '));
            check(performance.getEntriesByType('resource').length === 0, 'The page requested a resource');
            window.top.document.body.setAttribute('data-viewer-test', 'passed');
          } catch (e) { window.top.document.body.setAttribute('data-viewer-test', e.message); }
        }, 100);
      } catch (e) { window.top.document.body.setAttribute('data-viewer-test', e.message); }
    })();`);
    page = page.replace('</style>', 'aside.desk{animation:none!important}</style>');
  }
  await writeFile(join(root, 'skill/viewer/template.html'), page);
  await writeFile(join(folder, 'library.json'), JSON.stringify(library));
  const result = spawnSync(process.execPath, [join(root, 'skill/scripts/build.mjs'), folder], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return { root, folder, html: await readFile(join(folder, 'index.html'), 'utf8') };
}

function runBrowser(f, viewport) {
  let page = join(f.folder, 'index.html');
  if (viewport) {
    // An iframe gives an exact CSS viewport below Chrome's minimum desktop window width.
    page = join(f.folder, 'viewport.html');
    const srcdoc = f.html.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    writeFileSync(page, `<body style="margin:0"><iframe style="border:0;width:${viewport[0]}px;height:${viewport[1]}px" srcdoc="${srcdoc}"></iframe></body>`);
  }
  // SwiftShader gives headless Chrome a software WebGL, so the 3D building really draws.
  const result = spawnSync(browser, ['--headless', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-extensions', '--disable-sync',
    '--metrics-recording-only', '--password-store=basic', '--window-size=1360,900',
    '--user-data-dir=' + join(f.root, 'browser-profile'), '--dump-dom', '--virtual-time-budget=500',
    pathToFileURL(page).href], { encoding: 'utf8', timeout: 25000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr.slice(-2000));
  const outcome = result.stdout.match(/<body[^>]*data-viewer-test="([^"]+)"/);
  assert.equal(outcome?.[1], 'passed', outcome?.[1] || 'The viewer did not initialize');
}

function generated(count, wingIds = ['stacks']) {
  const prefixes = { lobby: 'LOB', architecture: 'ARC', workflow: 'WRK', security: 'SEC', stacks: 'STK', workshop: 'WSH' };
  const books = Array.from({ length: count }, (_, i) => {
    const wing = wingIds[i % wingIds.length];
    return { id: prefixes[wing] + '-' + String(i + 1).padStart(3, '0'), wing, shelf: 'Core',
      title: i === 0 ? 'A'.repeat(60) : 'Book ' + (i + 1), blurb: 'A topic in this project.',
      summary: 'Plain text about this topic.', sources: ['src/book-' + i + '.js'], weight: i % 3 === 0 ? .01 : 1 };
  });
  return { format: 'librarify/1', project: { name: 'Test library', description: 'A generated layout fixture.', languages: ['JavaScript'] },
    wings: wingIds.map(id => ({ id, shelves: ['Core'] })), books,
    paths: [{ id: 'tour', title: 'The ten-minute tour', books: books.slice(0, 3).map(b => b.id) }] };
}

test('the production template builds offline with inert embedded data and correct script hashes', async t => {
  const library = structuredClone(sample);
  library.books[0].summary = '</script><script>window.injected=true</script> javascript:alert(1) <img src=x>';
  const f = await fixture(t, library);
  assert.ok(!f.html.includes('{{LIBRARY_JSON}}'));
  assert.ok(f.html.includes('\\u003c/script>'));
  assert.deepEqual(JSON.parse(f.html.match(/id="library-data">([\s\S]*?)<\/script>/)[1]), library);
  const scripts = [...f.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 3);
  assert.ok(!f.html.includes('{{THREE_JS}}'));
  assert.ok(scripts[0][1].includes('globalThis.THREE=Object.freeze({') && !/export\s*\{/.test(scripts[0][1]), 'three.js is inlined as a global');
  const policy = f.html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const script of scripts) assert.ok(policy.includes(`'sha256-${createHash('sha256').update(script[1]).digest('base64')}'`));
  assert.doesNotMatch(template, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function|\bfetch\s*\(|XMLHttpRequest|WebSocket/);
  assert.doesNotMatch(template, /<(?:script|link|img)\b[^>]*(?:src|href)=/i);
  assert.ok(Buffer.byteLength(template) < 180 * 1024);
});

const layoutChecks = `
  function intersects(a, b) { return a.x0 < b.x1 - .001 && a.x1 > b.x0 + .001 && a.y0 < b.y1 - .001 && a.y1 > b.y0 + .001 && (a.z1 == null || b.z1 == null || a.z0 < b.z1 - .001 && a.z1 > b.z0 + .001); }
  check(GL && GL.world, 'WebGL is unavailable in the test browser');
  settle();
  check(Object.keys(BOOK3).length === library.books.length && $('hotspots').querySelectorAll('[data-book]').length === library.books.length, 'Every book is drawn once');
  check(Object.keys(GL.rugs).length === library.wings.length, 'Only populated rooms are drawn');
  var bookBoxes = [];
  ROOMS.forEach(function (r, i) {
    ROOMS.slice(i + 1).forEach(function (other) { check(!intersects(r.box, other.box), 'Rooms overlap'); });
    r.units.forEach(function (u, j) {
      check(u.base.x0 >= r.box.x0 && u.base.x1 <= r.box.x1 && u.base.y0 >= r.box.y0 && u.base.y1 <= r.box.y1, 'Furniture escapes its room');
      r.units.slice(j + 1).forEach(function (other) { check(!intersects(u.base, other.base), 'Cases or front desk overlap'); });
      u.items.forEach(function (item) {
        check(item.box.x0 >= u.base.x0 && item.box.x1 <= u.base.x1 && item.box.y0 >= u.base.y0 && item.box.y1 <= u.base.y1, 'An item escapes its case');
        if (item.book) bookBoxes.push(item);
      });
    });
  });
  check(new Set(bookBoxes.map(function (b) { return b.book.id; })).size === library.books.length, 'Layout lost or duplicated a book');
  bookBoxes.forEach(function (a, i) { bookBoxes.slice(i + 1).forEach(function (b) { check(!intersects(a.box, b.box), 'Books overlap'); }); });
  var V = new THREE.Vector3();
  function ndc(x, y, z) { V.set(x - CX, z, y - CY).project(GL.camera); return [V.x, V.y]; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  for (var angle = 0; angle < 4; angle++) {
    turn(1); settle();
    check(isFinite(cam.zoom) && cam.zoom > 0, 'Invalid fitted camera');
    [FB.x0 - WALL_T, FB.x1 + WALL_T].forEach(function (x) { [FB.y0 - WALL_T, FB.y1 + WALL_T].forEach(function (y) { [-.7, CASE_H].forEach(function (z) {
      var p = ndc(x, y, z); check(Math.abs(p[0]) <= 1.001 && Math.abs(p[1]) <= 1.001, 'Fit clips the drawing at angle ' + S.rot);
    }); }); });
    var d = basis(cam.az).d;
    bookBoxes.forEach(function (item) {
      var b = item.box, points = [];
      [[0, 1, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]].forEach(function (n) {
        if (n[0] * d.x + n[1] * d.y + n[2] * d.z <= .01) return;
        [.2, .5, .8].forEach(function (u) { [.2, .5, .8].forEach(function (v) {
          var up = b.z0 + (b.z1 - b.z0) * (.55 + v * .4);
          if (n[1]) points.push(ndc(lerp(b.x0, b.x1, u), lerp(b.y0, b.y1, v), b.z1));
          else if (n[2]) points.push(ndc(lerp(b.x0, b.x1, u), n[2] > 0 ? b.y1 : b.y0, up));
          else points.push(ndc(n[0] > 0 ? b.x1 : b.x0, lerp(b.y0, b.y1, u), up));
        }); });
      });
      var hits = [];
      var visible = points.some(function (p) {
        var t = hitAt(p[0], p[1]);
        hits.push(t && t.dataset ? t.dataset.book || t.dataset.wing || 'furniture' : 'blocked');
        return t && t.dataset && t.dataset.book === item.book.id;
      });
      check(visible, 'Upper half of book hidden at angle ' + S.rot + ': ' + item.book.id + ' behind ' + Array.from(new Set(hits)).join(', '));
    });
  }
  $('pathSel').value = 'tour'; $('pathSel').dispatchEvent(new Event('change')); settle();
  check(GL.stops.children.length === activePath().books.length && GL.trail.count > 0, 'Tour stops or trail missing');
  check($('stops').querySelectorAll('button').length === activePath().books.length, 'Trail buttons missing');
`;

test('browser: sample, 3-book, 40-book and 60-book layouts fit and remain visible at all four angles', { skip: !browser && 'Install Chrome/Chromium or set CHROME_BIN for browser checks' }, async t => {
  for (const [name, library] of [['sample', sample], ['three in one wing', generated(3)], ['forty in one wing', generated(40)],
    ['forty across six wings', generated(40, ['lobby', 'architecture', 'workflow', 'security', 'stacks', 'workshop'])],
    ['sixty across six wings', generated(60, ['lobby', 'architecture', 'workflow', 'security', 'stacks', 'workshop'])]]) {
    await t.test(name, async t => { runBrowser(await fixture(t, library, layoutChecks)); });
  }
});

test('browser: reader, citations, links, search, tour, camera, themes and saved progress', { skip: !browser }, async t => {
  const library = structuredClone(sample);
  library.books[0].summary += '\n\n</script><script>window.injected=true</script><img src=x> javascript:alert(1)';
  const f = await fixture(t, library, `
    var first = BOOKS[0];
    HOT[first.id].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    check(!$('desk').hidden && $('bookTitle').textContent === first.title, 'Click did not open the real book');
    settle(); check(BOOK3[first.id].slide > .5 && BOOK3[first.id].mesh.position.z > BOOK3[first.id].home.z, 'Open book was not pulled off the shelf');
    check($('desk').textContent.includes('<img src=x>') && !document.querySelector('img') && !window.injected, 'HTML was not inert text');
    check($('desk').textContent.includes('javascript:alert(1)') && !document.querySelector('a'), 'Unsafe link became active');
    check($('desk').querySelectorAll('.prose p').length >= 3, 'Paragraphs not split');
    check(S.read[first.id] === 'started', 'Opening Summary should start the book');
    $('desk').querySelectorAll('.dial button')[2].click();
    check($('desk').querySelectorAll('.chap').length === first.chapters.length, 'Chapters missing');
    check($('desk').querySelector('.stamp.verified').textContent === 'From source', 'Chapter stamp missing');
    $('desk').querySelector('.chap .chip').click();
    check(!$('sourceDetail').hidden && $('sourceDetail').querySelector('input').value.includes('roles.ts#L1-L14'), 'Source details missing');
    var content = $('desk').querySelector('.deskbody'); content.scrollTop = content.scrollHeight; content.dispatchEvent(new Event('scroll'));
    check(S.read[first.id] === 'read', 'Reaching the end did not mark the book read');
    var stored = JSON.parse(localStorage.getItem(storageKey)); check(stored.read[first.id] === 'read' && stored.depth === 3, 'Reading state not saved');
    $('desk').querySelector('.booklink').click(); check(S.open === 'ARC-001', 'Book link did not navigate');
    $('q').value = 'roles.ts'; $('q').dispatchEvent(new Event('input'));
    check(BOOKS.some(function (b) { return !BOOK3[b.id].dim; }) && BOOKS.some(function (b) { return BOOK3[b.id].dim; }), 'Source search did not fade books');
    check(BOOK3[BOOKS.find(function (b) { return BOOK3[b.id].dim; }).id].mats[0].opacity < .2, 'Faded book is still opaque');
    $('q').value = 'no-such-topic-xyz'; $('q').dispatchEvent(new Event('input'));
    check($('qn').textContent === '0 found' && BOOKS.every(function (b) { return BOOK3[b.id].dim; }), 'Empty search state incorrect');
    $('q').value = ''; $('q').dispatchEvent(new Event('input'));
    closeBook(); HOT.desk.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    check(S.path === 'tour' && S.depth === 2 && !$('stops').hidden, 'Bell did not start tour at Summary');
    $('stops').querySelectorAll('button')[0].click();
    $('desk').querySelectorAll('.deskfoot button')[1].click(); check(S.open === activePath().books[1], 'Next stop did not follow path');
    var beforeZoom = cam.zoomTo; $('zIn').click(); check(cam.zoomTo > beforeZoom, 'Zoom in failed');
    $('zFit').click(); check(cam.zoomTo === cam.fitZoom, 'Fit failed');
    var beforeDrag = cam.tTo.clone();
    $('gl').dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 300, clientY: 300, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 360, clientY: 330 }));
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
    check(!cam.tTo.equals(beforeDrag), 'Drag did not pan');
    var openBeforeClick = S.open;
    HOT['SEC-001'].dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }));
    check(S.open === openBeforeClick, 'Drag counted as a click');
    $('themeBtn').click(); check(document.documentElement.dataset.theme === 'light', 'Day theme failed');
    $('themeBtn').click(); check(document.documentElement.dataset.theme === 'dark', 'Lamp theme failed');
    check(JSON.parse(localStorage.getItem(storageKey)).theme === 'dark', 'Theme not saved');
  `);
  runBrowser(f);
});

test('browser: omitted optional content and unavailable storage keep working', { skip: !browser }, async t => {
  const f = await fixture(t, generated(3), `
    check(!$('storageNote').hidden, 'Unavailable storage was not explained');
    openBook(BOOKS[0].id); $('desk').querySelectorAll('.dial button')[2].click();
    check($('desk').textContent.includes('No open questions recorded.'), 'Optional unknowns broke the reader');
    check($('desk').querySelectorAll('.chap').length === 0, 'Invented chapters');
    $('desk').querySelector('.chip').click(); check(!$('sourceDetail').hidden, 'Source-only book failed');
    $('themeBtn').click(); check(document.documentElement.dataset.theme === 'light', 'Theme requires storage');
    closeBook(); startTour(); check(S.open === PATHS[0].books[0], 'Tour assumes a Lobby book exists');
  `, `Object.defineProperty(window, 'localStorage', { get: function () { throw new Error('Storage denied'); } });`);
  runBrowser(f);
});

test('browser: restores reading markers, depth, theme and the last unfinished book', { skip: !browser }, async t => {
  const library = generated(3, ['lobby']);
  const key = 'librarify:' + JSON.stringify([library.project.name, library.project.description]);
  const stored = { depth: 3, theme: 'dark', read: { 'LOB-001': 'read', 'LOB-002': 'started', 'LOB-003': 'invalid' }, last: 'LOB-002' };
  const f = await fixture(t, library, `
    check(S.depth === 3 && S.theme === 'dark' && document.documentElement.dataset.theme === 'dark', 'Preferences were not restored');
    check(S.read['LOB-001'] === 'read' && S.read['LOB-002'] === 'started' && !S.read['LOB-003'], 'Progress was not restored or validated');
    check(HOT['LOB-001'].getAttribute('aria-label').includes('read.'), 'Restored read marker has no spoken label');
    check(BOOK3['LOB-001'].marker && BOOK3['LOB-002'].marker && !BOOK3['LOB-003'].marker, 'Read markers not drawn on the shelf');
    HOT.desk.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    check(S.open === 'LOB-002' && S.depth === 2, 'Bell did not resume the unfinished book at Summary');
  `, `localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(stored))});`);
  runBrowser(f);
});

test('browser: list groups every book, shares read state and search, and restores focus', { skip: !browser }, async t => {
  const library = structuredClone(sample);
  library.books[0].title = '<img src=x onerror=alert(1)>';
  const f = await fixture(t, library, `
    $('viewBtn').click();
    check(S.list && !$('listView').hidden && $('scene').hidden && location.hash === '#/list', 'List switch or route failed');
    check($('listView').querySelectorAll('h2').length === library.wings.length, 'Wing headings missing');
    var rows = Array.from($('listView').querySelectorAll('[data-list-book]'));
    check(rows.map(function (row) { return row.dataset.listBook; }).join() === BOOKS.map(function (b) { return b.id; }).join(), 'List order does not follow wings and shelves');
    check(!$('listView').querySelector('img') && rows[0].textContent.includes('<img src=x'), 'List text became HTML');
    rows.forEach(function (row) {
      check(row.tagName === 'BUTTON' && !row.disabled, 'Book is not keyboard operable');
      row.focus(); row.click();
      check(S.open === row.dataset.listBook && document.activeElement === $('bookTitle'), 'List book did not open or receive focus');
      check(row.textContent.includes('Started') || row.textContent.includes('Read'), 'List read state not updated');
      closeBook(); check(document.activeElement === row, 'Closing did not return to the list row');
    });
    $('q').value = 'ARC-002'; $('q').dispatchEvent(new Event('input'));
    var visible = rows.filter(function (row) { return !row.closest('[hidden]'); });
    check(visible.length === 1 && visible[0].dataset.listBook === 'ARC-002', 'List search did not filter books');
    $('q').value = 'no-such-topic-xyz'; $('q').dispatchEvent(new Event('input'));
    check(!$('listEmpty').hidden && rows.every(function (row) { return row.closest('[hidden]'); }), 'List needs a no-results message');
    $('q').value = ''; $('q').dispatchEvent(new Event('input'));
    rows[0].click(); markRead(BOOKS[0].id);
    check(rows[0].querySelector('.read-state').textContent === 'Read', 'Read marker did not reach list');
    closeBook(); $('viewBtn').click();
    check(!S.list && !$('scene').hidden && $('listView').hidden, 'Could not return to building');
  `);
  runBrowser(f);
});

test('browser: keyboard order, v1 shortcuts, input guards and reader scrolling', { skip: !browser }, async t => {
  const f = await fixture(t, sample, `
    function key(value, element, extra) {
      var event = new KeyboardEvent('keydown', Object.assign({ key: value, bubbles: true, cancelable: true }, extra));
      (element || document.activeElement).dispatchEvent(event); return event;
    }
    settle();
    var order = Array.from(document.querySelectorAll('button:not(:disabled),input,select,textarea,a[href],[tabindex="0"]')).filter(function (el) {
      return el.tabIndex >= 0 && el.getClientRects().length && !el.closest('[hidden]');
    });
    var start = order.indexOf($('themeBtn'));
    check(order[start + 1] === HOT.desk, 'Tab does not reach the front desk after the header');
    BOOKS.forEach(function (book, n) { check(order[start + 2 + n] === HOT[book.id], 'Tab order changed at ' + book.id); });
    check(order[start + 2 + BOOKS.length] === $('rotL'), 'The books are not followed by the view controls');
    HOT[BOOKS[0].id].focus();
    check(!$('tip').hidden && focusId === BOOKS[0].id, 'Keyboard focus does not lift and describe the book');
    key('Enter'); check(S.open === BOOKS[0].id && document.activeElement === $('bookTitle'), 'Enter did not open focused book');
    key('3'); check(S.depth === 3 && $('desk').contains(document.activeElement), 'Depth shortcut lost focus');
    var t = cam.tTo.clone(), arrow = key('ArrowDown', $('bookTitle'));
    check(!arrow.defaultPrevented && cam.tTo.equals(t), 'Camera keys prevent reading scroll');
    key('j'); check(S.open === BOOKS[1].id, 'Next book shortcut failed');
    key('k'); check(S.open === BOOKS[0].id, 'Previous book shortcut failed');
    key('Escape'); check(!S.open && document.activeElement === HOT[BOOKS[0].id], 'Escape lost book focus');
    key(' '); check(S.open === BOOKS[0].id, 'Space did not open focused book'); closeBook();
    key('e'); check(S.rot === 1 && document.activeElement === HOT[BOOKS[0].id], 'Rotation lost keyboard focus');
    HOT.desk.focus(); key('q'); check(document.activeElement === HOT.desk && S.rot === 0, 'Turning lost bell focus');
    t = cam.tTo.clone(); check(key('ArrowRight').defaultPrevented && !cam.tTo.equals(t), 'Arrow key did not pan');
    var z = cam.zoomTo; key('+'); check(cam.zoomTo > z, 'Zoom in shortcut failed');
    key('−'); key('0'); check(cam.zoomTo === cam.fitZoom, 'Zoom out or fit shortcut failed');
    key('L'); check(S.list && document.activeElement === $('viewBtn'), 'List shortcut left focus in hidden scene');
    key('t'); check(S.theme === 'light', 'Theme shortcut failed');
    key('/'); check(document.activeElement === $('q'), 'Search shortcut failed');
    ['l', 'q', 'e', 't', 'j', 'k', '3', '?', '+'].forEach(function (value) { key(value); });
    check(S.list && S.rot === 0 && S.theme === 'light' && !$('shortcuts').open, 'Shortcuts ran while typing');
    $('pathSel').focus(); key('l'); check(S.list, 'Shortcut ran on a select');
    $('viewBtn').focus(); key('l', null, { ctrlKey: true }); check(S.list, 'Modified key ran a single-key shortcut');
    key('?'); check($('shortcuts').open && $('shortcuts').contains(document.activeElement), 'Shortcut help not accessible');
    $('closeShortcuts').click(); check(!$('shortcuts').open, 'Help did not close');
    S.path = 'tour'; openBook(activePath().books[0]); key('j');
    check(S.open === activePath().books[1], 'j did not follow the selected trail');
  `);
  runBrowser(f);
});

test('browser: list and book URLs restore state, and browser Back restores the previous book', { skip: !browser }, async t => {
  const f = await fixture(t, sample, `
    check(S.list && S.open === 'ARC-001' && S.path === 'tour', 'Initial list/book/path URL was not restored');
    history.replaceState(null, '', location.href.split('#')[0]); window.dispatchEvent(new PopStateEvent('popstate'));
    check(!S.list && !S.open && !S.path, 'Returning to the initial empty URL did not restore the default view');
    history.replaceState(null, '', '#/list?book=ARC-001&path=tour'); window.dispatchEvent(new HashChangeEvent('hashchange'));
    openBook('ARC-002');
    var wentBack = false;
    window.addEventListener('popstate', function () {
      wentBack = true;
      try { check(S.list && S.open === 'ARC-001' && S.path === 'tour', 'Back did not restore the prior book'); }
      catch (e) { violations.push(e.message); }
    }, { once: true });
    history.back();
    setTimeout(function () { if (!wentBack) violations.push('Browser Back did not fire'); }, 50);
  `, `history.replaceState(null, '', '#/list?book=ARC-001&path=tour');`);
  runBrowser(f);
});

test('browser: quizzes give feedback, keep the best score, and show it on the shelf and in the list', { skip: !browser }, async t => {
  const f = await fixture(t, sample, `
    function key(value) { var e = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); }
    var b = byId['WRK-001'], n = b.quiz.length;
    openBook(b.id);
    check($('desk').querySelector('.quiz-call button'), 'Summary does not offer the quiz');
    $('desk').querySelector('.quiz-call button').click();
    check(S.mode === 'quiz' && $('desk').querySelectorAll('.choice').length === b.quiz[0].choices.length && document.activeElement === $('quizQ'), 'Quiz did not open on its first question');
    check(!$('desk').textContent.includes(b.blurb), 'Quiz shows the book text');
    $('desk').querySelectorAll('.choice')[b.quiz[0].answer].click();
    check($('desk').querySelector('.verdict.ok') && $('desk').querySelector('.choice.right') && document.activeElement === $('quizNext'), 'Right answer not confirmed');
    check($('desk').querySelector('.verdict .chip'), 'Citation in the explanation is not a source chip');
    $('quizNext').click();
    var wrong = (b.quiz[1].answer + 1) % b.quiz[1].choices.length;
    key('abcd'[wrong]);
    check($('desk').querySelector('.verdict.no') && $('desk').querySelector('.choice.wrong') && $('desk').querySelector('.choice.right'), 'Wrong answer by key not marked with the right one');
    key('abcd'[b.quiz[1].answer]); check($('desk').querySelectorAll('.choice.wrong').length === 1, 'A second answer was accepted');
    $('quizNext').click();
    for (var i = 2; i < n; i++) { $('desk').querySelectorAll('.choice')[b.quiz[i].answer].click(); $('quizNext').click(); }
    check($('quizScore').textContent.includes((n - 1) + ' / ' + n) && $('desk').querySelectorAll('.review .no').length === 1, 'Score or review wrong');
    check(S.quiz[b.id].best === n - 1 && S.read[b.id] === 'read', 'Quiz result not recorded');
    check(JSON.parse(localStorage.getItem(storageKey)).quiz[b.id].best === n - 1, 'Quiz score not saved');
    check($('listView').querySelector('[data-list-book="WRK-001"] .quiz-state').textContent === 'Quiz ' + (n - 1) + '/' + n, 'List does not show the quiz score');
    check(HOT[b.id].getAttribute('aria-label').includes('Quiz best ' + (n - 1) + ' of ' + n), 'Book label does not mention the quiz');
    $('desk').querySelector('.qactions button').click();
    b.quiz.forEach(function (q) { $('desk').querySelectorAll('.choice')[q.answer].click(); $('quizNext').click(); });
    check($('desk').querySelector('.medal') && aced(b.id) && S.quiz[b.id].best === n, 'Full marks not recorded');
    check(BOOK3[b.id].marker.children.length === 2, 'Full marks have no gold ribbon on the shelf');
    key('1'); check(S.mode === 'read' && S.depth === 1, 'Depth key did not leave the quiz');
    key('4'); check(S.mode === 'quiz' && $('quizQ'), '4 did not open the quiz');
    openBook('ARC-002'); check(S.mode === 'read' && !$('desk').querySelector('.quiz'), 'Quiz mode leaked into another book');
    S.depth = 2; openBook('ARC-002'); check($('desk').querySelector('.quiz-call') && $('desk').querySelector('.dial .qbtn'), 'Book with one question has no quiz');
  `);
  runBrowser(f);
});

test('browser: without WebGL the library opens as a working list', { skip: !browser }, async t => {
  const f = await fixture(t, sample, `
    check(!GL && S.list && !$('listView').hidden && $('scene').hidden, 'The list is not the fallback');
    check($('viewBtn').disabled && $('noGl'), 'The fallback is not explained');
    setView(false, true); check(S.list && $('scene').hidden, 'Switched to a building that cannot draw');
    $('listView').querySelector('[data-list-book]').click(); check(!$('desk').hidden, 'Book did not open');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    $('themeBtn').click(); closeBook();
  `, `HTMLCanvasElement.prototype.getContext = (function (get) { return function (type) { return /webgl/i.test(type) ? null : get.apply(this, arguments); }; })(HTMLCanvasElement.prototype.getContext);`);
  runBrowser(f);
});

test('browser: phone and tablet widths keep controls and the reading sheet usable', { skip: !browser }, async t => {
  for (const width of [320, 390, 559, 560, 819]) {
    await t.test(String(width) + 'px', async t => {
      const library = generated(40);
      library.books[0].sources = ['src/' + 'long-path-'.repeat(30) + '.js'];
      const f = await fixture(t, library, `
        check(innerWidth === ${width}, 'Fixture viewport differs from requested phone width: ' + innerWidth);
        check(S.list === (${width} < 560), 'List default is wrong at this width');
        function fits(el) { var r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.width > 0; }
        ['q', 'pathSel', 'viewBtn', 'themeBtn'].forEach(function (id) { check(fits($(id)), 'Header control overflows: ' + id); });
        check(document.documentElement.scrollWidth <= innerWidth, 'Page scrolls sideways');
        if (!S.list) $('viewBtn').click();
        var row = $('listView').querySelector('[data-list-book]'); row.click();
        var desk = $('desk').getBoundingClientRect(), stage = document.querySelector('.stage').getBoundingClientRect();
        check(desk.width === innerWidth && desk.height > stage.height * .45 && desk.height < stage.height * .6, 'Desk is not a lower-half sheet');
        check($('desk').querySelector('.deskbody').clientHeight > 100, 'Reading area is too short');
        $('desk').querySelectorAll('button').forEach(function (button) { check(fits(button), 'Reading control overflows'); });
        check($('desk').scrollWidth <= innerWidth, 'Desk scrolls sideways');
        $('desk').querySelectorAll('.dial button')[2].click();
        check($('desk').querySelector('.deskbody').scrollWidth <= innerWidth, 'Full book with long sources overflows');
        check($('desk').querySelector('.chip').getBoundingClientRect().height >= 44, 'Source chip is too small to tap');
        var state = S.list; $('viewBtn').click();
        check(S.list !== state, 'Building is not one tap away');
        check(document.documentElement.scrollWidth <= innerWidth, 'Building mode overflows');
        document.documentElement.style.fontSize = '200%';
        check(document.documentElement.scrollWidth <= innerWidth, 'Larger text makes the page overflow');
        check($('desk').scrollWidth <= innerWidth, 'Larger text makes the desk overflow');
      `);
      runBrowser(f, [width, 844]);
    });
  }
});
