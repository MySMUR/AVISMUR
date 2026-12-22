// À incrémenter à chaque mise à jour, avec les ?v= de index.html.
const CACHE = 'avismur-v533';
const FICHIERS = [
  './', 'index.html', 'focus-garde.js?v=1', 'style.css?v=208', 'app.js?v=100', 'simulation.js?v=10', 'regulation.js?v=22', 'desarmement.js?v=8', 'personnel.js?v=6', 'config.js?v=6', 'checklists.js?v=18', 'ambulancier.js?v=34', 'actions.js?v=19', 'config-admin.js?v=9', 'utilisateurs.js?v=14', 'audience.js?v=2', 'parc.js?v=18', 'compteur.js?v=5', 'traceurs.js?v=2', 'inventaires.js?v=167', 'lib/zxing.min.js?v=1', 'departs.js?v=6', 'infos.js?v=31', 'materiel.js?v=60', 'profil.js?v=7', 'annuaire.js?v=8', 'messages.js?v=3', 'fluides.js?v=3', 'sterilisation.js?v=4', 'stupefiants.js?v=7', 'meteo.js?v=2', 'fraicheur.js?v=2', 'synchro.js?v=2', 'lib/qrcode.js?v=1', 'lib/barcode-polyfill.js?v=2', 'lib/jsQR.js?v=1', 'recadrage.js?v=5', 'detourage.js?v=3', 'camera.js?v=1', 'scannette.js?v=2', 'cible-nfc.js?v=3', 'lib/jszip.min.js?v=1', 'lib/listing-word.js?v=2', 'lib/pannellum.js?v=1', 'lib/pannellum.css?v=1', 
  'manifest.webmanifest',
  'img/logo-smur.png', 'img/logo-cha.png', 'img/logo-cha-complet.png', 'img/badge-96.png', 'img/icon-192.png', 'img/icon-512.png', 'img/icon-maskable-512.png',
  'img/vues/jumpy_gauche.svg', 'img/vues/jumpy_droite.svg', 'img/vues/jumpy_avant.svg', 'img/vues/jumpy_arriere.svg',
  'img/vues/jaune_gauche.jpg', 'img/vues/jaune_droite.jpg', 'img/vues/jaune_avant.jpg', 'img/vues/jaune_arriere.jpg', 'img/scopes/tempus-pro.jpg',
];

self.addEventListener('install', (e) => {
  // Fichier par fichier : un seul fichier introuvable ne doit pas bloquer toute la mise à jour
  // (avec addAll, l'échec d'un fichier laissait l'ancienne version installée, sans aucun message).
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(FICHIERS.map((f) => c.add(f)))));
  self.skipWaiting();
});

// Supprime les anciennes versions du cache (uniquement celles de cette app : préfixe « avismur- »,
// ou l'ancien « smur-pwa- ») — ne jamais toucher aux caches des autres apps du domaine —
// et prend la main sur les pages ouvertes.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((c) => (c.startsWith('avismur-') || c.startsWith('smur-pwa-')) && c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

// Réseau d'abord, en revalidant toujours auprès du serveur (pas de copie périmée du navigateur).
// Hors ligne : la dernière version en cache. Les appels à l'API ne passent jamais par le cache.
self.addEventListener('fetch', (e) => {
  // Seuls les fichiers de l'application passent par le cache ; le reste (API, polices,
  // moteur de lecture du compteur) va directement au réseau.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((r) => {
        if (r.ok) {
          const copie = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copie));
        }
        return r;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match(e.request)))
  );
});

