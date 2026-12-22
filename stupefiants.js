/**
 * Stupéfiants (menu > Inventaires > Stupéfiants ; backend : Stupefiants.gs).
 * Vérification du coffre (fiche papier « Traçabilité des produits stupéfiants ») : pour chaque produit, l'IADE compte
 * les unités pleines du coffre et indique les unités identifiées (consommées, tracées sur papier) ; les manquantes
 * sont calculées (dotation du coffre − pleines − identifiées) et tout écart est signalé. Il répond ensuite aux contrôles
 * (plein fait, stock conforme, relevé nominatif, tampon du service, clé IADE, clé du PSM) puis signe au doigt.
 * Le plein est une simple information : « non » ne rend pas le coffre non conforme.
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
  let derniere = null; // ligne « Dernière vérification », en haut de l'écran
  let lecture = null; // lecture du serveur en cours
  let relue = false; // dernière lecture de l'historique réussie (la fiche de la semaine, lue à part, ne compte pas)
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
  /** Contrôle informatif (le plein) : « non » est une réponse normale, jamais une non-conformité. */
  const informatif = (id) => id === 'plein';
  const enDefaut = (controles, id) => controles[id] === 'non' && !informatif(id);
  const nbControlesNon = () => donnees.controles.filter((c) => enDefaut(saisie.controles, c.id)).length;
  /** Conformité d'une vérification enregistrée, recalculée (les anciennes lignes comptaient le plein non fait comme un défaut). */
  const estConforme = (v) => Object.values(v.comptes || {}).every((c) => !Number(c.manquantes))
    && !Object.keys(v.controles || {}).some((id) => enDefaut(v.controles, id));

  /** Ce qui manque avant d'enregistrer (libellés), dans l'ordre de l'écran. */
  function elementsManquants() {
    const liste = [];
    donnees.produits.forEach((p) => { if (!complet(p)) liste.push(`Comptage : ${p.libelle}`); });
    donnees.controles.forEach((c) => { if (!saisie.controles[c.id]) liste.push(c.libelle); });
    if (!signee) liste.push('Signature');
    return liste;
  }

  // ---------- Contrôle du jour ----------
  /** Vérifications enregistrées, la dernière faite d'abord (une saisie hors ligne peut arriver après une plus récente). */
  const verifications = () => ((donnees && donnees.historique) || []).slice().sort((a, b) => (a.le < b.le ? 1 : a.le > b.le ? -1 : 0));

  /** Vérification du jour encore sur cet appareil : la conformité est calculée comme sur le serveur. */
  function enAttenteDuJour() {
    const e = App.fileAttente().filter((x) => x.action === 'enregistrerStupefiants' && x.donnees && x.donnees.jour === jourIso()).pop();
    if (!e) return null;
    const comptes = {};
    ((donnees && donnees.produits) || []).forEach((p) => {
      const c = e.donnees.comptes[p.id];
      if (c) comptes[p.id] = { ...c, manquantes: p.dotationCoffre - c.pleines - c.identifiees };
    });
    return { conforme: estConforme({ comptes, controles: e.donnees.controles }) };
  }

  /**
   * État du contrôle du jour, pour le menu : { etat, texte }.
   * 'conforme' et 'non-conforme' : seulement pour une vérification reçue par le serveur ; 'attente' : pas encore partie
   * de cet appareil ; 'a-faire' : aucune vérification du jour, d'après des données à jour ; '' : on ne sait pas.
   */
  function etatDuJour(aJour) {
    if (!donnees) donnees = lire(CLE);
    const attente = enAttenteDuJour();
    if (attente) return { etat: 'attente', texte: `Contrôle du jour ${attente.conforme ? 'conforme' : 'non conforme'}, en attente d'envoi` };
    const v = verifications().find((x) => x.jour === jourIso());
    if (v) {
      const conforme = estConforme(v);
      return { etat: conforme ? 'conforme' : 'non-conforme', texte: `${conforme ? 'Conforme' : 'Non conforme'}, contrôlé à ${heureFr(v.le)} (${v.signataire || v.par})` };
    }
    return aJour && relue ? { etat: 'a-faire', texte: 'Pas encore contrôlés aujourd\'hui' } : { etat: '', texte: '' };
  }
  const prevenir = () => document.dispatchEvent(new CustomEvent('stupefiants-maj'));

  // ---------- Chargement ----------
  /** Écran fermé : seules les données sont relues, pour l'état affiché dans le menu. Une seule lecture à la fois. */
  function relireDonnees() {
    if (!lecture) {
      lecture = App.appeler('lireStupefiants').then((rep) => {
        relue = Boolean(rep.ok);
        if (rep.ok) { donnees = rep; ecrire(CLE, rep); }
      }).catch(() => { relue = false; /* hors ligne : dernière copie gardée */ }).finally(() => { lecture = null; prevenir(); });
    }
    return lecture;
  }

  async function charger() {
    erreur = '';
    try {
      const rep = await App.appeler('lireStupefiants');
      relue = Boolean(rep.ok);
      if (!rep.ok) { erreur = rep.erreur || 'Lecture impossible'; rendre(); return; }
      donnees = rep;
      ecrire(CLE, rep);
      prevenir();
      if (!saisie) { initialiserSaisie(); rendre(); return; }
      rendreDerniere();
      rendreHistorique(); // la saisie en cours n'est jamais touchée par une synchronisation
      return;
    } catch (e) {
      relue = false;
      erreur = donnees ? '' : 'Hors ligne et aucune donnée gardée sur cet appareil.';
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
      type: 'button', classe: `stup-rep stup-rep-${v === 'non' && informatif(c.id) ? 'neutre' : v}`, 'data-valeur': v, 'aria-pressed': 'false', texte: v === 'non' && informatif(c.id) ? 'Non' : LIBELLES_REPONSE[v],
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
      l.ligne.classList.toggle('stup-non', enDefaut(saisie.controles, l.c.id));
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

  /** Dernière vérification et envoi en attente : mis à jour sur place, comme l'historique. */
  function rendreDerniere() {
    if (!derniere || !donnees) return;
    derniere.replaceChildren();
    const v = verifications()[0];
    if (v) {
      derniere.append(el('p', { classe: 'reg-dernier', texte: `Dernière vérification : ${dateFr(v.jour)} à ${heureFr(v.le)} (${v.signataire || v.par}), ${estConforme(v) ? '✓ conforme' : '⚠ non conforme'}` }));
    }
    if (App.fileAttente().some((e) => e.action === 'enregistrerStupefiants')) {
      derniere.append(el('p', { classe: 'reg-dernier', texte: 'Une vérification attend le réseau pour partir.' }));
    }
  }

  const LIBELLE_REPONSE_COURT = { oui: 'oui', non: 'non', 'sans-objet': 'sans objet' };
  function rendreHistorique() {
    if (!historique || !donnees) return;
    historique.innerHTML = '';
    const liste = verifications();
    if (!liste.length) { historique.append(el('p', { classe: 'consigne', texte: 'Aucune vérification enregistrée pour l\'instant.' })); return; }
    liste.forEach((v) => {
      const ecarts = donnees.produits.filter((p) => v.comptes[p.id] && v.comptes[p.id].manquantes !== 0);
      const conforme = estConforme(v);
      const resume = `${dateFr(v.jour)} ${heureFr(v.le)} · ${v.signataire || v.par} · ${conforme ? '✓ conforme' : `⚠ non conforme (${ecarts.length} écart${ecarts.length > 1 ? 's' : ''})`}`;
      historique.append(el('details', { classe: `stup-histo${conforme ? '' : ' non-conforme'}` },
        el('summary', { texte: resume }),
        el('table', { classe: 'stup-table' },
          el('thead', {}, el('tr', {}, ['Produit', 'Pleines', 'Identifiées', 'Manquantes'].map((x) => el('th', { texte: x })))),
          el('tbody', {}, donnees.produits.filter((p) => v.comptes[p.id]).map((p) => {
            const c = v.comptes[p.id];
            const e = c.manquantes;
            return el('tr', { classe: e ? 'stup-ecart' : '' }, el('th', { texte: p.libelle }), el('td', { texte: String(c.pleines) }), el('td', { texte: String(c.identifiees) }),
              el('td', { texte: e ? `⚠ ${e}` : '✓ 0' }));
          }))),
        el('ul', { classe: 'stup-histo-controles' }, donnees.controles.filter((c) => v.controles[c.id]).map((c) => el('li', { classe: enDefaut(v.controles, c.id) ? 'stup-non' : '',
          texte: `${v.controles[c.id] !== 'non' ? '✓' : enDefaut(v.controles, c.id) ? '✗' : '–'} ${c.libelle} : ${LIBELLE_REPONSE_COURT[v.controles[c.id]]}` }))),
        v.commentaire ? el('p', { classe: 'stup-histo-commentaire', texte: `Commentaire : ${v.commentaire}` }) : null,
        v.signature ? el('img', { classe: 'stup-histo-signature', src: v.signature, alt: `Signature de ${v.signataire || v.par}` }) : null));
    });
  }

  // ---------- Fiche de la semaine : mise en page de la fiche papier ----------
  const JOURS = ['LUNDI', 'MARDI', 'MERCREDI', 'JEUDI', 'VENDREDI', 'SAMEDI', 'DIMANCHE'];
  const decaler = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const lundiDe = (iso) => decaler(iso, 1 - (new Date(`${iso}T12:00:00Z`).getUTCDay() || 7));
  /** Produits dans l'ordre de la fiche : voie orale, injectable, autres. */
  const ordreProduits = (produits) => ['orale', 'injectable'].flatMap((v) => produits.filter((p) => p.voie === v))
    .concat(produits.filter((p) => p.voie !== 'orale' && p.voie !== 'injectable'));

  /**
   * Fiche de la semaine en un seul dessin SVG au format A4 (595 × 842 points) : même rendu à l'écran, à l'impression et
   * en PDF, toujours sur une page, quels que soient le navigateur et la taille de l'écran.
   */
  const FICHE = { l: 595, h: 842, x0: 28, x1: 567, bloc: 88.5, ecart: 4, rang: 12.2 };
  const COULEUR = { bleu: '#1c4587', fond: '#c9daf8', vert: '#38761d', rouge: '#cc0000', gris: '#767676', noir: '#000' };
  const LOGOS = ['img/logo-cha-complet.png', 'img/logo-smur.png'];

  function svg(balise, attributs = {}, ...enfants) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', balise);
    Object.entries(attributs).forEach(([k, v]) => n.setAttribute(k, v));
    n.append(...enfants.flat().filter((e) => e !== null && e !== undefined));
    return n;
  }
  /** « Méthadone 20 mg » → « MÉTHADONE 20mg », comme sur le papier (les unités gardent leur casse). */
  const libellePapier = (t) => String(t).replace(/(\d) (?=\p{L})/gu, '$1').replace(/^\p{L}+/u, (m) => m.toUpperCase());
  /** Texte découpé en lignes d'au plus `max` caractères. */
  function enLignes(texteLong, max) {
    const lignes = [''];
    String(texteLong).split(/\s+/).flatMap((m) => m.match(new RegExp(`.{1,${max}}`, 'gu')) || []).forEach((mot) => {
      const l = lignes[lignes.length - 1];
      if (l && l.length + 1 + mot.length > max) lignes.push(mot);
      else lignes[lignes.length - 1] = l ? `${l} ${mot}` : mot;
    });
    return lignes;
  }

  function dessinerFiche(produits, lundi, verifications) {
    const { x0, x1, bloc, ecart, rang } = FICHE;
    const racine = svg('svg', { viewBox: `0 0 ${FICHE.l} ${FICHE.h}`, class: 'stup-fiche', role: 'group', 'font-family': 'Arial, Helvetica, Roboto, sans-serif',
      'aria-label': `Fiche hebdomadaire de contrôle des stupéfiants, semaine du ${dateFr(lundi)} au ${dateFr(decaler(lundi, 6))}` });
    const nb = Math.max(produits.length, 1);
    const largeur = Math.min(21.5, 260 / nb);
    const xp = x1 - nb * largeur; // début des colonnes de produits
    const xl = xp - 72; // début des libellés PLEINES, IDENTIFIÉES…
    const centre = (i) => xp + (i + 0.5) * largeur;
    const ajouter = (...n) => racine.append(...n);
    const t = (x, y, contenu, o = {}) => ajouter(svg('text', { x, y, 'font-size': o.taille || 8, fill: o.couleur || COULEUR.noir, 'text-anchor': o.ancre || 'start',
      ...(o.gras ? { 'font-weight': 700 } : {}), ...(o.italique ? { 'font-style': 'italic' } : {}), ...(o.tourne ? { transform: `rotate(-90 ${x} ${y})` } : {}) }, contenu));
    const trait = (xa, ya, xb, yb, e = 0.6) => ajouter(svg('line', { x1: xa, y1: ya, x2: xb, y2: yb, stroke: '#000', 'stroke-width': e }));
    const cadre = (x, y, l, h, o = {}) => ajouter(svg('rect', { x, y, width: l, height: h, fill: 'none', stroke: '#000', 'stroke-width': 0.6, ...o }));
    const image = (href, x, y, l, h, alt) => ajouter(svg('image', { href, x, y, width: l, height: h, preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': alt }));
    const nbOrales = produits.filter((p) => p.voie === 'orale').length;
    const nbInjectables = produits.filter((p) => p.voie === 'injectable').length;
    // Colonnes bleues en alternance ; double trait entre voie orale et voie injectable.
    const colonnes = (y, h) => {
      produits.forEach((p, i) => { if (i % 2 === 0) cadre(xp + i * largeur, y, largeur, h, { fill: COULEUR.fond, stroke: 'none' }); });
      for (let i = 0; i <= nb; i += 1) trait(xp + i * largeur, y, xp + i * largeur, y + h, 0.4);
      if (nbOrales && nbOrales < nb) {
        const x = xp + nbOrales * largeur;
        cadre(x - 1.1, y, 2.2, h, { fill: '#fff', stroke: 'none' });
        trait(x - 1.1, y, x - 1.1, y + h); trait(x + 1.1, y, x + 1.1, y + h);
      }
    };
    const caseACocher = (x, y, rep) => {
      if (rep === 'oui') {
        cadre(x, y, 8, 8, { rx: 1.2, fill: COULEUR.vert, stroke: COULEUR.vert });
        ajouter(svg('path', { d: `M${x + 1.8} ${y + 4}l1.7 1.7l3 -3.6`, fill: 'none', stroke: '#fff', 'stroke-width': 1.3 }));
      } else {
        cadre(x, y, 8, 8, { rx: 1.2, stroke: rep === 'non' ? COULEUR.rouge : '#777', 'stroke-width': 1 });
        if (rep === 'non') ajouter(svg('path', { d: `M${x + 2} ${y + 2}l4 4m0 -4l-4 4`, stroke: COULEUR.rouge, 'stroke-width': 1.2 }));
      }
    };

    // ----- En-tête -----
    image(LOGOS[0], x0 + 2, 24, 132, 46, 'Centre hospitalier d\'Avignon');
    image(LOGOS[1], x0 + 33, 74, 72, 72, 'SAMU 84, SMUR Avignon');
    const xt = x0 + 142;
    const lt = xp - 12 - xt;
    cadre(xt, 26, lt, 94, { rx: 10, stroke: COULEUR.bleu, 'stroke-width': 1.8 });
    [[['FICHE HEBDOMADAIRE', 1]], [['DE CONTRÔLE QUOTIDIEN', 1], [' de', 0]], [['la DOTATION en PRODUITS', 0]], [['STUPÉFIANTS', 1], [', DÉRIVÉS et', 0]], [['PRODUITS INJECTABLES', 0]], [['CLASSÉS COMME TELS.', 0]]]
      .forEach((ligne, i) => ajouter(svg('text', { x: xt + lt / 2, y: 43 + i * 13.6, 'font-size': i ? 10 : 11.5, fill: COULEUR.bleu, 'text-anchor': 'middle', 'xml:space': 'preserve' },
        ligne.map(([m, gras]) => svg('tspan', { 'font-weight': gras ? 700 : 400 }, m)))));
    t((xt + xl) / 2, 138, 'Semaine du', { couleur: COULEUR.bleu, ancre: 'middle' });
    t((xt + xl) / 2, 149, `${dateFr(lundi).slice(0, 5)} au ${dateFr(decaler(lundi, 6))}`, { couleur: COULEUR.bleu, ancre: 'middle', gras: true, taille: 8.5 });
    const bas = 153;
    colonnes(39, bas - 39);
    cadre(xp, 27, x1 - xp, 12);
    t((xp + x1) / 2, 36, 'ADMINISTRATION', { gras: true, ancre: 'middle', taille: 8.5 });
    // Les titres des voies couvrent leurs colonnes.
    const voie = (debut, n, nom) => {
      if (!n) return;
      const gauche = xp + debut * largeur + (nbOrales && debut === nbOrales ? 1.1 : 0); // laisse voir le double trait
      const droite = xp + (debut + n) * largeur - (debut === 0 && n < nb && nbOrales ? 1.1 : 0);
      cadre(gauche, 39, droite - gauche, 12, { fill: '#fff' });
      t(xp + (debut + n / 2) * largeur, 48, nom, { ancre: 'middle', taille: n < 3 ? 5.5 : 8 });
    };
    voie(0, nbOrales, 'ORALE');
    voie(nbOrales, nbInjectables, 'INJECTABLE');
    voie(nbOrales + nbInjectables, nb - nbOrales - nbInjectables, 'AUTRE');
    produits.forEach((p, i) => {
      const nom = libellePapier(p.libelle);
      t(centre(i) + 2.3, 127, nom, { tourne: true, taille: Math.min(6.3, 74 / (nom.length * 0.6)) });
      t(centre(i), 138, String(p.dotationService), { ancre: 'middle', taille: 8.5 });
      t(centre(i), 150, String(p.dotationCoffre), { ancre: 'middle', taille: 8.5, gras: true });
    });
    t(xp - 3, 138, 'STOCK SERVICE', { ancre: 'end', taille: 7.8 });
    t(xp - 3, 150, 'STOCK COFFRE', { ancre: 'end', taille: 7.8, gras: true });
    [129, 141].forEach((y) => trait(xl, y, x1, y));
    trait(xl, 129, xl, bas);

    // ----- Un bloc par jour -----
    JOURS.forEach((nomJour, n) => {
      const jour = decaler(lundi, n);
      const duJour = verifications.filter((x) => x.jour === jour);
      const v = duJour[duJour.length - 1] || null;
      const haut = bas + 1 + n * (bloc + ecart);
      const milieu = haut + 3 * rang;
      const fin = haut + bloc;
      colonnes(haut, 3 * rang);
      t(x0 + 4, haut + 9.5, nomJour, { gras: true, taille: 8.5 });
      t(x0 + 78, haut + 9.5, dateFr(jour), { gras: true, taille: 8.5 });
      if (v && !estConforme(v)) t(xl - 4, haut + 9.5, '⚠ NON CONFORME', { gras: true, couleur: COULEUR.rouge, ancre: 'end' });
      t(x0 + 4, haut + 25, 'Nom :');
      const nom = v ? String(v.signataire || v.par || '') : '';
      if (nom) t((x0 + xl) / 2, haut + 27, nom, { gras: true, couleur: COULEUR.bleu, ancre: 'middle', taille: Math.min(12, 330 / nom.length) });
      [['PLEINES :', 'pleines'], ['IDENTIFIÉES :', 'identifiees'], ['MANQUANTES :', 'manquantes']].forEach(([libelle, cle], k) => {
        const y = haut + (k + 1) * rang - 3.5;
        t(xp - 4, y, libelle, { ancre: 'end', taille: 7.8 });
        produits.forEach((p, i) => {
          const x = v && v.comptes[p.id] ? v.comptes[p.id][cle] : null;
          if (x === null || x === undefined) return;
          const alerte = cle === 'manquantes' && x !== 0;
          t(centre(i), y, alerte ? `⚠${x}` : String(x), { gras: true, ancre: 'middle', taille: 8.5, couleur: alerte ? COULEUR.rouge : COULEUR.noir });
        });
      });
      trait(x0, milieu, x1, milieu);
      trait(xl, milieu, xl, fin);
      const h = (bloc - 3 * rang) / 4;
      const rep = (id) => (v ? v.controles[id] : undefined);
      const reponse = (y, r) => {
        if (r) t(xl - 6, y, { oui: 'OUI', non: '✗ NON', 'sans-objet': 'Sans objet' }[r] || r, { ancre: 'end', gras: r !== 'sans-objet', italique: r === 'sans-objet', couleur: { oui: COULEUR.vert, non: COULEUR.rouge }[r] });
      };
      [['Relevés nominatifs conformes aux quantités consommées :', 'releve'], ['Plein fait :', 'plein'], ['Plein stock conforme à la dotation stock du coffre :', 'stock']].forEach(([libelle, id], k) => {
        const y = milieu + (k + 1) * h;
        t(x0 + 4, y - 4, libelle, { taille: 7.8 });
        trait(x0, y, xl, y, 0.4);
        if (id === 'plein' && rep(id) === 'non') t(xl - 6, y - 4, 'NON', { ancre: 'end', gras: true }); // information, pas une non-conformité
        else if (id === 'plein' && rep(id) !== 'sans-objet') caseACocher(xl - 16, y - 10.6, rep(id));
        else reponse(y - 4, rep(id));
      });
      [['Clé IADE :', 'cle-iade', 4, 45], ['Clé PSM :', 'cle-psm', 92, 132], ['Tampon service :', 'tampon', 170, 233]].forEach(([libelle, id, x, xc]) => {
        t(x0 + x, fin - 4, libelle, { taille: 7.8 });
        caseACocher(x0 + xc, fin - 10.6, rep(id));
      });
      t(xl + 12, (milieu + fin) / 2, 'Signature', { tourne: true, italique: true, couleur: COULEUR.gris, ancre: 'middle' });
      // Remarques (commentaire, plusieurs vérifications) à droite de la signature, en entier : la taille s'adapte.
      const notes = [duJour.length > 1 ? `${duJour.length} vérifications ce jour : la dernière est affichée.` : '', v && v.commentaire ? `Commentaire : ${v.commentaire}` : ''].filter(Boolean);
      const xs = xl + 22;
      const ls = (x1 - xs - 4) * (notes.length ? 0.42 : 1);
      if (v && v.signature) image(v.signature, xs, milieu + 2, ls, fin - milieu - 4, `Signature de ${nom}`);
      if (notes.length) {
        const xn = xs + ls + 4;
        const ln = x1 - 4 - xn;
        let taille = 7;
        let lignes;
        do {
          taille -= 0.25;
          lignes = notes.flatMap((m) => enLignes(m, Math.floor(ln / (taille * 0.54))));
        } while (lignes.length * taille * 1.12 > fin - milieu - 5 && taille > 3);
        lignes.forEach((l, i) => t(xn, milieu + 3 + (i + 0.85) * taille * 1.12, l, { taille, italique: true }));
      }
      cadre(x0, haut, x1 - x0, bloc, { 'stroke-width': 1.8 });
    });
    return racine;
  }

  function remplirSemaine() {
    if (!conteneurSemaine) return;
    conteneurSemaine.innerHTML = '';
    if (erreurSemaine) conteneurSemaine.append(el('p', { classe: 'message info', role: 'status', texte: erreurSemaine }));
    const rep = donneesSemaine;
    if (!rep || !rep.semaine) { if (!erreurSemaine) conteneurSemaine.append(el('p', { classe: 'message', texte: 'Chargement…' })); return; }
    const produits = ordreProduits(rep.produits);
    conteneurSemaine.append(el('div', { classe: 'stup-sem-feuille' }, dessinerFiche(produits, rep.semaine.lundi, rep.semaine.verifications)));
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

  /** Impression de la fiche (PDF possible) : une page A4 en portrait, comme le papier. */
  async function imprimerSemaine() {
    const fiche = conteneurSemaine && conteneurSemaine.querySelector('.stup-fiche');
    if (!fiche) return;
    const { lundi } = donneesSemaine.semaine;
    document.querySelectorAll('#stup-impression, #stup-page').forEach((n) => n.remove());
    const page = el('div', { id: 'stup-impression' }, fiche.cloneNode(true));
    // Logos et signatures chargés avant d'ouvrir l'impression, sinon ils peuvent manquer sur le PDF.
    await Promise.all([...page.querySelectorAll('image')].map((n) => { const i = new Image(); i.src = n.getAttribute('href'); return i.decode().catch(() => {}); }));
    const regle = el('style', { id: 'stup-page', texte: '@page { size: A4 portrait; margin: 0; }' });
    document.head.append(regle);
    document.body.append(page);
    document.body.classList.add('impression-stup');
    const titre = document.title; // nom proposé pour le fichier PDF
    document.title = `Fiche stupefiants ${lundi} au ${decaler(lundi, 6)}`;
    const fin = () => {
      if (!document.body.contains(page)) return;
      document.title = titre;
      document.body.classList.remove('impression-stup');
      page.remove(); regle.remove();
      window.removeEventListener('afterprint', fin);
    };
    window.addEventListener('afterprint', fin);
    window.print();
    setTimeout(() => { if (!matchMedia('print').matches) fin(); }, 60000);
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
    if (!donneesSemaine && !navigator.onLine && gardee && gardee.semaine && gardee.semaine.lundi === lundi) donneesSemaine = gardee;
    remplirSemaine();
    chargerSemaine();
  }

  function barreOnglets() {
    const bouton = (id, texte) => el('button', { type: 'button', classe: 'cfg-bouton stup-onglet', 'aria-pressed': String(onglet === id), texte,
      surclick: () => { if (onglet !== id) { onglet = id; rendre(); if (id === 'verif') charger(); } } });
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
    derniere = null;
    historique = null;
    zone.append(el('h1', { texte: 'Stupéfiants' }),
      el('p', { classe: 'consigne', texte: 'Comptez les unités pleines du coffre, indiquez celles identifiées sur papier, répondez aux contrôles puis signez.' }),
      el('p', { classe: `message stup-message ${message.classe}`, role: 'status', hidden: !message.texte, texte: message.texte }));
    zone.append(barreOnglets());
    if (onglet === 'semaine') { rendreSemaine(); return; }
    if (erreur) zone.append(el('p', { classe: `message ${donnees ? 'info' : 'erreur'}`, role: 'status', texte: erreur }));
    if (!donnees) { if (!erreur) zone.append(el('p', { classe: 'message', texte: 'Chargement…' })); return; }
    if (!saisie) initialiserSaisie();

    derniere = el('div');
    zone.append(derniere);
    rendreDerniere();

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
    actualiser() {
      if (!zone) return null;
      if (zone.hidden) return relireDonnees();
      return onglet === 'semaine' ? Promise.all([chargerSemaine(), relireDonnees()]) : charger();
    },
    etatDuJour,
  };
})();
