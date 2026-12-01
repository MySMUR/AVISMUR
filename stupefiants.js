/**
 * Stupéfiants (menu > Inventaires > Stupéfiants ; backend : Stupefiants.gs).
 * Vérification du coffre (fiche papier « Traçabilité des produits stupéfiants ») : pour chaque produit, l'IADE compte
 * les unités pleines du coffre et indique les unités identifiées (consommées, tracées sur papier) ; les manquantes
 * sont calculées (dotation du coffre − pleines − identifiées) et tout écart est signalé. Il répond ensuite aux contrôles
 * (plein fait, stock conforme, relevé nominatif, tampon du service, clé IADE, clé du PSM) puis signe au doigt.
 *
 * Hors ligne : produits et historique gardés sur l'appareil, saisie gardée en brouillon (la signature, non : elle se
 * refait en une seconde et ne doit jamais rester sur un téléphone partagé), enregistrement envoyé par la file d'attente.
 * Réservé aux IADE, médecins, internes, encadrement et administrateurs (contrôlé aussi par le serveur).
 */
const Stupefiants = (() => {
  let zone;
  let App = {};
  let donnees = null; // réponse de lireStupefiants
  let saisie = null; // { jour, agent, comptes: {produit: {pleines, identifiees}}, controles: {id: 'oui'|'non'|'sans-objet'}, commentaire }
  let erreur = '';
  let message = { texte: '', classe: '' };
  let formulaire = null; // éléments du formulaire (mis à jour sur place, sans tout reconstruire)
  let historique = null; // conteneur de l'historique, reconstruit seul à la synchronisation
  let manquants = false; // « Enregistrer » a été touché avec des éléments manquants
  let onglet = 'verif'; // 'verif' : vérification du jour ; 'semaine' : fiche de la semaine (mise en page du papier)
  let jourSemaine = ''; // un jour de la semaine affichée (aaaa-mm-jj)
  let donneesSemaine = null; // réponse de lireStupefiants { semaine }
  let conteneurSemaine = null;
  let erreurSemaine = '';
  const CLE = 'avismur_stup';
  const CLE_BROUILLON = 'avismur_stup_brouillon';
  const CLE_SEMAINE = 'avismur_stup_semaine';
  const LARGEUR_SIGNATURE = 600;
  const HAUTEUR_SIGNATURE = 200;
  const LIMITE_SIGNATURE = 40000; // caractères de l'image ; le serveur en accepte 45 000

  // Signature : une seule toile gardée d'un affichage à l'autre (rien n'est perdu quand l'écran est reconstruit).
  let toile = null;
  let signee = false;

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
  const lire = (cle) => { try { return JSON.parse(localStorage.getItem(cle)); } catch (e) { return null; } };
  const ecrire = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) { /* stockage plein */ } };
  const jourIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }); // aaaa-mm-jj
  const dateFr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  const heureFr = (iso) => { try { return new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
  const dateHeureFr = (iso) => { try { return new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }); } catch (e) { return ''; } };

  /** Entier saisi : vide ou invalide → null (pas encore compté), sinon entre 0 et 9999. */
  function entier(texte) {
    const t = String(texte).trim();
    if (!/^\d{1,4}$/.test(t)) return null;
    return Number(t);
  }

  function nouvelleSaisie() {
    const s = { jour: jourIso(), agent: App.agent(), comptes: {}, controles: {}, commentaire: '' };
    donnees.produits.forEach((p) => { s.comptes[p.id] = { pleines: null, identifiees: null }; });
    return s;
  }
  /** Départ : brouillon du jour du même agent, sinon une saisie vierge (jamais pré-remplie : on compte vraiment). */
  function initialiserSaisie() {
    const b = lire(CLE_BROUILLON);
    saisie = b && b.jour === jourIso() && b.agent === App.agent() ? b : nouvelleSaisie();
    // Produits ajoutés au paramétrage depuis le brouillon.
    donnees.produits.forEach((p) => { if (!saisie.comptes[p.id]) saisie.comptes[p.id] = { pleines: null, identifiees: null }; });
  }
  const garder = () => ecrire(CLE_BROUILLON, saisie);

  // ---------- Calculs ----------
  const compte = (p) => saisie.comptes[p.id];
  const complet = (p) => compte(p).pleines !== null && compte(p).identifiees !== null;
  /** Manquantes : ce qui manque pour retrouver la dotation du coffre (négatif : en trop). */
  const manquantes = (p) => (complet(p) ? p.dotationCoffre - compte(p).pleines - compte(p).identifiees : 0);
  const ecart = manquantes;
  const nbEcarts = () => donnees.produits.filter((p) => complet(p) && ecart(p) !== 0).length;
  const controleSatisfait = (c) => saisie.controles[c.id] === 'oui' || (c.sansObjet && saisie.controles[c.id] === 'sans-objet');
  const nbControlesNon = () => donnees.controles.filter((c) => saisie.controles[c.id] === 'non').length;

  /** Ce qui manque avant d'enregistrer (libellés), dans l'ordre de l'écran. */
  function elementsManquants() {
    const liste = [];
    donnees.produits.forEach((p) => { if (!complet(p)) liste.push(`Comptage : ${p.libelle}`); });
    donnees.controles.forEach((c) => { if (!saisie.controles[c.id]) liste.push(c.libelle); });
    if (!signee) liste.push('Signature');
    return liste;
  }

  // ---------- Chargement ----------
  async function charger() {
    erreur = '';
    try {
      const rep = await App.appeler('lireStupefiants');
      if (!rep.ok) { erreur = rep.erreur || 'Lecture impossible'; rendre(); return; }
      donnees = rep;
      ecrire(CLE, rep);
      if (!saisie) { initialiserSaisie(); rendre(); return; }
      rendreHistorique(); // la saisie en cours n'est jamais touchée par une synchronisation
      return;
    } catch (e) {
      erreur = donnees ? 'Hors ligne : dernières vérifications connues.' : 'Hors ligne et aucune donnée gardée sur cet appareil.';
    }
    rendre();
  }

  // ---------- Signature au doigt ----------
  function preparerToile() {
    if (toile) return toile;
    toile = el('canvas', { classe: 'stup-toile', width: String(LARGEUR_SIGNATURE), height: String(HAUTEUR_SIGNATURE),
      role: 'img', 'aria-label': 'Zone de signature : signez avec le doigt' });
    const ctx = toile.getContext('2d');
    const effacerFond = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, LARGEUR_SIGNATURE, HAUTEUR_SIGNATURE); };
    effacerFond();
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#13294B';
    let trace = false;
    const point = (e) => {
      const r = toile.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * LARGEUR_SIGNATURE, y: ((e.clientY - r.top) / r.height) * HAUTEUR_SIGNATURE };
    };
    toile.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      toile.setPointerCapture(e.pointerId);
      trace = true;
      const p = point(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + 0.01, p.y + 0.01); // un simple appui laisse un point
      ctx.stroke();
      signee = true;
    });
    toile.addEventListener('pointermove', (e) => {
      if (!trace) return;
      e.preventDefault();
      const p = point(e);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    });
    const fin = (e) => {
      if (!trace) return;
      trace = false;
      try { toile.releasePointerCapture(e.pointerId); } catch (err) { /* déjà relâché */ }
      majEtat();
    };
    toile.addEventListener('pointerup', fin);
    toile.addEventListener('pointercancel', fin);
    toile.addEventListener('contextmenu', (e) => e.preventDefault());
    toile.effacer = () => { effacerFond(); signee = false; };
    return toile;
  }

  /** Image PNG de la signature, réduite si elle dépasse la limite du serveur. */
  function imageSignature() {
    let url = toile.toDataURL('image/png');
    if (url.length <= LIMITE_SIGNATURE) return url;
    const petite = document.createElement('canvas');
    petite.width = LARGEUR_SIGNATURE / 2;
    petite.height = HAUTEUR_SIGNATURE / 2;
    petite.getContext('2d').drawImage(toile, 0, 0, petite.width, petite.height);
    url = petite.toDataURL('image/png');
    return url.length <= LIMITE_SIGNATURE ? url : '';
  }

  // ---------- Éléments d'interface ----------
  /** Passe au champ suivant (pleines, identifiées, produit suivant…) et sélectionne son contenu ; après le dernier, au premier contrôle. */
  function champSuivant(champ) {
    if (!formulaire) return;
    const champs = formulaire.produits.flatMap((l) => [l.coffre, l.papier]);
    const suivant = champs[champs.indexOf(champ) + 1];
    if (suivant) { suivant.focus(); suivant.select(); return; }
    const bouton = formulaire.controles[0] && formulaire.controles[0].boutons[0];
    if (bouton) bouton.focus();
  }

  /**
   * On passe tout seul au champ suivant dès que la valeur ne peut plus s'allonger vers un nombre plausible :
   * 0, ou un nombre dont le double chiffre dépasserait la dotation (dotation 2 : « 2 » suffit ; dotation 10 : « 1 » attend, « 2 » suffit).
   * Pour « 1 » avec une dotation de 10, Entrée (ou le bouton Suivant du clavier) passe au champ suivant.
   */
  function champNombre(valeur, libelle, surChange, dotation) {
    return el('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '4', autocomplete: 'off', classe: 'stup-champ',
      enterkeyhint: 'next', valeur: valeur === null ? '' : String(valeur), placeholder: '–', 'aria-label': libelle,
      surfocus: (e) => e.target.select(),
      surkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); champSuivant(e.target); } },
      surinput: (e) => {
        surChange(entier(e.target.value));
        const frappe = String(e.inputType || '').startsWith('insert');
        if (frappe && /^\d+$/.test(e.target.value) && (Number(e.target.value) === 0 || e.target.value.length >= 4 || Number(e.target.value) * 10 > dotation)) champSuivant(e.target);
      } });
  }

  function ligneProduit(p) {
    const statut = el('p', { classe: 'stup-statut', role: 'status' });
    const coffre = champNombre(compte(p).pleines, `${p.libelle}, unités pleines dans le coffre`, (n) => { compte(p).pleines = n; garder(); majEtat(); }, p.dotationCoffre);
    const papier = champNombre(compte(p).identifiees, `${p.libelle}, unités identifiées (tracées sur papier)`, (n) => { compte(p).identifiees = n; garder(); majEtat(); }, p.dotationCoffre);
    const ligne = el('div', { classe: 'stup-produit' },
      el('div', { classe: 'stup-nom' }, el('strong', { texte: p.libelle }), el('small', { texte: `dotation du coffre : ${p.dotationCoffre}` })),
      el('div', { classe: 'stup-comptes' },
        el('label', { classe: 'stup-compte' }, el('span', { texte: 'Pleines' }), coffre),
        el('span', { classe: 'stup-contre', 'aria-hidden': 'true', texte: '+' }),
        el('label', { classe: 'stup-compte' }, el('span', { texte: 'Identifiées' }), papier)),
      statut);
    return { p, ligne, statut, coffre, papier };
  }

  const LIBELLES_REPONSE = { oui: '✓ Oui', non: '✗ Non', 'sans-objet': 'Sans objet' };
  function ligneControle(c) {
    const boutons = ['oui', 'non'].concat(c.sansObjet ? ['sans-objet'] : []).map((v) => el('button', {
      type: 'button', classe: `stup-rep stup-rep-${v}`, 'data-valeur': v, 'aria-pressed': 'false', texte: LIBELLES_REPONSE[v],
      surclick: () => { saisie.controles[c.id] = v; garder(); majEtat(); } }));
    const ligne = el('div', { classe: 'stup-controle' }, el('span', { classe: 'stup-controle-nom', texte: c.libelle }),
      el('div', { classe: 'stup-reponses', role: 'group', 'aria-label': c.libelle }, boutons));
    return { c, ligne, boutons };
  }

  /** Met à jour l'écran sur place : statut de chaque produit, boutons, synthèse, signature, bouton d'enregistrement. */
  function majEtat() {
    if (!formulaire) return;
    formulaire.produits.forEach((l) => {
      const e = ecart(l.p);
      const fait = complet(l.p);
      l.ligne.classList.toggle('stup-ecart', fait && e !== 0);
      l.ligne.classList.toggle('stup-incomplet', manquants && !fait);
      if (!fait) {
        l.statut.textContent = manquants ? '! À compter : renseignez les pleines et les identifiées' : 'À compter';
        l.statut.className = `stup-statut${manquants ? ' manque' : ''}`;
      } else if (e === 0) {
        l.statut.textContent = '✓ Aucune manquante';
        l.statut.className = 'stup-statut ok';
      } else {
        l.statut.textContent = e > 0 ? `⚠ ${e} manquante${e > 1 ? 's' : ''}` : `⚠ ${-e} en trop (dotation ${l.p.dotationCoffre})`;
        l.statut.className = 'stup-statut ecart';
      }
    });
    formulaire.controles.forEach((l) => {
      const v = saisie.controles[l.c.id];
      l.boutons.forEach((b) => b.setAttribute('aria-pressed', b.dataset.valeur === v ? 'true' : 'false'));
      l.ligne.classList.toggle('stup-non', v === 'non');
      l.ligne.classList.toggle('stup-incomplet', manquants && !v);
    });
    const ecarts = nbEcarts();
    const non = nbControlesNon();
    const reste = elementsManquants();
    const termine = reste.length === 0;
    let texte;
    let classe;
    if (!termine) { texte = `Reste à faire : ${reste.length}`; classe = 'attente'; }
    else if (ecarts === 0 && non === 0) { texte = '✓ Coffre conforme'; classe = 'ok'; }
    else {
      const parties = [];
      if (ecarts) parties.push(`${ecarts} produit${ecarts > 1 ? 's' : ''} avec écart`);
      if (non) parties.push(`${non} contrôle${non > 1 ? 's' : ''} non satisfait${non > 1 ? 's' : ''}`);
      texte = `⚠ Non conforme : ${parties.join(' et ')}`;
      classe = 'ecart';
    }
    // Un écart ou un « Non » peut être connu avant la fin : on l'annonce dès qu'il existe.
    if (!termine && (ecarts || non)) { texte += ` · ⚠ ${ecarts + non} point${ecarts + non > 1 ? 's' : ''} à signaler`; classe = 'ecart'; }
    formulaire.synthese.textContent = texte;
    formulaire.synthese.className = `stup-synthese ${classe}`;
    formulaire.blocSignature.classList.toggle('stup-incomplet', manquants && !signee);
    formulaire.effacer.disabled = !signee;
    formulaire.consigneSignature.textContent = signee ? `Signé par ${saisie.agent}` : 'Signez ici avec le doigt';
    formulaire.consigneSignature.classList.toggle('manque', manquants && !signee);
  }

  // ---------- Enregistrement ----------
  function enregistrer() {
    const reste = elementsManquants();
    if (reste.length) {
      manquants = true;
      majEtat();
      message = { texte: `À compléter : ${reste.join(', ')}.`, classe: 'erreur' };
      rendreMessage();
      const premier = zone.querySelector('.stup-incomplet');
      if (premier) premier.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const signature = imageSignature();
    if (!signature) {
      message = { texte: 'La signature est trop chargée : effacez-la et signez plus simplement.', classe: 'erreur' };
      rendreMessage();
      return;
    }
    const comptes = {};
    donnees.produits.forEach((p) => { comptes[p.id] = { pleines: compte(p).pleines, identifiees: compte(p).identifiees }; });
    const ok = App.mettreEnFile({
      action: 'enregistrerStupefiants',
      donnees: { jour: saisie.jour, comptes, controles: saisie.controles, commentaire: saisie.commentaire.trim(), signature, signataire: saisie.agent },
      agent: saisie.agent,
    });
    if (!ok) return;
    const conforme = nbEcarts() === 0 && nbControlesNon() === 0;
    message = {
      texte: conforme ? 'Vérification enregistrée : coffre conforme.' : 'Vérification enregistrée : coffre non conforme, écarts signalés dans l\'historique.',
      classe: conforme ? 'succes' : 'info',
    };
    // Prêt pour la vérification suivante : saisie vierge, signature effacée.
    try { localStorage.removeItem(CLE_BROUILLON); } catch (e) { /* stockage indisponible */ }
    saisie = nouvelleSaisie();
    manquants = false;
    if (toile) toile.effacer();
    rendre();
    window.scrollTo({ top: 0 });
  }

  // ---------- Affichage ----------
  function rendreMessage() {
    const m = zone.querySelector('.stup-message');
    if (!m) return;
    m.textContent = message.texte;
    m.className = `message stup-message ${message.classe}`;
    m.hidden = !message.texte;
  }

  const LIBELLE_REPONSE_COURT = { oui: 'oui', non: 'non', 'sans-objet': 'sans objet' };
  function rendreHistorique() {
    if (!historique || !donnees) return;
    historique.innerHTML = '';
    const liste = donnees.historique || [];
    if (!liste.length) { historique.append(el('p', { classe: 'consigne', texte: 'Aucune vérification enregistrée pour l\'instant.' })); return; }
    liste.forEach((v) => {
      const ecarts = donnees.produits.filter((p) => v.comptes[p.id] && v.comptes[p.id].manquantes !== 0);
      const resume = `${dateFr(v.jour)} ${heureFr(v.le)} · ${v.signataire || v.par} · ${v.conforme ? '✓ conforme' : `⚠ non conforme (${ecarts.length} écart${ecarts.length > 1 ? 's' : ''})`}`;
      historique.append(el('details', { classe: `stup-histo${v.conforme ? '' : ' non-conforme'}` },
        el('summary', { texte: resume }),
        el('table', { classe: 'stup-table' },
          el('thead', {}, el('tr', {}, ['Produit', 'Pleines', 'Identifiées', 'Manquantes'].map((x) => el('th', { texte: x })))),
          el('tbody', {}, donnees.produits.filter((p) => v.comptes[p.id]).map((p) => {
            const c = v.comptes[p.id];
            const e = c.manquantes;
            return el('tr', { classe: e ? 'stup-ecart' : '' }, el('th', { texte: p.libelle }), el('td', { texte: String(c.pleines) }), el('td', { texte: String(c.identifiees) }),
              el('td', { texte: e ? `⚠ ${e}` : '✓ 0' }));
          }))),
        el('ul', { classe: 'stup-histo-controles' }, donnees.controles.filter((c) => v.controles[c.id]).map((c) => el('li', { classe: v.controles[c.id] === 'non' ? 'stup-non' : '',
          texte: `${v.controles[c.id] === 'non' ? '✗' : '✓'} ${c.libelle} : ${LIBELLE_REPONSE_COURT[v.controles[c.id]]}` }))),
        v.commentaire ? el('p', { classe: 'stup-histo-commentaire', texte: `Commentaire : ${v.commentaire}` }) : null,
        v.signature ? el('img', { classe: 'stup-histo-signature', src: v.signature, alt: `Signature de ${v.signataire || v.par}` }) : null));
    });
  }

  // ---------- Fiche de la semaine : mise en page de la fiche papier ----------
  const JOURS = ['LUNDI', 'MARDI', 'MERCREDI', 'JEUDI', 'VENDREDI', 'SAMEDI', 'DIMANCHE'];
  const decaler = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const lundiDe = (iso) => decaler(iso, 1 - (new Date(`${iso}T12:00:00Z`).getUTCDay() || 7));
  const REPONSE_PAPIER = { oui: '✓ OUI', non: '✗ NON', 'sans-objet': 'Sans objet' };

  /** Produits dans l'ordre de la fiche : voie orale, injectable, autres. */
  const ordreProduits = (produits) => ['orale', 'injectable'].flatMap((v) => produits.filter((p) => p.voie === v))
    .concat(produits.filter((p) => p.voie !== 'orale' && p.voie !== 'injectable'));

  function enteteSemaine(produits) {
    const orales = produits.filter((p) => p.voie === 'orale').length;
    const injectables = produits.filter((p) => p.voie === 'injectable').length;
    return el('table', { classe: 'stup-sem-table' },
      el('thead', {},
        el('tr', {}, el('th'), orales ? el('th', { colspan: String(orales), texte: 'ORALE' }) : null, injectables ? el('th', { colspan: String(injectables), texte: 'INJECTABLE' }) : null),
        el('tr', {}, el('th', { texte: 'ADMINISTRATION' }), produits.map((p) => el('th', { scope: 'col', texte: p.libelle })))),
      el('tbody', {},
        el('tr', {}, el('th', { scope: 'row', texte: 'STOCK SERVICE' }), produits.map((p) => el('td', { texte: String(p.dotationService) }))),
        el('tr', {}, el('th', { scope: 'row', texte: 'STOCK COFFRE' }), produits.map((p) => el('td', { texte: String(p.dotationCoffre) })))));
  }

  /** Bloc d'un jour : PLEINES, Nom et IDENTIFIÉES, MANQUANTES, puis relevé, signature, plein, clés et tampon. */
  function blocJour(produits, jour, v, nbCeJour) {
    const valeur = (p, cle) => (v && v.comptes[p.id] ? v.comptes[p.id][cle] : null);
    const cellules = (cle, ecartMarque) => produits.map((p) => {
      const x = valeur(p, cle);
      if (x === null) return el('td');
      return el('td', { classe: ecartMarque && x !== 0 ? 'stup-ecart' : '', texte: ecartMarque && x !== 0 ? `⚠ ${x}` : String(x) });
    });
    const rep = (id) => (v && v.controles[id] ? REPONSE_PAPIER[v.controles[id]] : '');
    const champ = (libelle, valeurTexte, classe) => el('span', { classe: `stup-sem-champ${classe ? ` ${classe}` : ''}` }, el('b', { texte: `${libelle} : ` }), valeurTexte);
    const non = (id) => (v && v.controles[id] === 'non' ? 'stup-ecart' : '');
    const numero = (new Date(`${jour}T12:00:00Z`).getUTCDay() + 6) % 7;
    return el('table', { classe: `stup-sem-table stup-sem-jour${v && !v.conforme ? ' non-conforme' : ''}` },
      el('tbody', {},
        el('tr', {}, el('th', { scope: 'row', texte: `${JOURS[numero]} ${dateFr(jour)}${v && !v.conforme ? ' ⚠' : ''} PLEINES :` }), cellules('pleines', false)),
        el('tr', {}, el('th', { scope: 'row', texte: `Nom : ${v ? (v.signataire || v.par) : ''} IDENTIFIÉES :` }), cellules('identifiees', false)),
        el('tr', {}, el('th', { scope: 'row', texte: 'MANQUANTES :' }), cellules('manquantes', true)),
        el('tr', {}, el('td', { colspan: String(produits.length + 1), classe: 'stup-sem-pied' },
          champ('Relevé nominatifs conformes aux quantités consommées', rep('releve'), non('releve')),
          el('span', { classe: 'stup-sem-champ' }, el('b', { texte: 'Signature : ' }), v && v.signature ? el('img', { src: v.signature, alt: `Signature de ${v.signataire || v.par}`, classe: 'stup-sem-signature' }) : ''),
          champ('Plein fait', rep('plein'), non('plein')),
          champ('Plein stock conforme à la dotation stock du coffre', rep('stock'), non('stock')),
          champ('Clé IADE', rep('cle-iade'), non('cle-iade')),
          champ('Clé PSM', rep('cle-psm'), non('cle-psm')),
          champ('Tampon service', rep('tampon'), non('tampon')),
          nbCeJour > 1 ? el('span', { classe: 'stup-sem-champ stup-sem-note', texte: `${nbCeJour} vérifications ce jour : la dernière est affichée.` }) : null,
          v && v.commentaire ? el('span', { classe: 'stup-sem-champ stup-sem-note', texte: `Commentaire : ${v.commentaire}` }) : null))));
  }

  function remplirSemaine() {
    if (!conteneurSemaine) return;
    conteneurSemaine.innerHTML = '';
    if (erreurSemaine) conteneurSemaine.append(el('p', { classe: 'message info', role: 'status', texte: erreurSemaine }));
    const rep = donneesSemaine;
    if (!rep || !rep.semaine) { if (!erreurSemaine) conteneurSemaine.append(el('p', { classe: 'message', texte: 'Chargement…' })); return; }
    const produits = ordreProduits(rep.produits);
    const feuille = el('div', { classe: 'stup-sem-feuille' }, el('h2', { classe: 'stup-sem-titre', texte: 'TRAÇABILITÉ DES PRODUITS STUPÉFIANTS' }), enteteSemaine(produits));
    for (let i = 0; i < 7; i += 1) {
      const jour = decaler(rep.semaine.lundi, i);
      const duJour = rep.semaine.verifications.filter((x) => x.jour === jour);
      feuille.append(blocJour(produits, jour, duJour[duJour.length - 1] || null, duJour.length));
    }
    conteneurSemaine.append(feuille);
  }

  async function chargerSemaine() {
    erreurSemaine = '';
    try {
      const rep = await App.appeler('lireStupefiants', { semaine: jourSemaine });
      if (!rep.ok) erreurSemaine = rep.erreur || 'Lecture impossible';
      else { donneesSemaine = rep; ecrire(CLE_SEMAINE, rep); }
    } catch (e) {
      const gardee = lire(CLE_SEMAINE);
      if (gardee && gardee.semaine && lundiDe(jourSemaine) === gardee.semaine.lundi) { donneesSemaine = gardee; erreurSemaine = 'Hors ligne : dernière fiche connue de cette semaine.'; }
      else { donneesSemaine = null; erreurSemaine = 'Hors ligne : cette semaine n\'est pas gardée sur l\'appareil.'; }
    }
    remplirSemaine();
  }

  /** Impression de la fiche (PDF possible) : seule la fiche est imprimée, comme le papier. */
  function imprimerSemaine() {
    const feuille = conteneurSemaine && conteneurSemaine.querySelector('.stup-sem-feuille');
    if (!feuille) return;
    const page = el('div', { id: 'stup-impression' }, feuille.cloneNode(true));
    document.body.append(page);
    document.body.classList.add('impression-stup');
    const fin = () => { document.body.classList.remove('impression-stup'); page.remove(); window.removeEventListener('afterprint', fin); };
    window.addEventListener('afterprint', fin);
    window.print();
    setTimeout(() => { if (document.body.contains(page) && !matchMedia('print').matches) fin(); }, 60000);
  }

  function rendreSemaine() {
    if (!jourSemaine) jourSemaine = jourIso();
    const lundi = lundiDe(jourSemaine);
    const aller = (n) => { jourSemaine = decaler(lundi, n); donneesSemaine = null; erreurSemaine = ''; rendre(); };
    zone.append(el('div', { classe: 'stup-sem-nav' },
      el('button', { type: 'button', classe: 'cfg-mini', 'aria-label': 'Semaine précédente', texte: '‹ Précédente', surclick: () => aller(-7) }),
      el('strong', { texte: `Semaine du ${dateFr(lundi)} au ${dateFr(decaler(lundi, 6))}` }),
      el('button', { type: 'button', classe: 'cfg-mini', 'aria-label': 'Semaine suivante', texte: 'Suivante ›', surclick: () => aller(7) })),
      el('div', { classe: 'stup-sem-actions' },
        el('button', { type: 'button', classe: 'cfg-mini', texte: 'Cette semaine', surclick: () => { jourSemaine = jourIso(); donneesSemaine = null; erreurSemaine = ''; rendre(); } }),
        el('button', { type: 'button', classe: 'cfg-mini', texte: 'Imprimer / PDF', surclick: imprimerSemaine })));
    conteneurSemaine = el('div', { classe: 'stup-sem' });
    zone.append(conteneurSemaine);
    const gardee = lire(CLE_SEMAINE);
    if (!donneesSemaine && gardee && gardee.semaine && gardee.semaine.lundi === lundi) donneesSemaine = gardee;
    remplirSemaine();
    chargerSemaine();
  }

  function barreOnglets() {
    const bouton = (id, texte) => el('button', { type: 'button', classe: 'cfg-bouton stup-onglet', 'aria-pressed': String(onglet === id), texte,
      surclick: () => { if (onglet !== id) { onglet = id; rendre(); } } });
    return el('div', { classe: 'stup-onglets', role: 'group', 'aria-label': 'Affichage' }, bouton('verif', 'Vérification'), bouton('semaine', 'Fiche de la semaine'));
  }

  /** Produits regroupés par voie, comme la fiche papier (orale, injectable). */
  function groupes(lignes) {
    const sortie = [];
    [['orale', 'Voie orale'], ['injectable', 'Injectable']].forEach(([voie, titre]) => {
      const dans = lignes.filter((l) => l.p.voie === voie);
      if (dans.length) sortie.push(el('h3', { texte: titre }), dans.map((l) => l.ligne));
    });
    const autres = lignes.filter((l) => l.p.voie !== 'orale' && l.p.voie !== 'injectable');
    return sortie.concat(autres.map((l) => l.ligne)).flat();
  }

  function rendre() {
    if (!zone || zone.hidden) return;
    zone.innerHTML = '';
    formulaire = null;
    historique = null;
    zone.append(el('h1', { texte: 'Stupéfiants' }),
      el('p', { classe: 'consigne', texte: 'Comptez les unités pleines du coffre, indiquez celles identifiées sur papier, répondez aux contrôles puis signez.' }),
      el('p', { classe: `message stup-message ${message.classe}`, role: 'status', hidden: !message.texte, texte: message.texte }));
    zone.append(barreOnglets());
    if (onglet === 'semaine') { rendreSemaine(); return; }
    if (erreur) zone.append(el('p', { classe: `message ${donnees ? 'info' : 'erreur'}`, role: 'status', texte: erreur }));
    if (!donnees) { if (!erreur) zone.append(el('p', { classe: 'message', texte: 'Chargement…' })); return; }
    if (!saisie) initialiserSaisie();

    const derniere = (donnees.historique || [])[0];
    if (derniere) {
      zone.append(el('p', { classe: 'reg-dernier', texte: `Dernière vérification : ${dateFr(derniere.jour)} à ${heureFr(derniere.le)} (${derniere.signataire || derniere.par}), ${derniere.conforme ? '✓ conforme' : '⚠ non conforme'}` }));
    }
    if (App.fileAttente().some((e) => e.action === 'enregistrerStupefiants')) {
      zone.append(el('p', { classe: 'reg-dernier', texte: 'Une vérification attend le réseau pour partir.' }));
    }

    const produits = donnees.produits.map(ligneProduit);
    const controles = donnees.controles.map(ligneControle);

    const bloc = el('section', { classe: 'reg-bloc' }, el('h2', { texte: `Comptage du ${dateFr(saisie.jour)}` }),
      el('p', { classe: 'stup-aide', texte: 'Pleines : unités intactes présentes dans le coffre. Identifiées : unités consommées et tracées sur papier (relevé nominatif). Les manquantes se calculent seules.' }),
      groupes(produits));

    const blocControles = el('section', { classe: 'reg-bloc' }, el('h2', { texte: 'Contrôles' }), controles.map((l) => l.ligne));

    const commentaire = el('textarea', { classe: 'stup-commentaire', rows: '2', maxlength: '500', valeur: saisie.commentaire,
      'aria-label': 'Commentaire', placeholder: 'À renseigner en cas d\'écart ou de non-conformité',
      surinput: (e) => { saisie.commentaire = e.target.value; garder(); } });
    commentaire.value = saisie.commentaire;
    const blocCommentaire = el('section', { classe: 'reg-bloc' }, el('h2', { texte: 'Commentaire' }), commentaire);

    const canvas = preparerToile();
    const effacer = el('button', { type: 'button', classe: 'cfg-mini', texte: 'Effacer', surclick: () => { canvas.effacer(); majEtat(); } });
    const consigneSignature = el('p', { classe: 'stup-aide', role: 'status' });
    const blocSignature = el('section', { classe: 'reg-bloc' }, el('h2', { texte: 'Signature' }), consigneSignature,
      el('div', { classe: 'stup-cadre-signature' }, canvas),
      el('div', { classe: 'stup-signature-actions' }, el('span', { classe: 'stup-signataire', texte: saisie.agent }), effacer));

    const synthese = el('p', { classe: 'stup-synthese attente', role: 'status' });
    const bouton = el('button', { type: 'button', classe: 'cfg-bouton stup-valider', texte: 'Enregistrer la vérification', surclick: enregistrer });
    const barre = el('div', { classe: 'stup-barre' }, synthese, bouton);

    formulaire = { produits, controles, synthese, blocSignature, effacer, consigneSignature };
    zone.append(bloc, blocControles, blocCommentaire, blocSignature, barre);

    zone.append(el('h2', { texte: 'Dernières vérifications' }));
    historique = el('div', { classe: 'stup-historique' });
    zone.append(historique);
    rendreHistorique();
    majEtat();
  }

  return {
    initialiser(fonctions) {
      App = fonctions;
      zone = document.getElementById('zone-stupefiants');
    },
    ouvrir() {
      zone.hidden = false;
      message = { texte: '', classe: '' };
      manquants = false;
      onglet = 'verif';
      jourSemaine = '';
      donneesSemaine = null;
      if (!donnees) donnees = lire(CLE);
      if (saisie && (saisie.jour !== jourIso() || saisie.agent !== App.agent())) { saisie = null; if (toile) toile.effacer(); }
      rendre();
      charger();
    },
    masquer() { if (zone) zone.hidden = true; },
    /** Déconnexion : plus rien de l'agent sur l'appareil (saisie en cours et signature). */
    oublier() {
      saisie = null;
      donneesSemaine = null;
      try { localStorage.removeItem(CLE_SEMAINE); } catch (e) { /* stockage indisponible */ }
      manquants = false;
      if (toile) toile.effacer();
      try { localStorage.removeItem(CLE_BROUILLON); } catch (e) { /* stockage indisponible */ }
    },
    /** Synchronisation entre appareils (synchro.js) : relit l'historique ; la saisie en cours est gardée. */
    actualiser() { return zone && !zone.hidden ? (onglet === 'semaine' ? chargerSemaine() : charger()) : null; },
  };
})();
