/**
 * Fraîcheur des données affichées : une ancienne copie ne passe jamais pour la situation du moment.
 *
 * Les écrans gardent une copie des données sur l'appareil pour fonctionner hors ligne. Avant, cette copie s'affichait
 * à l'ouverture (ou au réveil d'un ordinateur resté sur la page) sans rien dire, le temps de relire le serveur.
 *
 * - Avec du réseau : l'écran reste masqué (« Mise à jour des données… ») jusqu'à la réponse du serveur. Au bout de
 *   10 s (réseau faible), un bouton permet d'afficher quand même la copie, datée.
 * - Sans réseau, ou si le serveur ne répond pas : la copie s'affiche avec un avis qui donne sa date.
 * - Pendant une saisie : rien n'est masqué, l'avis signale que les données ne sont pas à jour.
 *
 * Données « à jour » : lues sur le serveur aujourd'hui, et confirmées depuis moins de 2 min par la synchronisation
 * (action « versions », toutes les 30 s, synchro.js). Les lectures sont repérées dans appeler() (app.js) : un nouvel
 * écran qui garde une copie sur l'appareil s'ajoute seulement dans `sources` et `zones` (app.js, Fraicheur.demarrer).
 */
const Fraicheur = (() => {
  const CLE = 'avismur_fraicheur'; // source → date de la dernière lecture réussie (pour dater la copie)
  const VALIDITE_MS = 2 * 60 * 1000;
  const VEILLE_MS = 90 * 1000; // minuterie arrêtée plus longtemps : l'appareil dormait
  const CHOIX_MS = 10 * 1000;
  const RELANCE_MS = 15 * 1000;
  const DELAI_VERSIONS_MS = 5 * 1000; // au réveil, la synchronisation suffit souvent à confirmer les données

  let options = null;
  const etats = {}; // source → { lue, confirmee, modifiee, echec, enCours, essai }
  let reseauEnPanne = false; // dernier échange avec le serveur en échec
  let copieAcceptee = false; // copie affichée sur l'écran ouvert : on ne le masque plus jusqu'aux données à jour
  let zoneSuivie = '';
  let attenteDepuis = 0;
  let dernierTic = Date.now();

  const etat = (s) => etats[s] || (etats[s] = { lue: 0, confirmee: 0, modifiee: 0, echec: false, enCours: 0, essai: 0 });
  const memeJour = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const lireDates = () => { try { return JSON.parse(localStorage.getItem(CLE)) || {}; } catch (e) { return {}; } };
  const noterDate = (s) => { try { localStorage.setItem(CLE, JSON.stringify({ ...lireDates(), [s]: new Date().toISOString() })); } catch (e) { /* stockage plein */ } };

  /**
   * Lue aujourd'hui et confirmée récemment. Modifiée ailleurs : plus confirmée jusqu'à sa relecture (quelques secondes,
   * en silence) ; elle n'est masquée que si cette relecture tarde.
   */
  function aJour(s) {
    const e = etat(s);
    return Boolean(e.lue) && memeJour(e.lue, Date.now()) && Date.now() - e.confirmee < VALIDITE_MS;
  }
  const joignable = (s) => navigator.onLine && !reseauEnPanne && !etat(s).echec;
  /** Données à ne pas montrer pour l'instant : pas à jour alors que le serveur peut encore répondre. */
  const attendue = (s) => Boolean(options) && !aJour(s) && joignable(s);

  // ---------- Échanges avec le serveur (appeler, app.js) ----------
  function suivre(action, promesse) {
    const s = options && Object.keys(options.sources).find((n) => options.sources[n].action === action);
    const debut = Date.now();
    if (s) { etat(s).enCours += 1; etat(s).essai = debut; }
    const fin = () => { if (s) etat(s).enCours = Math.max(0, etat(s).enCours - 1); setTimeout(maj, 0); }; // après l'affichage par le module
    return promesse.then((rep) => {
      reseauEnPanne = false;
      if (s && rep && rep.ok) {
        const e = etat(s);
        e.lue = Date.now();
        e.confirmee = debut;
        e.echec = false;
        e.essai = 0;
        if (e.modifiee <= debut) e.modifiee = 0; // modifiée pendant la lecture : à relire
        noterDate(s);
      } else if (s) etat(s).echec = true;
      fin();
      return rep;
    }, (err) => {
      if (!err || !err.reveil) reseauEnPanne = true; // lecture abandonnée au réveil : elle va être refaite
      fin();
      throw err;
    });
  }

  /** Versions reçues (synchro.js) : modules inchangés confirmés, modules modifiés ailleurs à relire. */
  function versions(inchanges, modifies) {
    if (!options) return;
    Object.entries(options.sources).forEach(([s, def]) => {
      if (modifies.includes(def.module)) etat(s).modifiee = Date.now();
      else if (inchanges.includes(def.module) && etat(s).lue && !etat(s).modifiee) etat(s).confirmee = Date.now();
    });
    maj();
  }

  // ---------- Affichage ----------
  const zoneOuverte = () => (options && options.actif() ? Object.keys(options.zones).find((id) => { const z = document.getElementById(id); return z && !z.hidden; }) : '') || '';

  function dateCopie(sources) {
    const dates = lireDates();
    const connues = sources.map((s) => dates[s]).filter(Boolean).sort();
    if (!connues.length) return '';
    const d = new Date(connues[0]); // la plus ancienne
    const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return memeJour(d, Date.now()) ? `d'aujourd'hui à ${heure}` : `du ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} à ${heure}`;
  }

  function avis(texte, genre, bouton) {
    const p = document.getElementById('fraicheur');
    if (!p) return;
    const cle = `${genre}|${texte}|${bouton ? 1 : 0}`;
    if (p.dataset.cle === cle) return; // inchangé : pas relu par les lecteurs d'écran
    p.dataset.cle = cle;
    p.hidden = !texte;
    p.className = `fraicheur ${genre}`;
    p.replaceChildren();
    if (!texte) return;
    const t = document.createElement('span');
    t.textContent = texte;
    p.append(t);
    if (bouton) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'secondaire';
      b.textContent = bouton;
      b.addEventListener('click', () => { copieAcceptee = true; maj(); });
      p.append(b);
    }
  }

  function maj() {
    if (!options) return;
    const id = zoneOuverte();
    if (id !== zoneSuivie) { zoneSuivie = id; copieAcceptee = false; attenteDepuis = 0; }
    const sources = id ? options.zones[id] : [];
    const anciennes = sources.filter((s) => !aJour(s));
    let masquer = false;
    if (!anciennes.length) {
      copieAcceptee = false;
      attenteDepuis = 0;
      avis('', '');
    } else {
      const du = dateCopie(anciennes);
      const occupe = options.occupe(id);
      if (!anciennes.every(joignable)) copieAcceptee = true;
      if (!attenteDepuis) attenteDepuis = Date.now();
      if (copieAcceptee || occupe) {
        const donnees = du ? `données ${du}` : 'données gardées sur cet appareil';
        const cause = !navigator.onLine ? 'Hors ligne' : (anciennes.every(joignable) ? 'Mise à jour en cours' : 'Le serveur ne répond pas');
        avis(`⚠ ${cause} : ${donnees}, peut-être plus à jour.`, 'ancienne');
      } else {
        masquer = true;
        const lent = Date.now() - attenteDepuis > CHOIX_MS;
        avis('Mise à jour des données…', 'attente', lent ? (du ? `Afficher les données ${du}` : 'Afficher les données de l\'appareil') : '');
      }
    }
    Object.keys(options.zones).forEach((z) => {
      const n = document.getElementById(z);
      if (n) n.classList.toggle('donnees-attendues', masquer && z === id);
    });
    const bouton = document.getElementById('enregistrer');
    if (bouton) bouton.classList.toggle('donnees-attendues', masquer);
    signalerChangements();
  }

  // Une source affichée aussi ailleurs (rappels de maintenance du mur, clochette) : prévenir quand elle devient montrable.
  const montrables = {};
  function signalerChangements() {
    Object.keys(options.sources).forEach((s) => {
      const m = !attendue(s);
      if (montrables[s] !== undefined && montrables[s] !== m) document.dispatchEvent(new CustomEvent('fraicheur', { detail: { source: s, montrable: m } }));
      montrables[s] = m;
    });
  }

  // ---------- Relances et réveil ----------
  function relancer() {
    const id = zoneOuverte();
    if (!id || document.visibilityState !== 'visible' || !navigator.onLine || options.occupe(id)) return;
    [...options.zones[id], ...((options.annexes || {})[id] || [])].filter((s) => !aJour(s) || etat(s).modifiee).forEach((s) => {
      const e = etat(s);
      if (e.enCours || Date.now() - e.essai < RELANCE_MS) return;
      // Données seulement à confirmer : on laisse d'abord répondre la synchronisation.
      if (e.lue && !e.modifiee && memeJour(e.lue, Date.now()) && Date.now() - attenteDepuis < DELAI_VERSIONS_MS) return;
      e.essai = Date.now();
      e.echec = false;
      try { Promise.resolve(options.sources[s].rafraichir()).catch(() => {}); } catch (err) { /* module indisponible */ }
    });
  }

  function tic() {
    const maintenant = Date.now();
    const dormait = maintenant - dernierTic > VEILLE_MS;
    dernierTic = maintenant;
    if (dormait) {
      // Requêtes restées sans réponse pendant la veille : elles bloqueraient les nouvelles lectures.
      options.abandonnerLectures();
      reseauEnPanne = false;
      copieAcceptee = false;
      attenteDepuis = 0;
      Object.values(etats).forEach((e) => { e.echec = false; e.essai = 0; });
      maj();
      setTimeout(options.verifier, 0);
      return;
    }
    maj();
    relancer();
  }

  /**
   * options : actif(), occupe(zone), verifier() (versions), abandonnerLectures(),
   * sources : { nom: { action, module (synchro.js), rafraichir() } }, zones : { id: [sources] }, annexes : idem, relues sans masquer la zone.
   */
  function demarrer(o) {
    options = o;
    setInterval(tic, 1000);
    document.addEventListener('visibilitychange', tic);
    window.addEventListener('pageshow', tic);
    window.addEventListener('offline', maj);
    maj();
  }

  return {
    demarrer,
    suivre,
    versions,
    attendue,
    aJour,
    maj,
    /** Déconnexion : tout sera relu pour le prochain agent. */
    oublier() { Object.keys(etats).forEach((s) => { delete etats[s]; }); reseauEnPanne = false; copieAcceptee = false; maj(); },
  };
})();
