/**
 * Audience de l'application : collecte des écrans consultés + écran d'administration (menu > Administration > Audience,
 * droit AUDIENCE ; backend : Audience.gs).
 *
 * Collecte : chaque écran ouvert est noté avec le temps passé (arrêt quand l'appli passe en arrière-plan). Les événements
 * sont gardés sur l'appareil (même hors ligne) et envoyés par lots, sans file d'attente visible ni message : l'agent ne le voit pas.
 * Rien n'est compté en mode simulation. Aucun contenu de saisie n'est noté, seulement le nom de l'écran.
 */
const Audience = (() => {
  const CLE = 'avismur_audience_file';
  const MAX_FILE = 500; // au-delà, les plus anciens sont abandonnés
  const LOT = 50;
  const DUREE_MIN_S = 2; // un écran traversé en moins de 2 s n'est pas compté
  const DUREE_MAX_S = 1800; // appli restée ouverte sans rien faire : plafonné à 30 min
  const sid = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random().toString(36).slice(2)}`).replace(/[^0-9a-z-]/gi, '').slice(0, 36);

  let App = {};
  let courante = null; // { vue, debut (ms) } : écran ouvert en ce moment
  let envoiEnCours = false;

  const lire = () => { try { return JSON.parse(localStorage.getItem(CLE)) || []; } catch (e) { return []; } };
  const ecrire = (liste) => { try { localStorage.setItem(CLE, JSON.stringify(liste.slice(-MAX_FILE))); } catch (e) { /* stockage plein : rien */ } };
  const identifiant = () => (App.identifiant ? App.identifiant() : '');
  const connecte = () => document.body.classList.contains('connecte') && Boolean(identifiant());

  function appareil() {
    const l = window.innerWidth;
    return l < 700 ? 'mobile' : (l < 1100 ? 'tablette' : 'bureau');
  }
  const installee = () => Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone);
  function version() {
    const m = String((document.getElementById('version-appli') || {}).textContent || '').match(/\d+/);
    return m ? m[0] : '';
  }

  // ---------- Collecte ----------

  /** Termine l'écran en cours : il part dans la file de l'appareil s'il a été consulté assez longtemps. */
  function cloturer() {
    const c = courante;
    courante = null;
    if (!c || (App.simulation && App.simulation())) return;
    const duree = Math.min(DUREE_MAX_S, Math.round((Date.now() - c.debut) / 1000));
    if (duree < DUREE_MIN_S) return;
    const liste = lire();
    liste.push({
      id: `${sid.slice(0, 12)}${c.debut.toString(36)}`, agent: c.agent, debut: new Date(c.debut).toISOString(), vue: c.vue, duree,
      appareil: c.appareil, installee: c.installee, version: c.version, sid,
    });
    ecrire(liste);
  }

  /** Appelé à chaque changement d'écran (ouvrirVue). */
  function vue(nom) {
    cloturer();
    if (!nom || !connecte() || (App.simulation && App.simulation())) return;
    courante = { vue: String(nom), debut: Date.now(), agent: identifiant(), appareil: appareil(), installee: installee(), version: version() };
    if (lire().length >= 10) envoyer();
  }

  /** Envoie les événements de l'agent connecté, par lots ; ceux d'un autre agent de cet appareil restent en attente. */
  async function envoyer() {
    if (envoiEnCours || !connecte() || !navigator.onLine || (App.simulation && App.simulation())) return;
    envoiEnCours = true;
    try {
      for (let tour = 0; tour < 10; tour += 1) {
        const miens = lire().filter((e) => e.agent === identifiant()).slice(0, LOT);
        if (!miens.length) break;
        const evenements = miens.map(({ agent, ...reste }) => reste);
        const rep = await App.appeler('noterAudience', { evenements });
        if (!rep || !rep.ok) break; // session expirée, serveur occupé : on réessaiera plus tard
        const envoyes = new Set(miens.map((e) => e.id));
        ecrire(lire().filter((e) => !envoyes.has(e.id)));
      }
    } catch (err) { /* hors ligne : on réessaiera */ } finally { envoiEnCours = false; }
  }

  /** Avant la déconnexion : l'écran ouvert est terminé et ce qui reste part tant que la session existe. */
  async function surDeconnexion() {
    cloturer();
    await envoyer();
  }

  function demarrer(options) {
    App = options;
    zone = document.getElementById('zone-audience');
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { // appli en arrière-plan : le temps ne compte plus
        const nom = courante && courante.vue;
        cloturer();
        courante = null;
        envoyer();
        App.reprise = nom;
      } else if (App.reprise && connecte()) {
        vue(App.reprise);
        App.reprise = null;
      }
    });
    window.addEventListener('pagehide', cloturer);
    window.addEventListener('online', envoyer);
    setInterval(envoyer, 5 * 60 * 1000);
  }

  // ---------- Écran d'administration ----------

  let zone;
  let donnees = null;
  let periode = 30;
  let sansAdmins = false;
  let recherche = '';
  let erreur = '';
  let enChargement = false;

  const NS = 'http://www.w3.org/2000/svg';
  function el(balise, attributs = {}, ...enfants) {
    const n = document.createElement(balise);
    Object.entries(attributs).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'texte') n.textContent = v;
      else if (k === 'classe') n.className = v;
      else if (k === 'valeur') n.value = v;
      else if (k.startsWith('sur')) n.addEventListener(k.slice(3), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    n.append(...enfants.flat().filter((e) => e !== null && e !== undefined && e !== false));
    return n;
  }
  function svg(balise, attributs = {}, ...enfants) {
    const n = document.createElementNS(NS, balise);
    Object.entries(attributs).forEach(([k, v]) => n.setAttribute(k, v));
    n.append(...enfants);
    return n;
  }

  const LIBELLES = {
    accueil: 'Accueil (mur d\'informations)', aujourdhui: 'Check-list du jour', 'checklist-ambulancier': 'Check-list ambulancier',
    carburant: 'Carburant', carrosserie: 'Carrosserie', mecanique: 'Suivi mécanique', inventaires: 'Inventaires',
    'tableau-inventaires': 'Tableau de bord des contenants', 'suivi-materiel': 'Suivi du matériel', 'materiel-prets': 'Matériel de prêt',
    'materiel-monnal': 'Maintenance Monnal', 'materiel-glycemie': 'Contrôle glycémie', fluides: 'Fluides médicaux', stupefiants: 'Stupéfiants',
    'fiche-regulation': 'Fiche régulation', profil: 'Mon profil', annuaire: 'Annuaire', utilisateurs: 'Gestion des utilisateurs',
    configuration: 'Gestion des véhicules', 'gestion-inventaires': 'Gestion des inventaires', 'base-articles': 'Base des articles',
    'types-infos': 'Types d\'informations', audience: 'Audience',
  };
  const libelleVue = (v) => LIBELLES[v] || v;
  const ROLES = {
    admin: 'Administrateur', ambulancier: 'Ambulancier', iade: 'IADE', 'etudiant-iade': 'Étudiant IADE', medecin: 'Médecin',
    interne: 'Interne', cadre: 'Cadre', chef: 'Chef d\'unité', encadrement: 'Encadrement',
  };
  const TYPES = { connexion: 'Connexion', reprise: 'Réouverture', vue: 'Écran' };
  const APPAREILS = { mobile: 'Téléphone', tablette: 'Tablette', bureau: 'Ordinateur' };

  const n2 = (n) => String(n).padStart(2, '0');
  const jourCourt = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  function duree(s) {
    s = Math.round(s || 0);
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.round(s / 60)} min`;
    return `${Math.floor(s / 3600)} h ${n2(Math.round((s % 3600) / 60))}`;
  }
  const heureFr = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  const dateFr = (t) => new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Paris' });
  const jourIso = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  function derniere(t) {
    const ecart = Math.round((Date.parse(jourIso(Date.now())) - Date.parse(jourIso(t))) / 86400000);
    if (ecart <= 0) return `aujourd'hui ${heureFr(t)}`;
    if (ecart === 1) return `hier ${heureFr(t)}`;
    return `il y a ${ecart} j (${dateFr(t)})`;
  }
  const sansAccent = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  /**
   * Histogramme à barres fines (une seule série, une seule teinte). La valeur maximale est écrite au-dessus de sa barre ;
   * chaque barre a une infobulle (survol ou appui), et le détail complet existe en tableau juste dessous.
   */
  function histogramme(valeurs, etiquettes, texteBarre, resume) {
    const L = 640;
    const H = 150;
    const bas = 24;
    const haut = 20;
    const max = Math.max(1, ...valeurs);
    const pas = L / valeurs.length;
    const large = Math.max(2, Math.min(18, pas - 3));
    const racine = svg('svg', { viewBox: `0 0 ${L} ${H}`, class: 'aud-graphe', role: 'img', 'aria-label': resume });
    racine.append(svg('line', { x1: 0, x2: L, y1: H - bas, y2: H - bas, class: 'aud-axe' }));
    valeurs.forEach((v, i) => {
      const h = Math.round((v / max) * (H - bas - haut));
      const x = i * pas + (pas - large) / 2;
      const infobulle = svg('title');
      infobulle.textContent = texteBarre(i, v);
      const groupe = svg('g');
      groupe.append(svg('rect', { x: i * pas, y: 0, width: pas, height: H - bas, fill: 'transparent' }), infobulle);
      if (v > 0) groupe.append(svg('rect', { x, y: H - bas - h, width: large, height: h, rx: 2, class: 'aud-barre' }));
      racine.append(groupe);
      if (v === max && v > 0) {
        const t = svg('text', { x: x + large / 2, y: H - bas - h - 4, 'text-anchor': 'middle', class: 'aud-valeur' });
        t.textContent = String(v);
        racine.append(t);
      }
    });
    const rythme = Math.ceil(valeurs.length / 8);
    etiquettes.forEach((e, i) => {
      if (i % rythme !== 0 && i !== etiquettes.length - 1) return;
      const t = svg('text', { x: i * pas + pas / 2, y: H - 6, 'text-anchor': i === etiquettes.length - 1 ? 'end' : 'middle', class: 'aud-etiquette' });
      t.textContent = e;
      racine.append(t);
    });
    return racine;
  }

  function tableau(entetes, lignes) {
    return el('div', { classe: 'aud-tableau' }, el('table', {},
      el('thead', {}, el('tr', {}, entetes.map((e) => el('th', { texte: e, scope: 'col' })))),
      el('tbody', {}, lignes.map((l) => el('tr', {}, l.map((c) => el('td', { texte: String(c) })))))));
  }

  function tuile(titre, valeur, detail) {
    return el('div', { classe: 'aud-tuile' }, el('span', { classe: 'aud-tuile-titre', texte: titre }), el('strong', { classe: 'aud-tuile-valeur', texte: String(valeur) }),
      detail ? el('span', { classe: 'aud-tuile-detail', texte: detail }) : null);
  }

  function rendre() {
    zone.replaceChildren();
    zone.append(el('div', { classe: 'adm-entete' }, el('h1', { texte: 'Audience' }),
      el('button', { type: 'button', classe: 'secondaire', texte: enChargement ? 'Chargement…' : 'Actualiser', disabled: enChargement || null, onclick: () => charger() })));

    const periodes = el('select', { 'aria-label': 'Période', onchange: (e) => { periode = Number(e.target.value); charger(); } },
      [[7, '7 derniers jours'], [30, '30 derniers jours'], [90, '90 derniers jours']].map(([v, t]) => el('option', { valeur: v, texte: t, selected: v === periode || null })));
    const admins = el('label', { classe: 'aud-case' }, el('input', { type: 'checkbox', checked: sansAdmins || null, onchange: (e) => { sansAdmins = e.target.checked; charger(); } }), ' Sans les comptes administrateurs');
    zone.append(el('div', { classe: 'aud-filtres' }, periodes, admins));

    if (erreur) zone.append(el('p', { classe: 'message erreur', texte: erreur, role: 'alert' }));
    if (!donnees) {
      if (!erreur) zone.append(el('p', { classe: 'message', texte: 'Chargement…' }));
      return;
    }
    const d = donnees;
    const k = d.kpi;
    const effectif = d.effectif ? `sur ${d.effectif} comptes actifs` : '';
    zone.append(el('div', { classe: 'aud-tuiles' },
      tuile('Agents actifs', k.agentsActifs, effectif),
      tuile('Aujourd\'hui', k.actifsAujourdhui, 'agents actifs'),
      tuile('Connexions', k.connexions, 'par mot de passe ou SMS'),
      tuile('Écrans consultés', k.vues, `${k.sessions} ouvertures de l'appli`),
      tuile('Temps passé', duree(k.dureeTotale), k.agentsActifs ? `${duree(k.dureeTotale / k.agentsActifs)} par agent` : '')));

    // Activité par jour
    zone.append(el('section', { classe: 'cfg-section' }, el('h2', { texte: 'Agents actifs par jour' }),
      histogramme(d.parJour.map((j) => j.actifs), d.parJour.map((j) => jourCourt(j.jour)),
        (i, v) => `${jourCourt(d.parJour[i].jour)} : ${v} agent${v > 1 ? 's' : ''}, ${d.parJour[i].vues} écrans, ${d.parJour[i].connexions} connexion${d.parJour[i].connexions > 1 ? 's' : ''}`,
        `Agents actifs par jour sur ${d.jours} jours`),
      el('details', { classe: 'aud-detail' }, el('summary', { texte: 'Voir en tableau' }),
        tableau(['Jour', 'Agents actifs', 'Connexions', 'Écrans'], d.parJour.slice().reverse().map((j) => [jourCourt(j.jour), j.actifs, j.connexions, j.vues])))));

    // Heures
    zone.append(el('section', { classe: 'cfg-section' }, el('h2', { texte: 'À quelle heure' }),
      el('p', { classe: 'aud-note', texte: 'Activité (connexions et écrans) selon l\'heure de la journée, sur toute la période.' }),
      histogramme(d.parHeure, d.parHeure.map((_, h) => `${h} h`), (i, v) => `${i} h : ${v} événement${v > 1 ? 's' : ''}`, 'Activité par heure de la journée')));

    // Écrans
    const maxVues = Math.max(1, ...d.vues.map((v) => v.vues));
    zone.append(el('section', { classe: 'cfg-section' }, el('h2', { texte: 'Ce qui est consulté' }),
      d.vues.length ? el('ul', { classe: 'aud-liste' }, d.vues.map((v) => el('li', {},
        el('span', { classe: 'aud-nom', texte: libelleVue(v.vue) }),
        el('span', { classe: 'aud-rail', 'aria-hidden': 'true' }, el('span', { classe: 'aud-rempli', style: `width:${Math.max(2, Math.round((v.vues / maxVues) * 100))}%` })),
        el('span', { classe: 'aud-chiffres', texte: `${v.vues} vue${v.vues > 1 ? 's' : ''} · ${v.agents} agent${v.agents > 1 ? 's' : ''} · ${duree(v.duree)}` }))))
        : el('p', { classe: 'aud-note', texte: 'Aucun écran consulté sur la période.' })));

    // Agents
    const f = sansAccent(recherche);
    const agents = d.agents.filter((a) => !f || sansAccent(a.agent).includes(f));
    zone.append(el('section', { classe: 'cfg-section' }, el('h2', { texte: `Qui se connecte (${d.agents.length})` }),
      el('div', { classe: 'adm-recherche' }, el('input', {
        type: 'search', placeholder: 'Rechercher un agent', valeur: recherche, 'aria-label': 'Rechercher un agent',
        oninput: (e) => { recherche = e.target.value; rendre(); const c = zone.querySelector('.adm-recherche input'); if (c) { c.focus(); c.setSelectionRange(recherche.length, recherche.length); } },
      })),
      agents.length ? tableau(['Agent', 'Fonction', 'Dernière activité', 'Jours actifs', 'Écrans', 'Temps'],
        agents.map((a) => [a.agent, ROLES[a.role] || a.role, derniere(a.derniere), a.jours, a.vues, duree(a.duree)]))
        : el('p', { classe: 'aud-note', texte: 'Aucun agent.' }),
      d.inactifs && d.inactifs.length ? el('details', { classe: 'aud-detail' },
        el('summary', { texte: `Sans activité sur la période (${d.inactifs.length})` }),
        el('p', { classe: 'aud-note', texte: d.inactifs.map((a) => a.agent).join(' · ') })) : null));

    // Appareils
    const ap = d.appareils;
    zone.append(el('section', { classe: 'cfg-section' }, el('h2', { texte: 'Appareils' }),
      el('p', { classe: 'aud-note', texte: `Ouvertures de l'appli : ${Object.keys(APPAREILS).map((c) => `${APPAREILS[c]} ${ap[c]}`).join(' · ')}. Installée sur l'écran d'accueil : ${ap.installee} · dans le navigateur : ${ap.navigateur}.` })));

    // Journal
    zone.append(el('section', { classe: 'cfg-section' }, el('h2', { texte: 'Journal récent' }),
      el('details', { classe: 'aud-detail' }, el('summary', { texte: `Les ${d.journal.length} derniers événements` }),
        tableau(['Quand', 'Agent', 'Événement', 'Durée', 'Appareil'],
          d.journal.map((e) => [`${dateFr(e.t)} ${heureFr(e.t)}`, e.agent, e.type === 'vue' ? libelleVue(e.vue) : TYPES[e.type] || e.type, e.type === 'vue' ? duree(e.duree) : '', APPAREILS[e.appareil] || '']))),
      el('p', { classe: 'aud-note aud-rgpd', texte: `Données de fonctionnement de l'application : nom de l'agent, écran consulté, heure et durée, jamais le contenu des saisies. Visibles des seuls détenteurs du droit « Audience », conservées ${Math.round(d.retentionJours / 30)} mois puis supprimées. Pensez à en informer les agents (note d'information RGPD). Le mode simulation n'est pas compté.` })));
  }

  async function charger() {
    enChargement = true;
    erreur = '';
    if (zone && !zone.hidden) rendre();
    try {
      const rep = await App.appeler('lireAudience', { jours: periode, sansAdmins });
      if (rep && rep.ok) donnees = rep;
      else erreur = (rep && rep.erreur) || 'Impossible de lire l\'audience.';
    } catch (err) {
      erreur = 'Pas de réseau : l\'audience se consulte en ligne.';
    }
    enChargement = false;
    if (zone && !zone.hidden) rendre();
  }

  function ouvrir() {
    zone.hidden = false;
    rendre();
    charger();
  }
  function masquer() { if (zone) zone.hidden = true; }

  return { demarrer, vue, ouvrir, masquer, surDeconnexion };
})();
