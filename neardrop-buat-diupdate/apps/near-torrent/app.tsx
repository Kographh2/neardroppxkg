'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronDown, ChevronUp, Copy, File, FolderOpen, Info, Magnet, Pause, Play, RadioTower, ShieldCheck, Trash2, Upload, Users, X } from 'lucide-react';
import { Modal } from '@/components/primitives';
import { ThemeButton } from '@/components/theme-button';
import { createTorrentClient, loadEngine, magnetInfoHash, resetEngine, TORRENT_TRACKERS, type TorrentClientHandle, type TorrentFileHandle, type TorrentHandle } from './engine';

type Mode = 'download' | 'seed';
type EngineState = 'loading' | 'ready' | 'error';
type Filter = 'all' | 'download' | 'seed' | 'paused' | 'done';
type TorrentStatus = 'starting' | 'metadata' | 'searching' | 'downloading' | 'waiting' | 'seeding' | 'paused' | 'complete' | 'error';
type Notice = { kind: 'success' | 'error'; text: string };
type Item = { key: string; mode: Mode; torrent: TorrentHandle; sourceMagnet?: string; expectedName?: string; error?: string; addedAt: number };
type FileView = { handle: TorrentFileHandle; name: string; path: string; length: number; progress: number; done: boolean };
type TorrentView = {
  key: string; mode: Mode; status: TorrentStatus; name: string; infoHash: string; magnet: string;
  length: number; downloaded: number; uploaded: number; progress: number; downloadSpeed: number; uploadSpeed: number;
  ratio: number; peers: number; timeRemaining: number; paused: boolean; ready: boolean; done: boolean; error?: string; files: FileView[];
};

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'download', label: 'Downloads' },
  { value: 'seed', label: 'Seeding' },
  { value: 'paused', label: 'Paused' },
  { value: 'done', label: 'Complete' }
];

const STATUS_LABELS: Record<TorrentStatus, string> = {
  starting: 'Preparing', metadata: 'Fetching metadata', searching: 'Looking for peers', downloading: 'Downloading',
  waiting: 'Waiting for peers', seeding: 'Seeding', paused: 'Paused', complete: 'Complete', error: 'Error'
};

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let amount = value;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit += 1; }
  return `${amount >= 100 || unit === 0 ? Math.round(amount) : amount.toFixed(1)} ${units[unit]}`;
}
function formatSpeed(value: number) { return `${formatBytes(value)}/s`; }
function formatEta(value: number) {
  if (!Number.isFinite(value) || value <= 0 || value > 30 * 24 * 60 * 60 * 1000) return '—';
  const seconds = Math.round(value / 1000);
  const hours = Math.floor(seconds / 3600), minutes = Math.floor((seconds % 3600) / 60), rest = seconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}
