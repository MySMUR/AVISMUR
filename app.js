const ECRANS = ['ecran-connexion', 'ecran-sms', 'ecran-code', 'ecran-mdp', 'ecran-checklist'];
const $ = (id) => document.getElementById(id);
const ERREUR_RESEAU = 'Le serveur ne répond pas. Vérifiez la connexion internet puis réessayez. Si le problème continue, prévenez l\'administrateur.';

// État du parcours de première connexion (en mémoire uniquement).
const parcours = { cri: '', jetonCreation: '' };

// Session courte : vit le temps de l'onglet. Fermer l'application = se reconnecter,
// sauf si « Rester connecté sur ce téléphone » a été coché (jeton d'appareil ci-dessous).
const session = {
  lire() {
    try { return JSON.parse(sessionStorage.getItem('avismur_session')); } catch (e) { return null; }
  },
  ecrire(valeur) {
    try { sessionStorage.setItem('avismur_session', JSON.stringify(valeur)); } catch (e) { /* stockage indisponible */ }
  },
  effacer() {
    try { sessionStorage.removeItem('avismur_session'); } catch (e) { /* stockage indisponible */ }
  },
};

// ---------- Rafraîchissement automatique des tableaux de bord (toutes les minutes) ----------
// Tableau de bord ambulancier (parc, sur ordinateur) et tableau de bord du matériel (contenants des
// inventaires) : utiles affichés en continu sur un grand écran, ils relisent le serveur chaque minute.
// Rien n'est fait si la page est cachée, hors ligne, ou pendant une saisie.
const RAFRAICHIR_MS = 60 * 1000;
let dernierRafraichissement = Date.now();
const tableauDeBordOuvert = () => !$('ecran-checklist').hidden
  && (!$('vue-parc').hidden || (!$('zone-inventaires').hidden && location.hash === '#inv-tableau'));

// Petite lumière qui parcourt le tracé ECG et la silhouette d'Avignon : arrivée au bout, les données
// sont relues. Copie du tracé, éclairée par un masque mobile (style.css, « .ecg-lumiere »).
const lumiere = (() => {
  const ecg = document.querySelector('.ecg');
  if (!ecg) return null;
  const copie = ecg.cloneNode(true);
  copie.classList.add('ecg-lumiere');
  copie.hidden = true;
  ecg.after(copie);
  return copie;
})();
function majLumiere() {
  if (!lumiere) return;
  const active = tableauDeBordOuvert() && navigator.onLine;
  lumiere.hidden = !active;
  if (!active) return;
  // Repart de la position correspondant au temps écoulé depuis la dernière actualisation.
  lumiere.style.animation = 'none';
  void lumiere.offsetWidth;
  lumiere.style.animation = '';
  lumiere.style.animationDelay = `-${Math.min(Date.now() - dernierRafraichissement, RAFRAICHIR_MS)}ms`;
}

// Les données elles-mêmes sont relues par la synchronisation entre appareils (synchro.js), dès qu'elles
// changent sur le serveur : la lumière ne fait plus que rythmer l'affichage.
setInterval(() => {
  dernierRafraichissement = Date.now();
  majLumiere();
}, RAFRAICHIR_MS);
window.addEventListener('online', majLumiere);
window.addEventListener('offline', majLumiere);

// « Rester connecté » : jeton d'appareil durable, gardé sur le téléphone jusqu'à la déconnexion manuelle.
const CLE_APPAREIL = 'avismur_appareil';
const appareil = {
  lire() {
    try { return JSON.parse(localStorage.getItem(CLE_APPAREIL)); } catch (e) { return null; }
  },
  ecrire(valeur) {
    try { localStorage.setItem(CLE_APPAREIL, JSON.stringify(valeur)); } catch (e) { /* stockage indisponible */ }
  },
  effacer() {
    try { localStorage.removeItem(CLE_APPAREIL); } catch (e) { /* stockage indisponible */ }
  },
};

// Délai maximal d'une requête : sans lui, une connexion perdue en route (zone blanche, téléphone mis en veille)
// laissait la requête sans réponse et bloquait tous les envois suivants jusqu'à la fermeture de l'appli.
const DELAI_LECTURE_MS = 5 * 60 * 1000;
const lecturesEnCours = new Set(); // lectures sans réponse, abandonnées au réveil de l'appareil (fraicheur.js)
const DELAI_ENVOI_MS = 90 * 1000; // plus 1 s par 10 000 caractères envoyés (photos sur un réseau lent)

async function requete(action, charge, delai = DELAI_LECTURE_MS) {
  // text/plain évite la requête de pré-vérification CORS, non supportée par Apps Script.
  const actuelle = session.lire();
  // Mode simulation (simulation.js) : le serveur range les saisies à part.
  const corpsRequete = JSON.stringify({ action, jeton: actuelle && actuelle.jeton, ...(Simulation.actif() ? { simulation: true, simulationMode: Simulation.mode() } : {}), ...charge });
  const arret = new AbortController();
  const minuterie = setTimeout(() => arret.abort(), delai + Math.round(corpsRequete.length / 10));
  const lecture = /^(lire|versions$|derniersReleves$)/.test(action) ? { arret, reveil: false } : null;
  if (lecture) lecturesEnCours.add(lecture);
  try {
    return await lireReponse(await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: corpsRequete,
      signal: arret.signal,
    }));
  } catch (err) {
    if (!lecture || !lecture.reveil) throw err;
    throw Object.assign(new Error('Lecture abandonnée au réveil de l\'appareil'), { reveil: true });
  } finally {
    lecturesEnCours.delete(lecture);
    clearTimeout(minuterie);
  }
}

