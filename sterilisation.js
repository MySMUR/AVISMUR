/**
 * Stérilisation (menu > Stérilisation ; backend : Sterilisation.gs).
 * Kits et plateaux stérilisés par la stérilisation centrale (ex. « SAMU- KIT ACCOUCHEMENT N°2 ») :
 *   - allers-retours : kit utilisé / ouvert / périmé → « à envoyer » → « en stérilisation » → réceptionné stérile ;
 *   - péremptions des kits stériles rangés (réserve, véhicules) : ✓ à jour, ⏳ bientôt, ⚠ périmé (jamais la couleur seule).
 *
 * Réception d'un kit : la caméra lit le code-barres de l'étiquette (N° d'emballage) et, en même temps, le texte de
 * l'étiquette (péremption, date de stérilisation, Id article, cycle, stérilisateur, nom) ; tout est proposé dans une
 * fenêtre modifiable avant d'enregistrer. Sur ordinateur : douchette pour le code-barres, dates écrites à la main.
 *
 * Hors ligne : kits gardés sur l'appareil, opérations envoyées par la file d'attente et appliquées tout de suite
 * à l'affichage (elles le restent jusqu'à ce que le serveur les renvoie).
 */
const Sterilisation = (() => {
  let zone;
  let App = {};
  let donnees = null; // réponse de lireSterilisation
  let erreur = '';
  let message = { texte: '', classe: '' };
  let filtre = ''; // emplacement affiché dans « Kits stériles » ('' : tous)
  let recherche = '';
  const CLE = 'avismur_sterilisation';
  const CLE_OPS = 'avismur_sterilisation_ops'; // opérations faites sur cet appareil, appliquées à l'affichage

  const MOTIFS = { utilise: 'Utilisé', ouvert: 'Emballage ouvert', perime: 'Périmé', abime: 'Emballage abîmé', autre: 'Autre' };
  const OPERATIONS = { reception: 'Réceptionné stérile', utilise: 'Signalé à envoyer', envoi: 'Envoyé à la stérilisation', deplacement: 'Déplacé', modification: 'Modifié', suppression: 'Supprimé' };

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
  const jourIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const dateFr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const joursEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
  const libelleEmplacement = (id) => ((donnees && donnees.emplacements) || []).find((e) => e.id === id)?.libelle || id || '—';
  const normaliser = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const estAdmin = () => Boolean(App.aDroit && App.aDroit('INVENTAIRES'));
  const nouvelId = () => `K${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  function ajouterMois(iso, mois) {
    const [a, m, j] = iso.split('-').map(Number);
    const d = new Date(Date.UTC(a, m - 1 + mois, 1));
    const dernier = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(j, dernier));
    return d.toISOString().slice(0, 10);
  }

  // ---------- État des kits : serveur + opérations locales ----------

  /** Même règle que le serveur (appliquerOperationSteril_, Sterilisation.gs). */
  function appliquer(kits, op) {
    let k = kits.find((x) => x.id === op.kit);
    if (!k) {
      if (op.operation !== 'reception') return;
      k = { id: op.kit, nom: op.nom || `Kit ${op.kit}`, idArticle: op.idArticle || '', validite: Number(op.validite) || 3 };
      kits.push(k);
    }
    const quand = op.le || new Date().toISOString();
    if (op.operation === 'reception') {
      if (op.nom) k.nom = op.nom;
      if (op.idArticle) k.idArticle = op.idArticle;
      if (op.validite) k.validite = Number(op.validite);
      Object.assign(k, { numEmb: op.numEmb || '', cycle: op.cycle || '', sterilisateur: op.sterilisateur || '', dateSte: op.dateSte || '',
        peremption: op.peremption, emplacement: op.emplacement || 'RESERVE', etat: 'sterile', motif: '', depuis: quand });
    } else if (op.operation === 'utilise') Object.assign(k, { etat: 'a-envoyer', motif: op.motif || 'utilise', depuis: quand });
    else if (op.operation === 'envoi') {
      const perime = k.peremption && k.peremption < jourIso();
      Object.assign(k, { etat: 'en-sterilisation', motif: k.motif || (perime ? 'perime' : ''), numEmb: '', cycle: '', sterilisateur: '', dateSte: '', peremption: '', emplacement: '', depuis: quand });
    } else if (op.operation === 'deplacement') Object.assign(k, { emplacement: op.emplacement, depuis: quand });
    else if (op.operation === 'modification') {
      if (op.nom) k.nom = op.nom;
      if (op.idArticle !== undefined) k.idArticle = op.idArticle;
      if (op.validite !== undefined) k.validite = Number(op.validite) || 0;
    } else if (op.operation === 'suppression') kits.splice(kits.indexOf(k), 1);
  }

  /** Opérations locales : retirées quand une lecture du serveur commencée après leur envoi les contient. */
  function opsLocales() {
    const ops = lire(CLE_OPS) || [];
    const enFile = new Set((App.fileAttente ? App.fileAttente() : []).filter((e) => e.action === 'enregistrerSterilisation').map((e) => e.id));
    let change = false;
    ops.forEach((o) => { if (!o.sortiLe && o.idFile && !enFile.has(o.idFile)) { o.sortiLe = Date.now(); change = true; } });
    if (change) ecrire(CLE_OPS, ops);
    return ops;
  }
  function kitsAffiches() {
    const kits = ((donnees && donnees.kits) || []).map((k) => ({ ...k }));
    opsLocales().forEach((o) => appliquer(kits, o));
    return kits;
  }

  function envoyer(op) {
    const ok = App.mettreEnFile({ action: 'enregistrerSterilisation', donnees: op, agent: App.agent() });
    if (!ok) return false;
    const file = App.fileAttente ? App.fileAttente() : [];
    const entree = [...file].reverse().find((e) => e.action === 'enregistrerSterilisation');
    const ops = lire(CLE_OPS) || [];
    ops.push({ ...op, le: new Date().toISOString(), idFile: entree ? entree.id : '' });
    ecrire(CLE_OPS, ops.slice(-200));
    setTimeout(() => { if (navigator.onLine) charger(); }, 5000); // relecture une fois parti
    return true;
  }

  async function charger() {
    erreur = '';
    const debut = Date.now();
    try {
      const rep = await App.appeler('lireSterilisation');
      if (!rep.ok) { erreur = rep.erreur || 'Lecture impossible'; rendre(); return; }
      donnees = rep;
      ecrire(CLE, rep);
      ecrire(CLE_OPS, opsLocales().filter((o) => !(o.sortiLe && o.sortiLe < debut)));
    } catch (e) {
      erreur = donnees ? 'Hors ligne : derniers kits connus sur cet appareil.' : 'Hors ligne et aucune donnée gardée sur cet appareil.';
    }
    rendre();
  }

  // ---------- Péremption ----------

  function etatPeremption(k) {
    if (!k.peremption) return { niveau: 'inconnu', symbole: '?', texte: 'Péremption non renseignée' };
    const j = joursEntre(jourIso(), k.peremption);
    const alerte = (donnees && donnees.alerteJours) || 14;
    if (j < 0) return { niveau: 'perime', symbole: '⚠', texte: `Périmé depuis le ${dateFr(k.peremption)}` };
    if (j === 0) return { niveau: 'perime', symbole: '⚠', texte: 'Périmé ce soir' };
    if (j <= alerte) return { niveau: 'proche', symbole: '⏳', texte: `Périme dans ${j} j (${dateFr(k.peremption)})` };
    return { niveau: 'ok', symbole: '✓', texte: `Stérile jusqu'au ${dateFr(k.peremption)}` };
  }
  const aEnvoyer = (k) => k.etat === 'a-envoyer' || (k.etat === 'sterile' && etatPeremption(k).niveau === 'perime');

  // ---------- Lecture de l'étiquette ----------

  const CONFUSIONS = { 4: '1', 9: '0' };

  /** Champs trouvés dans le texte lu sur l'étiquette (tolérant aux erreurs de lecture : é → e, O → 0…). */
  function analyserEtiquette(brut) {
    const texte = String(brut || '');
    const plat = normaliser(texte).replace(/[|]/g, '1');
    const r = {};
    const date = (j, m, a) => {
      const an = a.length === 2 ? `20${a}` : a;
      const iso = `${an}-${String(m).padStart(2, '0')}-${String(j).padStart(2, '0')}`;
      const d = new Date(`${iso}T12:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso && Number(an) >= 2020 && Number(an) <= 2040 ? iso : '';
    };
    const motifDate = '(\\d{1,2})\\s?[/.-]\\s?(\\d{1,2})\\s?[/.-]\\s?(\\d{4})';
    const mois = plat.match(/\b(\d{1,2})\s?mois\b/);
    if (mois) r.validite = Number(mois[1]);
    // Dates brutes, avec ce qui les précède (« sté : », « mption : »).
    const brutes = [...plat.matchAll(new RegExp(motifDate, 'g'))].map((m) => {
      const avant = plat.slice(Math.max(0, m.index - 12), m.index);
      return { j: m[1], m: m[2], a: m[3], type: /mption/.test(avant) ? 'perem' : /st\S{0,2}\s?[:.;]?\s?$/.test(avant) ? 'ste' : '' };
    });
    // Le gras de l'étiquette fait lire 4 pour 1 et 9 pour 0 : variantes corrigées de chaque date.
    const variantes = (b) => {
      const brut = `${b.j.padStart(2, '0')}|${b.m.padStart(2, '0')}|${b.a}`;
      const pos = [...brut].map((c, i) => (CONFUSIONS[c] ? i : -1)).filter((i) => i >= 0).slice(0, 8);
      const res = [];
      for (let masque = 0; masque < (1 << pos.length); masque += 1) {
        const t = [...brut];
        pos.forEach((p, k) => { if (masque & (1 << k)) t[p] = CONFUSIONS[t[p]]; });
        const [j, m, a] = t.join('').split('|');
        const iso = date(j, m, a);
        if (iso && !res.some((x) => x.iso === iso)) res.push({ iso, corrections: [...Array(pos.length).keys()].filter((k) => masque & (1 << k)).length });
      }
      return res.sort((x, y) => x.corrections - y.corrections);
    };
    const ste = brutes.filter((b) => b.type === 'ste');
    const perem = brutes.filter((b) => b.type === 'perem');
    // Contrôle de cohérence : péremption = date de stérilisation + validité (3 mois par défaut).
    const validite = r.validite || 3;
    let meilleur = null;
    (ste.length ? ste : brutes).forEach((bs) => (perem.length ? perem : brutes).forEach((bp) => {
      if (bs === bp) return;
      variantes(bs).forEach((vs) => variantes(bp).forEach((vp) => {
        if (ajouterMois(vs.iso, validite) !== vp.iso) return;
        const cout = vs.corrections + vp.corrections;
        if (!meilleur || cout < meilleur.cout) meilleur = { cout, ste: vs.iso, perem: vp.iso };
      }));
    }));
    if (meilleur) {
      r.dateSte = meilleur.ste;
      r.peremption = meilleur.perem;
      r.coherent = true; // les deux dates se confirment l'une l'autre
    } else {
      const sans = (b) => date(b.j, b.m, b.a);
      if (perem.length) r.peremption = sans(perem[0]);
      if (ste.length) r.dateSte = sans(ste[0]);
      // Repli : deux dates sur l'étiquette, la plus tardive est la péremption.
      const toutes = brutes.map(sans).filter(Boolean).sort();
      if (!r.peremption && toutes.length >= 2 && toutes[toutes.length - 1] !== toutes[0]) r.peremption = toutes[toutes.length - 1];
      if (!r.dateSte && toutes.length >= 2 && toutes[0] !== r.peremption) r.dateSte = toutes[0];
      if (!r.peremption) delete r.peremption;
      if (!r.dateSte) delete r.dateSte;
    }
    const id = plat.match(/id\s?art\w*\s?[:.;]?\s?(\d{3,8})/);
    if (id) r.idArticle = id[1];
    const emb = plat.match(/emb\w*\s?[:.;]?\s?(\d{5,10})/);
    if (emb) r.numEmb = emb[1];
    const cycle = plat.match(/cycle\s?n?\W{0,3}\s?(\d{3,8})/);
    if (cycle) r.cycle = cycle[1];
    const steri = plat.match(/ster[i1l]\s?(\d{1,3})\b/);
    if (steri) r.sterilisateur = `STERI ${steri[1].padStart(2, '0')}`;
    // Nom : les lignes entre « <CH AVIGNON> » et « UNITÉS DE SOINS ».
    const lignes = texte.split('\n').map((l) => l.trim()).filter(Boolean);
    const iDebut = lignes.findIndex((l) => /avignon/i.test(l));
    const iFin = lignes.findIndex((l, i) => i > iDebut && /unit|soins|steri|cycle/i.test(normaliser(l)));
    if (iDebut >= 0 && iFin > iDebut + 1) {
      const nom = lignes.slice(iDebut + 1, iFin).join(' ').replace(/[^\p{L}\d°\s'-]/gu, ' ').split(/\s+/)
        .filter((m) => m.length > 1).join(' ').trim(); // miettes de lecture (« 3 », « s ») écartées
      if (nom.length >= 4) r.nom = nom.toUpperCase();
    }
    return r;
  }

  async function moteurOcr() {
    if (!window.Tesseract) {
      await new Promise((ok, ko) => {
        const sc = document.createElement('script');
        sc.src = 'lib/ocr/tesseract.min.js?v=1';
        sc.onload = ok;
        sc.onerror = () => ko(new Error('moteur de lecture indisponible'));
        document.head.append(sc);
      });
    }
    const base = new URL('lib/ocr/', location.href).href;
    const moteur = await window.Tesseract.createWorker('eng', 1, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base, gzip: true });
    await moteur.setParameters({ tessedit_pageseg_mode: '6' });
    return moteur;
  }
  function chargerZxing() {
    if (window.ZXing) return Promise.resolve();
    if (!chargerZxing.attente) {
      chargerZxing.attente = new Promise((ok, ko) => {
        const sc = document.createElement('script');
        sc.src = 'lib/zxing.min.js?v=1';
        sc.onload = ok;
        sc.onerror = () => { chargerZxing.attente = null; sc.remove(); ko(new Error('lecteur indisponible')); };
        document.head.append(sc);
      });
    }
    return chargerZxing.attente;
  }
  /** N° d'emballage lu sur le code-barres (lecteur du téléphone, sinon lecteur embarqué) ; '' si rien. */
  async function lireCodeBarres(video, etat) {
    try {
      if (!etat.det && 'BarcodeDetector' in window) {
        const voulus = ['code_128', 'code_39', 'code_93', 'codabar', 'itf', 'ean_13', 'ean_8'];
        const formats = BarcodeDetector.getSupportedFormats ? (await BarcodeDetector.getSupportedFormats()).filter((f) => voulus.includes(f)) : voulus;
        if (formats.length) etat.det = new BarcodeDetector({ formats });
      }
      let textes = [];
      if (etat.det) textes = (await etat.det.detect(video)).map((c) => String(c.rawValue || ''));
      else {
        await chargerZxing();
        const toile = document.createElement('canvas');
        const k = Math.min(1, 1280 / video.videoWidth);
        toile.width = Math.round(video.videoWidth * k);
        toile.height = Math.round(video.videoHeight * k);
        toile.getContext('2d').drawImage(video, 0, 0, toile.width, toile.height);
        try {
          const image = new window.ZXing.BinaryBitmap(new window.ZXing.HybridBinarizer(new window.ZXing.HTMLCanvasElementLuminanceSource(toile)));
          const indices = new Map([[window.ZXing.DecodeHintType.TRY_HARDER, true]]);
          textes = [new window.ZXing.MultiFormatOneDReader(indices).decode(image, indices).getText()];
        } catch (e) { /* pas de code-barres sur cette image */ }
      }
      return textes.map((t) => t.replace(/\D/g, '')).find((t) => t.length >= 5 && t.length <= 12) || '';
    } catch (e) { return ''; }
  }

  /**
   * Caméra en direct sur l'étiquette : code-barres (N° d'emballage) et texte (péremption…) lus en même temps.
   * Se ferme seule quand le N° d'emballage et la péremption sont sûrs (péremption lue 2 fois à l'identique).
   * Résout les champs lus ({} si rien), ou null si l'utilisateur ferme.
   */
  function lireEtiquette() {
    return new Promise((ok) => {
      let flux = null;
      let moteur = null;
      let fini = false;
      let torche = false;
      const lu = {};
      let numEmbTexte = '';
      const votes = {}; // champ → { valeur → nombre de lectures }
      const etatCode = {};
      const video = el('video', { playsinline: '', muted: '', autoplay: '' });
      video.muted = true;
      const aide = el('p', { classe: 'inv-scan-aide', role: 'status', texte: 'Ouverture de la caméra…' });
      const liste = el('ul', { classe: 'ste-lus', 'aria-live': 'polite' });
      const LIBELLES = [['numEmb', 'Code-barres (N° d\'emballage)'], ['peremption', 'Péremption'], ['dateSte', 'Date de stérilisation'], ['idArticle', 'Id article']];
      const majListe = () => {
        liste.replaceChildren(...LIBELLES.map(([c, l]) => el('li', { classe: lu[c] ? 'ste-lu' : '' },
          el('span', { 'aria-hidden': 'true', texte: lu[c] ? '✓ ' : '… ' }), `${l} : `, el('strong', { texte: lu[c] ? (/date|peremption/i.test(c) ? dateFr(lu[c]) : lu[c]) : 'en lecture' }))));
      };
      majListe();
      const fin = (valeur) => {
        if (fini) return;
        fini = true;
        document.removeEventListener('keydown', touche);
        if (flux) flux.getTracks().forEach((t) => t.stop());
        if (moteur) moteur.terminate();
        voile.remove();
        ok(valeur);
      };
      const touche = (e) => { if (e.key === 'Escape') fin(null); };
      const boutonLumiere = el('button', { type: 'button', classe: 'cfg-bouton secondaire', 'aria-pressed': 'false', texte: '💡 Lumière',
        surclick: async () => {
          const piste = flux && flux.getVideoTracks()[0];
          try {
            if (!piste || (piste.getCapabilities && !piste.getCapabilities().torch)) throw new Error('pas de lampe');
            await piste.applyConstraints({ advanced: [{ torch: !torche }] });
            torche = !torche;
            boutonLumiere.setAttribute('aria-pressed', String(torche));
          } catch (e) { boutonLumiere.disabled = true; boutonLumiere.textContent = 'Pas de lumière'; }
        } });
      const voile = el('div', { classe: 'inv-scan-voile ste-lecture', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Lecture de l\'étiquette de stérilisation' },
        el('div', { classe: 'inv-scan-cadre-video' }, video, el('div', { classe: 'ste-cadre', 'aria-hidden': 'true' })),
        aide, liste,
        el('div', { classe: 'inv-lot-proposition-actions' }, boutonLumiere,
          el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Continuer avec ce qui est lu', surclick: () => fin({ numEmb: numEmbTexte, ...lu }) }),
          el('button', { type: 'button', classe: 'cfg-bouton secondaire inv-scan-fermer', texte: 'Fermer', surclick: () => fin(null) })));
      document.body.append(voile);
      document.addEventListener('keydown', touche);
      const voter = (champ, valeur, seuil) => {
        if (!valeur || lu[champ]) return;
        votes[champ] = votes[champ] || {};
        votes[champ][valeur] = (votes[champ][valeur] || 0) + 1;
        if (votes[champ][valeur] >= seuil) lu[champ] = valeur;
      };
      (async () => {
        try { flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false }); } catch (e) { fin({}); return; }
        if (fini) { flux.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = flux;
        aide.textContent = 'Cadrez toute l\'étiquette blanche, code-barres compris.';
        moteurOcr().then((m) => { if (fini) m.terminate(); else moteur = m; })
          .catch(() => { if (!fini) aide.textContent = 'Lecture du texte indisponible : seul le code-barres sera lu.'; });
        while (!fini) {
          if (video.readyState < 2 || !video.videoWidth) { await new Promise((r) => setTimeout(r, 200)); continue; }
          if (!lu.numEmb) {
            const code = await lireCodeBarres(video, etatCode);
            if (code) { lu.numEmb = code; if (App.vibrer) App.vibrer(); }
          }
          if (moteur && !fini) {
            try {
              const k = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
              const toile = document.createElement('canvas');
              toile.width = Math.round(video.videoWidth * k);
              toile.height = Math.round(video.videoHeight * k);
              const g = toile.getContext('2d');
              g.filter = 'grayscale(1) contrast(1.4)';
              g.drawImage(video, 0, 0, toile.width, toile.height);
              const r = analyserEtiquette((await moteur.recognize(toile)).data.text);
              voter('peremption', r.peremption, r.coherent ? 1 : 2); // deux dates cohérentes : sûres dès la 1re lecture
              voter('dateSte', r.dateSte, r.coherent ? 1 : 2);
              voter('idArticle', r.idArticle, 2);
              if (r.numEmb) numEmbTexte = r.numEmb; // lu en texte (4 et 1 confondus) : seulement si le code-barres ne passe pas
              ['cycle', 'sterilisateur', 'nom', 'validite'].forEach((c) => { if (r[c] && !lu[c]) lu[c] = r[c]; });
            } catch (e) { /* image pas exploitable */ }
          } else await new Promise((r) => setTimeout(r, 250));
          if (fini) return;
          majListe();
          if (lu.numEmb && lu.peremption) { fin({ ...lu }); return; }
        }
      })();
    });
  }

  /** Ordinateur : N° d'emballage à la douchette. Résout le numéro, '' si fermé. */
  function lireDouchette() {
    return new Promise((ok) => {
      const fin = (v) => { document.removeEventListener('keydown', touche); voile.remove(); ok(v); };
      const touche = (e) => { if (e.key === 'Escape') fin(''); };
      const bloc = Scannette.champ((t) => fin(String(t).replace(/\D/g, '')), 'Scannez le code-barres de l\'étiquette de stérilisation avec la douchette.');
      const voile = el('div', { classe: 'inv-scan-voile inv-lot-fenetre', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Scanner l\'étiquette' },
        el('div', { classe: 'inv-lot-fenetre-corps' }, el('h2', { texte: 'Étiquette de stérilisation' }), bloc,
          el('div', { classe: 'inv-lot-proposition-actions' },
            el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Saisir à la main', surclick: () => fin('-') }),
            el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Fermer', surclick: () => fin('') }))));
      document.body.append(voile);
      document.addEventListener('keydown', touche);
      Scannette.focusChamp(voile);
    });
  }

  /** Lecture de l'étiquette (caméra ou douchette) puis fenêtre de réception. kitPrevu : kit dont on réceptionne le retour. */
  async function receptionner(kitPrevu = null) {
    let lu = {};
    if (Scannette.ordinateur()) {
      const code = await lireDouchette();
      if (!code) return;
      if (code !== '-') lu.numEmb = code;
    } else if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const r = await lireEtiquette();
      if (r === null) return;
      lu = r;
    }
    fenetreReception(lu, kitPrevu);
  }

  // ---------- Fenêtres ----------

  function fenetre(titre, corps, actions) {
    const fermer = () => { document.removeEventListener('keydown', touche); voile.remove(); };
    const touche = (e) => { if (e.key === 'Escape') fermer(); };
    const voile = el('div', { classe: 'inv-scan-voile inv-lot-fenetre', role: 'dialog', 'aria-modal': 'true', 'aria-label': titre },
      el('div', { classe: 'inv-lot-fenetre-corps ste-fenetre', tabindex: '-1' }, el('h2', { texte: titre }), corps,
        el('div', { classe: 'inv-lot-proposition-actions' }, actions(fermer))));
    document.body.append(voile);
    document.addEventListener('keydown', touche);
    voile.querySelector('.ste-fenetre').focus();
    return fermer;
  }
  const champ = (libelle, entree, aide) => el('label', { classe: 'ste-champ' }, el('span', { texte: libelle }), entree, aide ? el('small', { texte: aide }) : null);
  const choixEmplacement = (valeur) => el('select', {}, ((donnees && donnees.emplacements) || []).map((e) => {
    const o = el('option', { value: e.id, texte: e.libelle });
    if (e.id === valeur) o.selected = true;
    return o;
  }));

  /** Fenêtre de réception : champs lus, modifiables ; kit existant ou nouveau. */
  function fenetreReception(lu, kitPrevu) {
    const kits = kitsAffiches();
    const deja = lu.numEmb && kits.find((k) => k.etat === 'sterile' && k.numEmb === lu.numEmb);
    if (deja) {
      message = { texte: `Cette étiquette (N° ${lu.numEmb}) est déjà enregistrée : ${deja.nom}.`, classe: 'info' };
      rendre();
      ouvrirKit(deja.id);
      return;
    }
    const parId = lu.idArticle && kits.find((k) => k.idArticle === lu.idArticle);
    const parNom = lu.nom && kits.find((k) => normaliser(k.nom) === normaliser(lu.nom));
    const propose = kitPrevu || parId || parNom || null;
    const choixKit = el('select', {},
      el('option', { value: '', texte: '+ Nouveau kit' }),
      [...kits].sort((a, b) => (a.etat === 'en-sterilisation' ? 0 : 1) - (b.etat === 'en-sterilisation' ? 0 : 1) || a.nom.localeCompare(b.nom))
        .map((k) => el('option', { value: k.id, texte: `${k.nom}${k.idArticle ? ` (${k.idArticle})` : ''}${k.etat === 'en-sterilisation' ? ' · en stérilisation' : ''}`, selected: propose && propose.id === k.id })));
    const nom = el('input', { type: 'text', maxlength: '120', valeur: (propose && propose.nom) || lu.nom || '', placeholder: 'SAMU- KIT ACCOUCHEMENT N°2' });
    const idArticle = el('input', { type: 'text', inputmode: 'numeric', maxlength: '10', valeur: (propose && propose.idArticle) || lu.idArticle || '' });
    const blocNouveau = el('div', { classe: 'ste-nouveau' }, champ('Nom du kit', nom), champ('Id article', idArticle, 'Il désigne le kit : il ne change pas d\'une stérilisation à l\'autre.'));
    const majNouveau = () => { blocNouveau.hidden = Boolean(choixKit.value); };
    choixKit.addEventListener('change', majNouveau);
    majNouveau();
    const numEmb = el('input', { type: 'text', inputmode: 'numeric', maxlength: '12', valeur: lu.numEmb || '' });
    const dateSte = el('input', { type: 'date', valeur: lu.dateSte || '' });
    const peremption = el('input', { type: 'date', valeur: lu.peremption || '' });
    const cycle = el('input', { type: 'text', maxlength: '20', valeur: lu.cycle || '' });
    const sterilisateur = el('input', { type: 'text', maxlength: '20', valeur: lu.sterilisateur || '' });
    const emplacement = choixEmplacement((kitPrevu && kitPrevu.emplacement) || (propose && propose.etat === 'en-sterilisation' ? '' : propose && propose.emplacement) || 'RESERVE');
    const erreurTexte = el('p', { classe: 'inv-lots-message', role: 'alert' });
    // Péremption manquante : date de stérilisation + validité du kit (3 mois par défaut).
    dateSte.addEventListener('change', () => {
      if (peremption.value || !dateSte.value) return;
      const k = kits.find((x) => x.id === choixKit.value);
      peremption.value = ajouterMois(dateSte.value, (k && k.validite) || lu.validite || 3);
    });
    const corps = el('div', { classe: 'ste-formulaire' },
      lu.numEmb || lu.peremption ? el('p', { classe: 'ste-note', texte: 'Lu sur l\'étiquette : vérifiez avant de valider.' })
        : el('p', { classe: 'ste-note', texte: 'Rien n\'a été lu : complétez à la main.' }),
      champ('Kit', choixKit), blocNouveau,
      champ('N° d\'emballage', numEmb, 'Le numéro du code-barres.'),
      el('div', { classe: 'ste-deux' }, champ('Date de stérilisation', dateSte), champ('Péremption', peremption)),
      el('div', { classe: 'ste-deux' }, champ('Cycle', cycle), champ('Stérilisateur', sterilisateur)),
      champ('Rangé', emplacement), erreurTexte);
    const valider = (fermer, suivant) => {
      if (!peremption.value) { erreurTexte.textContent = 'La date de péremption est obligatoire.'; peremption.focus(); return; }
      if (dateSte.value && dateSte.value > peremption.value) { erreurTexte.textContent = 'La date de stérilisation est après la péremption.'; dateSte.focus(); return; }
      if (!choixKit.value && !nom.value.trim()) { erreurTexte.textContent = 'Donnez le nom du kit.'; nom.focus(); return; }
      const idA = idArticle.value.replace(/\D/g, '');
      let kit = choixKit.value;
      if (!kit) {
        const meme = idA && kits.find((k) => k.idArticle === idA);
        kit = meme ? meme.id : (idA || nouvelId());
      }
      const op = { operation: 'reception', kit, numEmb: numEmb.value.replace(/\D/g, ''), dateSte: dateSte.value, peremption: peremption.value,
        cycle: cycle.value.trim(), sterilisateur: sterilisateur.value.trim(), emplacement: emplacement.value };
      if (!choixKit.value) Object.assign(op, { nom: nom.value.trim(), idArticle: idA, validite: lu.validite || 3 });
      if (!envoyer(op)) return;
      fermer();
      message = { texte: `${choixKit.value ? kits.find((k) => k.id === choixKit.value).nom : op.nom} : réceptionné stérile (${libelleEmplacement(op.emplacement)}).`, classe: 'succes' };
      rendre();
      if (suivant) receptionner();
    };
    fenetre('Réception d\'un kit stérile', corps, (fermer) => [
      el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Annuler', surclick: fermer }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Valider', surclick: () => valider(fermer, false) }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Valider et scanner le suivant', surclick: () => valider(fermer, true) })]);
  }

  /** Envoi à la stérilisation : les kits à envoyer, cochés d'office. */
  function fenetreEnvoi(preselection = null) {
    const kits = kitsAffiches();
    const candidats = kits.filter((k) => k.etat !== 'en-sterilisation')
      .sort((a, b) => (aEnvoyer(b) ? 1 : 0) - (aEnvoyer(a) ? 1 : 0) || a.nom.localeCompare(b.nom));
    if (!candidats.length) { message = { texte: 'Aucun kit à envoyer.', classe: 'info' }; rendre(); return; }
    const cases = candidats.map((k) => {
      const c = el('input', { type: 'checkbox', value: k.id });
      c.checked = preselection ? preselection.includes(k.id) : aEnvoyer(k);
      const e = etatPeremption(k);
      const detail = k.etat === 'a-envoyer' ? MOTIFS[k.motif] || 'À envoyer' : `${e.symbole} ${e.texte}`;
      return el('label', { classe: 'ste-case' }, c, el('span', {}, el('strong', { texte: k.nom }), el('small', { texte: ` · ${detail}${k.emplacement ? ` · ${libelleEmplacement(k.emplacement)}` : ''}` })));
    });
    fenetre('Envoi à la stérilisation', el('div', { classe: 'ste-formulaire' },
      el('p', { classe: 'ste-note', texte: 'Cochez les kits qui partent à la stérilisation.' }), cases), (fermer) => [
      el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Annuler', surclick: fermer }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Envoyer', surclick: () => {
        const choisis = cases.map((l) => l.querySelector('input')).filter((c) => c.checked).map((c) => c.value);
        if (!choisis.length) return;
        if (!choisis.every((id) => envoyer({ operation: 'envoi', kit: id }))) return;
        fermer();
        message = { texte: `${choisis.length} kit${choisis.length > 1 ? 's' : ''} envoyé${choisis.length > 1 ? 's' : ''} à la stérilisation.`, classe: 'succes' };
        rendre();
      } })]);
  }

  /** Fiche d'un kit : état, historique, actions. */
  function ouvrirKit(id) {
    const k = kitsAffiches().find((x) => x.id === id);
    if (!k) return;
    const e = etatPeremption(k);
    const histo = ((donnees && donnees.mouvements) || []).filter((m) => m.kit === id).slice(0, 15);
    const infos = el('dl', { classe: 'ste-infos' }, [
      ['État', k.etat === 'sterile' ? `${e.symbole} ${e.texte}` : k.etat === 'en-sterilisation' ? `En stérilisation depuis le ${dateFr(k.depuis)}` : `À envoyer : ${MOTIFS[k.motif] || '—'}`],
      ...(k.etat === 'sterile' ? [['Rangé', libelleEmplacement(k.emplacement)], ['N° d\'emballage', k.numEmb || '—'], ['Stérilisé le', `${dateFr(k.dateSte) || '—'}${k.cycle ? ` · cycle ${k.cycle}` : ''}${k.sterilisateur ? ` · ${k.sterilisateur}` : ''}`]] : []),
      ['Id article', k.idArticle || '—'], ['Validité', k.validite ? `${k.validite} mois` : '—'],
    ].flatMap(([t, d]) => [el('dt', { texte: t }), el('dd', { texte: d })]));
    const corps = el('div', { classe: 'ste-formulaire' }, infos,
      histo.length ? el('details', {}, el('summary', { texte: `Historique (${histo.length})` }),
        el('ul', { classe: 'ste-journal' }, histo.map((m) => el('li', { texte: `${dateFr(m.le)} · ${OPERATIONS[m.operation] || m.operation}${m.detail && m.detail.motif ? ` (${MOTIFS[m.detail.motif] || m.detail.motif})` : ''}${m.detail && m.detail.emplacement ? ` → ${libelleEmplacement(m.detail.emplacement)}` : ''} · ${m.par}` })))) : null);
    let fermerFiche = null;
    const action = (texte, f, classe = 'cfg-bouton') => el('button', { type: 'button', classe, texte, surclick: () => { fermerFiche(); f(); } });
    fermerFiche = fenetre(k.nom, corps, (fermer) => [
      k.etat === 'sterile' ? action('Utilisé / à envoyer', () => fenetreUtilise(k)) : null,
      k.etat === 'sterile' ? action('Déplacer', () => fenetreDeplacer(k)) : null,
      k.etat !== 'en-sterilisation' ? action('Envoyer à la stérilisation', () => fenetreEnvoi([k.id])) : null,
      k.etat === 'en-sterilisation' ? action('Réceptionner (scanner l\'étiquette)', () => receptionner(k)) : null,
      estAdmin() ? action('Modifier', () => fenetreModifier(k), 'cfg-bouton secondaire') : null,
      el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Fermer', surclick: fermer })]);
  }

  function fenetreUtilise(k) {
    const motif = el('select', {}, Object.entries(MOTIFS).filter(([c]) => c !== 'perime' || etatPeremption(k).niveau === 'perime').map(([c, l]) => el('option', { value: c, texte: l })));
    fenetre(`${k.nom} : à envoyer`, el('div', { classe: 'ste-formulaire' }, champ('Pourquoi ?', motif)), (fermer) => [
      el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Annuler', surclick: fermer }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Valider', surclick: () => {
        if (!envoyer({ operation: 'utilise', kit: k.id, motif: motif.value })) return;
        fermer();
        message = { texte: `${k.nom} : à envoyer à la stérilisation.`, classe: 'succes' };
        rendre();
      } })]);
  }

  function fenetreDeplacer(k) {
    const choix = choixEmplacement(k.emplacement);
    fenetre(`Déplacer ${k.nom}`, el('div', { classe: 'ste-formulaire' }, champ('Rangé', choix)), (fermer) => [
      el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Annuler', surclick: fermer }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Valider', surclick: () => {
        if (choix.value === k.emplacement) { fermer(); return; }
        if (!envoyer({ operation: 'deplacement', kit: k.id, emplacement: choix.value })) return;
        fermer();
        message = { texte: `${k.nom} : rangé ${libelleEmplacement(choix.value)}.`, classe: 'succes' };
        rendre();
      } })]);
  }

  function fenetreModifier(k) {
    const nom = el('input', { type: 'text', maxlength: '120', valeur: k.nom });
    const idArticle = el('input', { type: 'text', inputmode: 'numeric', maxlength: '10', valeur: k.idArticle || '' });
    const validite = el('input', { type: 'number', min: '1', max: '60', valeur: String(k.validite || 3) });
    fenetre(`Modifier ${k.nom}`, el('div', { classe: 'ste-formulaire' }, champ('Nom', nom), champ('Id article', idArticle), champ('Validité (mois)', validite)), (fermer) => [
      el('button', { type: 'button', classe: 'cfg-bouton secondaire ste-danger', texte: 'Supprimer le kit', surclick: () => {
        if (!confirm(`Supprimer définitivement ${k.nom} ?`)) return;
        if (!envoyer({ operation: 'suppression', kit: k.id })) return;
        fermer();
        message = { texte: `${k.nom} supprimé.`, classe: 'succes' };
        rendre();
      } }),
      el('button', { type: 'button', classe: 'cfg-bouton secondaire', texte: 'Annuler', surclick: fermer }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Enregistrer', surclick: () => {
        if (!nom.value.trim()) { nom.focus(); return; }
        if (!envoyer({ operation: 'modification', kit: k.id, nom: nom.value.trim(), idArticle: idArticle.value.replace(/\D/g, ''), validite: Number(validite.value) || 3 })) return;
        fermer();
        rendre();
      } })]);
  }

  /** Scan d'une étiquette pour retrouver un kit déjà enregistré (sinon : réception). */
  async function trouverParScan() {
    let code = '';
    if (Scannette.ordinateur()) code = await lireDouchette();
    else {
      const r = await lireEtiquette();
      if (r === null) return;
      code = r.numEmb || '';
      if (!code) { fenetreReception(r, null); return; }
      const k = kitsAffiches().find((x) => x.numEmb === code);
      if (k) ouvrirKit(k.id);
      else fenetreReception(r, null);
      return;
    }
    if (!code || code === '-') return;
    const k = kitsAffiches().find((x) => x.numEmb === code);
    if (k) ouvrirKit(k.id);
    else fenetreReception({ numEmb: code }, null);
  }

  // ---------- Page ----------

  function ligneKit(k, detail, symbole, niveau) {
    return el('li', {}, el('button', { type: 'button', classe: `ste-kit ste-${niveau}`, surclick: () => ouvrirKit(k.id) },
      el('span', { classe: 'ste-symbole', 'aria-hidden': 'true', texte: symbole }),
      el('span', { classe: 'ste-kit-texte' }, el('strong', { texte: k.nom }), el('small', { texte: detail }))));
  }

  function rendre() {
    if (!zone || zone.hidden) return;
    zone.innerHTML = '';
    zone.append(el('h1', { texte: 'Stérilisation' }),
      el('p', { classe: 'consigne', texte: 'Kits stériles : péremptions et allers-retours à la stérilisation' }));
    if (message.texte) zone.append(el('p', { classe: `message ${message.classe}`, role: 'status', texte: message.texte }));
    if (erreur) zone.append(el('p', { classe: `message ${donnees ? 'info' : 'erreur'}`, role: 'status', texte: erreur }));
    if (!donnees) { if (!erreur) zone.append(el('p', { classe: 'message', texte: 'Chargement…' })); return; }

    const kits = kitsAffiches();
    const q = normaliser(recherche);
    const garde = (k) => !q || normaliser(`${k.nom} ${k.idArticle} ${k.numEmb}`).includes(q);
    const envoyes = (App.fileAttente ? App.fileAttente() : []).filter((x) => x.action === 'enregistrerSterilisation').length;

    zone.append(el('div', { classe: 'ste-actions' },
      el('button', { type: 'button', classe: 'cfg-bouton ste-principal', texte: '📷 Réceptionner un kit stérile', surclick: () => receptionner() }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Envoyer à la stérilisation', surclick: () => fenetreEnvoi() })));
    const champRecherche = el('input', { type: 'search', classe: 'ste-recherche', placeholder: 'Nom, Id article ou N° d\'emballage', 'aria-label': 'Rechercher un kit', valeur: recherche,
      surinput: (e) => { recherche = e.target.value; const pos = e.target.selectionStart; rendre(); const c = zone.querySelector('.ste-recherche'); if (c) { c.focus(); c.setSelectionRange(pos, pos); } } });
    zone.append(el('div', { classe: 'ste-barre' }, champRecherche,
      el('button', { type: 'button', classe: 'cfg-bouton secondaire', 'aria-label': 'Scanner une étiquette pour retrouver le kit', title: 'Scanner une étiquette', texte: '▥ Scanner', surclick: trouverParScan })));
    if (envoyes) zone.append(el('p', { classe: 'reg-dernier', texte: `${envoyes} opération${envoyes > 1 ? 's' : ''} en attente du réseau.` }));

    // À envoyer : utilisés, ouverts… et stériles périmés.
    const listeAEnvoyer = kits.filter((k) => aEnvoyer(k) && garde(k)).sort((a, b) => a.nom.localeCompare(b.nom));
    zone.append(el('section', { classe: 'reg-bloc' },
      el('h2', { texte: `À envoyer à la stérilisation (${listeAEnvoyer.length})` }),
      listeAEnvoyer.length ? el('ul', { classe: 'ste-liste' }, listeAEnvoyer.map((k) => (k.etat === 'a-envoyer'
        ? ligneKit(k, `${MOTIFS[k.motif] || 'À envoyer'} depuis le ${dateFr(k.depuis)}`, '↻', 'envoyer')
        : ligneKit(k, `${etatPeremption(k).texte} · ${libelleEmplacement(k.emplacement)}`, '⚠', 'perime'))))
        : el('p', { classe: 'ste-vide', texte: 'Aucun kit à envoyer.' })));

    // En stérilisation.
    const partis = kits.filter((k) => k.etat === 'en-sterilisation' && garde(k)).sort((a, b) => String(a.depuis).localeCompare(String(b.depuis)));
    zone.append(el('section', { classe: 'reg-bloc' },
      el('h2', { texte: `En stérilisation (${partis.length})` }),
      partis.length ? el('ul', { classe: 'ste-liste' }, partis.map((k) => {
        const j = k.depuis ? joursEntre(String(k.depuis).slice(0, 10), jourIso()) : 0;
        return ligneKit(k, `Envoyé le ${dateFr(k.depuis)} (${j} j)${k.motif ? ` · ${MOTIFS[k.motif] || k.motif}` : ''}`, '⇄', 'parti');
      })) : el('p', { classe: 'ste-vide', texte: 'Aucun kit en stérilisation.' })));

    // Kits stériles, par date de péremption.
    const steriles = kits.filter((k) => k.etat === 'sterile' && !aEnvoyer(k) && garde(k));
    const emplacementsPresents = [...new Set(steriles.map((k) => k.emplacement))];
    if (filtre && !emplacementsPresents.includes(filtre)) filtre = '';
    const visibles = steriles.filter((k) => !filtre || k.emplacement === filtre).sort((a, b) => String(a.peremption).localeCompare(String(b.peremption)));
    const puces = emplacementsPresents.length > 1 ? el('div', { classe: 'ste-puces', role: 'group', 'aria-label': 'Filtrer par emplacement' },
      [['', 'Tous'], ...donnees.emplacements.filter((e) => emplacementsPresents.includes(e.id)).map((e) => [e.id, e.libelle])].map(([id, l]) =>
        el('button', { type: 'button', classe: `ste-puce${filtre === id ? ' actif' : ''}`, 'aria-pressed': String(filtre === id), texte: l, surclick: () => { filtre = id; rendre(); } }))) : null;
    zone.append(el('section', { classe: 'reg-bloc' },
      el('h2', { texte: `Kits stériles (${steriles.length})` }), puces,
      visibles.length ? el('ul', { classe: 'ste-liste' }, visibles.map((k) => {
        const e = etatPeremption(k);
        return ligneKit(k, `${e.texte} · ${libelleEmplacement(k.emplacement)}`, e.symbole, e.niveau);
      })) : el('p', { classe: 'ste-vide', texte: kits.length ? 'Aucun kit stérile.' : 'Aucun kit enregistré : réceptionnez le premier en scannant son étiquette.' })));

    // Journal.
    const journal = (donnees.mouvements || []).slice(0, 40);
    if (journal.length) {
      zone.append(el('section', { classe: 'reg-bloc' }, el('details', {}, el('summary', { texte: 'Derniers mouvements' }),
        el('ul', { classe: 'ste-journal' }, journal.map((m) => el('li', {},
          el('strong', { texte: dateFr(m.le) }), ` · ${m.nom} · ${OPERATIONS[m.operation] || m.operation}`,
          m.detail && m.detail.motif ? ` (${MOTIFS[m.detail.motif] || m.detail.motif})` : '',
          m.detail && m.detail.emplacement ? ` → ${libelleEmplacement(m.detail.emplacement)}` : '',
          m.numEmb ? ` · N° ${m.numEmb}` : '', ` · ${m.par}`))))));
    }
  }

  return {
    initialiser(fonctions) {
      App = fonctions;
      zone = document.getElementById('zone-sterilisation');
    },
    ouvrir() {
      zone.hidden = false;
      message = { texte: '', classe: '' };
      if (!donnees) donnees = lire(CLE);
      rendre();
      charger();
    },
    masquer() { if (zone) zone.hidden = true; },
    /** Synchronisation entre appareils (synchro.js). */
    actualiser() { return zone && !zone.hidden ? charger() : null; },
    // Pour les tests : lecture du texte d'une étiquette.
    analyserEtiquette,
  };
})();