function statusOf(item: Item, torrent: TorrentHandle): TorrentStatus {
  if (item.error) return 'error';
  if (!torrent.infoHash) return 'starting';
  if (!torrent.ready) return 'metadata';
  if (torrent.paused) return 'paused';
  if (item.mode === 'seed') return torrent.numPeers > 0 ? 'seeding' : 'waiting';
  if (torrent.done) return 'complete';
  if (torrent.numPeers === 0) return 'searching';
  return 'downloading';
}
function toView(item: Item): TorrentView {
  const torrent = item.torrent;
  let files: FileView[] = [];
  try {
    files = (torrent.files || []).map(file => ({ handle: file, name: file.name, path: file.path || file.name, length: file.length, progress: file.progress, done: file.done }));
  } catch { /* A destroyed torrent can release its files between ticks. */ }
  const status = statusOf(item, torrent);
  return {
    key: item.key, mode: item.mode, status,
    name: torrent.name || item.expectedName || (torrent.infoHash ? `Torrent ${torrent.infoHash.slice(0, 8)}` : 'Fetching metadata…'),
    infoHash: torrent.infoHash || '', magnet: torrent.magnetURI || item.sourceMagnet || '',
    length: Number(torrent.length) || 0, downloaded: Number(torrent.downloaded) || 0, uploaded: Number(torrent.uploaded) || 0,
    progress: torrent.done ? 1 : Math.min(1, Math.max(0, Number(torrent.progress) || 0)),
    downloadSpeed: Number(torrent.downloadSpeed) || 0, uploadSpeed: Number(torrent.uploadSpeed) || 0,
    ratio: Number(torrent.ratio) || 0, peers: Number(torrent.numPeers) || 0, timeRemaining: Number(torrent.timeRemaining) || 0,
    paused: Boolean(torrent.paused), ready: Boolean(torrent.ready), done: Boolean(torrent.done), error: item.error, files
  };
}
function matchesFilter(view: TorrentView, filter: Filter) {
  if (filter === 'all') return true;
  if (filter === 'download') return view.mode === 'download' && !view.done;
  if (filter === 'seed') return view.mode === 'seed';
  if (filter === 'paused') return view.paused;
  return view.mode === 'download' && view.done;
}
async function copyText(text: string) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* Fall through to the legacy path. */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch { return false; }
}
function seedNameFor(files: File[]) {
  return files.length === 1 ? files[0].name : 'NearTorrent share';
}