async function lireReponse(r) {
  // Le serveur a répondu, mais pas en JSON (page d'erreur Google : script en échec, déploiement, quota…) :
  // ce n'est pas un problème de réseau, on remonte l'extrait pour l'afficher.
  const texte = await r.text();
  try {
    const rep = JSON.parse(texte);
    if (rep && rep.simulationFermee) Simulation.fermee(); // mode simulation fermé par le super utilisateur
    return rep;
  } catch (e) {
    const titre = (texte.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
    const corps = texte.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const err = new Error(`Le serveur a renvoyé une erreur (HTTP ${r.status}) : ${(titre || corps).slice(0, 200)}`);
    err.serveur = true;
    throw err;
  }
}

/**
 * Ouvre une nouvelle session à partir du jeton d'appareil.
 * Renvoie 'ok', 'refuse' (appareil plus reconnu : il faut se reconnecter) ou 'indisponible'
 * (serveur en erreur : on garde l'appareil et on réessaiera). Lève une erreur si le réseau manque.
 * Une seule reprise à la fois : au réveil de l'application, plusieurs requêtes partent ensemble.
 */
let repriseEnCours = null;
let motifRefus = ''; // pourquoi le serveur a refusé le jeton d'appareil (affiché sur l'écran de connexion)
function reprendreSession() {
  if (!repriseEnCours) {
    repriseEnCours = (async () => {
      const enregistre = appareil.lire();
      if (!enregistre) return 'refuse';
      const rep = await requete('reprendre', { jetonAppareil: enregistre.jetonAppareil }, DELAI_ENVOI_MS);
      if (rep.ok) {
        session.ecrire({
          jeton: rep.jeton, identifiant: rep.identifiant, role: rep.role, nom: rep.nom, prenom: rep.prenom, fonction: rep.fonction, debut: Date.now(),
          finAcces: rep.finAcces || 0, droits: rep.droits || [],
        });
        majDroits(rep.droits || []);
        appareil.ecrire({
          ...enregistre, identifiant: rep.identifiant, role: rep.role, nom: rep.nom, prenom: rep.prenom, fonction: rep.fonction, finAcces: rep.finAcces || 0,
        });
        return 'ok';
      }
      if (rep.oublierAppareil) {
        motifRefus = rep.erreur || '';
        console.warn('Jeton d\'appareil refusé :', rep.motif, rep.erreur);
        appareil.effacer();
        return 'refuse';
      }
      return 'indisponible';
    })().finally(() => { repriseEnCours = null; });
  }
  return repriseEnCours;
}

/** Les lectures sont suivies par fraicheur.js : il sait ainsi si l'écran affiché est à jour. */
function appeler(action, charge = {}, delai = undefined) {
  return Fraicheur.suivre(action, echanger(action, charge, delai));
}
async function echanger(action, charge, delai) {
  let rep = await requete(action, charge, delai);
  if (!rep.reconnecter) return rep;
  // Session courte expirée : on la renouvelle avec le jeton d'appareil, puis on rejoue la requête.
  const reprise = await reprendreSession();
  if (reprise === 'ok') return requete(action, charge, delai);
  if (reprise === 'indisponible') {
    // Appareil toujours mémorisé : on ne renvoie pas l'agent à l'écran de connexion.
    return { ...rep, erreur: 'Serveur momentanément indisponible, réessayez dans un instant.' };
  }
  session.effacer();
  afficher('ecran-connexion', motifRefus || 'Session expirée, reconnectez-vous.');
  return rep;
}

/**
 * Après une connexion réussie : garde ou oublie l'appareil selon la case cochée.
 * Renvoie false si la case était cochée mais que le serveur n'a pas fourni de jeton d'appareil.
 */
function memoriserAppareil(rep, resterConnecte) {
  try { localStorage.setItem(CLE_CHOIX_RESTER, resterConnecte ? '1' : '0'); } catch (e) { /* stockage indisponible */ }
  if (resterConnecte && rep.jetonAppareil) {
    appareil.ecrire({
      jetonAppareil: rep.jetonAppareil, identifiant: rep.identifiant, role: rep.role, nom: rep.nom, prenom: rep.prenom, fonction: rep.fonction,
      finAcces: rep.finAcces || 0, droits: rep.droits || [],
    });
    return true;
  }
  appareil.effacer();
  return !resterConnecte;
}

/**
 * Mot de passe changé depuis « Mon compte » : le serveur a coupé les anciennes sessions et renvoie
 * un nouveau jeton (et un nouveau jeton d'appareil si celui-ci était mémorisé).
 */
function nouvelleSession(rep) {
  const actuelle = session.lire() || {};
  session.ecrire({ ...actuelle, jeton: rep.jeton, debut: Date.now(), droits: rep.droits || actuelle.droits || [] });
  const enregistre = appareil.lire();
  if (!enregistre) return;
  if (rep.jetonAppareil) appareil.ecrire({ ...enregistre, jetonAppareil: rep.jetonAppareil });
  else appareil.effacer();
}

function avertirSansAppareil() {
  $('statut').textContent = '« Rester connecté » n\'a pas pu être activé : le serveur ne l\'a pas accepté. Prévenez l\'administrateur.';
  $('statut').className = 'message erreur';
}

// La case « Rester connecté » reste cochée d'une connexion à l'autre si l'agent l'avait choisie.
const CLE_CHOIX_RESTER = 'avismur_rester_connecte';
(function preCocherResterConnecte() {
  let choix = null;
  try { choix = localStorage.getItem(CLE_CHOIX_RESTER); } catch (e) { /* stockage indisponible */ }
  if (choix === '1') ['rester-connecte', 'rester-connecte-mdp'].forEach((id) => { $(id).checked = true; });
})();

/** Affiche un écran et, éventuellement, un message d'erreur dans cet écran. */
function afficher(idEcran, erreur = '') {
  ECRANS.forEach((id) => { $(id).hidden = id !== idEcran; });
  const connecte = idEcran === 'ecran-checklist';
  $('utilisateur').hidden = !connecte;
  $('bouton-bandeau').hidden = !connecte;
  $('bouton-menu').hidden = !connecte;
  if (!connecte) fermerMenu();
  document.body.classList.toggle('connecte', connecte);
  if (!connecte) Inventaires.masquer(); // au prochain agent connecté, les inventaires seront relus sur le serveur
  if (!connecte) Infos.masquer();
  if (!connecte) Fraicheur.oublier();
  const zone = $(idEcran).querySelector('.erreur');
  if (zone) zone.textContent = erreur;
  const champ = $(idEcran).querySelector('input');
  if (champ) champ.focus();
}

function message(idEcran, texte) {
  $(idEcran).querySelector('.erreur').textContent = texte;
}

function afficherApplication(infos) {
  const precedente = session.lire() || {};
  const jeton = infos.jeton || precedente.jeton;
  const debut = (jeton === precedente.jeton && precedente.debut) || Date.now();
  if (jeton) {
    session.ecrire({
      jeton, identifiant: infos.identifiant, role: infos.role, nom: infos.nom, prenom: infos.prenom, fonction: infos.fonction, debut,
      finAcces: infos.finAcces || (jeton === precedente.jeton && precedente.finAcces) || 0,
      droits: infos.droits || (jeton === precedente.jeton && precedente.droits) || [],
    });
  }
  afficher('ecran-checklist');
  Synchro.verifier(); // versions de référence, avant les premières lectures
  Simulation.verifierAgent(infos.identifiant); // bandeau du mode simulation ; fin si un autre agent se connecte
  roleCourant = infos.role;
  majDroits(infos.droits || (session.lire() || {}).droits || (infos.role === 'admin' ? null : []));
  afficherAgent(infos);
  // Rubriques du menu selon le rôle : l'IADE n'a pas de véhicule, l'ambulancier pas d'inventaire,
  // l'administration est réservée aux administrateurs (le suivi du matériel suit les droits : majMenuAdmin).
  $('rubrique-vehicules').hidden = !accesVehicules();
  $('rubrique-inventaires').hidden = !accesInventaires();
  $('lien-stupefiants').hidden = !accesStupefiants();
  majMenuStupefiants();
  if (accesStupefiants()) Stupefiants.actualiser(); // contrôle du jour affiché dans le menu
  majMenuAdmin();
  // Arrivée par un QR code ou une puce NFC (« …/#inv=<id> ») : on ouvre directement l'inventaire.
  // Arrivée par une notification (« …/#info=<id> ») : le mur, sur l'information concernée.
  // Sinon : la page d'accueil, le mur d'informations.
  if (/^#(info=|message=|stupefiants)/.test(location.hash)) ouvrirInfoDuLien(location.hash);
  else if (/^#mat=/.test(location.hash)) ouvrirAppareilDuLien(location.hash);
  else if (/^#pret=/.test(location.hash)) ouvrirPretDuLien(location.hash);
  else {
    // Rechargement automatique après une mise à jour de l'appli (synchro.js) : même rubrique, même position.
    const reprise = Synchro.reprise();
    ouvrirVue(/^#inv\b/.test(location.hash) ? vueDuLien() : (reprise && reprise.vue) || 'accueil');
    if (reprise && reprise.scroll) [300, 1500].forEach((d) => setTimeout(() => { if (window.scrollY < 5) window.scrollTo(0, reprise.scroll); }, d));
  }
  Infos.demarrer();
  Messages.actualiser();
  if (accesInventaires()) Materiel.actualiser(); // appareils reconnus au scan dans les inventaires, même hors ligne ensuite
  envoyerFileAttente();
  chargerConfig();
  chargerReleves();
  // Fiche régulation téléchargée à l'avance : l'ambulancier pourra la remplir hors ligne (zone blanche).
  if (accesVehicules()) Regulation.precharger();
}

// Bandeau réduit ou non : choix gardé sur l'appareil (bouton en bas du bandeau).
(() => {
  const CLE = 'avismur_bandeau_reduit';
  const bouton = $('bouton-bandeau');
  const appliquer = (reduit) => {
    document.body.classList.toggle('bandeau-reduit', reduit);
    bouton.setAttribute('aria-expanded', String(!reduit));
    bouton.setAttribute('aria-label', reduit ? 'Agrandir le bandeau' : 'Réduire le bandeau');
  };
  let reduit = false;
  try { reduit = localStorage.getItem(CLE) === '1'; } catch (e) { /* stockage indisponible */ }
  appliquer(reduit);
  bouton.addEventListener('click', () => {
    reduit = !document.body.classList.contains('bandeau-reduit');
    appliquer(reduit);
    try { localStorage.setItem(CLE, reduit ? '1' : '0'); } catch (e) { /* stockage indisponible */ }
  });
})();

/**
 * Bandeau et en-tête du menu : nom prénom et fonction de l'agent.
 * La fonction vient du serveur (colonne « Fonction » de DB_SMUR) ; à défaut, elle est déduite du rôle.
 */
const FONCTIONS = {
  ambulancier: 'Ambulancier', iade: 'IADE', 'etudiant-iade': 'Étudiant IADE', medecin: 'Médecin', interne: 'Interne', encadrement: 'Encadrement', admin: 'Administrateur',
};
function afficherAgent(infos) {
  const nom = [infos.nom, infos.prenom].filter(Boolean).join(' ') || infos.identifiant || '';
  const fonction = infos.fonction || FONCTIONS[infos.role] || infos.role || '';
  $('nom-utilisateur').textContent = nom;
  $('nom-compact').textContent = nom;
  $('fonction-utilisateur').textContent = fonction;
  $('menu-nom').textContent = nom || 'Menu';
  $('menu-fonction').textContent = fonction;
  Profil.photoMenu(); // photo de profil facultative : gardée sur l'appareil, mise à jour depuis le serveur
}

/** Photo de profil dans l'en-tête du menu (initiales si l'agent n'en a pas). */
function afficherPhotoMenu(photo) {
  Profil.memoriserPhoto(photo);
  const zone = $('menu-avatar');
  zone.textContent = '';
  zone.hidden = !photo;
  if (!photo) return;
  const img = document.createElement('img');
  img.src = photo;
  img.alt = '';
  zone.append(img);
}

/** Configuration des véhicules et des questions, si un administrateur l'a modifiée. */
async function chargerConfig(silencieux = false) {
  const fin = silencieux ? () => {} : chargement.debut('Chargement de la configuration…');
  try {
    const rep = await appeler('lireConfig');
    if (!rep.ok) return;
    majConfig(rep.configuration ? rep.configuration.config : null);
  } catch (err) { /* hors ligne : on garde la configuration enregistrée sur l'appareil */ } finally {
    fin();
  }
}

function majConfig(config) {
  const nouvelle = config ? JSON.stringify(config) : null;
  if (nouvelle === localStorage.getItem(CLE_CONFIG)) return;
  try {
    if (nouvelle) localStorage.setItem(CLE_CONFIG, nouvelle);
    else localStorage.removeItem(CLE_CONFIG);
  } catch (e) { /* stockage plein : la configuration s'applique quand même pour cette session */ }
  appliquerConfig(config);
  if (!$('zone-ambulancier').hidden) Ambulancier.afficher();
}

/** Derniers kilométrages et état du parc du jour, gardés sur l'appareil pour le hors ligne. */
// `silencieux` : rafraîchissement automatique des tableaux de bord, sans l'animation de chargement.
let relevesEnCours = false;
async function chargerReleves(silencieux = false) {
  if (silencieux && relevesEnCours) return;
  relevesEnCours = true;
  const fin = silencieux ? () => {} : chargement.debut('Chargement des véhicules et des check-lists du jour…');
  try {
    const rep = await appeler('derniersReleves');
    if (rep.ok) Desarmement.majServeur(rep.armement, rep.desarmements); // armement et contenu des véhicules désarmés
    if (rep.ok) Ambulancier.majReleves(rep.releves, rep.parc, rep.statuts, fileAttente.lire(), rep.infos, rep.inventaires);
  } catch (err) { /* hors ligne : on garde les derniers relevés connus */ } finally {
    relevesEnCours = false;
    fin();
    Ambulancier.finChargement();
  }
}

/**
 * Animation de chargement (tracé ECG) pendant les échanges avec le serveur.
 * Plusieurs chargements peuvent se chevaucher : on affiche le message du plus récent
 * et on cache l'animation quand tous sont terminés.
 */
const chargement = (() => {
  const enCours = [];
  const afficher = () => {
    const zone = $('chargement');
    zone.hidden = enCours.length === 0;
    if (enCours.length) $('chargement-texte').textContent = enCours[enCours.length - 1].texte;
  };
  return {
    debut(texte) {
      const tache = { texte };
      enCours.push(tache);
      afficher();
      let termine = false;
      return () => {
        if (termine) return;
        termine = true;
        enCours.splice(enCours.indexOf(tache), 1);
        afficher();
      };
    },
  };
})();

// ---------- File d'attente hors ligne ----------
// Chaque check-list est d'abord gardée sur l'appareil, puis envoyée au serveur.
// Une entrée n'est retirée qu'après une réponse « ok » du serveur.
const CLE_FILE = 'avismur_file_attente';
let envoiEnCours = false;

const fileAttente = {
  lire() {
    try { return JSON.parse(localStorage.getItem(CLE_FILE)) || []; } catch (e) { return []; }
  },
  ecrire(elements) {
    localStorage.setItem(CLE_FILE, JSON.stringify(elements));
  },
  /** Saisies de l'agent connecté, les seules envoyées : le serveur les signe du nom de la session. */
  miennes() { return this.lire().filter(estAMoi); },
  /** Saisies d'un autre agent sur cet appareil : elles partiront quand il s'y reconnectera. */
  desAutres() { return this.lire().filter((e) => !estAMoi(e)); },
};

const agentCourant = () => (session.lire() || appareil.lire() || {}).identifiant || '';
const memeAgent = (a, b) => String(a).trim().toUpperCase() === String(b).trim().toUpperCase();
/** Sans auteur noté (saisie gardée par une ancienne version) : envoyée comme avant. */
function estAMoi(e) { return !e.agent || memeAgent(e.agent, agentCourant()); }

function identifiantUnique() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Nouvel essai automatique tant qu'il reste des enregistrements : auparavant, après une coupure, ils attendaient
// la saisie suivante ou la réouverture de l'appli.
const RELANCES_MS = [10, 20, 40, 60, 120].map((s) => s * 1000); // puis toutes les 2 min
let minuterieRelance = null;
let essaisRates = 0;

/** Refus passager (serveur occupé, verrou, erreur interne) : à réessayer. Les autres refus demandent une correction. */
const refusPassager = (motif) => /^(Erreur serveur|Serveur momentanément)/.test(motif || '');

function programmerRelance() {
  clearTimeout(minuterieRelance);
  minuterieRelance = setTimeout(relancerEnvoi, RELANCES_MS[Math.min(essaisRates, RELANCES_MS.length - 1)]);
  essaisRates += 1;
}

/** Renvoie ce qui attend, sans l'animation de chargement : l'agent n'a rien demandé. */
function relancerEnvoi() {
  if (!document.body.classList.contains('connecte') || !fileAttente.miennes().length) return;
  if (!navigator.onLine) { programmerRelance(); return; }
  envoyerFileAttente(true);
}

/**
 * Envoie la file d'attente, dans l'ordre de saisie. Relancée à chaque reconnexion, au retour sur l'appli et par
 * programmerRelance (`silencieux`). Renvoie le bilan : `refusees` (id → motif du refus serveur), `reconnecter` (session expirée),
 * `horsLigne` (réseau coupé), `occupe` (un envoi était déjà en cours).
 */
async function envoyerFileAttente(silencieux = false) {
  if (envoiEnCours) return { refusees: new Map(), occupe: true };
  envoiEnCours = true;
  clearTimeout(minuterieRelance);
  const nb = fileAttente.miennes().length;
  const finAnim = nb && !silencieux ? chargement.debut(nb > 1 ? `Envoi de ${nb} enregistrements…` : 'Envoi en cours…') : () => {};
  const finIcone = nb ? Synchro.debut() : () => {};
  const fin = () => { finAnim(); finIcone(); };
  let envoyees = 0;
  let infosEnvoyees = false;
  let materielEnvoye = false;
  let ficheEnvoyee = false;
  let messagesEnvoyes = false;
  let stupefiantsEnvoyes = false;
  let erreurServeur = '';
  let avertissement = '';
  const refusees = new Map();
  let armementEnvoye = false;
  const messagesArmement = [];
  let reconnecter = false;
  let horsLigne = false;
  const envoyer = (action, charge) => appeler(action, charge, DELAI_ENVOI_MS);
  try {
    let suivante;
    while ((suivante = fileAttente.miennes().find((e) => !refusees.has(e.id)))) {
      let rep;
      try {
        if (suivante.donnees) { // mur d'informations (creerInfo, terminerInfo) ; suivi du matériel (Materiel.actions)
          rep = await envoyer(suivante.action, { ...suivante.donnees, idSaisie: suivante.id, dateSaisie: suivante.date });
          if (suivante.action === 'avancerSuiviBiomed' || suivante.action === 'avancerDepart' || suivante.donnees.depart) { materielEnvoye = true; infosEnvoyees = true; } // touche le mur et le suivi du matériel
          else if (Materiel.actions.includes(suivante.action)) materielEnvoye = true;
          else if (suivante.action === 'envoyerFicheRegulation') ficheEnvoyee = true;
          else if (suivante.action === 'messageAgent' || suivante.action === 'accuserMessage' || suivante.action === 'supprimerMessages') messagesEnvoyes = true;
          else if (suivante.action === 'enregistrerStupefiants') stupefiantsEnvoyes = true;
          else infosEnvoyees = true;
        } else if (suivante.action === 'deplacerContenant') {
          rep = await envoyer('deplacerContenant', {
            contenant: suivante.contenant, place: suivante.place, dans: suivante.dans, idSaisie: suivante.id, dateSaisie: suivante.date,
          });
        } else if (suivante.action === 'supprimerCaisse') { // sans ce cas, partait comme une check-list → « Requête invalide »
          rep = await envoyer('supprimerCaisse', { contenant: suivante.contenant, idSaisie: suivante.id, dateSaisie: suivante.date });
        } else if (suivante.action === 'lierAppareilContenant') {
          rep = await envoyer('lierAppareilContenant', {
            appareil: suivante.appareil, contenant: suivante.contenant, idSaisie: suivante.id, dateSaisie: suivante.date,
          });
        } else if (suivante.action === 'ignorerDesaffectation') {
          rep = await envoyer('ignorerDesaffectation', { contenant: suivante.contenant, idSaisie: suivante.id, dateSaisie: suivante.date });
        } else if (suivante.action === 'majPeremption' || suivante.action === 'majLots') {
          rep = await envoyer(suivante.action, {
            contenant: suivante.contenant, article: suivante.article, detail: suivante.detail, idSaisie: suivante.id, dateSaisie: suivante.date,
          });
        } else if (suivante.action === 'verifierInventaire') {
          rep = await envoyer('verifierInventaire', {
            contenant: suivante.contenant, detail: suivante.detail, idSaisie: suivante.id, dateSaisie: suivante.date,
          });
        } else if (suivante.action && suivante.action !== 'enregistrerEvenement' && suivante.action !== 'saveChecklist') {
          // Filet de sécurité : une action nommée sans cas dédié part telle quelle, jamais comme une check-list.
          const { id, date, action, agent, ...reste } = suivante;
          rep = await envoyer(action, { ...reste, idSaisie: id, dateSaisie: date });
        } else rep = suivante.action === 'enregistrerEvenement'
          ? await envoyer('enregistrerEvenement', {
            type: suivante.type, vehicule: suivante.vehicule, detail: suivante.detail, depart: suivante.depart, idSaisie: suivante.id, dateSaisie: suivante.date,
          })
          : await envoyer('saveChecklist', {
          liste: suivante.liste,
          items: suivante.items,
          vehicule: suivante.vehicule,
          modele: suivante.modele,
          modeleBase: suivante.base,
          anomalies: suivante.anomalies,
          idSaisie: suivante.id,
          dateSaisie: suivante.date,
        });
      } catch (err) {
        marquerReseau(Boolean(err.serveur)); // page d'erreur de Google : le réseau, lui, fonctionne
        horsLigne = true;
        break; // on garde tout et on réessaiera (programmerRelance)
      }
      marquerReseau(true);
      if (rep.reconnecter) { reconnecter = true; break; } // session expirée : les entrées restent, envoyées après reconnexion
      if (rep.ok) {
        const avisFiche = suivante.action === 'envoyerFicheRegulation' && Regulation.surConfirmee(suivante, rep); // avis affiché sur la page de la fiche
        Departs.surEnvoye(suivante); // avant de quitter la file : le dossier ne disparaît pas le temps de relire le mur
        fileAttente.ecrire(fileAttente.lire().filter((e) => e.id !== suivante.id));
        if (suivante.depart) infosEnvoyees = true;
        envoyees += 1;
        if (rep.avertissement && !avisFiche) avertissement = rep.avertissement;
        // Désarmement / réarmement : péremptions déplacées sur le serveur → inventaires rechargés, bilan affiché.
        if (['changerArmement', 'contenuDesarme', 'supprimerCaisse'].includes(suivante.action)) {
          armementEnvoye = true;
          if (rep.message) messagesArmement.push(rep.message);
        }
      } else {
        erreurServeur = rep.erreur || 'refus du serveur';
        refusees.set(suivante.id, erreurServeur);
      }
    }
  } finally {
    envoiEnCours = false;
    fin();
  }
  if (envoyees) essaisRates = 0;
  const aRelancer = fileAttente.miennes().some((e) => !refusees.has(e.id) || refusPassager(refusees.get(e.id)));
  if (aRelancer) programmerRelance(); else essaisRates = 0;
  if (messagesEnvoyes) Messages.actualiser();
  if (stupefiantsEnvoyes) Stupefiants.actualiser();
  if (envoyees) chargerReleves();
  if (envoyees || !silencieux) bilanEnvoi({ envoyees, restantes: fileAttente.miennes().length, erreurServeur, avertissement });
  if (messagesArmement.length) {
    $('statut').textContent = messagesArmement.join(' ');
    $('statut').className = 'message succes';
    if (Inventaires.bilanArmement) Inventaires.bilanArmement(messagesArmement.join(' '));
  }
  const refusArmement = fileAttente.lire().filter((e) => ['changerArmement', 'contenuDesarme', 'supprimerCaisse'].includes(e.action) && refusees.has(e.id));
  if (refusArmement.length && Inventaires.bilanArmement) Inventaires.bilanArmement(`Désarmement / réarmement refusé par le serveur : ${refusees.get(refusArmement[0].id)}`, true);
  if (armementEnvoye && Inventaires.synchroniser) Inventaires.synchroniser();
  Regulation.surFile({ refusees, horsLigne });
  Inventaires.surEnvoi();
  if (infosEnvoyees) Infos.surEnvoi();
  if (materielEnvoye) Materiel.surEnvoi();
  if (ficheEnvoyee) Regulation.surEnvoi();
  return { refusees, reconnecter, horsLigne };
}

function bilanEnvoi({ envoyees, restantes, erreurServeur, avertissement }) {
  const pieces = [];
  if (envoyees) pieces.push(envoyees > 1 ? `${envoyees} enregistrements envoyés au serveur.` : 'Enregistrement envoyé au serveur.');
  if (restantes) pieces.push(`${restantes} enregistrement(s) gardé(s) sur cet appareil, en attente d'envoi.`);
  if (erreurServeur) pieces.push(`Refusée par le serveur : ${erreurServeur}`);
  // Check-list bien enregistrée, mais l'ancien Sheet n'a pas suivi : à signaler à l'administrateur.
  if (avertissement) pieces.push(`Attention : ${avertissement}.`);
  const autres = fileAttente.desAutres();
  if (autres.length) {
    const noms = [...new Set(autres.map((e) => e.agent))].join(', ');
    pieces.push(`${autres.length} enregistrement(s) de ${noms} attendent sur cet appareil : ils partiront à sa prochaine connexion ici.`);
  }
  if (!pieces.length) return;
  $('statut').textContent = pieces.join(' ');
  $('statut').className = erreurServeur || avertissement ? 'message erreur' : (restantes ? 'message' : 'message succes');
}

/** Envoie une requête depuis un formulaire en gérant l'attente et les erreurs réseau. */
async function soumettre(idEcran, action, charge) {
  const bouton = $(idEcran).querySelector('button[type="submit"]');
  bouton.disabled = true;
  message(idEcran, 'Patientez…');
  try {
    const rep = await appeler(action, charge);
    message(idEcran, rep.ok ? '' : rep.erreur);
    return rep;
  } catch (err) {
    message(idEcran, ERREUR_RESEAU);
    return { ok: false };
  } finally {
    bouton.disabled = false;
  }
}

// Liens de navigation entre les écrans de connexion.
document.querySelectorAll('[data-aller]').forEach((lien) => {
  lien.addEventListener('click', () => {
    if (lien.dataset.aller === 'ecran-sms' && ($('cri').value.trim() || parcours.cri)) {
      $('cri-sms').value = parcours.cri || $('cri').value.trim();
    }
    afficher(lien.dataset.aller);
  });
});

// Connexion habituelle : CRI + mot de passe.
$('ecran-connexion').addEventListener('submit', async (e) => {
  e.preventDefault();
  const resterConnecte = $('rester-connecte').checked;
  const rep = await soumettre('ecran-connexion', 'login', { cri: $('cri').value.trim(), motDePasse: $('mdp').value, resterConnecte });
  $('mdp').value = '';
  if (!rep.ok) return;
  const memorise = memoriserAppareil(rep, resterConnecte);
  afficherApplication(rep);
  if (!memorise) avertirSansAppareil();
});

// Étape 1 : demande du SMS.
$('ecran-sms').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cri = $('cri-sms').value.trim();
  const rep = await soumettre('ecran-sms', 'demanderCode', { cri });
  if (!rep.ok) return;
  parcours.cri = cri;
  afficher('ecran-code');
  $('ecran-code').querySelector('.info').textContent = rep.message;
});

// Étape 2 : vérification du code SMS.
$('ecran-code').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rep = await soumettre('ecran-code', 'verifierCode', { cri: parcours.cri, code: $('code-sms').value.trim() });
  $('code-sms').value = '';
  if (!rep.ok) return;
  parcours.jetonCreation = rep.jetonCreation;
  afficher('ecran-mdp');
});

// Étape 3 : création du mot de passe.
$('ecran-mdp').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mdp = $('nouveau-mdp').value;
  if (mdp !== $('confirmation-mdp').value) {
    message('ecran-mdp', 'Les deux mots de passe ne correspondent pas.');
    return;
  }
  const resterConnecte = $('rester-connecte-mdp').checked;
  const rep = await soumettre('ecran-mdp', 'definirMotDePasse', { jetonCreation: parcours.jetonCreation, motDePasse: mdp, resterConnecte });
  if (rep.recommencer) {
    afficher('ecran-sms', rep.erreur);
    return;
  }
  if (!rep.ok) return;
  $('nouveau-mdp').value = '';
  $('confirmation-mdp').value = '';
  parcours.cri = '';
  parcours.jetonCreation = '';
  const memorise = memoriserAppareil(rep, resterConnecte);
  afficherApplication(rep);
  if (!memorise) avertirSansAppareil();
});

