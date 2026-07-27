const CACHE_NAME = 'delay-calculator-ios-v1';
const urlsToCache = [
    '/',
    '/index.html',
    '/style.css',
    '/app.js',
    '/manifest.json'
];

// Instalar Service Worker
self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => {
                console.log('[SW] Cache aberto');
                return cache.addAll(urlsToCache);
            })
            .catch(error => {
                console.error('[SW] Erro ao cachear:', error);
            })
    );
    // Ativar imediatamente sem esperar SW antigo
    self.skipWaiting();
});

// Ativar Service Worker
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames.map(cacheName => {
                    if (cacheName !== CACHE_NAME) {
                        console.log('[SW] Removendo cache antigo:', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        })
    );
    // Tomar controle de todas as abas imediatamente
    self.clients.claim();
});

// Buscar recursos - Network First para HTML, Cache First para assets
self.addEventListener('fetch', event => {
    const { request } = event;
    
    // Ignorar requests não-GET
    if (request.method !== 'GET') return;
    
    // Network First para páginas HTML (sempre buscar versão mais recente)
    if (request.headers.get('accept')?.includes('text/html')) {
        event.respondWith(
            fetch(request)
                .then(response => {
                    const responseClone = response.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(request, responseClone);
                    });
                    return response;
                })
                .catch(() => caches.match(request))
        );
        return;
    }
    
    // Cache First para assets estáticos
    event.respondWith(
        caches.match(request)
            .then(response => {
                if (response) return response;
                
                return fetch(request).then(response => {
                    if (!response || response.status !== 200) return response;
                    
                    const responseClone = response.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(request, responseClone);
                    });
                    
                    return response;
                });
            })
    );
});