export function NearTorrentApp() {
  const [engineState, setEngineState] = useState<EngineState>('loading');
  const [engineError, setEngineError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [views, setViews] = useState<TorrentView[]>([]);
  const [magnet, setMagnet] = useState('');
  const [addError, setAddError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dragging, setDragging] = useState(false);
  const [seedFiles, setSeedFiles] = useState<File[] | null>(null);
  const [seedName, setSeedName] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ key: string; name: string } | null>(null);
  const [savingFile, setSavingFile] = useState('');
  const clientRef = useRef<TorrentClientHandle | null>(null);
  const itemsRef = useRef<Item[]>([]);
  const magnetInput = useRef<HTMLInputElement>(null);
  const torrentInput = useRef<HTMLInputElement>(null);
  const seedInput = useRef<HTMLInputElement>(null);

  const sync = useCallback(() => {
    setViews(itemsRef.current.map(toView).reverse());
  }, []);

  useEffect(() => {
    let cancelled = false;
    setEngineState('loading');
    setEngineError('');
    loadEngine().then(Constructor => {
      if (cancelled) return;
      try {
        clientRef.current = createTorrentClient(Constructor);
        setEngineState('ready');
      } catch (error) {
        setEngineError(error instanceof Error ? error.message : 'This browser cannot start the torrent engine.');
        setEngineState('error');
      }
    }).catch((error: unknown) => {
      if (cancelled) return;
      setEngineError(error instanceof Error ? error.message : 'The torrent engine could not start.');
      setEngineState('error');
    });
    return () => {
      cancelled = true;
      const client = clientRef.current;
      clientRef.current = null;
      itemsRef.current = [];
      if (client) { try { client.destroy(); } catch { /* The tab is closing anyway. */ } }
    };
  }, [attempt]);

  useEffect(() => {
    if (engineState !== 'ready') return;
    const timer = window.setInterval(sync, 1000);
    return () => window.clearInterval(timer);
  }, [engineState, sync]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function retryEngine() {
    resetEngine();
    setAttempt(value => value + 1);
  }

  const attachTorrent = useCallback((torrent: TorrentHandle, mode: Mode, sourceMagnet?: string, expectedName?: string) => {
    const item: Item = { key: crypto.randomUUID(), mode, torrent, sourceMagnet, expectedName, addedAt: Date.now() };
    const touch = () => sync();
    torrent.on('ready', touch);
    torrent.on('metadata', touch);
    torrent.on('done', touch);
    torrent.on('error', (error: unknown) => {
      item.error = error instanceof Error && error.message ? error.message : 'This torrent stopped unexpectedly.';
      sync();
    });
    itemsRef.current = [...itemsRef.current, item];
    sync();
    return item;
  }, [sync]);

  const addTorrent = useCallback((input: string | Uint8Array, sourceMagnet?: string, expectedName?: string) => {
    const client = clientRef.current;
    if (!client) { setAddError('The torrent engine is still starting. Try again in a moment.'); return null; }
    try {
      const torrent = client.add(input, {});
      setAddError('');
      return attachTorrent(torrent, 'download', sourceMagnet, expectedName);
    } catch (error) {
      setAddError(error instanceof Error ? error.message : 'That torrent could not be added.');
      return null;
    }
  }, [attachTorrent]);

  function submitMagnet(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = magnet.trim();
    if (!value) { setAddError('Paste a magnet link or open a .torrent file first.'); return; }
    if (!/^magnet:\?/i.test(value) || !/urn:btih:[a-z0-9]{32,40}/i.test(value)) { setAddError('That is not a valid BitTorrent magnet link. It needs an xt=urn:btih: hash.'); return; }
    if (value.length > 8192) { setAddError('That magnet link is too long.'); return; }
    const hash = magnetInfoHash(value);
    if (hash && itemsRef.current.some(item => item.torrent.infoHash?.toLowerCase() === hash)) { setAddError('That torrent is already in your list.'); return; }
    if (addTorrent(value, value)) { setMagnet(''); setAddError(''); magnetInput.current?.focus(); }
  }

  async function addTorrentFiles(files: File[]) {
    if (!files.length) return;
    for (const file of files) {
      if (file.size > 10 * 1024 * 1024) { setAddError(`${file.name} is too large to be a .torrent file.`); continue; }
      try {
        const data = await file.arrayBuffer();
        addTorrent(new Uint8Array(data), undefined, file.name);
      } catch {
        setAddError(`Could not read ${file.name}.`);
      }
    }
  }

  function onTorrentPicked(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    void addTorrentFiles(files);
  }

  function openSeed(files: File[]) {
    if (!files.length) return;
    if (!clientRef.current) { setAddError('The torrent engine is still starting. Try again in a moment.'); return; }
    setSeedFiles(files);
    setSeedName(seedNameFor(files));
  }

  function onSeedPicked(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    openSeed(files);
  }

  function onDropped(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files || []);
    if (!files.length) return;
    const torrents = files.filter(file => /\.torrent$/i.test(file.name));
    if (torrents.length === files.length) { void addTorrentFiles(files); return; }
    if (torrents.length) { setAddError('Drop either .torrent files or files to share, not a mix of both.'); return; }
    openSeed(files);
  }

  function startSeeding() {
    const client = clientRef.current, files = seedFiles;
    if (!client || !files?.length || seeding) return;
    const name = files.length > 1 ? seedName.trim() || 'NearTorrent share' : files[0].name;
    setSeeding(true);
    try {
      const torrent = client.seed(files, files.length > 1 ? { name } : {});
      attachTorrent(torrent, 'seed', undefined, name);
      setSeedFiles(null);
      setNotice({ kind: 'success', text: `Seeding ${files.length === 1 ? files[0].name : `${files.length} files`}. Keep this tab open.` });
    } catch (error) {
      setAddError(error instanceof Error ? error.message : 'Those files could not be seeded.');
    } finally {
      setSeeding(false);
    }
  }

  function togglePause(key: string) {
    const item = itemsRef.current.find(entry => entry.key === key);
    if (!item) return;
    try {
      if (item.torrent.paused) item.torrent.resume();
      else item.torrent.pause();
      sync();
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'Could not update this torrent.' });
    }
  }

  async function copyMagnet(view: TorrentView) {
    if (!view.magnet) return;
    const copied = await copyText(view.magnet);
    setNotice({ kind: copied ? 'success' : 'error', text: copied ? 'Magnet link copied.' : 'Could not copy the magnet link.' });
  }

  function removeTorrent(key: string) {
    const item = itemsRef.current.find(entry => entry.key === key);
    if (!item) return;
    try { item.torrent.destroy(); } catch { /* It may already be gone after an engine error. */ }
    itemsRef.current = itemsRef.current.filter(entry => entry.key !== key);
    setRemoveTarget(null);
    sync();
    setNotice({ kind: 'success', text: 'Torrent removed from this session.' });
  }

  async function saveFile(view: TorrentView, file: FileView) {
    const key = `${view.key}:${file.path}`;
    if (savingFile) return;
    setSavingFile(key);
    try {
      const blob = await file.handle.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.name;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setNotice({ kind: 'success', text: `Saved ${file.name}. Check your downloads.` });
    } catch {
      setNotice({ kind: 'error', text: `Could not save ${file.name}. Keep the tab open and try again.` });
    } finally {
      setSavingFile('');
    }
  }

  const stats = views.reduce((total, view) => {
    total.down += view.downloadSpeed;
    total.up += view.uploadSpeed;
    total.peers += view.peers;
    if (['starting', 'metadata', 'searching', 'downloading', 'waiting', 'seeding'].includes(view.status)) total.active += 1;
    return total;
  }, { down: 0, up: 0, peers: 0, active: 0 });
  const filtered = views.filter(view => matchesFilter(view, filter));
  const engineReady = engineState === 'ready';

  return <div className="nt-shell">
    <header className="nt-header">
      <Link href="/" className="nt-back" aria-label="Back to NearSpace"><ArrowUpRight size={18} /></Link>
      <span className="nt-wordmark"><Magnet size={22} strokeWidth={1.8} /> NearTorrent</span>
      <span className={`nt-engine ${engineState}`} role="status"><i /> {engineState === 'ready' ? 'WebRTC ready' : engineState === 'error' ? 'Engine offline' : 'Starting engine'}</span>
      <ThemeButton />
    </header>

    <main className="nt-main" id="main-content">
      <section className="nt-intro">
        <div className="nt-intro-copy">
          <span className="nt-kicker">Peer-to-peer · browser-to-browser</span>
          <h1>Share the <span>swarm.</span></h1>
          <p>Add a torrent, fetch it over WebRTC, or seed files straight from this tab. NearTorrent never keeps a copy of your files.</p>
        </div>
        <div className="nt-stats" aria-label="Live torrent statistics">
          <div className="nt-stat"><span><ArrowDown size={15} /> Download</span><strong>{engineReady ? formatSpeed(stats.down) : '—'}</strong></div>
          <div className="nt-stat"><span><ArrowUp size={15} /> Upload</span><strong>{engineReady ? formatSpeed(stats.up) : '—'}</strong></div>
          <div className="nt-stat"><span><Users size={15} /> Peers</span><strong>{engineReady ? stats.peers : '—'}</strong></div>
          <div className="nt-stat"><span><RadioTower size={15} /> Active</span><strong>{engineReady ? stats.active : '—'}</strong></div>
        </div>
      </section>

      {engineState === 'error' && <div className="nt-engine-error" role="alert"><Info size={18} /><div><strong>The torrent engine could not start.</strong><span>{engineError}</span></div><button type="button" className="nt-secondary" onClick={retryEngine}>Try again</button></div>}

      <div className="nt-layout">
        <div className="nt-column">
          <section className={`nt-add-card ${dragging ? 'is-dragging' : ''}`} aria-labelledby="nt-add-title"
            onDragEnter={event => { event.preventDefault(); setDragging(true); }}
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
            onDrop={onDropped}>
            <div className="nt-add-head">
              <span className="nt-kicker">Add a torrent</span>
              <h2 id="nt-add-title">Join a swarm</h2>
              <p>Paste a magnet link, open a .torrent file, or share files from this device.</p>
            </div>
            <form className="nt-magnet-form" onSubmit={submitMagnet}>
              <label className="sr-only" htmlFor="nt-magnet">Magnet link</label>
              <div className="nt-input-wrap">
                <Magnet size={17} aria-hidden="true" />
                <input id="nt-magnet" ref={magnetInput} type="text" inputMode="url" value={magnet} onChange={event => setMagnet(event.target.value)} placeholder="magnet:?xt=urn:btih:…" spellCheck={false} autoComplete="off" disabled={!engineReady} />
              </div>
              <button className="nt-primary" type="submit" disabled={!engineReady || !magnet.trim()}>
                {engineReady ? 'Add torrent' : <><span className="spinner" aria-hidden="true" /> Starting</>}
              </button>
            </form>
            {addError && <p className="nt-form-error" role="alert">{addError}</p>}
            <div className="nt-add-actions">
              <button type="button" className="nt-secondary" onClick={() => torrentInput.current?.click()} disabled={!engineReady}><FolderOpen size={16} /> Open .torrent</button>
              <button type="button" className="nt-secondary" onClick={() => seedInput.current?.click()} disabled={!engineReady}><Upload size={16} /> Seed files</button>
              <span className="nt-drop-copy">{dragging ? 'Drop to continue' : 'or drop .torrent / files here'}</span>
            </div>
            <p className="nt-add-hint"><Info size={13} /> Browser torrents can only reach peers that support WebRTC. HTTP, UDP and DHT-only peers cannot connect from this tab.</p>
            <input ref={torrentInput} type="file" accept=".torrent,application/x-bittorrent" multiple hidden onChange={onTorrentPicked} />
            <input ref={seedInput} type="file" multiple hidden onChange={onSeedPicked} />
          </section>

          <section className="nt-library" aria-labelledby="nt-library-title">
            <div className="nt-section-head">
              <div>
                <h2 id="nt-library-title">Torrents <span>{views.length}</span></h2>
                <p>Live only in this tab. Save completed files before you leave.</p>
              </div>
              <div className="nt-filters" role="group" aria-label="Filter torrents">
                {FILTERS.map(entry => <button key={entry.value} type="button" aria-pressed={filter === entry.value} className={filter === entry.value ? 'active' : ''} onClick={() => setFilter(entry.value)}>{entry.label}</button>)}
              </div>
            </div>

            {!views.length ? <div className="nt-empty">
              <span className="nt-empty-icon"><Magnet size={34} strokeWidth={1.6} /></span>
              <h2>No swarms yet.</h2>
              <p>Paste a magnet link above, open a .torrent file, or seed something from this device. The swarm appears here while the tab is open.</p>
              <div className="nt-empty-actions">
                <button type="button" className="nt-primary" onClick={() => magnetInput.current?.focus()} disabled={!engineReady}>Add a magnet</button>
                <button type="button" className="nt-secondary" onClick={() => seedInput.current?.click()} disabled={!engineReady}><Upload size={16} /> Share a file</button>
              </div>
            </div> : filtered.length ? <div className="nt-torrent-list">
              {filtered.map(view => <TorrentCard key={view.key} view={view} savingFile={savingFile} onToggle={() => togglePause(view.key)} onCopy={() => void copyMagnet(view)} onRemove={() => setRemoveTarget({ key: view.key, name: view.name })} onSave={file => void saveFile(view, file)} />)}
            </div> : <p className="nt-filter-empty">No torrents match this filter.</p>}
          </section>
        </div>

        <aside className="nt-side">
          <section className="nt-side-card">
            <span className="nt-kicker">How it works</span>
            <h2>Three small steps.</h2>
            <ol className="nt-steps">
              <li><span>01</span><div><strong>Add or seed</strong><p>Use a magnet link, a .torrent file, or pick files to create a new torrent.</p></div></li>
              <li><span>02</span><div><strong>Meet peers</strong><p>WebTorrent connects browsers through WebRTC. A tracker helps them find each other.</p></div></li>
              <li><span>03</span><div><strong>Save your copy</strong><p>Files stay in this tab's memory until you save them. Leave the tab open while transferring.</p></div></li>
            </ol>
          </section>

          <section className="nt-side-card nt-honest">
            <span className="nt-side-icon"><ShieldCheck size={19} /></span>
            <h2>Honest by default.</h2>
            <ul>
              <li>No file is uploaded to NearTorrent servers.</li>
              <li>Only WebRTC-capable peers can connect from a browser.</li>
              <li>Downloads are session-only and live in tab memory.</li>
              <li>Share only content you have the right to distribute.</li>
            </ul>
          </section>

          <section className="nt-side-card nt-trackers">
            <span className="nt-kicker">Default trackers</span>
            <h2>Where peers meet.</h2>
            <p>These public WebSocket trackers are appended to non-private torrents.</p>
            <ul>{TORRENT_TRACKERS.map(tracker => <li key={tracker}><code>{tracker}</code></li>)}</ul>
          </section>
        </aside>
      </div>
    </main>

    <footer className="nt-footer">
      <span><ShieldCheck size={14} /> P2P only. No server copies.</span>
      <span>Powered by WebTorrent · MIT</span>
    </footer>

    {seedFiles && <Modal title="Seed files" className="nt-modal" onClose={() => { if (!seeding) setSeedFiles(null); }}>
      <p className="modal-description">Create a torrent from these files and keep this tab open while peers fetch them.</p>
      <div className="nt-seed-summary"><span><File size={18} /></span><div><strong>{seedFiles.length === 1 ? seedFiles[0].name : `${seedFiles.length} files`}</strong><small>{formatBytes(seedFiles.reduce((total, file) => total + file.size, 0))} on this device</small></div></div>
      <div className="nt-seed-files">{seedFiles.slice(0, 8).map((file, index) => <div key={`${file.name}:${index}`}><span>{file.name}</span><small>{formatBytes(file.size)}</small></div>)}{seedFiles.length > 8 && <p>+ {seedFiles.length - 8} more files</p>}</div>
      <label className="nt-field"><span>Torrent name</span><input value={seedName} onChange={event => setSeedName(event.target.value)} readOnly={seedFiles.length === 1} aria-readonly={seedFiles.length === 1} maxLength={120} /></label>
      <p className="nt-modal-note">A single-file torrent keeps the original filename. Anyone with the magnet link can join while you are online.</p>
      <div className="modal-actions">
        <button type="button" className="nt-secondary" onClick={() => setSeedFiles(null)} disabled={seeding}>Cancel</button>
        <button type="button" className="nt-primary" onClick={startSeeding} disabled={seeding || (seedFiles.length > 1 && !seedName.trim())}>{seeding ? <><span className="spinner" aria-hidden="true" /> Creating</> : <><RadioTower size={16} /> Start seeding</>}</button>
      </div>
    </Modal>}

    {removeTarget && <Modal title="Remove torrent?" className="nt-modal" onClose={() => setRemoveTarget(null)}>
      <p className="modal-description">“{removeTarget.name}” will leave this session and its transfer will stop. Files you already saved are not touched.</p>
      <div className="modal-actions">
        <button type="button" className="nt-secondary" onClick={() => setRemoveTarget(null)}>Keep it</button>
        <button type="button" className="nt-danger" onClick={() => removeTorrent(removeTarget.key)}><Trash2 size={15} /> Remove</button>
      </div>
    </Modal>}

    {notice && <div className={`nt-toast ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      {notice.kind === 'error' ? <Info size={18} /> : <Check size={18} />}
      <span>{notice.text}</span>
      <button type="button" className="icon-button" aria-label="Dismiss message" onClick={() => setNotice(null)}><X size={15} /></button>
    </div>}
  </div>;
}

function TorrentCard({ view, savingFile, onToggle, onCopy, onRemove, onSave }: {
  view: TorrentView; savingFile: string; onToggle(): void; onCopy(): void; onRemove(): void; onSave(file: FileView): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const percent = Math.round(view.progress * 100);
  const fileKey = (file: FileView) => `${view.key}:${file.path}`;
  return <article className={`nt-torrent is-${view.status}`}>
    <div className="nt-torrent-head">
      <span className="nt-torrent-icon" aria-hidden="true">{view.mode === 'seed' ? <RadioTower size={20} /> : <Magnet size={20} />}</span>
      <div className="nt-torrent-heading">
        <h3>{view.name}</h3>
        <p>{view.mode === 'seed' ? 'Sharing from this tab' : view.infoHash ? `#${view.infoHash.slice(0, 10)}…` : 'Waiting for metadata'}</p>
      </div>
      <span className={`nt-status ${view.status}`} role="status"><i /> {STATUS_LABELS[view.status]}</span>
    </div>
    <div className="nt-progress" role="progressbar" aria-label={`${view.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div style={{ width: `${percent}%` }} />
    </div>
    <div className="nt-progress-line">
      <span>{view.length ? `${formatBytes(view.downloaded)} of ${formatBytes(view.length)}` : 'Awaiting size'}</span>
      <strong>{view.ready || view.mode === 'seed' ? `${percent}%` : '—'}</strong>
      <span>{view.done ? 'Finished' : view.paused ? 'Paused' : `ETA ${formatEta(view.timeRemaining)}`}</span>
    </div>
    <dl className="nt-metrics">
      <div><dt><ArrowDown size={14} /> Down</dt><dd>{formatSpeed(view.downloadSpeed)}</dd></div>
      <div><dt><ArrowUp size={14} /> Up</dt><dd>{formatSpeed(view.uploadSpeed)}</dd></div>
      <div><dt><Users size={14} /> Peers</dt><dd>{view.peers}</dd></div>
      <div><dt>{view.mode === 'seed' ? 'Uploaded' : 'Ratio'}</dt><dd>{view.mode === 'seed' ? formatBytes(view.uploaded) : view.ratio.toFixed(2)}</dd></div>
    </dl>
    <div className="nt-torrent-actions">
      <button type="button" className="nt-action" onClick={onToggle} disabled={!view.infoHash || view.status === 'error'}>{view.paused ? <><Play size={15} /> Resume</> : <><Pause size={15} /> Pause</>}</button>
      <button type="button" className="nt-action" onClick={onCopy} disabled={!view.magnet} aria-label="Copy magnet link"><Copy size={15} /> Magnet</button>
      <button type="button" className="nt-action" onClick={() => setExpanded(value => !value)} aria-expanded={expanded} disabled={!view.files.length}>{expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />} Files ({view.files.length})</button>
      <button type="button" className="nt-action danger" onClick={onRemove}><Trash2 size={15} /> Remove</button>
    </div>
    {view.error && <p className="nt-card-error"><Info size={15} /> {view.error}</p>}
    {expanded && <div className="nt-files">
      {view.files.map(file => <div className="nt-file" key={file.path}>
        <span className="nt-file-icon"><File size={16} /></span>
        <div className="nt-file-name"><strong>{file.name}</strong>{file.path !== file.name && <span>{file.path}</span>}</div>
        <span className="nt-file-size">{formatBytes(file.length)}</span>
        {view.mode === 'seed' ? <span className="nt-file-tag">Local</span> : file.done || file.length === 0 || view.done ? <button type="button" className="nt-save" onClick={() => onSave(file)} disabled={Boolean(savingFile)} aria-label={`Save ${file.name}`}>{savingFile === fileKey(file) ? 'Saving…' : 'Save'}</button> : <span className="nt-file-pct">{Math.round(file.progress * 100)}%</span>}
      </div>)}
    </div>}
  </article>;
}
