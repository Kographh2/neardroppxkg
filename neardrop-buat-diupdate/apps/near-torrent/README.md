# NearTorrent

Independent application module inside NearSpace. UI: `/near-torrent`. There is no
NearTorrent API and no server-side download: files travel directly between browsers.

Implemented: magnet links, `.torrent` files, multi-file seeding from this device,
download pause/resume, per-file saving, live speed/peer/ratio/ETA statistics,
copyable magnet links, status filters, responsive light/dark UI, and explicit
service limits. Torrent state is session-only and stops when the tab closes; saved
files are written by the browser's normal download flow.

## Engine

`public/apps/near-torrent/webtorrent.min.js` is the unmodified browser build of
WebTorrent 3.0.21 (MIT, copyright Feross Aboukhadijeh and WebTorrent, LLC). Its
license is next to it. `public/apps/near-torrent/engine.js` loads that ES module
and publishes the constructor as `window.WebTorrent`; `engine.ts` wraps the small
surface NearTorrent uses. Update both the version note and the vendored files when
upgrading.

Default public WebSocket trackers are appended to non-private torrents. Traditional
HTTP/UDP trackers, DHT-only peers, and ordinary BitTorrent clients cannot connect
to a browser tab unless they also support WebTorrent's WebRTC transport. Private
torrents keep their own tracker lists.

No analytics or account are used. Received pieces live in tab memory until saved,
so large transfers are bounded by the browser's available memory. Only share
content you have the right to distribute.
