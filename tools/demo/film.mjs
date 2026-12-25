// Takes the film of the demo page (web/src/ui/film.ts), picture by picture: the clock of the page only moves on when a picture
// is done, so the film is smooth, however long each one takes.
//
//   node tools/demo/film.mjs SITE OUT [--size 1920x1080] [--rate 60] [--scenes 0,3] [--stills 3] [--fine] [--soft]
//
// SITE is the folder of the built page. The pictures go to OUT/SCENE-NUMBER.jpg; with --stills, only so many of each scene.
// With --soft, the processor draws, for computers without a graphics card. Ends with an error if the page had one.
// With --fine, the city is drawn at twice the size and made smaller, so that windows and trees far away don't flicker.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        size: { type: 'string', default: '1920x1080' },
        rate: { type: 'string', default: '60' },
        scenes: { type: 'string' },
        stills: { type: 'string' },
        fine: { type: 'boolean', default: false },
        soft: { type: 'boolean', default: false },
    },
});
const [site, out] = positionals;
if (out === undefined) {
    console.error('usage: film.mjs SITE OUT [--size WxH] [--rate N] [--scenes 0,3] [--stills N] [--fine] [--soft]');
    process.exit(2);
}
const [width, height] = values.size.split('x').map(Number);
const fine = values.fine ? 2 : 1;
const step = 1000 / Number(values.rate);
const wanted = values.scenes?.split(',').map(Number);
mkdirSync(out, { recursive: true });

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', otf: 'font/otf' };
const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://page').pathname.replace(/\/$/, '/index.html');
    try {
        const data = readFileSync(join(site, path));
        response.setHeader('content-type', TYPES[path.split('.').pop()] ?? 'application/octet-stream');
        response.end(data);
    } catch {
        response.statusCode = 404;
        response.end();
    }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));

/** Runs in the page before anything else: a clock that stops when the film begins, and then only goes on by hand. */
function takeClock() {
    const real = {
        now: performance.now.bind(performance),
        frame: window.requestAnimationFrame.bind(window),
        every: window.setInterval.bind(window),
    };
    let held = null;
    let last = 0;
    let frames = new Map();
    const timers = new Map();
    performance.now = () => held ?? real.now();
    window.requestAnimationFrame = (call) => (frames.set(++last, call), last);
    window.cancelAnimationFrame = (id) => void frames.delete(id);
    window.setInterval = (call, wait = 0) => (timers.set(++last, { call, wait, due: performance.now() + wait }), last);
    window.setTimeout = (call, wait = 0) => (timers.set(++last, { call, wait: null, due: performance.now() + wait }), last);
    window.clearInterval = window.clearTimeout = (id) => void timers.delete(id);
    const goOn = () => {
        const now = performance.now();
        for (const [id, timer] of [...timers]) {
            if (!timers.has(id) || timer.due > now) continue;
            if (timer.wait === null) timers.delete(id);
            else timer.due = now + timer.wait;
            timer.call();
        }
        const calls = [...frames.values()];
        frames = new Map();
        for (const call of calls) call(now);
    };
    const live = () => {
        if (held !== null) return;
        const film = document.getElementById('film');
        if (film !== null && !film.hidden) held = Number(film.dataset.start);
        else goOn();
        real.frame(live);
    };
    real.frame(live);
    window.film = {
        isReady: () => held !== null,
        step(milliseconds) {
            held += milliseconds;
            goOn();
            return document.getElementById('film').dataset.state ?? 'over';
        },
    };
}

const profile = mkdtempSync(join(tmpdir(), 'film-'));
const chrome = spawn(
    'chromium-browser',
    [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        '--no-first-run',
        ...(values.soft
            ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage']
            : ['--use-angle=gl-egl', '--ignore-gpu-blocklist']),
        `--window-size=${width},${height}`,
        '--hide-scrollbars',
        'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
);
const problems = [];
const sleep = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
try {
    const port = await new Promise((done, fail) => {
        let text = '';
        chrome.stderr.on('data', (data) => {
            text += data;
            const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(text);
            if (found !== null) done(found[1]);
        });
        chrome.on('exit', () => fail(new Error('Chromium ended')));
    });
    const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const socket = new WebSocket(pages.find(({ type }) => type === 'page').webSocketDebuggerUrl);
    await new Promise((done) => (socket.onopen = done));
    const open = new Map();
    let last = 0;
    socket.onmessage = ({ data }) => {
        const { id, result, error, method, params } = JSON.parse(data);
        if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description);
        if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push(params.entry.text);
        const done = open.get(id);
        if (typeof done !== 'function') return; // an event, not an answer
        open.delete(id);
        done(result ?? error);
    };
    const send = (method, params = {}) =>
        new Promise((done) => {
            open.set(++last, done);
            socket.send(JSON.stringify({ id: last, method, params }));
        });
    const run = async (expression) => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true });
        if (exceptionDetails !== undefined) throw new Error(exceptionDetails.exception?.description);
        return result.value;
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Log.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: fine, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${takeClock})()` });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/#film` });
    for (let i = 0; i < 300 && !(await run('window.film?.isReady() === true')); i++) await sleep(100);
    await run(`document.getElementById('film-end').style.display = 'none'`);

    // The lengths come from the page itself, so that there is only one storyboard.
    const lengths = JSON.parse(await run(`document.getElementById('film').dataset.lengths`));
    const lead = Number(await run(`document.getElementById('film').dataset.lead`));
    let at = 0;
    let begin = 0;
    for (const [scene, length] of lengths.entries()) {
        if (wanted === undefined || wanted.includes(scene)) {
            const pictures = Math.floor((length * 1000) / step);
            const shown =
                values.stills === undefined
                    ? null
                    : new Set(
                          Array.from({ length: Number(values.stills) }, (_, i) =>
                              Math.round((pictures * (i + 0.5)) / Number(values.stills)),
                          ),
                      );
            await run(`window.film.step(${begin * 1000 + 1 - at})`);
            at = begin * 1000 + 1;
            // Behind the cover, the houses near the camera are built by a worker, which has its own pace.
            for (let i = 0; i < 12; i++) {
                await run(`window.film.step(${(lead * 1000 - 2) / 12})`);
                at += (lead * 1000 - 2) / 12;
                await sleep(60);
            }
            for (let i = 0; i < pictures; i++) {
                await run(`window.film.step(${step})`);
                at += step;
                if (shown === null || shown.has(i)) {
                    const { data } = await send('Page.captureScreenshot', {
                        format: 'jpeg',
                        quality: 95,
                        clip: { x: 0, y: 0, width, height, scale: 1 / fine },
                    });
                    writeFileSync(join(out, `${scene}-${String(i).padStart(4, '0')}.jpg`), Buffer.from(data, 'base64'));
                }
            }
            console.log(`scene ${scene}: ${pictures} pictures`);
        }
        begin += lead + length;
    }
} finally {
    chrome.removeAllListeners('exit');
    chrome.kill();
    server.close();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
}
for (const problem of problems) console.error(problem);
process.exit(problems.length > 0 ? 1 : 0);
