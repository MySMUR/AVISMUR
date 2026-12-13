/**
 * Personnel du jour : bouton dans le bandeau de la page d'accueil, fenêtre listant qui travaille aujourd'hui.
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
        ? `Hors ligne : liste reçue à ${new Date(rep.recuA).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`
        : 'Hors ligne : aucune liste reçue aujourd\'hui sur cet appareil.' }));
    }
    if (rep && !liste.length) {
      corps.append(el('p', { classe: 'consigne', texte: 'Personne n\'est encore inscrit : la fiche régulation du jour n\'a pas été remplie.' }));
    }
    GROUPES.forEach(([cat, titre]) => {
      const membres = liste.filter((p) => p.categorie === cat).sort((a, b) => debut(a.horaires) - debut(b.horaires));
      if (!membres.length) return;
      corps.append(el('section', { classe: 'pers-groupe' },
        el('h3', { texte: `${titre} (${membres.length})` }),
        el('ul', { classe: 'pers-liste' }, ...membres.map((p) => el('li', { classe: estNuit(p) ? 'pers-nuit' : 'pers-jour' },
          el('span', { classe: 'pers-moment', 'aria-hidden': 'true', texte: estNuit(p) ? '🌙' : '☀️' }),
          el('span', { classe: 'pers-nom', texte: p.nom }),
          el('span', { classe: 'pers-detail', texte: [p.horaires, p.affectation.replace(/\s*-?\s*\d{2}([.\s]\d{2}){2,4}\s*-?\s*/g, ' ').trim()].filter(Boolean).join(' · ') }))))));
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
    if (cache) contenu(corps, cache, false);
    else corps.append(el('p', { classe: 'consigne', texte: 'Chargement…' }));
    if (!navigator.onLine) { contenu(corps, cache, true); return; }
    try {
      const rep = await App.appeler('personnelDuJour');
      if (!d.isConnected) return;
      if (rep && rep.ok) { ecrireCache(rep); contenu(corps, { ...rep, recuA: new Date().toISOString() }, false); }
      else if (!cache) corps.replaceChildren(el('p', { classe: 'message erreur', texte: (rep && rep.erreur) || 'Liste indisponible.' }));
    } catch (e) {
      if (d.isConnected) contenu(corps, cache, true);
    }
  }

  function initialiser(app) {
    App = app;
    const b = document.getElementById('bouton-personnel');
    if (b) b.addEventListener('click', ouvrir);
  }
  return { initialiser, ouvrir };
})();