// ---------- Notifications push (mur d'informations, voir infos.js et Push.gs du backend) ----------
// Le serveur envoie un message chiffré : { titre, corps, tag, url, urgent, message: { id, jeton } }.
// message : envoyé par un agent (messages.js) ; boutons « Bien reçu » et « Répondre » (Android, ordinateur ; pas sur iPhone).
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { corps: e.data ? e.data.text() : '' }; }
  const options = {
    body: d.corps || '',
    icon: 'img/icon-192.png',
    badge: 'img/badge-96.png', // petite icône Android (barre d'état, volet) : seule la transparence compte
    tag: d.tag || undefined,
    renotify: Boolean(d.tag),
    requireInteraction: Boolean(d.urgent), // une alerte urgente reste affichée jusqu'à ce qu'on la touche
    vibrate: d.urgent ? [300, 100, 300, 100, 600] : [150],
    data: { url: d.url || './', message: d.message || null },
  };
  if (d.message) options.actions = [{ action: 'recu', title: '✓ Bien reçu' }, { action: 'repondre', title: 'Répondre' }];
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((liste) => {
    // Appli ouverte : le mur se met à jour tout seul.
    liste.forEach((c) => c.postMessage({ type: 'push-recu' }));
    const visible = liste.some((c) => c.visibilityState === 'visible');
    return Promise.all([
      self.registration.showNotification(d.titre || 'MySMUR', options),
      // Pastille sur l'icône : seulement si l'appli n'est pas déjà sous les yeux de l'agent.
      visible ? null : lirePastille().then((n) => ecrirePastille(n + 1)),
    ]);
  }));
});

// ---------- Pastille sur l'icône de l'appli (nombre de notifications non lues) ----------
// iPhone (appli sur l'écran d'accueil), Windows, macOS : le nombre s'affiche grâce à setAppBadge.
// Android : le système met lui-même une pastille tant qu'une notification est dans le volet
// (point, ou nombre selon le lanceur — Samsung : réglage « Afficher le nombre »).
// Le compteur est rangé dans un cache à part (hors préfixe « avismur- », que l'activation efface).
// L'appli le remet à zéro quand elle passe au premier plan (app.js, effacerPastille).
const CACHE_PASTILLE = 'mysmur-pastille';
function lirePastille() {
  return caches.open(CACHE_PASTILLE).then((c) => c.match('n')).then((r) => (r ? r.text() : '0'))
    .then((t) => parseInt(t, 10) || 0).catch(() => 0);
}
function ecrirePastille(n) {
  n = Math.max(0, n);
  const maj = caches.open(CACHE_PASTILLE).then((c) => c.put('n', new Response(String(n)))).catch(() => {});
  const api = !('setAppBadge' in navigator) ? null
    : (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => { /* non pris en charge ici */ });
  return Promise.all([maj, api]);
}

// Notification balayée sans être ouverte : une de moins sur la pastille.
self.addEventListener('notificationclose', (e) => {
  e.waitUntil(lirePastille().then((n) => ecrirePastille(n - 1)));
});

/** « Bien reçu » sur la notification : accusé envoyé sans ouvrir l'appli (jeton propre au message). Rejette si l'envoi échoue. */
async function accuserReception(message) {
  const config = await fetch('config.js', { cache: 'no-cache' }).catch(() => caches.match('config.js', { ignoreSearch: true }));
  const api = (await config.text()).match(/API_URL:\s*'([^']+)'/)[1];
  const r = await fetch(api, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'accuserMessageJeton', id: message.id, jetonMessage: message.jeton }),
  });
  if (!(await r.json()).ok) throw new Error('refusé');
  await ecrirePastille(await lirePastille() - 1);
  (await self.clients.matchAll({ type: 'window' })).forEach((c) => c.postMessage({ type: 'push-recu' }));
}

// Toucher la notification : ouvre l'appli (ou la ramène au premier plan) sur l'information concernée.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const donnees = e.notification.data || {};
  if (e.action === 'recu' && donnees.message) {
    // Échec (hors ligne) : l'appli s'ouvre et garde l'accusé dans sa file d'attente.
    e.waitUntil(accuserReception(donnees.message).catch(() => ouvrirAppli(`./#message=${donnees.message.id}&recu`)));
    return;
  }
  e.waitUntil(ouvrirAppli(donnees.url));
});
function ouvrirAppli(lien) {
  const url = new URL(lien || './', self.registration.scope).href;
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((liste) => {
    const ouverte = liste.find((c) => c.url.startsWith(self.registration.scope));
    if (ouverte) {
      ouverte.postMessage({ type: 'ouvrir-info', url });
      return ouverte.focus();
    }
    return self.clients.openWindow(url);
  });
}
