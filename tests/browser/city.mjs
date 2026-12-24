// The whole way, from a made-up folder over the real sensor and server to the page in a real browser:
//
//   node tests/browser/city.mjs        after building both programs (release) and the web app
//
// It speaks the browser's own debugging protocol (CDP) and needs no package. Playwright would do the
// same with more comfort, but also with one more dependency and browsers of its own to download.
// PROCPOLIS_SERVER names another program to start as the server.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const repository = resolve(import.meta.dirname, "../..");
const SENSOR = join(
    repository,
    "build/release/collector/sensor/procpolis-sensor",
);
const SERVER =
    process.env.PROCPOLIS_SERVER ??
    join(repository, "build/release/collector/server/procpolis-server");
const FOLDERS = 12;
const FILES = 20;
// Hostile on purpose: if any part of the page took it for HTML, it would run.
const HOSTILE =
    "<img src=x onerror=document.title=String.fromCharCode(33)>.txt";

const work = mkdtempSync(join(tmpdir(), "procpolis-browser-"));
const processes = [];
const failures = [];

function start(command, args, stdio = "ignore") {
    const child = spawn(command, args, {
        stdio,
        env: { ...process.env, XDG_RUNTIME_DIR: join(work, "run") },
    });
    child.on("error", (error) => failures.push(`${command}: ${error.message}`));
    processes.push(child);
    return child;
}

/** Ends a program and waits until it is gone. */
async function end(child, signal) {
    if (child.exitCode !== null || child.signalCode !== null) {
        return;
    }
    const gone = new Promise((done) => child.once("exit", done));
    child.kill(signal);
    await Promise.race([gone, sleep(5000)]);
}

/** Asks again and again, because everything here takes a moment. */
async function until(what, ask, patience = 30_000) {
    const start = Date.now();
    while (Date.now() - start < patience) {
        const answer = await ask();
        if (answer) {
            return answer;
        }
        await sleep(100);
    }
    throw new Error(`waited in vain until ${what}`);
}

function check(what, isTrue) {
    console.log(`${isTrue ? "ok    " : "FAILED"} ${what}`);
    if (!isTrue) {
        failures.push(what);
    }
}

/** Starts the browser and opens one page. */
async function browse() {
    const chrome = start(
        "chromium-browser",
        [
            "--headless=new",
            "--remote-debugging-port=0",
            `--user-data-dir=${join(work, "chrome")}`,
            "--no-first-run",
            // Containers don't let it build its own sandbox. It only opens our page.
            "--no-sandbox",
            "--disable-dev-shm-usage",
            // Draws on the processor, so that it works, and looks the same, on every computer.
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--window-size=1000,700",
            "about:blank",
        ],
        ["ignore", "ignore", "pipe"],
    );
    let said = "";
    chrome.stderr.on("data", (data) => (said += data));
    const port = await until(
        "the browser is there",
        () => /127\.0\.0\.1:(\d+)\//.exec(said)?.[1],
    );
    const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const socket = new WebSocket(
        pages.find((page) => page.type === "page").webSocketDebuggerUrl,
    );
    await new Promise((opened) => (socket.onopen = opened));

    const waiting = new Map();
    const problems = [];
    let last = 0;
    socket.onmessage = ({ data }) => {
        const { id, result, method, params } = JSON.parse(data);
        waiting.get(id)?.(result);
        waiting.delete(id);
        if (method === "Runtime.exceptionThrown") {
            problems.push(
                params.exceptionDetails.exception?.description ?? "exception",
            );
        } else if (
            method === "Log.entryAdded" &&
            params.entry.level === "error"
        ) {
            problems.push(params.entry.text);
        } else if (
            method === "Runtime.consoleAPICalled" &&
            params.type === "error"
        ) {
            problems.push(
                params.args
                    .map((arg) => arg.value ?? arg.description)
                    .join(" "),
            );
        }
    };
    const send = (method, params = {}) =>
        new Promise((answered) => {
            waiting.set(++last, answered);
            socket.send(JSON.stringify({ id: last, method, params }));
        });
    for (const domain of ["Runtime", "Page", "Log", "DOM"]) {
        await send(`${domain}.enable`);
    }
    return {
        problems,
        send,
        run: async (expression) =>
            (await send("Runtime.evaluate", { expression }))?.result?.value,
    };
}

const click = (id) => `document.getElementById('${id}').click()`;
const text = (id) => `document.getElementById('${id}').textContent`;
/** How many files the page says it shows. */
const COUNT = `Number(${text("coverage")}.split(' ')[0].replaceAll(',', ''))`;