// Champs numériques : on ne garde que les chiffres.
document.querySelectorAll('.saisie-chiffres').forEach((champ) => {
  champ.addEventListener('input', () => {
    const chiffres = champ.value.replace(/\D/g, '').slice(0, 6);
    if (champ.value !== chiffres) champ.value = chiffres;
  });
});

// Le code SMS est validé dès que les 6 chiffres sont saisis.
$('code-sms').addEventListener('input', () => {
  if ($('code-sms').value.length === 6) $('ecran-code').requestSubmit();
});

// Boutons « Afficher / Masquer » des mots de passe.
document.querySelectorAll('.voir').forEach((bouton) => {
  bouton.addEventListener('click', () => {
    const champ = $(bouton.dataset.cible);
    const visible = champ.type === 'password';
    champ.type = visible ? 'text' : 'password';
    bouton.textContent = visible ? 'Masquer' : 'Afficher';
    bouton.setAttribute('aria-pressed', String(visible));
    champ.focus();
  });
});

/** Avant de se déconnecter : essaie d'envoyer ce qui attend (10 s au plus), puis prévient s'il en reste. */
async function quitterSansOublier() {
  if (!fileAttente.miennes().length) return true;
  if (navigator.onLine) {
    await Promise.race([envoyerFileAttente().catch(() => {}), new Promise((ok) => { setTimeout(ok, 10000); })]);
  }
  const n = fileAttente.miennes().length;
  return !n || window.confirm(`${n} enregistrement(s) ne sont pas encore envoyés.\n\nIls restent sur cet appareil et partiront seulement quand vous vous y reconnecterez. Se déconnecter quand même ?`);
}

