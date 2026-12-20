/**
 * 食单 PWA 离线缓存 Service Worker
 * 策略：同源静态资源采用「网络优先（强制 ETag 校验）+ 离线缓存回退」，有网秒拿新版，断网离线可用
 */
const CACHE_NAME = "food-guide-pwa-v10";

const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=10",
  "./app.js?v=10",
  "./manifest.json",
  "./icons/apple-touch-icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_ASSETS.map((asset) =>
            fetch(new Request(asset, { cache: "no-cache" }))
              .then((resp) => (resp && resp.ok ? cache.put(asset, resp) : null))
              .catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 强制向服务器做条件校验，避免 GitHub Pages 10 分钟 HTTP 缓存导致 iPhone PWA 迟迟不更新
  const networkReq = new Request(req, { cache: "no-cache" });

  event.respondWith(
    fetch(networkReq)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return networkResponse;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (req.mode === "navigate") {
            return caches.match("./index.html");
          }
          return new Response("当前处于离线状态", {
            status: 503,
            statusText: "Offline"
          });
        })
      )
  );
});
