/**
 * Personnel du jour : bouton sur la page d'accueil (à côté de « Publier »), fenêtre listant qui travaille aujourd'hui.
 * Source : fiche régulation du matin (backend : personnelDuJour, FicheRegulation.gs).
 * Hors ligne : dernière liste reçue aujourd'hui sur cet appareil (jamais celle d'un jour précédent).
 */
const Personnel = (() => {
  let App = {};
  const CLE = 'avismur_personnel_jour';

  function el(balise, attributs = {}, ...enfants) {
    const n = document.createElement(balise);
    Object.entries(attributs).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'texte') n.textContent = v;
      else if (k === 'classe') n.className = v;
      else if (k.startsWith('sur')) n.addEventListener(k.slice(3), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    n.append(...enfants.flat().filter((e) => e !== null && e !== undefined && e !== false));
    return n;
  }
  const aujourdhui = () => new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const lireCache = () => {
    try { const c = JSON.parse(localStorage.getItem(CLE)); return c && c.date === aujourdhui() ? c : null; } catch (e) { return null; }
  };
  const ecrireCache = (rep) => { try { localStorage.setItem(CLE, JSON.stringify({ ...rep, recuA: new Date().toISOString() })); } catch (e) { /* stockage plein */ } };

  // Métiers, dans l'ordre d'affichage.
  const GROUPES = [
    ['ade', 'Ambulanciers'], ['iade', 'IADE'], ['interne', 'Internes'],
    ['eiade', 'Étudiants IADE'], ['eade', 'Élèves ambulanciers'], ['autre', 'Autres'],
  ];
  /** Heure de début (« 8h-20h », « 20h00 - 8h00 »…) pour ranger le jour avant la nuit. */
  const debut = (h) => { const m = String(h).match(/(\d{1,2})\s*[h:]/i); return m ? Number(m[1]) : 99; };
  // Comme periodeBip_ (PlanningJour.gs) : nuit = prise de poste entre 17 h et 5 h, pour les ambulanciers et IADE seulement.
  const estNuit = (p) => { const d = debut(p.horaires); return /^(ade|iade)$/.test(p.categorie) && d !== 99 && (d >= 17 || d < 5); };

  function contenu(corps, rep, horsLigne) {
    corps.replaceChildren();
    const liste = (rep && rep.personnel) || [];
    if (horsLigne) {
      corps.append(el('p', { classe: 'message', role: 'status', texte: rep
        ? `${navigator.onLine ? 'Le serveur ne répond pas' : 'Hors ligne'} : liste reçue à ${new Date(rep.recuA).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`
        : 'Pas de réponse du serveur : aucune liste reçue aujourd\'hui sur cet appareil.' }));
    }
    if (rep && !liste.length) {
      const envoyee = rep.dernierEnvoi && rep.dernierEnvoi.date === aujourdhui();
      corps.append(el('p', { classe: 'consigne', texte: envoyee
        ? 'La fiche régulation du jour a été envoyée sans aucun nom : l\'équipe est à compléter dans Fiche régulation.'
        : 'Personne n\'est encore inscrit : la fiche régulation du jour n\'a pas été remplie.' }));
    }
    // D'abord jour puis nuit, et dans chaque partie par métier.
    [['jour', '☀️ Jour'], ['nuit', '🌙 Nuit']].forEach(([periode, titrePeriode]) => {
      const dePeriode = liste.filter((p) => (estNuit(p) ? 'nuit' : 'jour') === periode);
      if (!dePeriode.length) return;
      const partie = el('section', { classe: `pers-periode pers-${periode}` }, el('h3', { texte: `${titrePeriode} (${dePeriode.length})` }));
      GROUPES.forEach(([cat, titre]) => {
        const membres = dePeriode.filter((p) => p.categorie === cat).sort((a, b) => debut(a.horaires) - debut(b.horaires));
        if (!membres.length) return;
        partie.append(el('div', { classe: 'pers-groupe' },
          el('h4', { texte: titre }),
          el('ul', { classe: 'pers-liste' }, ...membres.map((p) => el('li', {},
            el('span', { classe: 'pers-nom', texte: p.nom }),
            el('span', { classe: 'pers-detail', texte: [p.horaires, p.affectation.replace(/\s*-?\s*\d{2}([.\s]\d{2}){2,4}\s*-?\s*/g, ' ').trim()].filter(Boolean).join(' · ') }))))));
      });
      corps.append(partie);
    });
    if (rep && rep.dernierEnvoi && rep.dernierEnvoi.date) {
      const e = rep.dernierEnvoi;
      corps.append(el('p', { classe: 'aide-question', texte: `D'après la fiche régulation envoyée le ${e.date}${e.heure ? ` à ${e.heure}` : ''}${e.agent ? ` par ${e.agent}` : ''}.` }));
    }
  }

  async function ouvrir() {
    const d = el('dialog', { classe: 'mat-dialogue pers-dialogue', 'aria-label': 'Personnel du jour' });
    const corps = el('div', { classe: 'mat-dialogue-corps' });
    d.append(el('div', { classe: 'mat-dialogue-entete' }, el('h2', { texte: `Personnel du jour — ${aujourdhui()}` }),
      el('button', { type: 'button', classe: 'tiroir-fermer', 'aria-label': 'Fermer', texte: '✕', surclick: () => d.close() })), corps);
    d.addEventListener('close', () => d.remove());
    d.addEventListener('click', (ev) => { if (ev.target === d) d.close(); }); // toucher hors de la fenêtre : fermer
    document.body.append(d);
    d.showModal();
    const cache = lireCache();
    if (!navigator.onLine) { contenu(corps, cache, true); return; }
    corps.append(el('p', { classe: 'consigne', texte: 'Chargement…' })); // la liste gardée n'est montrée que sans réseau
    try {
      const rep = await App.appeler('personnelDuJour', {}, 20000);
      if (!d.isConnected) return;
      if (rep && rep.ok) { ecrireCache(rep); contenu(corps, { ...rep, recuA: new Date().toISOString() }, false); }
      else if (cache) contenu(corps, cache, true);
      else corps.replaceChildren(el('p', { classe: 'message erreur', texte: (rep && rep.erreur) || 'Liste indisponible.' }));
    } catch (e) {
      if (d.isConnected) contenu(corps, cache, true);
    }
  }

  /** Bouton de la page d'accueil (à droite de « Publier une nouvelle information », infos.js). */
  function bouton() {
    const b = el('button', { type: 'button', classe: 'bouton-personnel', 'aria-haspopup': 'dialog', title: 'Personnel du jour', 'aria-label': 'Personnel du jour', surclick: ouvrir });
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
      + '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 14.2c2.9.2 5 2.3 5 5.3"/></svg>';
    return b;
  }

  function initialiser(app) { App = app; }
  return { initialiser, ouvrir, bouton };
})();