$('deconnexion').addEventListener('click', async () => {
  const enSimulation = Simulation.actif();
  if (!enSimulation && !(await quitterSansOublier())) return;
  if (enSimulation) await Simulation.sortir({ confirmer: false, recharger: false }); // la journée simulée est effacée
  const enregistre = appareil.lire();
  await Audience.surDeconnexion(); // dernier écran et événements en attente, tant que la session existe
  await Infos.desabonner(); // cet appareil ne reçoit plus les notifications de l'agent
  try {
    await requete('logout', { jetonAppareil: enregistre && enregistre.jetonAppareil });
  } catch (err) { /* déconnexion locale quand même */ }
  Infos.oublier();
  Departs.oublier();
  Materiel.oublier();
  Profil.oublier();
  Stupefiants.oublier(); // saisie en cours et signature de l'agent
  afficherPhotoMenu('');
  Annuaire.oublier();
  Messages.oublier();
  session.effacer();
  appareil.effacer();
  afficher('ecran-connexion');
  if (enSimulation) location.reload(); // plus aucune donnée simulée en mémoire
});

// ---------- Check-lists ----------

/**
 * Barre « Enregistrer la check-list » : seulement quand la check-list d'un véhicule est ouverte.
 * Jamais sur l'écran de configuration, ni dans les inventaires (chaque inventaire a son bouton « Valider »),
 * ni en Carburant / Carrosserie / Suivi mécanique (chaque écran a son bouton).
 */
function majBarreEnvoi() {
  const visible = !$('ecran-checklist').hidden && !$('zone-ambulancier').hidden && !Ambulancier.mode()
    && Boolean(Ambulancier.vehiculeChoisi());
  document.querySelector('.envoi').hidden = !visible;
}

function statut(texte, classe = '') {
  $('statut').textContent = texte;
  $('statut').className = `message ${classe}`.trim();
}

// Éléments non cochés : on demande une confirmation avant d'envoyer.
let confirmationDemandee = false;
function annulerConfirmation() {
  if (!confirmationDemandee) return;
  confirmationDemandee = false;
  $('enregistrer').textContent = 'Enregistrer la check-list';
  statut('');
}

/** Retire un élément pas encore envoyé (publication annulée sur le mur d'informations). */
function retirerDeFile(id) {
  try { fileAttente.ecrire(fileAttente.lire().filter((e) => e.id !== id)); } catch (err) { /* rien */ }
}

/** Garde la check-list sur l'appareil puis lance l'envoi. */
function mettreEnFile(saisie) {
  try {
    const elements = fileAttente.lire();
    elements.push({ id: identifiantUnique(), date: new Date().toISOString(), ...saisie, agent: saisie.agent || agentCourant() });
    fileAttente.ecrire(elements);
  } catch (err) {
    statut('Non enregistré : la mémoire de l\'appareil est pleine (trop de photos en attente ?).', 'erreur');
    return false;
  }
  statut('Enregistrement…');
  envoyerFileAttente();
  Departs.surSaisie(saisie); // véhicule redevenu disponible, appareil remis en service : proposer de valider le retour
  return true;
}

/**
 * Plein, passage au garage ou vérification extérieure : gardé sur l'appareil puis envoyé,
 * comme les check-lists. Affiché tout de suite sur la case du véhicule.
 */
function envoyerEvenement(type, vehicule, detail, options = {}) {
  const agent = (session.lire() || {}).identifiant || '';
  // options : { id, depart } d'un passage au garage suivi (departs.js)
  const ok = mettreEnFile({ action: 'enregistrerEvenement', type, vehicule, detail, agent, ...options });
  if (ok) Ambulancier.noterEvenement(type, vehicule, detail, agent);
  return ok;
}

