import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

const PORT = 8766;
const HOST = '127.0.0.1';
const HOME = os.homedir();

const SEARCH_ROOTS = [
    path.join(HOME, 'Desktop'),
    path.join(HOME, 'Documents'),
    path.join(HOME, 'Downloads'),
    path.join(HOME, 'Pictures'),
    path.join(HOME, 'OneDrive', 'Bureaublad'),
    path.join(HOME, 'OneDrive', 'Documenten'),
    path.join(HOME, 'OneDrive', 'Afbeeldingen'),
    path.join(HOME, 'OneDrive - UC Leuven-Limburg', 'Bureaublad'),
    path.join(HOME, 'OneDrive - UC Leuven-Limburg', 'Documenten')
].filter(p => fs.existsSync(p));

const ALLOWED_ORIGINS = new Set([
    'https://nblendz3010-byte.github.io',
    'http://127.0.0.1:8765',
    'http://localhost:8765',
    'null'
]);

function runPowershell(script) {
    return new Promise((resolve, reject) => {
        const encoded = Buffer.from(script, 'utf16le').toString('base64');
        execFile(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
            { windowsHide: true, timeout: 15000 },
            (err, stdout, stderr) => {
                if (err) return reject(new Error(stderr?.trim() || err.message));
                resolve((stdout || '').trim());
            }
        );
    });
}

function walkFiles(query, extFilter = null) {
    const q = String(query || '').toLowerCase().trim();
    const results = [];
    const SKIP = new Set(['node_modules', '.git', 'AppData', '$RECYCLE.BIN']);

    function walk(dir, depth) {
        if (depth > 3 || results.length >= 40) return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const ent of entries) {
            if (results.length >= 40) break;
            if (ent.name.startsWith('.')) continue;
            const full = path.join(dir, ent.name);
            if (ent.isFile()) {
                const ext = path.extname(ent.name).toLowerCase();
                if (extFilter && !extFilter.includes(ext)) continue;
                if (!q || ent.name.toLowerCase().includes(q) || full.toLowerCase().includes(q)) {
                    results.push(full);
                }
            } else if (ent.isDirectory() && !SKIP.has(ent.name)) {
                walk(full, depth + 1);
            }
        }
    }

    for (const root of SEARCH_ROOTS) walk(root, 0);
    return results;
}

const APP_MAP = {
    'kladblok': 'notepad.exe',
    'notepad': 'notepad.exe',
    'rekenmachine': 'calc.exe',
    'calculator': 'calc.exe',
    'verkenner': 'explorer.exe',
    'explorer': 'explorer.exe',
    'chrome': 'chrome.exe',
    'edge': 'msedge.exe',
    'word': 'winword.exe',
    'excel': 'excel.exe',
    'powerpoint': 'powerpnt.exe',
    'vscode': 'code',
    'vs code': 'code',
    'paint': 'mspaint.exe',
    'knipprogramma': 'snippingtool.exe',
    'terminal': 'wt.exe',
    'powershell': 'powershell.exe',
    'taakbeheer': 'taskmgr.exe',
    'instellingen': 'ms-settings:',
    'spotify': 'spotify:'
};

async function handleAction(body) {
    const { action, params = {} } = body || {};

    switch (action) {
        case 'set_wallpaper': {
            let imgPath = String(params.path || params.query || '').trim();
            if (!imgPath || !fs.existsSync(imgPath)) {
                const imgExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
                const matches = walkFiles(imgPath, imgExts);
                if (matches.length === 0) {
                    return {
                        ok: false,
                        error: imgPath
                            ? `Geen afbeelding gevonden voor "${imgPath}" in Afbeeldingen/Downloads/Bureaublad.`
                            : 'Geen afbeeldingen gevonden in Afbeeldingen/Downloads/Bureaublad.'
                    };
                }
                imgPath = matches[0];
            }
            const safePath = imgPath.replace(/'/g, "''");
            await runPowershell(`
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public class Wallpaper {
    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int SystemParametersInfo(int uAction, int uParam, string lpvParam, int fuWinIni);
}
"@
[Wallpaper]::SystemParametersInfo(20, 0, '${safePath}', 3) | Out-Null
`);
            return { ok: true, wallpaper: imgPath };
        }

        case 'set_windows_theme': {
            const val = params.mode === 'light' ? 1 : 0;
            await runPowershell(`
$p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
Set-ItemProperty -Path $p -Name AppsUseLightTheme -Value ${val}
Set-ItemProperty -Path $p -Name SystemUsesLightTheme -Value ${val}
`);
            return { ok: true, mode: val === 1 ? 'light' : 'dark' };
        }

        case 'open_app': {
            const raw = String(params.app || '').trim();
            const low = raw.toLowerCase();
            let target = APP_MAP[low];
            if (!target) {
                for (const [k, v] of Object.entries(APP_MAP)) {
                    if (low.includes(k)) { target = v; break; }
                }
            }
            if (!target) target = raw;
            const safe = target.replace(/'/g, "''");
            await runPowershell(`Start-Process '${safe}'`);
            return { ok: true, launched: target };
        }

        case 'open_file': {
            let filePath = String(params.path || params.query || '').trim();
            if (!filePath || !fs.existsSync(filePath)) {
                const matches = walkFiles(filePath);
                if (matches.length === 0) {
                    return { ok: false, error: `Bestand "${filePath}" niet gevonden in Downloads/Documenten/Bureaublad.` };
                }
                filePath = matches[0];
            }
            const safe = filePath.replace(/'/g, "''");
            await runPowershell(`Start-Process '${safe}'`);
            return { ok: true, opened: filePath };
        }

        case 'find_files': {
            const matches = walkFiles(params.query || '').slice(0, 20);
            return { ok: true, files: matches };
        }

        case 'set_volume': {
            const mode = String(params.mode || 'mute').toLowerCase();
            const key = mode === 'up' ? '0xAF' : mode === 'down' ? '0xAE' : '0xAD';
            const times = mode === 'up' || mode === 'down' ? 4 : 1;
            await runPowershell(`
$ws = New-Object -ComObject WScript.Shell
for ($i = 0; $i -lt ${times}; $i++) { $ws.SendKeys([char]${key}) }
`);
            return { ok: true, volume_action: mode };
        }

        default:
            return { ok: false, error: `Onbekende PC-actie: ${action}` };
    }
}

const server = http.createServer((req, res) => {
    const origin = req.headers.origin || '';
    if (ALLOWED_ORIGINS.has(origin) || origin.startsWith('http://127.0.0.1:') || origin.startsWith('http://localhost:')) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
    }

    if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: true, platform: process.platform, user: os.userInfo().username }));
    }

    if (req.url === '/action' && req.method === 'POST') {
        let raw = '';
        req.on('data', chunk => { raw += chunk; });
        req.on('end', async () => {
            try {
                const body = JSON.parse(raw || '{}');
                const result = await handleAction(body);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(result));
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: err.message }));
            }
        });
        return;
    }

    res.writeHead(404);
    res.end('Not found');
});

server.listen(PORT, HOST, () => {
    console.log(`Jarvis PC Bridge actief op http://${HOST}:${PORT}`);
});
