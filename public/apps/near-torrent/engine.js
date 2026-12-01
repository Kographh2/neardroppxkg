/* NearTorrent engine loader. The vendored WebTorrent build is an ES module. */
(function () {
  if (window.WebTorrent || window.__nearTorrentLoad) return;
  window.__nearTorrentLoad = import('/apps/near-torrent/webtorrent.min.js')
    .then(function (module) {
      window.WebTorrent = module.default;
      window.__nearTorrentError = null;
    })
    .catch(function (error) {
      window.__nearTorrentError = error && error.message ? error.message : 'The torrent engine could not be loaded.';
    })
    .then(function () {
      window.dispatchEvent(new Event('neartorrent:engine'));
    });
})();