function enregistrerAmbulancier() {
  const saisie = Ambulancier.lire();
  if (saisie.erreurs.length) {
    statut(`À compléter : ${saisie.erreurs.join(', ')}.`, 'erreur');
    return;
  }
  if (saisie.manquants.length && !confirmationDemandee) {
    confirmationDemandee = true;
    statut(`Non coché (sera noté manquant) : ${saisie.manquants.join(' ; ')}. Cochez-les ou appuyez de nouveau pour envoyer quand même.`, 'erreur');
    $('enregistrer').textContent = 'Envoyer quand même';
    return;
  }
  const ok = mettreEnFile({
    liste: 'ambulancier', vehicule: saisie.vehicule, modele: saisie.modele, base: saisie.base, items: saisie.reponses, anomalies: saisie.anomalies,
    agent: (session.lire() || {}).identifiant,
  });
  if (!ok) return;
  confirmationDemandee = false;
  $('enregistrer').textContent = 'Enregistrer la check-list';
  Ambulancier.terminer(saisie, (session.lire() || {}).identifiant);
  majBarreEnvoi();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Menu principal (burger) ----------
// Une vue par lien du menu (data-vue). Pour une nouvelle fonctionnalité, voir README.md.
// « accueil » : mur d'informations et rappels (infos.js), page d'arrivée après la connexion.
// « types-infos » (admins) : types d'informations du mur.
// « aujourdhui » : check-list du jour selon le métier (véhicules pour l'ambulancier, inventaires pour l'IADE).
// Véhicules : « checklist-ambulancier » (tableau de bord du parc sur ordinateur, cases sinon),
//   « carburant », « carrosserie », « nettoyage », « mecanique » (mêmes cases ; toucher un véhicule ouvre directement l'écran voulu).
// « profil » : Mon compte (profil.js) ; « annuaire » : annuaire du personnel (annuaire.js). Pour tous les agents.
// « sterilisation » (Suivi du matériel) : kits stériles, péremptions et allers-retours à la stérilisation (sterilisation.js). Pour tous les agents.
// Inventaires : « inventaires » (inventaires.js), « stupefiants » (stupefiants.js). Suivi du matériel : « suivi-materiel », « materiel-prets », « materiel-monnal », « materiel-glycemie » (materiel.js). Administration : « utilisateurs », « configuration », « base-articles ».
let roleCourant = '';
let vueCourante = 'accueil';
let cibleInfo = ''; // information à mettre en évidence à l'ouverture du mur (lien d'une notification)
// Sur ordinateur, la check-list ambulancier ouvre le tableau de bord du parc (parc.js) au lieu de la liste de cases.
const GRAND_ECRAN = window.matchMedia('(min-width: 1100px)');

// Vues de la rubrique Véhicules et action ouverte en touchant une case (null : menu d'actions du véhicule).
const VUES_VEHICULES = {
  'checklist-ambulancier': { mode: null, titre: 'Vérification du véhicule', consigne: 'Touchez un véhicule pour faire sa check-list' },
  carburant: { mode: 'plein', titre: 'Carburant', consigne: 'Touchez un véhicule pour voir ses pleins ou en ajouter un' },
  carrosserie: { mode: 'exterieur', titre: 'Carrosserie', consigne: 'Touchez un véhicule pour sa vérification extérieure' },
  nettoyage: { mode: 'nettoyage', titre: 'Nettoyage', consigne: 'Touchez un véhicule pour noter un nettoyage ou une désinfection' },
  mecanique: { mode: 'garage', titre: 'Suivi mécanique', consigne: 'Touchez un véhicule pour noter un passage au garage' },
};

// Profils « comme un IADE » : inventaires et suivi du matériel, pas de check-list véhicules.
// L'étudiant IADE n'a pas accès aux stupéfiants (estEtudiant), pas plus que l'ambulancier (horsAmbulancier).
const PROFILS_IADE = ['iade', 'etudiant-iade', 'medecin', 'interne'];
const profilIade = () => PROFILS_IADE.includes(roleCourant);
const estEtudiant = () => roleCourant === 'etudiant-iade';
const accesVehicules = () => !profilIade();

// ---------- Droits d'administration ----------
// Administrateur principal (rôle « admin », propriété ADMINS du backend) : tous les droits.
// Sinon, droits délégués (Droits.gs) : GRANT, UTILISATEURS, ETUDIANTS, VEHICULES, INVENTAIRES, ARTICLES, MATERIEL, COMMUNICATION, EXPORT,
// et les qualifications SSE_REFERENT, SSE_ADMIN (rubrique Situation sanitaire exceptionnelle).
let droitsCourants = [];
const aDroit = (code) => roleCourant === 'admin' || droitsCourants.includes(code);
const aUnDroit = (...codes) => codes.some(aDroit);
function majDroits(droits) {
  droitsCourants = Array.isArray(droits) ? droits : [];
  if (typeof majMenuAdmin === 'function' && roleCourant) majMenuAdmin();
}
/** Menu Administration : chaque lien n'apparaît qu'avec son droit (data-droits), la rubrique s'il en reste un. */
function majMenuAdmin() {
  let visibles = 0;
  document.querySelectorAll('#rubrique-admin [data-droits]').forEach((li) => {
    li.hidden = !aUnDroit(...li.dataset.droits.split(' '));
    if (!li.hidden) visibles += 1;
  });
  document.querySelectorAll('#rubrique-admin .tiroir-groupe').forEach((g) => {
    g.hidden = !g.querySelector('[data-droits]:not([hidden])');
  });
  $('rubrique-admin').hidden = !visibles;
  // Situation sanitaire exceptionnelle : qualifications Référent SSE / Administrateur SSE, encadrement, administrateur principal.
  $('section-sse').hidden = !(aUnDroit('SSE_REFERENT', 'SSE_ADMIN') || ['cadre', 'chef', 'encadrement'].includes(roleCourant));
  // Rubrique Suivi du matériel : ouverte à tous pour la Stérilisation ; ses autres vues (vueAutorisee) pour les
  // non-ambulanciers ou avec le droit MATERIEL.
  const accesMateriel = horsAmbulancier() || aDroit('MATERIEL');
  $('rubrique-materiel').hidden = false;
  document.querySelectorAll('#liste-rubrique-materiel [data-vue]:not([data-vue="sterilisation"])').forEach((b) => { b.closest('li').hidden = !accesMateriel; });
}
// Vues d'administration et droit(s) nécessaire(s).
const DROITS_VUES = {
  audience: ['AUDIENCE'], configuration: ['VEHICULES'], utilisateurs: ['UTILISATEURS', 'ETUDIANTS', 'GRANT'], 'types-infos': ['COMMUNICATION'], 'gestion-inventaires': ['INVENTAIRES'],
};
// Check-lists des inventaires (IADE) : ouvertes à tous les profils, ambulanciers compris.
const accesInventaires = () => true;
// Stupéfiants, suivi du matériel et matériel de prêt : pas les ambulanciers (sauf droit MATERIEL).
const horsAmbulancier = () => roleCourant !== 'ambulancier';
const accesStupefiants = () => horsAmbulancier() && !estEtudiant(); // ni ambulanciers, ni étudiants IADE

/** Vue correspondant au lien « #inv… » de l'adresse. */
// En gestion des inventaires (administration), naviguer d'un inventaire à l'autre reste en gestion.
// Mémorisé pour l'onglet : un rechargement de la page reste en gestion. On n'en sort que par le menu.
let gestionInventaires = (() => { try { return sessionStorage.getItem('avismur_gestion_inv') === '1'; } catch (e) { return false; } })();
function majGestion(valeur) {
  gestionInventaires = valeur;
  try { sessionStorage.setItem('avismur_gestion_inv', valeur ? '1' : ''); } catch (e) { /* stockage indisponible */ }
}
const vueDuLien = () => (/^#inv-perem-/.test(location.hash) ? 'peremptions' : location.hash === '#inv-base' ? 'base-articles' : (gestionInventaires && location.hash !== '#inv-tableau' ? 'gestion-inventaires' : 'inventaires'));

function vueAutorisee(vue) {
  if (VUES_VEHICULES[vue] && !accesVehicules()) return 'aujourdhui';
  if (vue === 'base-articles' && !horsAmbulancier() && !aDroit('ARTICLES')) return 'aujourdhui';
  if ((vue === 'suivi-materiel' || vue === 'materiel-prets' || vue === 'materiel-monnal' || vue === 'materiel-glycemie') && !horsAmbulancier() && !aDroit('MATERIEL')) return 'aujourdhui';
  if (vue === 'inventaires' && !accesInventaires()) return 'aujourdhui';
  if (vue === 'fiche-regulation' && !accesVehicules()) return 'aujourdhui';
  if (vue === 'fluides' && estEtudiant()) return 'accueil';
  if (vue === 'stupefiants' && !accesStupefiants()) return 'accueil'; // ni ambulanciers, ni étudiants
  if (DROITS_VUES[vue] && !aUnDroit(...DROITS_VUES[vue])) return 'accueil';
  return vue;
}

/** La vue demandée est-elle la check-list des véhicules alors que la fiche régulation du jour n'est pas envoyée ? */
function ficheRegulationExigee(vue) {
  const checklistVehicules = vue === 'checklist-ambulancier' || (vue === 'aujourdhui' && !profilIade());
  return checklistVehicules && accesVehicules() && !Regulation.faiteAujourdhui();
}

function ouvrirVue(demandee) {
  const precedente = vueCourante;
  let vue = vueAutorisee(demandee);
  // Check-list des véhicules (ambulancier ou tout profil ayant les véhicules) : la fiche régulation du jour d'abord.
  let ficheExigee = false;
  if (ficheRegulationExigee(vue)) {
    vue = 'fiche-regulation';
    ficheExigee = true;
  }
  vueCourante = vue;
  Audience.vue(vue); // audience : écran consulté (audience.js)
  // Lien actif dans le menu : la check-list du jour de l'IADE, ce sont ses inventaires ; celle de l'ambulancier, ses véhicules.
  const active = vue === 'aujourdhui' ? (profilIade() ? 'inventaires' : 'checklist-ambulancier') : vue;
  document.querySelectorAll('#menu [data-vue]').forEach((lien) => {
    if (lien.dataset.vue === active) lien.setAttribute('aria-current', 'page');
    else lien.removeAttribute('aria-current');
  });

  const parc = vue === 'checklist-ambulancier' && GRAND_ECRAN.matches;
  document.body.classList.toggle('parc-ouvert', parc);
  if (parc) Parc.afficher();
  else Parc.masquer();

  if (vue === 'gestion-inventaires') majGestion(aDroit('INVENTAIRES'));
  else if (vue !== 'base-articles') majGestion(false);
  const inventaires = vue === 'inventaires' || vue === 'peremptions' || vue === 'gestion-inventaires' || vue === 'base-articles' || (vue === 'aujourdhui' && profilIade());
  if (inventaires) {
    Inventaires.afficher({ gestion: gestionInventaires });
  } else {
    Inventaires.masquer();
    // Le lien « #inv=… » ne doit pas rester dans l'adresse une fois sorti des inventaires.
    if (/^#inv\b/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  }

  // Suivi du matériel : onglets « Appareils » (suivi-materiel), « Matériel de prêt » (materiel-prets) et « Maintenance Monnal » (materiel-monnal) et « Contrôle glycémie » (materiel-glycemie).
  const materiel = vue === 'suivi-materiel' || vue === 'materiel-prets' || vue === 'materiel-monnal' || vue === 'materiel-glycemie';
  if (materiel) Materiel.afficher({ 'materiel-prets': 'prets', 'materiel-monnal': 'monnal', 'materiel-glycemie': 'glycemie' }[vue] || 'appareils');
  else Materiel.masquer();

  const config = vue === 'configuration';
  $('zone-config').hidden = !config;
  if (config) ConfigAdmin.ouvrir();

  const utilisateurs = vue === 'utilisateurs';
  if (utilisateurs) Utilisateurs.ouvrir();
  else Utilisateurs.masquer();

  const audience = vue === 'audience';
  if (audience) Audience.ouvrir();
  else Audience.masquer();

  const monProfil = vue === 'profil';
  if (monProfil) Profil.ouvrir();
  else Profil.masquer();

  const annuaire = vue === 'annuaire';
  if (annuaire) Annuaire.ouvrir();
  else Annuaire.masquer();

  const fluides = vue === 'fluides';
  if (fluides) Fluides.ouvrir();
  else Fluides.masquer();

  const sterilisation = vue === 'sterilisation';
  if (sterilisation) Sterilisation.ouvrir();
  else Sterilisation.masquer();

  const stupefiants = vue === 'stupefiants';
  if (stupefiants) Stupefiants.ouvrir();
  else Stupefiants.masquer();

  const regulation = vue === 'fiche-regulation';
  if (regulation) { try { Regulation.ouvrir(ficheExigee); } catch (err) { console.error(err); } }
  else Regulation.masquer();

  const infos = vue === 'accueil' || vue === 'types-infos';
  if (vue === 'accueil') Infos.afficher(cibleInfo);
  else if (vue === 'types-infos') Infos.afficherTypes();
  else Infos.masquer();
  cibleInfo = '';

  const vehicules = !parc && !inventaires && !config && !utilisateurs && !infos && !materiel && !monProfil && !annuaire && !regulation && !fluides && !sterilisation && !stupefiants && !audience;
  $('zone-ambulancier').hidden = !vehicules;
  if (vehicules) {
    const def = VUES_VEHICULES[vue] || VUES_VEHICULES['checklist-ambulancier'];
    $('titre-vehicules').textContent = def.titre;
    $('consigne-vehicules').textContent = def.consigne;
    Ambulancier.choisirMode(def.mode);
  }
  annulerConfirmation();
  majBarreEnvoi();
  // Nouvelle vue : on revient en haut (pas en naviguant d'un inventaire à l'autre, géré par inventaires.js).
  if (vue !== precedente) window.scrollTo({ top: 0 });
  if (typeof majLumiere === 'function') majLumiere();
  Fraicheur.maj(); // une ancienne copie n'est pas montrée avant la réponse du serveur
}

// Changement de taille de fenêtre (ou rotation) pendant que la check-list ambulancier est ouverte.
GRAND_ECRAN.addEventListener('change', () => {
  if (vueCourante === 'checklist-ambulancier' && !$('ecran-checklist').hidden) ouvrirVue('checklist-ambulancier');
});

/** Ouvre la check-list d'un véhicule, y compris depuis le tableau de bord du parc ou l'écran Carburant. */
function ouvrirChecklist(id) {
  if (ficheRegulationExigee('checklist-ambulancier')) { ouvrirVue('checklist-ambulancier'); return; } // fiche régulation d'abord
  if (!$('vue-parc').hidden || Ambulancier.mode() || $('zone-ambulancier').hidden) ouvrirVue('aujourdhui');
  Ambulancier.ouvrirChecklist(id);
}

// ----- Ouverture et fermeture du menu (<dialog> : focus gardé dans le menu, Échap pour fermer) -----
const menu = $('menu');
// Rubriques en accordéon : les titres restent visibles, une seule rubrique dépliée à la fois.
function deplierRubrique(rubrique) {
  menu.querySelectorAll('.rubrique').forEach((r) => {
    const ouverte = r === rubrique;
    r.querySelector('.rubrique-titre').setAttribute('aria-expanded', String(ouverte));
    r.querySelector('ul').hidden = !ouverte;
  });
}
/** Contrôle des stupéfiants du jour dans le menu : vert et coche (conforme), rouge et croix (non conforme), sinon neutre. */
function majMenuStupefiants() {
  if (!accesStupefiants()) return;
  const { etat, texte } = Stupefiants.etatDuJour(Fraicheur.aJour('stupefiants'));
  const lien = $('lien-stupefiants').querySelector('.tiroir-lien');
  lien.classList.toggle('stup-conforme', etat === 'conforme');
  lien.classList.toggle('stup-non-conforme', etat === 'non-conforme');
  lien.querySelector('small').textContent = texte || 'Comptage du coffre, contrôles et signature';
}
document.addEventListener('stupefiants-maj', () => setTimeout(majMenuStupefiants, 0)); // après Fraicheur

function ouvrirMenu() {
  if (menu.open) return;
  majMenuStupefiants(); // le jour a pu changer depuis la dernière lecture
  if (accesStupefiants() && navigator.onLine && !Fraicheur.aJour('stupefiants')) Stupefiants.actualiser();
  // À l'ouverture, seule la rubrique de la page en cours est dépliée.
  const courant = menu.querySelector('.rubrique [aria-current="page"]');
  deplierRubrique(courant ? courant.closest('.rubrique') : null);
  menu.showModal();
  $('bouton-menu').setAttribute('aria-expanded', 'true');
  const actif = menu.querySelector('[aria-current="page"]');
  (actif || $('fermer-menu')).focus();
}
function fermerMenu() {
  if (menu.open) menu.close();
}
menu.addEventListener('close', () => $('bouton-menu').setAttribute('aria-expanded', 'false'));
$('bouton-menu').addEventListener('click', ouvrirMenu);
$('fermer-menu').addEventListener('click', fermerMenu);

menu.addEventListener('click', (e) => {
  // Toucher le fond grisé, à côté du menu, le ferme.
  if (e.target === menu) {
    fermerMenu();
    return;
  }
  const titre = e.target.closest('.rubrique-titre');
  if (titre) {
    // Toucher la rubrique dépliée la replie ; une autre rubrique replie la précédente.
    deplierRubrique(titre.getAttribute('aria-expanded') === 'true' ? null : titre.closest('.rubrique'));
    return;
  }
  const lien = e.target.closest('[data-vue]');
  if (!lien) return;
  const vue = lien.dataset.vue;
  fermerMenu();
  // Inventaires : on repart de la liste des inventaires (ou de la base des articles) ;
  // le changement de lien « #inv… » rouvre la vue (voir « hashchange » plus bas).
  if (vue === 'inventaires' || vue === 'gestion-inventaires') majGestion(vue === 'gestion-inventaires' && aDroit('INVENTAIRES'));
  if ((vue === 'inventaires' || vue === 'gestion-inventaires') && accesInventaires() && location.hash && location.hash !== '#inv') {
    location.hash = '#inv';
    return;
  }
  // Péremptions (pharmacie / réserve, sur le terrain) : ouvertes à tous les profils, pages du module des inventaires.
  if (vue === 'peremptions-pharmacie' || vue === 'peremptions-terrain') {
    majGestion(false);
    const cible = vue === 'peremptions-pharmacie' ? '#inv-perem-pharmacie' : '#inv-perem-terrain';
    if (location.hash !== cible) location.hash = cible;
    else ouvrirVue('peremptions');
    return;
  }
  // Tableau de bord des contenants : une page des inventaires (lien « #inv-tableau », voir inventaires.js).
  if (vue === 'tableau-inventaires') {
    if (!accesInventaires()) { ouvrirVue('aujourdhui'); return; }
    majGestion(false);
    if (location.hash !== '#inv-tableau') location.hash = '#inv-tableau';
    else ouvrirVue('inventaires');
    return;
  }
  if (vue === 'base-articles' && accesInventaires() && location.hash !== '#inv-base') {
    location.hash = '#inv-base';
    return;
  }
  ouvrirVue(vue);
});

$('zone-ambulancier').addEventListener('reponse', () => { annulerConfirmation(); majBarreEnvoi(); });
/** Lien « #info=<id> » (notification touchée) : ouvre le mur sur cette information, puis nettoie l'adresse. */
function ouvrirInfoDuLien(lien) {
  if (/#stupefiants/.test(lien)) { // notification « coffre non conforme »
    history.replaceState(null, '', location.pathname + location.search);
    ouvrirVue('stupefiants');
    return;
  }
  const msg = String(lien).match(/#message=(M[0-9a-f]+)(&recu)?/); // message d'un agent (messages.js)
  if (msg) {
    history.replaceState(null, '', location.pathname + location.search);
    ouvrirVue('accueil');
    Messages.ouvrir(msg[1], Boolean(msg[2]));
    return;
  }
  const m = String(lien).match(/#info=([A-Za-z0-9-]+)/);
  cibleInfo = m ? m[1] : '';
  history.replaceState(null, '', location.pathname + location.search);
  ouvrirVue('accueil');
}

// Accès pour les écrans d'actions (actions.js).
window.App = { appeler, envoyerEvenement, ouvrirChecklist, aDroit, identifiantUnique };
Departs.initialiser({ mettreEnFile, fileAttente: () => fileAttente.lire(), agent: () => (session.lire() || appareil.lire() || {}).identifiant || '' });
Infos.initialiser({
  appeler,
  mettreEnFile,
  retirerDeFile,
  ouvrirVue,
  role: () => roleCourant,
  aDroit,
  accesVehicules: () => accesVehicules(),
  agent: () => (session.lire() || appareil.lire() || {}).identifiant || '',
  fileAttente: () => fileAttente.lire(),
});
Ambulancier.initialiser();
Inventaires.initialiser({
  appeler,
  // Publier sur le mur d'accueil (formulaire du mur, pré-rempli).
  publierSurMur: (prerempli) => Infos.publier(prerempli),
  mettreEnFile,
  role: () => roleCourant,
  aDroit,
  agent: () => (session.lire() || appareil.lire() || {}).identifiant || '',
  fileAttente: () => fileAttente.lire(),
  retirerDeFile,
});

// Liens « #inv=<id> » : QR code, puce NFC, et navigation d'un inventaire à l'autre
// (le bouton Retour du téléphone remonte ainsi d'un niveau).
window.addEventListener('hashchange', () => {
  if ($('ecran-checklist').hidden) return;
  if (/^#(info=|message=|stupefiants)/.test(location.hash)) ouvrirInfoDuLien(location.hash);
  else if (/^#mat=/.test(location.hash)) ouvrirAppareilDuLien(location.hash);
  else if (/^#pret=/.test(location.hash)) ouvrirPretDuLien(location.hash);
  else if (/^#inv\b/.test(location.hash)) ouvrirVue(vueDuLien());
  else if (!$('zone-inventaires').hidden) Inventaires.afficher({ gestion: gestionInventaires });
});
/** Lien « #pret=<code> » (QR code / puce d'une référence de prêt) : onglet Matériel de prêt, prêt ouvert. */
function ouvrirPretDuLien(lien) {
  const code = lien.slice(6);
  history.replaceState(null, '', location.pathname + location.search);
  ouvrirVue('materiel-prets');
  if (vueCourante === 'materiel-prets') Materiel.ouvrirPretDuCode(code);
}
/** Lien « #mat=<id> » (puce NFC d'un appareil) : suivi du matériel, fiche ouverte, puis adresse nettoyée. */
function ouvrirAppareilDuLien(lien) {
  const id = lien.slice(5);
  history.replaceState(null, '', location.pathname + location.search);
  ouvrirVue('suivi-materiel');
  if (vueCourante === 'suivi-materiel') Materiel.ouvrirAppareil(id);
}
Parc.initialiser({ appeler });
Personnel.initialiser({ appeler });
Desarmement.initialiser({
  mettreEnFile,
  agent: () => (session.lire() || appareil.lire() || {}).identifiant || '',
  fileAttente: () => fileAttente.lire(),
  vehicules: () => Inventaires.vehiculesArmables(),
  stocks: () => Inventaires.stocks(),
  surChangement: () => { if (!$('zone-ambulancier').hidden) Ambulancier.afficher(); },
});
Regulation.initialiser({ appeler, mettreEnFile, ouvrirVue: (v) => ouvrirVue(v), vignette: (id, classe) => (Ambulancier.vignette ? Ambulancier.vignette(id, classe) : null), fileAttente: () => fileAttente.lire() });
Fluides.initialiser({ appeler, mettreEnFile, agent: () => (session.lire() || appareil.lire() || {}).identifiant || '', fileAttente: () => fileAttente.lire(), vignette: (id, classe) => (Ambulancier.vignette ? Ambulancier.vignette(id, classe) : null) });
Sterilisation.initialiser({ appeler, mettreEnFile, aDroit, vibrer: () => Scannette.vibrer(), agent: () => (session.lire() || appareil.lire() || {}).identifiant || '', fileAttente: () => fileAttente.lire() });
Stupefiants.initialiser({ appeler, mettreEnFile, agent: () => (session.lire() || appareil.lire() || {}).identifiant || '', fileAttente: () => fileAttente.lire() });
ConfigAdmin.initialiser({ appeler, surEnregistrement: majConfig });
Utilisateurs.initialiser({ appeler, aDroit, estPrincipal: () => roleCourant === 'admin' });
Audience.demarrer({ appeler, identifiant: () => (session.lire() || {}).identifiant || '', simulation: () => Simulation.actif() });
Messages.initialiser({
  appeler,
  mettreEnFile,
  identifiantUnique,
  fileAttente: () => fileAttente.lire(),
  identifiant: () => (session.lire() || appareil.lire() || {}).identifiant || '',
});
Annuaire.initialiser({
  appeler,
  ouvrirVue,
  identifiant: () => (session.lire() || appareil.lire() || {}).identifiant || '',
});
Profil.initialiser({
  appeler,
  surPhoto: afficherPhotoMenu,
  ouvrirVue,
  mettreEnFile,
  identifiant: () => (session.lire() || appareil.lire() || {}).identifiant || '',
  jetonAppareil: () => (appareil.lire() || {}).jetonAppareil || '',
  nouvelleSession,
  etatNotifications: () => Infos.etatNotifications(),
  activerNotifications: () => Infos.activerNotifications(),
  finAbonnement: () => Infos.finAbonnement(),
  desactiverNotifications: () => Infos.desactiverNotifications(),
});
Materiel.demarrer({
  appeler, mettreEnFile, retirerDeFile, lireFile: () => fileAttente.lire(), estAdmin: () => aDroit('MATERIEL'), peutControler: () => !estEtudiant(),
  estIade: () => profilIade() || Infos.metier() === 'iade', // administrateur IADE : métier renvoyé par le serveur (mur d'accueil) agent: () => (session.lire() || appareil.lire() || {}).identifiant || '',
  // Matériel de prêt : tous ceux qui ont accès au suivi du matériel, sauf les étudiants (comme MaterielPrets.gs).
  peutPreter: () => aDroit('MATERIEL') || (horsAmbulancier() && !estEtudiant()),
  ouvrirVue: (vue) => ouvrirVue(vue),
});

$('enregistrer').addEventListener('click', enregistrerAmbulancier);

// ---------- Indicateur hors ligne ----------
// Affiché tant que le réseau (Wi-Fi ou GSM) n'est pas disponible. navigator.onLine peut rester
// vrai sans accès réel : un échec d'envoi passe aussi l'indicateur en « hors ligne ».
function marquerReseau(disponible) {
  $('hors-ligne').hidden = disponible;
}

marquerReseau(navigator.onLine);
window.addEventListener('online', () => {
  marquerReseau(true);
  envoyerFileAttente();
  if (document.body.classList.contains('connecte') && accesVehicules()) Regulation.precharger();
});
window.addEventListener('offline', () => marquerReseau(false));
// Retour sur l'appli (téléphone sorti de veille) : ce qui attend part tout de suite.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { essaisRates = 0; relancerEnvoi(); }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* PWA hors ligne indisponible */ });
  // Messages du service worker : notification reçue (le mur se met à jour) ou touchée (ouvrir l'information).
  navigator.serviceWorker.addEventListener('message', (e) => {
    if ($('ecran-checklist').hidden || !e.data) return;
    if (e.data.type === 'push-recu') { Infos.surEnvoi(); Messages.actualiser(); }
    if (e.data.type === 'ouvrir-info') ouvrirInfoDuLien(new URL(e.data.url).hash);
  });
}

// Au chargement : reprendre la session si elle est encore valide, sinon le jeton d'appareil
// (« rester connecté »). Hors ligne, on reprend l'utilisateur connu ; la saisie reste possible.
/** Étudiant IADE : passé le dernier jour de stage, l'appli se ferme, même hors ligne. */
function stageTermine() {
  const actuelle = session.lire() || appareil.lire();
  if (!actuelle || !actuelle.finAcces || Date.now() <= actuelle.finAcces) return false;
  session.effacer();
  appareil.effacer();
  afficher('ecran-connexion', 'Votre stage est terminé : l\'accès à l\'application est fermé.');
  return true;
}

(async () => {
  if (stageTermine()) return;
  const actuelle = session.lire() || appareil.lire();
  if (!actuelle) return afficher('ecran-connexion');
  try {
    const rep = await appeler('ping');
    marquerReseau(true);
    if (rep.ok) afficherApplication(rep);
    // Serveur en erreur mais appareil mémorisé : on ouvre quand même l'application.
    else if (!rep.reconnecter || appareil.lire()) afficherApplication(actuelle);
  } catch (err) {
    marquerReseau(false);
    afficherApplication(actuelle);
    $('statut').textContent = 'Mode hors ligne : les check-lists seront envoyées au retour du réseau.';
    $('statut').className = 'message';
  }
})();

// ---------- Pastille de l'icône ----------
// L'appli ouverte affiche le mur d'accueil : les notifications sont considérées comme lues.
// On remet le compteur à zéro (iPhone, ordinateur) et on retire les notifications du volet
// (Android : c'est ce qui fait disparaître la pastille de l'icône).
function effacerPastille() {
  if ('clearAppBadge' in navigator) navigator.clearAppBadge().catch(() => {});
  if (!('caches' in window) || !('serviceWorker' in navigator)) return;
  caches.open('mysmur-pastille').then((c) => c.put('n', new Response('0'))).catch(() => {});
  navigator.serviceWorker.getRegistration()
    .then((r) => (r && r.getNotifications ? r.getNotifications() : []))
    .then((liste) => liste.forEach((n) => n.close()))
    .catch(() => {});
}
effacerPastille();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') effacerPastille(); });

// « Rester connecté » : l'application reste souvent ouverte en arrière-plan sur le téléphone.
// À son retour au premier plan, si la session courte (6 h côté serveur) arrive à échéance,
// on la renouvelle tout de suite avec le jeton d'appareil, avant la première action de l'agent.
const RENOUVELER_APRES_MS = 5 * 3600 * 1000;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && stageTermine()) return;
  if (document.visibilityState !== 'visible' || !navigator.onLine || !appareil.lire()) return;
  const actuelle = session.lire();
  if (actuelle && actuelle.debut && Date.now() - actuelle.debut < RENOUVELER_APRES_MS) return;
  reprendreSession().then((resultat) => {
    if (resultat === 'refuse') {
      session.effacer();
      afficher('ecran-connexion', motifRefus || 'Connexion expirée sur cet appareil. Reconnectez-vous.');
    }
  }).catch(() => { /* hors ligne : on réessaiera à la prochaine requête */ });
});

// ----- Barre d'actions rapide (bas de l'écran, téléphone et tablette) -----
// QR code : partout. Dans une check-list d'inventaire, la lecture garde son comportement (identification sur place) ;
// ailleurs, le code lu est aiguillé : lien d'inventaire, d'appareil ou d'info, sinon n° biomed / n° de série d'un appareil.
function avisRapide(texte) {
  document.querySelectorAll('.barre-scan-avis').forEach((p) => p.remove());
  const p = document.createElement('p');
  p.className = 'barre-scan-avis';
  p.setAttribute('role', 'status');
  p.textContent = texte;
  document.body.append(p);
  setTimeout(() => p.remove(), 4000);
}
function aiguillerCodeLu(code) {
  const lienInterne = code.match(/#(inv|mat|info|pret)=[^\s#]+/);
  if (lienInterne) {
    const [lien, type] = lienInterne;
    if (type === 'mat') Materiel.ouvrirRapide(lien.slice(5));
    else if (type === 'pret') Materiel.ouvrirPretRapide(lien.slice(6));
    else if (type === 'info') ouvrirInfoDuLien(lien);
    else if (accesInventaires()) { ouvrirVue('inventaires'); Inventaires.ouvrirScanne(decodeURIComponent(lien.slice(5))); }
    else if (location.hash === lien) ouvrirVue(vueDuLien());
    else location.hash = lien;
    return;
  }
  const appareilLu = Materiel.identifier(code);
  if (appareilLu) { Materiel.ouvrirRapide(appareilLu.id); return; }
  // Liste des appareils absente ou périmée sur cet appareil : on la recharge, puis on réessaie une seule fois.
  avisRapide('Recherche de l\'appareil…');
  Materiel.recharger().then(() => {
    const apresRecharge = Materiel.identifier(code);
    if (apresRecharge) { document.querySelectorAll('.barre-scan-avis').forEach((p) => p.remove()); Materiel.ouvrirRapide(apresRecharge.id); return; }
    avisRapide(`Code lu : « ${code.slice(0, 60)} » — aucun appareil, inventaire ou lien correspondant.`);
  });
}
function lireQrRapide() {
  if (document.body.classList.contains('vue-inv-checklist')) { Inventaires.scanRapide('qr', reconnaitreCodeLu); return; }
  if (!Materiel.scanDisponible()) { avisRapide('Lecture de QR code non disponible sur ce navigateur (Chrome sur Android conseillé).'); return; }
  Materiel.scanner(aiguillerCodeLu);
}
/**
 * Code lu par la barre rapide (puce NFC, ou QR code pendant un inventaire) : lien d'appareil, de prêt ou d'info,
 * ou n° biomed / de série connu. Renvoie la suite à exécuter, sinon null.
 */
const codesRecherches = new Set(); // codes inconnus pour lesquels la liste des appareils a déjà été relue
function reconnaitreCodeLu(texte) {
  const t = String(texte || '').trim();
  if (/#(mat|pret|info)=[^\s#]+/.test(t) || Materiel.identifier(t)) return () => aiguillerCodeLu(t);
  // Liste absente ou périmée sur ce téléphone : relue une fois ; la caméra reste ouverte et reconnaît le code ensuite.
  if (t && !codesRecherches.has(t)) { codesRecherches.add(t); Materiel.recharger(); }
  return null;
}
document.querySelectorAll('#barre-scan [data-scan]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.scan === 'qr') lireQrRapide();
  else Inventaires.scanRapide(b.dataset.scan, b.dataset.scan === 'nfc' ? reconnaitreCodeLu : null);
}));
// NFC : seulement là où la lecture est possible (Chrome sur Android).
document.querySelector('#barre-scan [data-scan="nfc"]').hidden = !('NDEFReader' in window);
// Maison : retour à l'accueil. Clochette : liste des notifications (lues supprimables).
function allerAccueil() {
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  ouvrirVue('accueil');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
$('barre-accueil').addEventListener('click', allerAccueil);
$('barre-notifications').addEventListener('click', () => Infos.ouvrirNotifications());
let infosNonLues = 0;
function majClochette() {
  const n = infosNonLues + Messages.nonLus(); // informations du mur + messages à confirmer
  const pastille = document.querySelector('#barre-notifications .barre-compteur');
  pastille.hidden = n === 0;
  pastille.textContent = n > 99 ? '99+' : String(n);
  $('barre-notifications').setAttribute('aria-label', n ? `Notifications : ${n} non lue${n > 1 ? 's' : ''}` : 'Notifications');
}
document.addEventListener('infos-compteur', (e) => { infosNonLues = Number(e.detail) || 0; majClochette(); });
document.addEventListener('messages-maj', majClochette);
// Relire le mur régulièrement (et au retour au premier plan) pour tenir la clochette à jour.
setInterval(() => { if (document.body.classList.contains('connecte') && navigator.onLine) Infos.actualiserCompteur(); }, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && document.body.classList.contains('connecte') && navigator.onLine) Infos.actualiserCompteur();
});

// ----- Numéro de version (pied du menu) : « avismur-vNNN » de sw.js.
// En ligne, lu sur le site (c'est la version dont les fichiers sont chargés) ; hors ligne, nom du cache de l'appareil.
// (Avant : toujours le cache, qui pouvait rester sur un ancien numéro si sa mise à jour avait échoué.)
(async () => {
  let v = 0;
  try {
    const m = (await (await fetch('sw.js', { cache: 'no-store' })).text()).match(/avismur-v(\d+)/);
    if (m) v = Number(m[1]);
  } catch (e) { /* hors ligne */ }
  try {
    if (!v && 'caches' in window) {
      v = (await caches.keys()).filter((c) => /^avismur-v\d+$/.test(c)).map((c) => Number(c.split('-v')[1])).sort((a, b) => b - a)[0] || 0;
    }
  } catch (e) { /* stockage indisponible */ }
  if (v) document.getElementById('version-appli').textContent = 'Version ' + v;
})();

// ----- Données à jour ou écran en attente (fraicheur.js) -----
// sources : lecture du serveur, module de la synchronisation et relecture ; zones : ce dont dépend chaque écran ;
// annexes : relu avec l'écran, sans le masquer (rappels de maintenance du mur, masqués seuls).
Fraicheur.demarrer({
  actif: () => document.body.classList.contains('connecte') && !$('ecran-checklist').hidden,
  occupe: (zone) => Synchro.occupe() || (zone === 'zone-regulation' && Regulation.brouillonEnCours()),
  verifier: () => Synchro.verifier(),
  abandonnerLectures: () => lecturesEnCours.forEach((l) => { l.reveil = true; l.arret.abort(); }),
  sources: {
    infos: { action: 'lireInfos', module: 'infos', rafraichir: () => Infos.actualiserCompteur() },
    parc: { action: 'derniersReleves', module: 'parc', rafraichir: () => chargerReleves(true) },
    config: { action: 'lireConfig', module: 'config', rafraichir: () => chargerConfig(true) },
    materiel: { action: 'lireMateriel', module: 'materiel', rafraichir: () => Materiel.actualiser() },
    inventaires: { action: 'lireInventaires', module: 'inventaires', rafraichir: () => Inventaires.synchroniser() },
    regulation: { action: 'lireFicheRegulation', module: 'regulation', rafraichir: () => Regulation.actualiser() },
    fluides: { action: 'lireFluides', module: 'fluides', rafraichir: () => Fluides.actualiser() },
    sterilisation: { action: 'lireSterilisation', module: 'sterilisation', rafraichir: () => Sterilisation.actualiser() },
    stupefiants: { action: 'lireStupefiants', module: 'stupefiants', rafraichir: () => Stupefiants.actualiser() },
    annuaire: { action: 'lireAnnuaire', module: 'annuaire', rafraichir: () => Annuaire.actualiser() },
    messages: { action: 'lireMessages', module: 'messages', rafraichir: () => Messages.actualiser() },
  },
  zones: {
    'zone-infos': ['infos'], 'vue-parc': ['parc', 'config'], 'zone-ambulancier': ['parc', 'config'], 'zone-materiel': ['materiel'],
    'zone-inventaires': ['inventaires'], 'zone-regulation': ['regulation'], 'zone-fluides': ['fluides'],
    'zone-sterilisation': ['sterilisation'], 'zone-stupefiants': ['stupefiants'], 'zone-annuaire': ['annuaire'],
  },
  annexes: { 'zone-infos': ['materiel', 'messages'] },
});
document.addEventListener('fraicheur', (e) => {
  if (e.detail.source === 'messages') majClochette();
  if (e.detail.source === 'infos' || e.detail.source === 'materiel') Infos.surFraicheur();
});

// ----- Synchronisation entre appareils (synchro.js) : modules relus dès qu'ils changent sur le serveur. -----
// zones : rubriques où le module s'affiche (relecture différée pendant une saisie) ; seulementAffiche : sinon,
// relu à son ouverture ; gereSaisie : le module protège lui-même la saisie en cours.
Synchro.demarrer({
  appeler,
  actif: () => document.body.classList.contains('connecte') && !$('ecran-checklist').hidden,
  simulation: () => Simulation.actif(),
  vue: () => vueCourante,
  envoiEnCours: () => envoiEnCours,
  modules: {
    parc: { zones: ['vue-parc', 'zone-ambulancier'], rafraichir: () => chargerReleves(true) },
    config: { zones: ['zone-ambulancier', 'zone-config'], rafraichir: () => chargerConfig(true) },
    inventaires: { zones: ['zone-inventaires'], gereSaisie: true, rafraichir: () => Inventaires.synchroniser() },
    peremptions: { zones: ['zone-inventaires'], gereSaisie: true, rafraichir: () => Inventaires.synchroniser() },
    infos: { zones: ['zone-infos'], gereSaisie: true, rafraichir: () => Infos.actualiserCompteur() },
    materiel: { zones: ['zone-materiel'], rafraichir: () => (horsAmbulancier() || aDroit('MATERIEL') ? Materiel.actualiser() : null) },
    regulation: { zones: ['zone-regulation'], rafraichir: () => (accesVehicules() ? Regulation.actualiser() : null) },
    fluides: { zones: ['zone-fluides'], seulementAffiche: true, rafraichir: () => Fluides.actualiser() },
    sterilisation: { zones: ['zone-sterilisation'], seulementAffiche: true, rafraichir: () => Sterilisation.actualiser() },
    stupefiants: { zones: ['zone-stupefiants'], rafraichir: () => (accesStupefiants() ? Stupefiants.actualiser() : null) }, // aussi dans le menu
    utilisateurs: { zones: ['zone-utilisateurs'], seulementAffiche: true, rafraichir: () => Utilisateurs.actualiser() },
    messages: { zones: [], gereSaisie: true, rafraichir: () => Messages.actualiser() },
    annuaire: { zones: ['zone-annuaire'], seulementAffiche: true, rafraichir: () => Annuaire.actualiser() },
  },
});