async function test() {
    const tree = join(work, "tree");
    for (let folder = 0; folder < FOLDERS; folder++) {
        mkdirSync(join(tree, `folder-${folder}`), { recursive: true });
        for (let file = 0; file < FILES; file++) {
            writeFileSync(
                join(tree, `folder-${folder}`, `file-${file}.txt`),
                "x".repeat(200 * file),
            );
        }
    }
    writeFileSync(join(tree, HOSTILE), "x");
    mkdirSync(join(work, "run"), { mode: 0o700 });

    const socket = join(work, "sensor.sock");
    const recording = join(work, "city.ppr");
    const sensor = start(SENSOR, ["--root", tree, "--socket", socket]);
    const server = start(
        SERVER,
        [
            ...["--sensor", socket, "--port", "0", "--record", recording],
            ...["--web-root", join(repository, "web/dist")],
        ],
        ["ignore", "pipe", "inherit"],
    );
    let said = "";
    server.stdout.on("data", (data) => (said += data));
    const link = await until("the server says its link", () =>
        /http:\S+#t=[0-9a-f]{64}/.exec(said),
    );

    const page = await browse();
    await page.send("Page.navigate", { url: link[0] });
    await until("the city is shown", () =>
        page.run(`document.getElementById('status')?.dataset.level === 'ok' &&
              !document.getElementById('ui').hidden`),
    );
    check(
        "the token is gone from the address",
        (await page.run("location.hash")) === "",
    );

    await page.run(click("map-open"));
    const before = await until("files are counted", () => page.run(COUNT));
    // The folders and their files, the one with the odd name, and maybe the tree itself.
    const expected = FOLDERS * (FILES + 1) + 1;
    check(
        `${before} files, ${expected} expected`,
        before === expected || before === expected + 1,
    );

    const added = join(tree, "folder-1", "new.txt");
    writeFileSync(added, "new");
    await until("a new file is there", () =>
        page.run(`${COUNT} === ${before + 1}`),
    );
    rmSync(added);
    await until("it is gone again", () => page.run(`${COUNT} === ${before}`));
    check("a file came and went while we watched", true);

    await page.run(`(() => {
    const search = document.getElementById('search');
    search.value = 'onerror';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
    await until("the search finds it", () =>
        page.run(`${text("results")}.includes('<img src=x')`),
    );
    check(
        "a file name that is HTML stays a text",
        (await page.run(`document.querySelectorAll('img').length`)) === 0 &&
            (await page.run("document.title")) !== "!",
    );

    await page.run(click("map-close"));
    await sleep(1500); // until the camera stands still
    const { data } = await page.send("Page.captureScreenshot", {
        format: "png",
    });
    const kilobytes = Math.round((data.length * 3) / 4 / 1000);
    if (process.env.PROCPOLIS_PICTURE) {
        writeFileSync(
            process.env.PROCPOLIS_PICTURE,
            Buffer.from(data, "base64"),
        );
    }
    // An empty canvas compresses to almost nothing.
    check(
        `the picture has something in it (${kilobytes} kB)`,
        kilobytes > LEAST_KILOBYTES,
    );

    // The page itself comes from the server, so the file has to be opened before the server ends.
    // Until then the recording isn't complete, but it plays as far as it goes.
    await page.send("Page.navigate", {
        url: `${link[0].split("#")[0]}?again#replay`,
    });
    await until("it asks for a file", () =>
        page.run(`document.getElementById('open')?.hidden === false`),
    );
    const { root } = await page.send("DOM.getDocument");
    const { nodeId } = await page.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: "#open-file",
    });
    await page.send("DOM.setFileInputFiles", { nodeId, files: [recording] });
    await until("the recording plays", () =>
        page.run(
            `!document.getElementById('ui').hidden && !document.getElementById('player').hidden`,
        ),
    );
    await page.run(click("map-open"));
    await until("it has the same files", () =>
        page.run(`${COUNT} >= ${before}`),
    );
    check("the recording of it plays in the page", true);

    check(
        `no errors in the console: ${page.problems.join("; ")}`,
        page.problems.length === 0,
    );
    await end(server, "SIGINT");
    check("the server ended tidily", server.exitCode === 0);
    await end(sensor, "SIGTERM");
}

const LEAST_KILOBYTES = 60;

try {
    await test();
} catch (error) {
    console.error(`FAILED ${error.message}`);
    failures.push(error.message);
} finally {
    for (const child of processes) {
        await end(child, "SIGKILL");
    }
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
process.exitCode = failures.length > 0 ? 1 : 0;
