// Lecture de QR code sur tous les navigateurs. Définit window.BarcodeDetector avec l'interface de Chrome
// Android (detect(source) → [{ rawValue, format, boundingBox, cornerPoints }]).
//  - Sans lecteur intégré (Safari / Chrome iOS, Firefox…) : jsQR (lib/jsQR.js, Apache-2.0, embarqué pour
//    fonctionner hors ligne). Seuls les QR codes sont lus ; les autres formats (code 128, EAN…) sont ignorés.
//  - Avec lecteur intégré (Chrome Android) : il reste utilisé, et jsQR prend le relais pour les QR codes s'il
//    est en panne, ne répond pas ou ne trouve rien. Ce lecteur dépend des services Google Play : présent dans
//    Chrome mais hors service sur certains téléphones, il laissait la caméra chercher sans fin.
(function () {
  const Natif = window.BarcodeDetector;
  const DELAI_REPONSE = 2500; // ms : au-delà, le lecteur intégré est considéré comme muet pour cette image
  const VIDES_AVANT_SECOURS = 4; // images de suite sans rien (environ 1 s) avant d'essayer aussi jsQR

  let chargement = null;
  function chargerJsQR() {
    if (typeof window.jsQR === 'function') return Promise.resolve();
    if (!chargement) {
      chargement = new Promise((ok, ko) => {
        const s = document.createElement('script');
        s.src = 'lib/jsQR.js?v=1';
        s.onload = () => (typeof window.jsQR === 'function' ? ok() : ko(new Error('jsQR indisponible')));
        s.onerror = () => { chargement = null; ko(new Error('jsQR non chargé')); };
        document.head.appendChild(s);
      });
    }
    return chargement;
  }

  const LARGEUR_MAX = 640; // on réduit l'image : lecture bien plus rapide, suffisante pour un QR tenu devant la caméra
  let toile = null, ctx = null;

  function image(source) {
    const l = source.videoWidth || source.naturalWidth || source.width;
    const h = source.videoHeight || source.naturalHeight || source.height;
    if (!l || !h) return null;
    const k = Math.min(1, LARGEUR_MAX / l);
    const w = Math.max(1, Math.round(l * k)), hh = Math.max(1, Math.round(h * k));
    if (!toile) { toile = document.createElement('canvas'); ctx = toile.getContext('2d', { willReadFrequently: true }); }
    if (toile.width !== w) toile.width = w;
    if (toile.height !== hh) toile.height = hh;
    ctx.drawImage(source, 0, 0, w, hh);
    return { data: ctx.getImageData(0, 0, w, hh), k };
  }

  async function lireAvecJsQR(source) {
    await chargerJsQR();
    const img = image(source);
    if (!img) return [];
    const r = window.jsQR(img.data.data, img.data.width, img.data.height, { inversionAttempts: 'dontInvert' });
    if (!r || !r.data) return [];
    const c = r.location, k = img.k;
    const pts = [c.topLeftCorner, c.topRightCorner, c.bottomRightCorner, c.bottomLeftCorner].map((p) => ({ x: p.x / k, y: p.y / k }));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const x = Math.min.apply(null, xs), y = Math.min.apply(null, ys);
    return [{
      rawValue: r.data,
      format: 'qr_code',
      boundingBox: { x, y, width: Math.max.apply(null, xs) - x, height: Math.max.apply(null, ys) - y },
      cornerPoints: pts,
    }];
  }

  /** Rejette si la promesse n'a pas abouti dans le délai (elle n'est pas interrompue pour autant). */
  function avecDelai(promesse) {
    let minuterie;
    const delai = new Promise((ok, ko) => { minuterie = setTimeout(() => ko(new Error('lecteur intégré muet')), DELAI_REPONSE); });
    return Promise.race([promesse, delai]).finally(() => clearTimeout(minuterie));
  }

  class BarcodeDetector {
    constructor(options) {
      this.formats = (options && options.formats) || null; // null : tous les formats du lecteur
      this.natif = null;
      this.enCours = false; // une demande au lecteur intégré est restée sans réponse
      this.vides = 0;
      if (Natif) { try { this.natif = options ? new Natif(options) : new Natif(); } catch (e) { /* jsQR seul */ } }
    }
    static async getSupportedFormats() {
      if (!Natif || !Natif.getSupportedFormats) return ['qr_code'];
      try {
        const formats = await avecDelai(Natif.getSupportedFormats());
        return formats.includes('qr_code') ? formats : [...formats, 'qr_code'];
      } catch (e) { return ['qr_code']; }
    }
    async detect(source) {
      const lireQr = !this.formats || this.formats.includes('qr_code');
      if (this.natif && !this.enCours) {
        try {
          this.enCours = true;
          const demande = this.natif.detect(source);
          const libre = () => { this.enCours = false; };
          demande.then(libre, libre); // réponse tardive : le lecteur intégré sera de nouveau consulté
          const codes = await avecDelai(demande);
          if (codes.length) { this.vides = 0; return codes; }
          this.vides += 1;
          if (!lireQr || this.vides % VIDES_AVANT_SECOURS) return codes;
        } catch (e) {
          if (!lireQr) throw e; // code-barres seulement : jsQR ne peut pas aider
        }
      }
      return lireQr ? lireAvecJsQR(source) : [];
    }
  }
  window.BarcodeDetector = BarcodeDetector;
})();
