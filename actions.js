/*
 * Menu d'actions d'un véhicule (en touchant sa case) et écrans associés :
 * check-list, dernière check-list, plein, passage au garage, nettoyage, vérification extérieure,
 * historique. Les enregistrements passent par la file d'attente (hors ligne possible).
 */
const Actions = (() => {
  let fond = null; // fenêtre ouverte
  let retourFocus = null;
  let apresFermeture = null; // action à lancer une fois la fenêtre fermée (ex. proposer une publication sur le mur)

  const SVG = 'http://www.w3.org/2000/svg';
  function el(balise, attributs = {}, ...enfants) {
    const n = balise.startsWith('svg:') ? document.createElementNS(SVG, balise.slice(4)) : document.createElement(balise);
    Object.entries(attributs).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'texte') n.textContent = v;
      else if (k === 'classe') n.setAttribute('class', v);
      else if (k === 'valeur') n.value = v;
      else if (k.startsWith('sur')) n.addEventListener(k.slice(3), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    n.append(...enfants.filter((e) => e !== null && e !== undefined && e !== false));
    return n;
  }
  let compteur = 0;
  const id = () => `act${(compteur += 1)}`;
  const date = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

  // ---------- Fenêtre ----------
  function fermer() {
    if (!fond) return;
    fond.remove();
    fond = null;
    document.body.classList.remove('fenetre-ouverte');
    if (retourFocus && document.contains(retourFocus)) retourFocus.focus();
    const apres = apresFermeture;
    apresFermeture = null;
    if (apres) apres();
  }

  /** Ouvre (ou remplace) le contenu de la fenêtre. */
  function fenetre(titre, ...contenu) {
    if (!fond) {
      retourFocus = document.activeElement;
      fond = el('div', { classe: 'fenetre-fond', surclick: (e) => { if (e.target === fond) fermer(); } });
      fond.addEventListener('keydown', (e) => { if (e.key === 'Escape') fermer(); });
      document.body.append(fond);
      document.body.classList.add('fenetre-ouverte');
    }
    const idTitre = id();
    const panneau = el('div', { classe: 'fenetre', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': idTitre },
      el('div', { classe: 'fenetre-entete' }, el('h2', { id: idTitre, texte: titre }),
        el('button', { type: 'button', classe: 'fenetre-fermer', 'aria-label': 'Fermer', texte: '✕', surclick: fermer })),
      el('div', { classe: 'fenetre-corps' }, ...contenu));
    fond.innerHTML = '';
    fond.append(panneau);
    const premier = panneau.querySelector('.fenetre-corps button, .fenetre-corps input, .fenetre-corps textarea');
    (premier || panneau.querySelector('.fenetre-fermer')).focus();
    return panneau;
  }

  const message = (panneau, texte, classe = '') => {
    let p = panneau.querySelector('.fenetre-message');
    if (!p) { p = el('p', { classe: 'message fenetre-message', role: 'status' }); panneau.querySelector('.fenetre-corps').append(p); }
    p.textContent = texte;
    p.className = `message fenetre-message ${classe}`.trim();
  };

  function boutonRetour(v, info, etatV) {
    return el('button', { type: 'button', classe: 'lien', texte: '← Retour aux actions', surclick: () => ouvrir(v, info, etatV) });
  }

  // ---------- Menu ----------
  function ouvrir(v, info, etatV) {
    const nom = v.nom || v.id;
    const action = (icone, texte, detail, faire, principal) => el('button', {
      type: 'button', classe: `action${principal ? ' action-principale' : ''}`, surclick: faire,
    }, el('span', { classe: 'action-icone', 'aria-hidden': 'true', texte: icone }),
    el('span', { classe: 'action-texte' }, el('strong', { texte }), detail ? el('small', { texte: detail }) : null));

    const cl = info.statut;
    fenetre(nom,
      el('p', { classe: 'fenetre-resume', texte: etatV.classe === 'indispo' ? 'Non disponible d\'après l\'état du parc du jour.' : (etatV.position && etatV.position.position ? `Position du jour : ${etatV.position.position}` : '') }),
      el('div', { classe: 'actions' },
        action('📋', cl ? 'Reprendre la check-list du jour' : 'Faire la check-list du jour',
          cl ? `Faite à ${new Date(cl.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} par ${cl.agent}` : 'Vérification du matin',
          () => { fermer(); App.ouvrirChecklist(v.id); }, true),
        action('👁️', 'Voir la dernière check-list', info.derniereCL ? `${date(info.derniereCL.date)} · ${info.derniereCL.agent}` : 'Aucune check-list enregistrée',
          () => voirCheckList(v, info, etatV, info.derniereCL)),
        v.sansPlein ? null : action('⛽', 'Signaler un plein', info.dernierPlein ? `Dernier : ${date(info.dernierPlein.date)}` : 'Carburant, AdBlue, ticket', () => plein(v, info, etatV)),
        v.sansExterieur ? null : action('🚐', 'Vérification extérieure', info.defauts.length ? `${info.defauts.length} défaut(s) connu(s)` : 'Carrosserie : rayures, impacts', () => exterieur(v, info, etatV)),
        v.sansGarage ? null : action('🔧', 'Passage au garage', resumeGarage(v, info), () => garage(v, info, etatV)),
        v.sansNettoyage ? null : action('🧽', 'Nettoyage', resumeNettoyage(info), () => nettoyage(v, info, etatV)),
        action('🕘', 'Historique du véhicule', 'Check-lists, pleins, garage, carrosserie', () => historique(v, info, etatV)),
        actionArmement(v, action)));
  }

  /** Départ en cours, sinon dernier passage. */
  function resumeGarage(v, info) {
    const d = Departs.ouvertPour('V', v.id);
    if (d) return `En cours : ${Departs.libelle(d)}${Departs.enRetard(d) ? ' · retour en retard' : ''}`;
    return info.dernierGarage ? `Dernier : ${date(info.dernierGarage.date)}` : 'Entretien, réparation, contrôle';
  }

  /** VML et UMH : désarmer (que devient le contenu des tiroirs et placards ?) ou réarmer (desarmement.js). */
  function actionArmement(v, action) {
    if (typeof Desarmement === 'undefined' || !/^(VML|UMH)$/i.test(String(v.modele || ''))) return null;
    const desarme = Desarmement.estDesarme(v.id);
    const e = Desarmement.desarmements()[v.id];
    return action(desarme ? '🧰' : '📦', desarme ? 'Réarmer le véhicule' : 'Désarmer le véhicule',
      desarme ? (Desarmement.resume(e) || 'Véhicule désarmé') : 'Le contenu des tiroirs et placards est retiré',
      async () => {
        fermer();
        await Desarmement.basculer(v.id, desarme);
      });
  }

  /** Check-list ambulancier : toucher une tuile propose de faire (ou reprendre) la check-list du jour. */
  function proposerChecklist(v, info, etatV) {
    const cl = info.statut;
    const heureCL = cl ? new Date(cl.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
    fenetre(v.nom || v.id,
      cl
        ? el('p', { classe: 'fenetre-resume' }, `Check-list faite à ${heureCL} par `, Ambulancier.nomsAuteurs(cl),
          `${cl.anomalies.length ? ` (${cl.anomalies.length} anomalie${cl.anomalies.length > 1 ? 's' : ''})` : ''}.`)
        : el('p', { classe: 'fenetre-resume', texte: etatV.position && etatV.position.position ? `Position du jour : ${etatV.position.position}` : 'Check-list du jour à faire.' }),
      el('div', { classe: 'actions' },
        el('button', { type: 'button', classe: 'action action-principale', surclick: () => { fermer(); App.ouvrirChecklist(v.id); } },
          el('span', { classe: 'action-icone', 'aria-hidden': 'true', texte: '📋' }),
          el('span', { classe: 'action-texte' }, el('strong', { texte: cl ? 'Reprendre la check-list' : 'Faire la check-list' }),
            el('small', { texte: cl ? 'Corriger : la nouvelle remplace la précédente' : 'Vérification du matin' })))),
      el('button', { type: 'button', classe: 'lien', texte: 'Autres actions sur le véhicule ›', surclick: () => ouvrir(v, info, etatV) }));
  }

  // ---------- Dernière check-list (lecture) ----------
  function voirCheckList(v, info, etatV, cl) {
    if (!cl) {
      fenetre(`${v.nom || v.id} · dernière check-list`, el('p', { texte: 'Aucune check-list enregistrée pour ce véhicule.' }), boutonRetour(v, info, etatV));
      return;
    }
    const liste = rendreReponses(cl.reponses);
    const anomalies = cl.anomalies && cl.anomalies.length
      ? el('div', { classe: 'note-parc anomalie' }, el('p', { texte: 'Anomalies :' }), el('ul', {}, ...cl.anomalies.map((a) => el('li', { texte: nettoyerAnomalie(a) }))))
      : el('p', { classe: 'note-parc fait', texte: 'Aucune anomalie.' });
    fenetre(`${v.nom || v.id} · check-list du ${date(cl.date)}`,
      el('p', { classe: 'fenetre-resume', texte: `Par ${cl.agent}` }), anomalies, liste, boutonRetour(v, info, etatV));
  }

  // ---------- Photos ----------
  /** Photo recadrée (outil commun), réduite à 1280 px et compressée (JPEG) ; null si annulé. */
  const lirePhoto = (source) => Recadrage.photo(source, { cote: 1280, qualites: [0.7] });

  /** Bouton « Prendre une photo » + aperçu. `surPhoto(dataUrl | '')`. */
  function champPhoto(libelle, surPhoto, initiale = '') {
    const i = id();
    const apercu = el('img', { classe: 'photo-apercu', alt: 'Photo jointe', hidden: !initiale, src: initiale || undefined });
    const retirer = el('button', { type: 'button', classe: 'lien', texte: 'Retirer la photo', hidden: !initiale });
    const recadrer = el('button', { type: 'button', classe: 'lien', texte: '✂ Recadrer', hidden: !initiale });
    const entree = el('input', { type: 'file', id: i, accept: 'image/*', capture: 'environment', classe: 'invisible' });
    entree.addEventListener('change', async () => {
      const fichier = entree.files[0];
      entree.value = '';
      if (fichier) appliquer(fichier);
    });
    async function appliquer(source) {
      try {
        const photo = await lirePhoto(source);
        if (!photo) return;
        apercu.src = photo; apercu.hidden = false; retirer.hidden = false; recadrer.hidden = false;
        surPhoto(photo);
      } catch (e) { /* image illisible : on ignore */ }
    }
    recadrer.addEventListener('click', () => { if (apercu.src) appliquer(apercu.src); });
    retirer.addEventListener('click', () => { apercu.hidden = true; retirer.hidden = true; recadrer.hidden = true; apercu.removeAttribute('src'); surPhoto(''); });
    return el('div', { classe: 'champ-photo' },
      el('label', { for: i, classe: 'bouton-photo', texte: `📷 ${libelle}` }), entree, apercu, recadrer, retirer);
  }

  const photosEnMemoire = {}; // photos déjà chargées : affichage immédiat la fois suivante
  async function afficherPhotoServeur(conteneur, idPhoto, alt = 'Photo du défaut') {
    const poser = (src) => {
      conteneur.textContent = '';
      conteneur.append(el('img', { classe: 'photo-apercu photo-agrandissable', alt, src, title: 'Toucher pour agrandir', surclick: () => agrandirPhoto(src, alt) }));
    };
    if (/^data:|^blob:|^https?:/.test(idPhoto)) { poser(idPhoto); return; }
    if (photosEnMemoire[idPhoto]) { poser(photosEnMemoire[idPhoto]); return; }
    conteneur.textContent = 'Chargement de la photo…';
    try {
      const rep = await App.appeler('photo', { id: idPhoto });
      conteneur.textContent = '';
      if (rep.ok) { photosEnMemoire[idPhoto] = rep.photo; poser(rep.photo); }
      else conteneur.textContent = 'Photo indisponible.';
    } catch (e) {
      conteneur.textContent = 'Photo indisponible hors ligne.';
    }
  }

  function puces(nom, options, valeur, surChoix) {
    const groupe = el('div', { classe: 'puces' });
    options.forEach((o) => {
      const i = id();
      const radio = el('input', { type: 'radio', name: nom, id: i, value: String(o), checked: String(o) === String(valeur) });
      radio.addEventListener('change', () => surChoix(o));
      groupe.append(radio, el('label', { for: i, texte: String(o) }));
    });
    return groupe;
  }

  /** Photo en plein écran : toucher la photo pour passer de « ajustée » à « ×2,5 » (défilement), ✕ / Échap / fond pour fermer. */
  function agrandirPhoto(src, alt) {
    const precedent = document.activeElement;
    let zoome = false;
    const img = el('img', { classe: 'visionneuse-img', src, alt, draggable: 'false' });
    const cadre = el('div', { classe: 'visionneuse-cadre' }, img);
    const fermerV = () => { document.removeEventListener('keydown', touche, true); voile.remove(); if (precedent && document.contains(precedent)) precedent.focus(); };
    const touche = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fermerV(); } };
    img.addEventListener('click', (e) => {
      e.stopPropagation();
      zoome = !zoome;
      cadre.classList.toggle('zoome', zoome);
      if (zoome) { cadre.scrollLeft = (cadre.scrollWidth - cadre.clientWidth) / 2; cadre.scrollTop = (cadre.scrollHeight - cadre.clientHeight) / 2; }
    });
    const bouton = el('button', { type: 'button', classe: 'visionneuse-fermer', 'aria-label': 'Fermer la photo', texte: '✕', surclick: fermerV });
    const voile = el('div', { classe: 'visionneuse', role: 'dialog', 'aria-modal': 'true', 'aria-label': alt, surclick: (e) => { if (e.target !== img) fermerV(); } },
      cadre, bouton, el('p', { classe: 'visionneuse-aide', texte: 'Toucher la photo pour zoomer' }));
    document.addEventListener('keydown', touche, true);
    document.body.append(voile);
    bouton.focus();
  }

  /** Pictogramme de ticket de caisse (SVG, pas d'emoji). */
  function iconeTicket() {
    return el('svg:svg', { viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      el('svg:path', { d: 'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z' }),
      el('svg:path', { d: 'M9 8h6M9 12h6M9 16h3' }));
  }

  // ---------- Plein ----------
  /** Carburant : liste des pleins du véhicule, avec « Ajouter un plein » en haut. */
  async function pleins(v, info, etatV) {
    const titre = `${v.nom || v.id} · carburant`;
    const ajouter = () => el('button', { type: 'button', classe: 'principal', texte: '＋ Ajouter un plein',
      surclick: () => plein(v, info, etatV, () => pleins(v, info, etatV)) });
    const panneau = fenetre(titre, ajouter(), el('p', { classe: 'aide-question', texte: 'Chargement des pleins…' }));
    let entrees = null;
    try {
      const rep = await App.appeler('historiqueVehicule', { vehicule: v.id });
      if (rep.ok) entrees = (rep.historique || []).filter((e) => e.type === 'plein');
    } catch (e) { /* hors ligne : on montre le dernier plein connu */ }
    if (!fond || !document.contains(panneau)) return; // fenêtre fermée ou autre écran entre-temps
    if (!entrees) {
      const d = info.dernierPlein;
      fenetre(titre, ajouter(), el('p', { classe: 'message erreur', texte: 'Liste des pleins indisponible hors ligne.' }),
        d ? el('p', { classe: 'aide-question', texte: `Dernier plein connu : ${date(d.date)}${d.agent ? ` · ${d.agent}` : ''}` }) : null);
      return;
    }
    const liste = el('ul', { classe: 'historique' });
    entrees.forEach((e) => {
      const idPhoto = e.detail && e.detail.photo;
      const photo = el('div', { classe: 'photo-defaut' });
      let ouverte = false;
      const bouton = idPhoto ? el('button', { type: 'button', classe: 'icone-ticket', title: 'Voir le ticket', 'aria-label': 'Voir le ticket', 'aria-expanded': 'false',
        surclick: () => {
          ouverte = !ouverte;
          bouton.setAttribute('aria-expanded', String(ouverte));
          bouton.classList.toggle('actif', ouverte);
          if (ouverte) afficherPhotoServeur(photo, idPhoto, 'Ticket de carburant'); else photo.textContent = '';
        } }, iconeTicket()) : null;
      liste.append(el('li', { classe: 'entree plein' },
        el('span', { classe: 'entree-titre' }, el('strong', { texte: date(e.date) }), el('span', { classe: 'entree-agent' }, e.agent || '', bouton)),
        el('span', { classe: 'entree-resume', texte: resume(e) }),
        photo));
    });
    fenetre(titre, ajouter(), entrees.length ? liste : el('p', { texte: 'Aucun plein enregistré pour ce véhicule.' }));
  }

  function plein(v, info, etatV, retour = null) {
    const saisie = { km: '', carburant: 8, adblue: false, commentaire: '', photo: '' };
    const precedent = info.releve ? info.releve.km : null;
    const idKm = id();
    const km = el('input', { id: idKm, inputmode: 'numeric', classe: 'saisie-km', autocomplete: 'off',
      surinput: (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 7); saisie.km = e.target.value; } });
    const ligneKm = el('div', { classe: 'ligne-km' }, km);
    if (Compteur.disponible()) {
      ligneKm.append(el('button', { type: 'button', classe: 'bouton-photo bouton-photo-icone', texte: '📷', 'aria-label': 'Lire le compteur avec la caméra', title: 'Lire le compteur', surclick: async () => {
        const lu = await Compteur.lire({ precedent });
        if (lu) { km.value = String(lu); saisie.km = km.value; }
      } }));
    }
    const idCom = id();
    const panneau = fenetre(`${v.nom || v.id} · plein`,
      el('div', { classe: 'champ' }, el('label', { for: idKm, texte: 'Kilométrage au moment du plein' }),
        precedent ? el('p', { classe: 'aide-question', texte: `Dernier relevé : ${precedent.toLocaleString('fr-FR')} km` }) : null, ligneKm),
      el('p', { classe: 'aide-question', texte: 'Après le plein, la jauge du véhicule passe à 8/8.' }),
      el('label', { classe: 'cfg-case' }, el('input', { type: 'checkbox', surchange: (e) => { saisie.adblue = e.target.checked; } }),
        el('span', { texte: 'AdBlue complété aussi' })),
      champPhoto('Photo du ticket', (p) => { saisie.photo = p; }),
      el('div', { classe: 'champ' }, el('label', { for: idCom, texte: 'Commentaire' }),
        el('textarea', { id: idCom, rows: 2, surinput: (e) => { saisie.commentaire = e.target.value; } })),
      el('button', { type: 'button', classe: 'principal', texte: 'Enregistrer le plein', surclick: () => {
        if (saisie.km && precedent && Number(saisie.km) < precedent) {
          message(panneau, `Kilométrage inférieur au dernier relevé (${precedent.toLocaleString('fr-FR')} km).`, 'erreur');
          return;
        }
        const suspect = kmSuspect(saisie.km, info.releve);
        if (suspect && saisie.confirme !== saisie.km) {
          saisie.confirme = saisie.km;
          message(panneau, `${suspect} Si la valeur est bonne, appuyez de nouveau sur « Enregistrer le plein ».`, 'erreur');
          return;
        }
        if (App.envoyerEvenement('plein', v.id, { ...saisie, km: saisie.km ? Number(saisie.km) : '' })) {
          fermer();
        }
      } }),
      retour ? el('button', { type: 'button', classe: 'lien', texte: '← Retour aux pleins', surclick: retour }) : boutonRetour(v, info, etatV));
  }

  // ---------- Garage ----------
  // options (facultatif, depuis la fiche régulation) : { motifs: [pré-cochés], commentaire, apres() } —
  // apres() est lancé à la fermeture de la fenêtre, que le passage soit enregistré ou non.
  function garage(v, info, etatV, options = {}) {
    // Plusieurs motifs possibles (ex. carrosserie et pneus) : enregistrés « Carrosserie, Pneus ».
    const motifs = new Set(options.motifs || []);
    const saisie = { motif: '', motifs: [], commentaire: options.commentaire || '' };
    if (options.apres) apresFermeture = () => options.apres();
    // Départ déjà en cours : on propose d'abord l'étape suivante.
    const depart = Departs.ouvertPour('V', v.id);
    const suivi = depart ? Departs.bloc(depart.id, { apres: fermer }) : null;
    // Où en est le véhicule ? « Parti » et « prévu » ouvrent un dossier, suivi jusqu'au retour (departs.js).
    let etape = options.motifs ? 'parti' : '';
    const nomEtape = id();
    const choixEtape = (valeur, texte) => { const i = id(); return [el('input', { type: 'radio', name: nomEtape, id: i, value: valeur, checked: etape === valeur, surchange: () => { etape = valeur; majEtape(); } }), el('label', { for: i, texte })]; };
    const idLieu = id(); const idRetour = id();
    const champLieu = el('input', { type: 'text', id: idLieu, maxlength: '80', placeholder: 'Nom du garage' });
    const champRetour = el('input', { type: 'date', id: idRetour, min: new Date().toLocaleDateString('fr-CA') });
    const idPrevu = id();
    const champPrevu = el('input', { type: 'date', id: idPrevu, min: new Date().toLocaleDateString('fr-CA') });
    const blocPrevu = el('div', { classe: 'champ' }, el('label', { for: idPrevu, texte: 'Rendez-vous prévu le (facultatif)' }), champPrevu);
    const blocDepart = el('div', {}, blocPrevu,
      el('div', { classe: 'champ' }, el('label', { for: idLieu, texte: 'Garage (facultatif)' }), champLieu),
      el('div', { classe: 'champ' }, el('label', { for: idRetour, texte: 'Retour prévu (facultatif)' }), champRetour));
    const majEtape = () => { blocDepart.hidden = etape !== 'parti' && etape !== 'a-amener'; blocPrevu.hidden = etape !== 'a-amener'; };
    majEtape();
    const idCom = id();
    // Prochain contrôle technique : date connue pré-remplie ; cocher « Contrôle technique » propose dans un an.
    const idCT = id();
    const ctConnu = (info.prochainCT && info.prochainCT.date) || '';
    const champCT = el('input', { type: 'date', id: idCT, value: ctConnu });
    const dansUnAn = () => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d.toLocaleDateString('fr-CA'); };
    const proposerCT = (coche) => { if (coche && (!champCT.value || champCT.value === ctConnu)) champCT.value = dansUnAn(); };
    const panneauGarage = fenetre(`${v.nom || v.id} · passage au garage`,
      suivi, suivi ? el('h3', { texte: 'Noter un autre passage' }) : null,
      info.dernierGarage ? el('p', { classe: 'aide-question', texte: `Dernier passage : ${date(info.dernierGarage.date)}${info.dernierGarage.motif ? ` (${info.dernierGarage.motif})` : ''}` }) : null,
      el('fieldset', { classe: 'question' }, el('legend', { texte: 'Motifs (plusieurs possibles)' }),
        el('div', { classe: 'puces motifs' }, ...['Entretien', 'Réparation', 'Contrôle technique', 'Pneus', 'Carrosserie', 'Autre'].flatMap((o) => {
          const i = id();
          return [el('input', { type: 'checkbox', id: i, value: o, checked: motifs.has(o), surchange: (e) => { if (e.target.checked) motifs.add(o); else motifs.delete(o); if (o === 'Contrôle technique') proposerCT(e.target.checked); } }),
            el('label', { for: i, texte: o })];
        }))),
      depart ? null : el('fieldset', { classe: 'question' }, el('legend', { texte: 'Où en est le véhicule ?' }),
        el('div', { classe: 'puces motifs' }, ...choixEtape('parti', 'Au garage maintenant'), ...choixEtape('a-amener', 'À amener plus tard'), ...choixEtape('fini', 'Déjà revenu')), blocDepart),
      el('div', { classe: 'champ' }, el('label', { for: idCT, texte: 'Prochain contrôle technique' }), champCT),
      el('div', { classe: 'champ' }, el('label', { for: idCom, texte: 'Commentaire' }),
        (() => { const t = el('textarea', { id: idCom, rows: 3, surinput: (e) => { saisie.commentaire = e.target.value; } }); t.value = saisie.commentaire; return t; })()),
      el('button', { type: 'button', classe: 'principal', texte: 'Enregistrer le passage au garage', surclick: () => {
        const ordre = ['Entretien', 'Réparation', 'Contrôle technique', 'Pneus', 'Carrosserie', 'Autre'];
        saisie.motifs = ordre.filter((o) => motifs.has(o));
        if (!saisie.motifs.length) { message(panneauGarage, 'Choisissez au moins un motif.', 'erreur'); return; }
        if (!depart && !etape) { message(panneauGarage, 'Indiquez où en est le véhicule.', 'erreur'); return; }
        const prevu = etape === 'a-amener' ? champPrevu.value : '';
        if (prevu && champRetour.value && champRetour.value < prevu) { message(panneauGarage, 'Le retour prévu est avant le rendez-vous.', 'erreur'); return; }
        saisie.motif = saisie.motifs.join(', ');
        if (champCT.value && champCT.value !== ctConnu) saisie.prochainCT = champCT.value;
        const nom = v.nom || v.id;
        const ref = App.identifiantUnique();
        const suivre = !depart && etape !== 'fini';
        const dossier = suivre ? { etape, motif: saisie.motif, lieu: champLieu.value.trim(), prevu, retour: champRetour.value, nom } : undefined;
        if (!App.envoyerEvenement('garage', v.id, saisie, { id: ref, ...(dossier ? { depart: dossier } : {}) })) return;
        const origine = Departs.reference('V', v.id, ref);
        if (options.apres) apresFermeture = () => options.apres(origine);
        else if (suivre) apresFermeture = () => suiteGarage(v, nom, etape, saisie, origine, prevu);
        fermer();
      } }),
      options.apres ? el('button', { type: 'button', classe: 'lien', texte: 'Plus tard', surclick: fermer }) : boutonRetour(v, info, etatV));
  }

  /** Après un départ noté depuis le menu : disponibilité (jamais changée sans demander), puis information sur le mur. */
  function suiteGarage(v, nom, etape, saisie, origine, prevu) {
    const publier = () => dialogue('Publier sur le mur ?', [
      el('p', { texte: `Informer l'équipe du départ de ${nom} au garage (${saisie.motif.toLowerCase()}) ?` }),
      el('button', { type: 'button', classe: 'principal', texte: 'Publier sur le mur', surclick: () => {
        fermer();
        Infos.publier({ types: ['vehicule', 'information'], importance: 'normale', origine,
          texte: [prevu ? `Rendez-vous le ${prevu.split('-').reverse().join('/')}.` : '', saisie.commentaire].filter(Boolean).join('\n'), // lisible aussi dans la notification
          titre: `${nom}${etape === 'parti' ? ' au garage' : ''} : ${saisie.motif.toLowerCase()}${etape === 'parti' ? '' : ' — à amener au garage'}` });
      } }),
      el('button', { type: 'button', classe: 'lien', texte: 'Non merci', surclick: () => fermer() }),
    ]);
    if (etape !== 'parti' || Departs.indisponible(v.id)) { publier(); return; }
    dialogue(`${nom} part au garage`, [
      el('p', { texte: `Passer ${nom} indisponible ?` }),
      el('button', { type: 'button', classe: 'principal', texte: 'Oui, le passer indisponible', surclick: () => { Departs.changerDisponibilite(v.id, false); fermer(); } }),
      el('button', { type: 'button', classe: 'lien', texte: 'Non, il reste disponible', surclick: () => fermer() }),
    ], publier);
  }

  // ---------- Nettoyage ----------
  /** « intérieur, extérieur et désinfection » selon les cases cochées. */
  function zonesNettoyage(d) {
    const z = [d.interieur ? 'intérieur' : '', d.exterieur ? 'extérieur' : '', d.desinfection ? 'désinfection' : ''].filter(Boolean);
    return z.length > 1 ? `${z.slice(0, -1).join(', ')} et ${z[z.length - 1]}` : (z[0] || '');
  }

  function resumeNettoyage(info) {
    const i = info.dernierNettoyageInterieur;
    const e = info.dernierNettoyageExterieur;
    const d = info.derniereDesinfection;
    if (!i && !e && !d) return 'Intérieur, extérieur, désinfection';
    return [i ? `intérieur ${date(i.date)}` : '', e ? `extérieur ${date(e.date)}` : '', d ? `désinfection ${date(d.date)}` : ''].filter(Boolean).join(' · ');
  }

  function nettoyage(v, info, etatV) {
    const saisie = { interieur: true, exterieur: false, desinfection: false, commentaire: '' };
    const idCom = id();
    const panneau = fenetre(`${v.nom || v.id} · nettoyage`,
      el('p', { classe: 'aide-question', texte: `Derniers : ${resumeNettoyage(info)}` }),
      el('fieldset', { classe: 'question' }, el('legend', { texte: 'Nettoyage fait' }),
        el('label', { classe: 'cfg-case' }, el('input', { type: 'checkbox', checked: true, surchange: (e) => { saisie.interieur = e.target.checked; } }), el('span', { texte: 'Intérieur (cellule, poste de conduite)' })),
        el('label', { classe: 'cfg-case' }, el('input', { type: 'checkbox', surchange: (e) => { saisie.exterieur = e.target.checked; } }), el('span', { texte: 'Extérieur (lavage)' })),
        el('label', { classe: 'cfg-case' }, el('input', { type: 'checkbox', surchange: (e) => { saisie.desinfection = e.target.checked; } }), el('span', { texte: 'Désinfection' }))),
      el('div', { classe: 'champ' }, el('label', { for: idCom, texte: 'Commentaire' }),
        el('textarea', { id: idCom, rows: 2, surinput: (e) => { saisie.commentaire = e.target.value; } })),
      el('button', { type: 'button', classe: 'principal', texte: 'Enregistrer le nettoyage', surclick: () => {
        if (!saisie.interieur && !saisie.exterieur && !saisie.desinfection) {
          message(panneau, 'Cochez au moins un nettoyage : intérieur, extérieur ou désinfection.', 'erreur');
          return;
        }
        if (App.envoyerEvenement('nettoyage', v.id, saisie)) fermer();
      } }),
      boutonRetour(v, info, etatV));
  }

  // ---------- Vérification extérieure ----------
  const FACES = { gauche: 'Côté gauche', droite: 'Côté droit', avant: 'Avant', arriere: 'Arrière' };

  // Calques par véhicule : fichier dans img/vues/, « * » remplacé par la face (gauche, droite, avant, arriere).
  // Les proportions des fichiers correspondent aux cadres .schema-cote (2:1) et .schema-face (6:5).
  const CALQUES = {
    F21: 'jumpy_*.svg', F22: 'jumpy_*.svg', // Citroën Jumpy, dessiné d'après photos
    F25: 'jaune_*.jpg', F26: 'jaune_*.jpg', // véhicule jaune
  };

  /** Silhouette du véhicule, vue de la face demandée (repère 0..1 pour les défauts). */
  function silhouette(face, v) {
    const calque = v && CALQUES[v.id];
    if (calque) return el('img', { src: `img/vues/${calque.replace('*', face)}`, alt: '', classe: 'silhouette calque', draggable: 'false' });
    const s = el('svg:svg', { viewBox: face === 'gauche' || face === 'droite' ? '0 0 200 100' : '0 0 120 100', classe: 'silhouette', 'aria-hidden': 'true' });
    const trait = (d, classe = '') => s.append(el('svg:path', { d, classe }));
    if (face === 'gauche' || face === 'droite') {
      const g = el('svg:g', face === 'droite' ? { transform: 'translate(200 0) scale(-1 1)' } : {});
      s.append(g);
      const t = (d, classe = '') => g.append(el('svg:path', { d, classe }));
      t('M8 78 V22 Q8 12 18 12 H138 L163 40 Q190 44 192 58 V78 Z', 'carrosserie');
      t('M142 18 L160 40 H142 Z', 'vitre');
      t('M20 22 H70 V40 H20 Z M80 22 H130 V40 H80 Z', 'vitre');
      t('M12 50 H188', 'bande');
      g.append(el('svg:circle', { cx: 45, cy: 80, r: 12, class: 'roue' }), el('svg:circle', { cx: 158, cy: 80, r: 12, class: 'roue' }));
    } else if (face === 'avant') {
      trait('M14 82 V30 Q14 12 32 10 H88 Q106 12 106 30 V82 Z', 'carrosserie');
      trait('M22 18 H98 L102 42 H18 Z', 'vitre');
      trait('M20 58 H38 V66 H20 Z M82 58 H100 V66 H82 Z', 'phare');
      trait('M44 56 H76 V70 H44 Z', 'bande');
      trait('M40 6 H80 V10 H40 Z', 'gyro');
      s.append(el('svg:rect', { x: 18, y: 82, width: 16, height: 12, rx: 3, class: 'roue' }), el('svg:rect', { x: 86, y: 82, width: 16, height: 12, rx: 3, class: 'roue' }));
    } else {
      trait('M12 84 V14 Q12 8 18 8 H102 Q108 8 108 14 V84 Z', 'carrosserie');
      trait('M60 8 V84', 'joint');
      trait('M20 16 H54 V36 H20 Z M66 16 H100 V36 H66 Z', 'vitre');
      trait('M14 50 H106', 'bande');
      trait('M14 70 H24 V80 H14 Z M96 70 H106 V80 H96 Z', 'phare');
      s.append(el('svg:rect', { x: 18, y: 84, width: 16, height: 10, rx: 3, class: 'roue' }), el('svg:rect', { x: 86, y: 84, width: 16, height: 10, rx: 3, class: 'roue' }));
    }
    return s;
  }

  /**
   * Carrosserie : schéma du véhicule face par face (flèches ‹ ›) avec les défauts en cours ; toucher un point
   * ouvre son détail (tout ambulancier peut le déclarer réparé) ; toucher le schéma ailleurs signale un défaut.
   * Sous le schéma : défauts en cours puis défauts passés (plus pâles), du plus récent au plus ancien.
   */
  const ORDRE_FACES = Object.keys(FACES);
  const recent = (a, b) => new Date(b.date || 0) - new Date(a.date || 0);
  function exterieur(v, info, etatV, face = 'gauche', passes = null) {
    info = (typeof Ambulancier !== 'undefined' && Ambulancier.infosVehicule ? Ambulancier.infosVehicule(v.id) : info) || info;
    const titre = `${v.nom || v.id} · carrosserie`;
    const enCours = [...info.defauts].sort((x, y) => -recent(x, y)); // plus ancien d'abord → numéros stables
    const numero = (d) => enCours.indexOf(d) + 1;
    const revenir = () => exterieur(v, info, etatV, face, passes);

    const zone = el('div', { classe: `schema schema-${face === 'gauche' || face === 'droite' ? 'cote' : 'face'}` }, silhouette(face, v));
    enCours.filter((d) => d.face === face).forEach((d) => zone.append(el('button', {
      type: 'button', classe: 'repere connu', style: `left:${d.x * 100}%;top:${d.y * 100}%`,
      'aria-label': `Défaut ${numero(d)}${d.commentaire ? ` : ${d.commentaire}` : ''}`, texte: String(numero(d)),
      surclick: (e) => { e.stopPropagation(); detailDefaut(v, d, false, revenir); } })));
    zone.addEventListener('click', (e) => {
      const r = zone.getBoundingClientRect();
      nouveauDefaut(v, { id: `${v.id}-${Date.now()}`, face, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, commentaire: '', photo: '' }, revenir);
    });

    const i = ORDRE_FACES.indexOf(face);
    const vers = (pas) => ORDRE_FACES[(i + pas + ORDRE_FACES.length) % ORDRE_FACES.length];
    const nbFace = enCours.filter((d) => d.face === face).length;
    const navigation = el('div', { classe: 'faces-nav' },
      el('button', { type: 'button', classe: 'faces-fleche', 'aria-label': `Vue précédente : ${FACES[vers(-1)]}`, texte: '‹', surclick: () => exterieur(v, info, etatV, vers(-1), passes) }),
      el('strong', { classe: 'faces-nom', 'aria-live': 'polite', texte: nbFace ? `${FACES[face]} (${nbFace})` : FACES[face] }),
      el('button', { type: 'button', classe: 'faces-fleche', 'aria-label': `Vue suivante : ${FACES[vers(1)]}`, texte: '›', surclick: () => exterieur(v, info, etatV, vers(1), passes) }));

    const ligne = (d, passe) => el('li', {}, el('button', { type: 'button', classe: `defaut-ligne${passe ? ' passe' : ''}`, surclick: () => detailDefaut(v, d, passe, revenir) },
      el('span', { classe: `repere ${passe ? 'repare' : 'connu'}`, texte: passe ? '✓' : String(numero(d)) }),
      el('span', { classe: 'defaut-ligne-texte' }, el('strong', { texte: d.commentaire || 'Sans description' }),
        el('small', { texte: `${FACES[d.face] || ''} · ${date(d.date)}${d.agent ? ` · ${d.agent}` : ''}${passe && d.repareLe ? ` · réparé le ${date(d.repareLe)}` : ''}` }))));
    const listeEnCours = enCours.length
      ? el('ul', { classe: 'defauts-liste' }, ...[...enCours].sort(recent).map((d) => ligne(d, false)))
      : el('p', { classe: 'aide-question', texte: 'Aucun défaut en cours.' });
    const blocPasses = el('div', {});
    if (passes === null) blocPasses.append(el('p', { classe: 'aide-question', texte: 'Chargement des défauts passés…' }));
    else if (passes === false) blocPasses.append(el('p', { classe: 'aide-question', texte: 'Défauts passés indisponibles hors ligne.' }));
    else if (passes.map(retoucher).filter(Boolean).length) blocPasses.append(el('ul', { classe: 'defauts-liste' }, ...passes.map(retoucher).filter(Boolean).map((d) => ligne(d, true))));
    else blocPasses.append(el('p', { classe: 'aide-question', texte: 'Aucun défaut passé.' }));

    const panneau = fenetre(titre,
      el('p', { classe: 'aide-question', texte: 'Touchez un point pour voir le défaut, ou le schéma ailleurs pour en signaler un nouveau.' }),
      navigation, zone,
      el('h3', { classe: 'defauts-titre', texte: `Défauts en cours (${enCours.length})` }), listeEnCours,
      el('h3', { classe: 'defauts-titre passe', texte: 'Défauts passés' }), blocPasses);

    if (passes === null) {
      App.appeler('historiqueVehicule', { vehicule: v.id }).then((rep) => {
        if (!rep.ok) throw new Error();
        const { tous, repares } = defautsDepuisHistorique((rep.historique || []).filter((e) => e.type === 'exterieur'));
        const liste = Object.values(tous).filter((d) => repares[d.id] && !info.defauts.some((x) => x.id === d.id))
          .map((d) => ({ ...d, ...repares[d.id] })).sort(recent);
        return liste;
      }).catch(() => false).then((liste) => {
        if (fond && document.contains(panneau)) exterieur(v, info, etatV, face, liste);
      });
    }
  }

  // ---------- Retouches des défauts par les administrateurs des véhicules ----------
  // Effets déjà demandés sur cet appareil, en attendant que le serveur les renvoie : id → { supprime, rouvert, commentaire, photoLocale, photoRetiree }.
  const retouches = {};
  const peutRetoucher = () => Boolean(App.aDroit && App.aDroit('VEHICULES'));

  /**
   * Défauts d'un véhicule d'après ses vérifications extérieures (toutes dates) : { tous, repares }.
   * Les événements sont rejoués du plus ancien au plus récent : signalé, réparé, remis en cours, modifié, supprimé.
   */
  function defautsDepuisHistorique(entrees) {
    const tous = {};
    const repares = {};
    [...entrees].sort((a, b) => new Date(a.date) - new Date(b.date)).forEach((en) => {
      const d = en.detail || {};
      (d.defauts || []).forEach((x) => { tous[x.id] = { ...x, date: en.date, agent: en.agent }; });
      (d.repares || []).forEach((idR) => { repares[idR] = { repareLe: en.date, reparePar: en.agent }; });
      (d.rouverts || []).forEach((idR) => { delete repares[idR]; });
      (d.supprimes || []).forEach((idS) => { delete tous[idS]; delete repares[idS]; });
      (d.modifies || []).forEach((m) => {
        if (!tous[m.id]) return;
        const ajoutSeul = typeof m.commentaire !== 'string' && !m.retirerPhoto; // simple ajout : jamais à la place d'une photo existante
        if (typeof m.commentaire === 'string') tous[m.id].commentaire = m.commentaire;
        if (m.photo && !(ajoutSeul && tous[m.id].photo)) tous[m.id].photo = m.photo;
        else if (m.retirerPhoto) tous[m.id].photo = '';
      });
    });
    Object.keys(retouches).forEach((idR) => {
      const r = retouches[idR];
      if (!tous[idR]) return;
      if (r.supprime) { delete tous[idR]; delete repares[idR]; return; }
      if (r.rouvert) delete repares[idR];
      if (typeof r.commentaire === 'string') tous[idR].commentaire = r.commentaire;
      if (r.photoLocale) { tous[idR].photoLocale = r.photoLocale; tous[idR].photo = ''; }
      else if (r.photoRetiree) { tous[idR].photo = ''; tous[idR].photoLocale = ''; }
    });
    return { tous, repares };
  }

  /** Défaut réparé tel qu'on doit l'afficher après les retouches faites ici ; null s'il est supprimé ou remis en cours. */
  function retoucher(d) {
    const r = retouches[d.id];
    if (!r) return d;
    if (r.supprime || r.rouvert) return null;
    const x = { ...d };
    if (typeof r.commentaire === 'string') x.commentaire = r.commentaire;
    if (r.photoLocale) { x.photoLocale = r.photoLocale; x.photo = ''; }
    else if (r.photoRetiree) { x.photo = ''; x.photoLocale = ''; }
    return x;
  }

  /** Fenêtre de confirmation : « Oui » exécute l'action, « Annuler » revient au détail du défaut. */
  function confirmer(v, titre, question, libelleOui, surOui, retour) {
    const panneau = fenetre(`${v.nom || v.id} · ${titre}`,
      el('p', { texte: question }),
      el('button', { type: 'button', classe: 'principal', texte: libelleOui, surclick: () => {
        if (!surOui()) message(panneau, 'Enregistrement impossible.', 'erreur');
      } }),
      el('button', { type: 'button', classe: 'lien', texte: 'Annuler', surclick: retour }));
  }

  /** Détail d'un défaut ; s'il est en cours, n'importe quel ambulancier peut le déclarer réparé (après confirmation). */
  function detailDefaut(v, d, passe, revenir, apresReparation = null, apresRetouche = null) {
    const photo = el('div', { classe: 'photo-defaut' });
    const ici = () => detailDefaut(v, d, passe, revenir, apresReparation, apresRetouche);
    const termine = apresRetouche || revenir;
    const envoyer = (detail) => App.envoyerEvenement('exterieur', v.id, { defauts: [], repares: [], commentaire: '', ...detail });
    const resume = (d.commentaire || 'Sans description');

    const reparer = () => confirmer(v, 'défaut réparé', `Confirmer que ce défaut est réparé ? « ${resume} »`, '✓ Oui, il est réparé', () => {
      if (!envoyer({ repares: [d.id] })) return false;
      delete retouches[d.id];
      (apresReparation || revenir)();
      return true;
    }, ici);

    const rouvrir = () => confirmer(v, 'remettre en cours', `Remettre ce défaut en cours (non réparé) ? « ${resume} »`, '↺ Oui, remettre en cours', () => {
      if (!envoyer({ rouverts: [d.id], rouvertsLocal: [{ ...d, photo: d.photo || '' }] })) return false;
      retouches[d.id] = { ...retouches[d.id], rouvert: true };
      termine();
      return true;
    }, ici);

    const supprimer = () => confirmer(v, 'supprimer le défaut', `Supprimer définitivement ce défaut ? « ${resume} »`, '🗑 Oui, supprimer', () => {
      if (!envoyer({ supprimes: [d.id] })) return false;
      retouches[d.id] = { supprime: true };
      termine();
      return true;
    }, ici);

    const admin = passe && peutRetoucher() ? el('div', { classe: 'defaut-admin' },
      el('h3', { classe: 'defauts-titre', texte: 'Administration du défaut' }),
      el('button', { type: 'button', classe: 'secondaire', texte: '↺ Remettre en cours (non réparé)', surclick: rouvrir }),
      el('button', { type: 'button', classe: 'secondaire', texte: '✎ Modifier la description ou la photo', surclick: () => modifierDefaut(v, d, ici, termine) }),
      el('button', { type: 'button', classe: 'secondaire', texte: '🗑 Supprimer le défaut', surclick: supprimer })) : null;

    const panneau = fenetre(`${v.nom || v.id} · défaut`,
      el('p', {}, el('strong', { texte: d.commentaire || 'Sans description' })),
      el('p', { classe: 'aide-question', texte: `${FACES[d.face] || ''} · signalé le ${date(d.date)}${d.agent ? ` par ${d.agent}` : ''}` }),
      passe ? el('p', { classe: 'aide-question', texte: `Réparé le ${date(d.repareLe)}${d.reparePar ? ` (signalé par ${d.reparePar})` : ''}` }) : null,
      photo,
      passe || d.photo || d.photoLocale ? null : el('button', { type: 'button', classe: 'secondaire', texte: '📷 Ajouter une photo', surclick: () => ajouterPhoto(v, d, ici, termine) }),
      passe ? null : el('button', { type: 'button', classe: 'principal', texte: '✓ Signaler comme réparé', surclick: reparer }),
      admin,
      el('button', { type: 'button', classe: 'lien', texte: '← Retour au schéma', surclick: revenir }));
    if (d.photoLocale) photo.append(el('img', { classe: 'photo-apercu', alt: 'Photo du défaut', src: d.photoLocale }));
    else if (d.photo) afficherPhotoServeur(photo, d.photo);
    else photo.append(el('p', { classe: 'aide-question', texte: 'Pas de photo pour ce défaut.' }));
  }

  /** Ajout d'une photo à un défaut en cours qui n'en a pas (tout agent). */
  function ajouterPhoto(v, d, retour, termine) {
    let photo = '';
    const panneau = fenetre(`${v.nom || v.id} · photo du défaut`,
      el('p', { classe: 'aide-question', texte: d.commentaire || 'Sans description' }),
      champPhoto('Prendre ou choisir une photo', (p) => { photo = p; }),
      el('button', { type: 'button', classe: 'principal', texte: 'Enregistrer la photo', surclick: () => {
        if (!photo) { message(panneau, 'Choisissez d\'abord une photo.', 'erreur'); return; }
        if (!App.envoyerEvenement('exterieur', v.id, { defauts: [], repares: [], modifies: [{ id: d.id, photo }], commentaire: '' })) { message(panneau, 'Enregistrement impossible.', 'erreur'); return; }
        retouches[d.id] = { ...retouches[d.id], photoLocale: photo };
        termine();
      } }),
      el('button', { type: 'button', classe: 'lien', texte: 'Annuler', surclick: retour }));
  }

  /** Modification de la description et de la photo d'un défaut (administrateurs des véhicules). */
  function modifierDefaut(v, d, retour, termine) {
    const idC = id();
    const saisie = { commentaire: d.commentaire || '', photo: '', retirer: false };
    const actuelle = el('div', { classe: 'photo-defaut' });
    const retirerActuelle = el('button', { type: 'button', classe: 'lien', texte: 'Retirer la photo actuelle', hidden: !(d.photo || d.photoLocale),
      surclick: () => { saisie.retirer = true; retirerActuelle.hidden = true; afficher(); } });
    function afficher() {
      actuelle.textContent = '';
      if (saisie.retirer) actuelle.append(el('p', { classe: 'aide-question', texte: 'La photo actuelle sera retirée.' }));
      else if (d.photoLocale) actuelle.append(el('img', { classe: 'photo-apercu', alt: 'Photo du défaut', src: d.photoLocale }));
      else if (d.photo) afficherPhotoServeur(actuelle, d.photo);
      else actuelle.append(el('p', { classe: 'aide-question', texte: 'Pas de photo pour ce défaut.' }));
    }
    afficher();
    const panneau = fenetre(`${v.nom || v.id} · modifier le défaut`,
      el('div', { classe: 'champ' }, el('label', { for: idC, texte: 'Description' }),
        el('input', { id: idC, valeur: saisie.commentaire, placeholder: 'Rayure, impact, bosse…', surinput: (e) => { saisie.commentaire = e.target.value; } })),
      actuelle, retirerActuelle,
      champPhoto('Nouvelle photo (remplace l\'actuelle)', (p) => { saisie.photo = p; }),
      el('button', { type: 'button', classe: 'principal', texte: 'Enregistrer les modifications', surclick: () => {
        const m = { id: d.id, commentaire: saisie.commentaire };
        if (saisie.photo) m.photo = saisie.photo;
        else if (saisie.retirer) m.retirerPhoto = true;
        if (!App.envoyerEvenement('exterieur', v.id, { defauts: [], repares: [], modifies: [m], commentaire: '' })) { message(panneau, 'Enregistrement impossible.', 'erreur'); return; }
        retouches[d.id] = {
          ...retouches[d.id], commentaire: saisie.commentaire,
          ...(saisie.photo ? { photoLocale: saisie.photo, photoRetiree: false } : {}),
          ...(saisie.retirer && !saisie.photo ? { photoRetiree: true, photoLocale: '' } : {}),
        };
        termine();
      } }),
      el('button', { type: 'button', classe: 'lien', texte: 'Annuler', surclick: retour }));
  }

  /** Signalement d'un nouveau défaut à l'endroit touché. */
  function nouveauDefaut(v, d, revenir) {
    const idC = id();
    fenetre(`${v.nom || v.id} · nouveau défaut (${FACES[d.face]})`,
      el('div', { classe: 'champ' }, el('label', { for: idC, texte: 'Description' }),
        el('input', { id: idC, placeholder: 'Rayure, impact, bosse…', surinput: (e) => { d.commentaire = e.target.value; } })),
      champPhoto('Photo du défaut', (p) => { d.photo = p; }, d.photo),
      el('button', { type: 'button', classe: 'principal', texte: 'Enregistrer le défaut', surclick: () => {
        if (App.envoyerEvenement('exterieur', v.id, { defauts: [d], repares: [], commentaire: '' })) revenir();
      } }),
      el('button', { type: 'button', classe: 'lien', texte: 'Annuler', surclick: revenir }));
  }


  // ---------- Historique ----------
  const TYPES = { checklist: '📋 Check-list', plein: '⛽ Plein', garage: '🔧 Garage', nettoyage: '🧽 Nettoyage', exterieur: '🚐 Vérification extérieure' };

  function resume(e) {
    if (e.type === 'checklist') {
      const r = e.reponses || {};
      const morceaux = [];
      if (r.Kilométrage) morceaux.push(`${Number(r.Kilométrage).toLocaleString('fr-FR')} km`);
      if (r.Carburant) morceaux.push(`carburant ${r.Carburant}`);
      morceaux.push(e.anomalies && e.anomalies.length ? `${e.anomalies.length} anomalie(s)` : 'sans anomalie');
      return morceaux.join(' · ');
    }
    const d = e.detail || {};
    if (e.type === 'plein') return [d.km ? `${Number(d.km).toLocaleString('fr-FR')} km` : '', `carburant ${d.carburant}/8`, d.adblue ? 'AdBlue' : '', d.commentaire].filter(Boolean).join(' · ');
    if (e.type === 'garage') return [d.motif, d.commentaire].filter(Boolean).join(' · ');
    if (e.type === 'nettoyage') return [zonesNettoyage(d), d.commentaire].filter(Boolean).join(' · ');
    if (e.type === 'exterieur') return [`${(d.defauts || []).length} nouveau(x) défaut(s)`, (d.repares || []).length ? `${d.repares.length} réparé(s)` : '', (d.rouverts || []).length ? `${d.rouverts.length} remis en cours` : '', (d.supprimes || []).length ? `${d.supprimes.length} supprimé(s)` : '', (d.modifies || []).length ? `${d.modifies.length} modifié(s)` : '', d.commentaire].filter(Boolean).join(' · ');
    return '';
  }

  async function historique(v, info, etatV) {
    const panneau = fenetre(`${v.nom || v.id} · historique`, el('p', { classe: 'aide-question', texte: 'Chargement de l\'historique…' }), boutonRetour(v, info, etatV));
    let rep;
    try {
      rep = await App.appeler('historiqueVehicule', { vehicule: v.id });
    } catch (e) {
      message(panneau, 'Historique indisponible hors ligne.', 'erreur');
      return;
    }
    if (!fond || !document.contains(panneau)) return; // fenêtre fermée entre-temps
    const entrees = rep.ok ? rep.historique : [];
    const liste = el('ul', { classe: 'historique' });
    entrees.forEach((e) => {
      const ligne = el('li', { classe: `entree ${e.type}${e.anomalies && e.anomalies.length ? ' anomalie' : ''}` },
        el('span', { classe: 'entree-titre' }, el('strong', { texte: TYPES[e.type] || e.type }), el('span', { texte: `${date(e.date)} · ${e.agent}` })),
        el('span', { classe: 'entree-resume', texte: resume(e) }));
      if (e.type === 'checklist') {
        ligne.append(el('button', { type: 'button', classe: 'lien', texte: 'Voir le détail', surclick: () => voirCheckList(v, info, etatV, e) }));
      }
      // Passage au garage : étapes du départ et commentaires du mur.
      const suivi = e.type === 'garage' ? Departs.bloc(Departs.reference('V', v.id, e.saisie), { depart: e.depart, commentaires: e.commentaires, apres: () => historique(v, info, etatV) }) : null;
      if (suivi) ligne.append(suivi);
      liste.append(ligne);
    });
    fenetre(`${v.nom || v.id} · historique`,
      entrees.length ? liste : el('p', { texte: 'Aucun enregistrement pour ce véhicule.' }),
      boutonRetour(v, info, etatV));
  }

  // silhouette, FACES et afficherPhotoServeur sont aussi utilisés par le tableau de bord du parc (parc.js).
  /** Ouvre directement un écran d'action (menu Véhicules > Carburant, Carrosserie, Suivi mécanique). */
  function ouvrirAction(type, v, info, etatV, options) {
    const ecrans = { plein: pleins, exterieur, garage, nettoyage };
    if (ecrans[type]) ecrans[type](v, info, etatV, options);
    else ouvrir(v, info, etatV);
  }

  /** Fenêtre simple pour d'autres modules (ex. raison d'indisponibilité) ; apres() à la fermeture. */
  function dialogue(titre, contenu, apres) {
    const p = fenetre(titre, ...contenu);
    apresFermeture = apres || null;
    return p;
  }

  return { ouvrir, ouvrirAction, dialogue, proposerChecklist, fermer, silhouette, FACES, afficherPhotoServeur, detailDefaut, defautsDepuisHistorique, retoucher };
})();
