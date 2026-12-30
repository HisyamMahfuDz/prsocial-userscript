// ==UserScript==
// @name         pr.social Akun Utama (Eksperimen)
// @namespace    muse.prsocial.utama
// @version      0.11.0
// @description  Eksperimen akun utama pr.social di browser: scan tugas follow IG, start, klik Follow asli di Instagram, lalu api-check. Tanpa kunci API, cookie tidak dibaca.
// @author       Muse
// @match        https://pr.social/*
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_openInTab
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  /* ============================================================
     Jalur AKUN UTAMA saja.
     Struktur disiapkan agar nanti jalur Kunci API bisa ditambah
     sebagai modul terpisah, tetapi TIDAK diimplementasikan di sini.
     Cookie tidak pernah dibaca script ini; browser yang mengirimnya.
     ============================================================ */
  const JalurUtama = { nama: 'utama', pakaiKunciApi: false };
  // const JalurKunciApi = null; // nanti, terpisah total dari akun utama

  const K_STATE = 'prsocial_utama_state_v1';
  const K_LOG = 'prsocial_utama_log_v1';

  const DEFAULTS = {
    fase: 'idle',            // idle|scan|ke_ig|follow|ke_pr|check|jeda|cooldown|selesai|berhenti
    jalan: false,
    cap: 5,
    jedaMin: 30,
    jedaMax: 90,
    selesaiSesi: 0,       // tugas selesai SESI INI saja, reset tiap Mulai LIVE
    selesaiHariIni: 0,    // warisan versi lama, tidak dipakai untuk cap
    tanggal: '',          // tanggal UTC hitungan cap
    order: null,
    target: '',
    reward: 0,
    gagalTombol: 0,
    abaikan: [],        // order/target yang diabaikan sesi ini, jangan diambil lagi
    alasanAbaikan: '',
    cancelGagal: 0,
    jedaSampai: 0,
    cooldownBeruntun: 0,
    cooldownSampai: 0,
    alasan: '',
    hasilVerifikasi: '',
    tabBaru: false,
    tugasTerakhir: [],
    minimize: false,
    posisi: null,   // {rx,ry} rasio 0..1 posisi panel/pil, null = kanan bawah bawaan
    sesiId: '',
    riwayat: []
  };

  /* ---------- logika murni (bisa dites di Node) ---------- */
  function bersihTarget(v) {
    let s = String(v == null ? '' : v).trim();
    if (/instagram\.com\//i.test(s)) {
      s = s.split(/instagram\.com\//i)[1].split(/[/?#]/)[0];
    }
    return s.replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '');
  }

  function parseTugas(data) {
    let rows = [];
    if (data && data.list && Array.isArray(data.list.rows)) rows = data.list.rows;
    else if (data && Array.isArray(data.tasks)) rows = data.tasks;
    else if (data && Array.isArray(data.rows)) rows = data.rows;
    else if (Array.isArray(data)) rows = data;
    return rows
      .map((r) => ({
        id: r.id != null ? r.id : (r.order_id != null ? r.order_id : r.order),
        platform: String(r.platform || r.net || r.network || '').toLowerCase(),
        action: String(r.action || r.type || '').toLowerCase(),
        target: bersihTarget(r.target || r.username || r.url || r.link || ''),
        reward: Number(r.reward != null ? r.reward : (r.price || 0)) || 0
      }))
      .filter((t) => t.id != null && t.target &&
        (t.platform === '' || t.platform.includes('instagram')) &&
        (t.action === '' || t.action.includes('follow')))
      .sort((a, b) => b.reward - a.reward);
  }

  function slotPenuh(pesan) {
    return /all places|taken|slot|penuh|habis|no places|full/i.test(String(pesan || ''));
  }

  /* 'Your follows are being checked. Please try again in a few minutes'
     = cooldown pr.social (follow sebelumnya sedang dicek), BUKAN slot penuh
     dan bukan bahaya. Bot tunggu lalu coba lagi, jangan berhenti. */
  function cooldownPR(pesan) {
    return /follows? (are|is) being checked|being checked|try again in a few minutes|try again in \d+ minutes|sedang dicek|tunggu beberapa menit/i
      .test(String(pesan || ''));
  }
  /* Bahaya/429 HANYA dari HTTP status 429 asli atau kata bahaya di
     field error/message server. Angka 429 di dalam id/hash/order
     JSON sukses BUKAN bahaya (bug 29 Des: id 383942950 memicu
     BERHENTI palsu padahal ok:true status in_progress). */
  function klasifikasiStart(pesan, status) {
    const m = String(pesan || '');
    if (cooldownPR(m)) return 'cooldown';
    if (status === 429 || /checkpoint|challenge|feedback_required|too many requests/i.test(m)) return 'bahaya';
    if (slotPenuh(m)) return 'slot_penuh';
    return 'ditolak_lain';
  }
  /* Pesan server hanya dari field error/message/msg. Bila respons
     JSON tanpa field itu, pesan kosong: jangan pakai teks JSON mentah
     karena id/hash di dalamnya bisa memicu klasifikasi palsu. */
  function pesanServer(data, teks, status) {
    const d = data || {};
    for (const k of ['message', 'error', 'msg']) {
      if (typeof d[k] === 'string' && d[k]) return d[k];
    }
    if (data) return '';
    return teks || ('HTTP ' + status);
  }
  /* Start berhasil: ok:true, atau completion/active/order/task ada,
     atau 2xx tanpa error. completion status in_progress = berhasil,
     lanjut follow, apa pun angka di id-nya. */
  function startBerhasil(data, status) {
    const d = data || {};
    if (d.ok === true || d.completion || d.active || d.order || d.task) return true;
    if (pesanServer(d, '', status)) return false;
    return status >= 200 && status < 300;
  }
  const COOLDOWN_DETIK = 300; // 5 menit
  const COOLDOWN_MAKS = 3;    // maks 3x cooldown beruntun, lalu berhenti

  /* Tombol Follow/Ikuti tidak ketemu/tidak bisa diklik: tugas itu
     dibatalkan (cancel) dan diabaikan, bot lanjut tugas berikutnya.
     Batas aman: 5x gagal tombol beruntun baru berhenti total.
     Checkpoint/challenge/feedback_required tetap berhenti total. */
  const GAGAL_TOMBOL_MAKS = 5;
  function keputusanGagalTombol(gagalBeruntun) {
    return (Number(gagalBeruntun) || 0) >= GAGAL_TOMBOL_MAKS ? 'berhenti' : 'abaikan';
  }
  function kunciAbaikan(order, target) {
    return order != null && order !== '' ? 'o:' + order : 't:' + String(target || '').toLowerCase();
  }
  function tambahAbaikan(daftar, order, target) {
    const out = Array.isArray(daftar) ? daftar.slice() : [];
    for (const k of [kunciAbaikan(order, target),
        't:' + String(target || '').toLowerCase()]) {
      if (k !== 't:' && !out.includes(k)) out.push(k);
    }
    return out.slice(-50);
  }
  function tugasDiabaikan(daftar, order, target) {
    if (!Array.isArray(daftar)) return false;
    return daftar.includes(kunciAbaikan(order, target)) ||
      daftar.includes('t:' + String(target || '').toLowerCase());
  }
  function saringTugas(tugas, daftar) {
    return (tugas || []).filter((t) => !tugasDiabaikan(daftar, t.id, t.target));
  }

  /* Timer dihitung dari deadline tersimpan (cooldownSampai/jedaSampai),
     bukan dari hitungan loop. Jadi pindah halaman, minimize, tab
     diperlambat browser, atau muat ulang tidak menggeser selesai:
     sisa selalu deadline - sekarang, dan lewat deadline = 0. */
  function sisaDetik(sampai, sekarangMs) {
    const d = Number(sampai) || 0;
    const n = sekarangMs == null ? Date.now() : Number(sekarangMs);
    if (!d || d <= n) return 0;
    return Math.ceil((d - n) / 1000);
  }
  function formatHitungMundur(detik) {
    const d = Math.max(0, Math.floor(Number(detik) || 0));
    return Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0');
  }
  /* Tonggak log berkala cooldown: tiap menit, lalu 30 dan 10 detik.
     Log tidak ditulis tiap detik (spam), hitung mundur live-nya
     tampil di status/pil/baris live tab Log yang update 1 detik. */
  const TONGGAK_LOG_COOLDOWN = [240, 180, 120, 60, 30, 10];
  function tonggakLogCooldown(sisa, sisaLogTerakhir) {
    return TONGGAK_LOG_COOLDOWN.includes(sisa) && sisa !== sisaLogTerakhir;
  }

  const LABEL_SUDAH = ['following', 'mengikuti', 'diikuti', 'requested', 'diminta', 'permintaan terkirim'];
  const LABEL_BELUM = ['follow', 'ikuti', 'follow back', 'ikuti balik'];
  function normalLabel(x) {
    return String(x || '').trim().toLowerCase().replace(/[.!]+$/g, '');
  }
  function keadaanFollow(teksTombol) {
    const t = (teksTombol || []).map(normalLabel);
    // Indonesia: Ikuti -> Diikuti/Mengikuti/Diminta. Inggris: Follow -> Following/Requested.
    if (t.some((x) => LABEL_SUDAH.includes(x) ||
        /^(diikuti|mengikuti|following|diminta|requested)\b/.test(x))) return 'sudah';
    if (t.some((x) => LABEL_BELUM.includes(x))) return 'belum';
    return 'tidak_ketemu';
  }
  function labelSukses(teksTombol) {
    return (teksTombol || []).map((x) => String(x).trim())
      .find((x) => keadaanFollow([x]) === 'sudah') || '';
  }

  function adaBahaya(teks, url) {
    const s = (String(teks || '') + ' ' + String(url || '')).toLowerCase();
    return /checkpoint|challenge|feedback_required|try again later|coba lagi nanti|suspicious|verify it'?s you|konfirmasi identitas|captcha|too many requests/.test(s);
  }

  /* Status dibaca apa adanya dari field respons server.
     Hasil hanya diklasifikasikan bila server memang menyatakannya;
     tidak ada tebakan "on review" dari ketiadaan field. */
  function statusDariRespons(data, pesan) {
    const d = data || {};
    const a = (d.active && typeof d.active === 'object') ? d.active : {};
    const sumber = Object.assign({}, a, d);
    const kunci = ['status', 'state', 'result', 'review_status', 'check_status',
      'paid', 'checking', 'site_check', 'sent_at', 'held_until', 'check_late', 'ok'];
    const bagian = [];
    for (const k of kunci) {
      if (sumber[k] !== undefined && sumber[k] !== null && sumber[k] !== '') {
        bagian.push(k + '=' + String(sumber[k]));
      }
    }
    if (pesan) bagian.push('pesan=' + String(pesan).slice(0, 160));
    const statusServer = bagian.length ? bagian.join(', ') : '(server tidak memberi field status)';
    const teks = (String(sumber.status || '') + ' ' + String(sumber.state || '') + ' ' +
      String(sumber.result || '') + ' ' + String(sumber.review_status || '') + ' ' +
      String(sumber.check_status || '')).toLowerCase();
    let hasil = 'belum';
    if (sumber.paid === true || /\b(paid|completed|complete|approved|success|selesai|berhasil)\b/.test(teks)) hasil = 'selesai';
    else if (sumber.checking === true || /\b(checking|review|on[_ ]?review|pending[_ ]?review|in[_ ]?review)\b/.test(teks)) hasil = 'on review';
    else if (/\b(rejected|denied|failed|declined|ditolak|gagal)\b/.test(teks)) hasil = 'ditolak';
    return { statusServer, hasil };
  }

  function ringkasSesi(riwayat, sesiId) {
    const rows = (riwayat || []).filter((r) => !sesiId || r.sesiId === sesiId);
    const r = { dicoba: rows.length, selesai: 0, onReview: 0, gagal: 0, diabaikan: 0, totalReward: 0 };
    for (const x of rows) {
      if (x.hasil === 'selesai') r.selesai += 1;
      else if (x.hasil === 'on review') r.onReview += 1;
      else if (x.hasil === 'diabaikan') r.diabaikan += 1;
      else if (x.hasil === 'ditolak' || x.hasil === 'gagal') r.gagal += 1;
      if (x.hasil === 'selesai' || x.hasil === 'on review') r.totalReward += Number(x.reward || 0);
    }
    r.totalReward = Math.round(r.totalReward * 10000) / 10000;
    return r;
  }

  function buatLaporan(riwayat, sesiId, waktu) {
    const rows = (riwayat || []).filter((r) => !sesiId || r.sesiId === sesiId);
    const s = ringkasSesi(riwayat, sesiId);
    const baris = [
      'LAPORAN BOT pr.social AKUN UTAMA (userscript v0.11.0)',
      'Dibuat: ' + (waktu || new Date().toLocaleString('id-ID')),
      'Ringkasan sesi: dicoba ' + s.dicoba + ', selesai ' + s.selesai +
        ', on review ' + s.onReview + ', gagal/ditolak ' + s.gagal +
        ', diabaikan (tombol tidak ketemu) ' + s.diabaikan +
        ', total reward selesai+on review ' + s.totalReward,
      ''
    ];
    if (!rows.length) baris.push('Belum ada tugas dicoba pada sesi ini.');
    rows.forEach((x, i) => {
      baris.push((i + 1) + '. @' + (x.target || '?') + ' reward ' + (x.reward != null ? x.reward : '?') +
        (x.order != null ? ' order ' + x.order : ''));
      baris.push('   mulai: ' + (x.waktuMulai || '-') + ' | selesai dicatat: ' + (x.waktuSelesai || '-'));
      baris.push('   follow: ' + (x.follow || 'belum') + (x.followDetail ? ' (' + x.followDetail + ')' : ''));
      baris.push('   api-check terkirim: ' + (x.apiCheckTerkirim ? 'ya' + (x.apiCheckWaktu ? ' ' + x.apiCheckWaktu : '') : 'tidak'));
      baris.push('   hasil: ' + (x.hasil || 'belum'));
      baris.push('   status server: ' + (x.statusServer || '(belum ada balasan server)'));
      if (x.pesan) baris.push('   catatan: ' + x.pesan);
    });
    return baris.join('\n');
  }

  /* Posisi panel/pil disimpan sebagai rasio 0..1 dari ruang gerak
     (layar dikurangi ukuran panel), jadi tetap masuk layar walau
     ukuran layar/panel berubah antar halaman atau orientasi. */
  function jepit(v, min, maks) {
    v = Number(v);
    if (!isFinite(v)) return min;
    return Math.min(maks, Math.max(min, v));
  }
  function clampPosisi(x, y, lebar, tinggi, lebarLayar, tinggiLayar, margin) {
    const m = margin == null ? 8 : margin;
    return {
      x: jepit(x, m, Math.max(m, lebarLayar - lebar - m)),
      y: jepit(y, m, Math.max(m, tinggiLayar - tinggi - m))
    };
  }
  function rasioPosisi(x, y, lebar, tinggi, lebarLayar, tinggiLayar, margin) {
    const m = margin == null ? 8 : margin;
    const c = clampPosisi(x, y, lebar, tinggi, lebarLayar, tinggiLayar, m);
    const ruangX = Math.max(1, lebarLayar - lebar - 2 * m);
    const ruangY = Math.max(1, tinggiLayar - tinggi - 2 * m);
    return { rx: jepit((c.x - m) / ruangX, 0, 1), ry: jepit((c.y - m) / ruangY, 0, 1) };
  }
  function posisiDariRasio(posisi, lebar, tinggi, lebarLayar, tinggiLayar, margin) {
    if (!posisi || typeof posisi !== 'object') return null;
    const m = margin == null ? 8 : margin;
    const ruangX = Math.max(1, lebarLayar - lebar - 2 * m);
    const ruangY = Math.max(1, tinggiLayar - tinggi - 2 * m);
    return clampPosisi(m + jepit(posisi.rx, 0, 1) * ruangX,
      m + jepit(posisi.ry, 0, 1) * ruangY, lebar, tinggi, lebarLayar, tinggiLayar, m);
  }
  function geserCukup(dx, dy, ambang) {
    const a = ambang == null ? 6 : ambang;
    return Math.hypot(Number(dx) || 0, Number(dy) || 0) > a;
  }

  /* Cap menghitung tugas SESI INI saja. Total lama (mis. 200/200
     sesi kemarin) tidak boleh terbawa: Mulai LIVE selalu reset ke 0,
     dan tanggal UTC berganti juga reset. Bug 30 Des: LIVE mulai
     langsung "Cap selesai 200/10" karena total lama tersimpan. */
  function tanggalUTC(waktuMs) {
    const d = waktuMs == null ? new Date() : new Date(waktuMs);
    return d.toISOString().slice(0, 10);
  }
  function resetHitunganCap(state, waktuMs, paksa) {
    const tgl = tanggalUTC(waktuMs);
    if (!paksa && state.tanggal === tgl && typeof state.selesaiSesi === 'number') return false;
    state.selesaiSesi = 0;
    state.selesaiHariIni = 0;
    state.tanggal = tgl;
    return true;
  }
  function capTercapai(state) {
    return (Number(state.selesaiSesi) || 0) >= (Number(state.cap) || 0);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { bersihTarget, parseTugas, slotPenuh, cooldownPR, klasifikasiStart,
      COOLDOWN_DETIK, COOLDOWN_MAKS, sisaDetik, formatHitungMundur,
      TONGGAK_LOG_COOLDOWN, tonggakLogCooldown, keadaanFollow, labelSukses, adaBahaya,
      statusDariRespons, ringkasSesi, buatLaporan, GAGAL_TOMBOL_MAKS,
      keputusanGagalTombol, pesanServer, startBerhasil, kunciAbaikan, tambahAbaikan, tugasDiabaikan, saringTugas, jepit, clampPosisi,
      rasioPosisi, posisiDariRasio, geserCukup, tanggalUTC, resetHitunganCap, capTercapai, DEFAULTS };
    return;
  }

  /* ---------- penyimpanan lintas situs (GM) ---------- */
  const adaGM = typeof GM_setValue === 'function' && typeof GM_getValue === 'function';
  function simpan(k, v) {
    if (adaGM) GM_setValue(k, JSON.stringify(v));
    else try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* abaikan */ }
  }
  function ambil(k, bawaan) {
    try {
      const raw = adaGM ? GM_getValue(k, null) : localStorage.getItem(k);
      return raw ? JSON.parse(raw) : bawaan;
    } catch (e) { return bawaan; }
  }

  let S = Object.assign({}, DEFAULTS, ambil(K_STATE, {}));
  let logArr = ambil(K_LOG, []);
  // State lama hanya punya selesaiHariIni (total lama): jangan dipakai.
  resetHitunganCap(S, Date.now(), false);

  function save() { simpan(K_STATE, S); gambar(); }
  function log(msg, jenis) {
    const jam = new Date().toLocaleTimeString('id-ID', { hour12: false });
    logArr.push({ jam, msg, jenis: jenis || '' });
    logArr = logArr.slice(-50);
    simpan(K_LOG, logArr);
    gambar();
  }
  const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
  const diPR = /(^|\.)pr\.social$/i.test(location.hostname);
  const diIG = /instagram\.com$/i.test(location.hostname);
  if (!Array.isArray(S.riwayat)) S.riwayat = [];
  const sekarang = () => new Date().toLocaleString('id-ID', { hour12: false });

  function catatanAktif() {
    return S.riwayat.find((r) => r.sesiId === S.sesiId && String(r.order) === String(S.order) &&
      (r.hasil === 'belum' || !r.hasil)) || null;
  }
  function mulaiCatatTugas() {
    if (!S.sesiId) S.sesiId = 'sesi-' + Date.now();
    let r = catatanAktif();
    if (!r) {
      r = { sesiId: S.sesiId, order: S.order, target: S.target, reward: S.reward,
        waktuMulai: sekarang(), waktuSelesai: '', follow: 'belum', followDetail: '',
        apiCheckTerkirim: false, apiCheckWaktu: '', hasil: 'belum',
        statusServer: '', pesan: '' };
      S.riwayat.push(r);
      S.riwayat = S.riwayat.slice(-50);
    } else {
      r.target = S.target || r.target; r.reward = S.reward != null ? S.reward : r.reward;
    }
    return r;
  }
  function perbaruiCatatan(patch) {
    const r = catatanAktif() || mulaiCatatTugas();
    Object.assign(r, patch || {});
    return r;
  }

  let segarkanBerjalan = false;
  function segarkanTanggalUTC() {
    if (segarkanBerjalan) return false;
    segarkanBerjalan = true;
    try {
    if (resetHitunganCap(S, Date.now(), false)) {
      log('Tanggal UTC berganti, hitungan cap sesi direset 0/' + S.cap + '.', 'ok');
      save();
      return true;
    }
    return false;
    } finally { segarkanBerjalan = false; }
  }

  function berhenti(alasan) {
    const r = S.order != null ? catatanAktif() : null;
    if (r) {
      r.hasil = 'gagal'; r.waktuSelesai = sekarang();
      if (!r.pesan) r.pesan = alasan;
      if (r.follow === 'belum' && S.hasilVerifikasi) {
        r.follow = 'terverifikasi'; r.followDetail = S.hasilVerifikasi;
      }
    }
    S.jalan = false; S.fase = 'berhenti'; S.alasan = alasan; S.order = null;
    log('BERHENTI: ' + alasan, 'err'); save();
  }

  /* ---------- panel (UI ringkas saran Claude) ---------- */
  let panel = null;
  let tabAktif = 'log'; // log terbuka secara default | '' tertutup | 'laporan'
  let mulaiSiapSampai = 0;
  function buatPanel() {
    if (panel || !document.body) return;
    panel = document.createElement('div');
    panel.id = 'prsocial-utama-panel';
    panel.innerHTML = `
      <style>
        #prsocial-utama-panel{position:fixed;z-index:2147483647;
          right:calc(8px + env(safe-area-inset-right));bottom:calc(8px + env(safe-area-inset-bottom));
          width:min(300px,calc(100vw - 16px));max-height:55dvh;overflow:auto;
          background:#111827;color:#F3F4F6;border:1px solid #374151;border-radius:16px;
          padding:10px 12px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.45)}
        #prsocial-utama-panel *{box-sizing:border-box}
        #pru-wm{text-align:center;font:800 15px system-ui,sans-serif;letter-spacing:2px;padding:2px 0 6px;background:linear-gradient(90deg,#22C55E,#38BDF8,#A78BFA,#F59E0B);-webkit-background-clip:text;background-clip:text;color:transparent;text-shadow:none}
        #prsocial-utama-panel .kepala{display:flex;align-items:center;gap:7px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
        #prsocial-utama-panel .kepala:active{cursor:grabbing}
        #pru-titik{width:9px;height:9px;border-radius:50%;background:#9CA3AF;flex:none}
        #pru-titik.jalan{background:#22C55E} #pru-titik.err{background:#EF4444} #pru-titik.warn{background:#F59E0B}
        #prsocial-utama-panel h3{margin:0;font-size:13px;flex:1;white-space:nowrap;overflow:hidden}
        #pru-capringkas{color:#9CA3AF;font-size:12px}
        #pru-min{width:36px;height:36px;flex:none}
        #prsocial-utama-panel button{border:0;border-radius:10px;min-height:44px;padding:8px 10px;
          font:700 14px system-ui,sans-serif;cursor:pointer;background:#1F2937;color:#F3F4F6}
        #pru-status{color:#9CA3AF;font-size:12px;margin:6px 0;white-space:pre-wrap;word-break:break-word}
        #prsocial-utama-panel .baris{display:flex;align-items:center;gap:6px;margin:6px 0;color:#9CA3AF;font-size:12px}
        #prsocial-utama-panel input{width:46px;min-height:36px;padding:4px;border-radius:8px;
          border:1px solid #374151;background:#1F2937;color:#F3F4F6;text-align:center}
        #prsocial-utama-panel .aksi{display:flex;gap:8px;margin-top:8px}
        #pru-scan{flex:1} #pru-mulai{flex:1.6;background:#22C55E;color:#052E16}
        #pru-mulai.siap{background:#F59E0B;color:#451A03}
        #pru-stop{flex:1.6;background:#EF4444;color:#fff;display:none}
        #prsocial-utama-panel.jalan #pru-mulai{display:none}
        #prsocial-utama-panel.jalan #pru-stop{display:block}
        #prsocial-utama-panel .tab{display:flex;gap:8px;margin-top:8px}
        #prsocial-utama-panel .tab button{flex:1;min-height:36px;font-size:13px;color:#9CA3AF}
        #prsocial-utama-panel .tab button.aktif{color:#F3F4F6;background:#374151}
        #pru-log,#pru-laporan{display:none;max-height:25dvh;overflow:auto;margin-top:8px;
          background:#0B1220;border-radius:10px;padding:8px;white-space:pre-wrap;word-break:break-word}
        #pru-log{font:11px/1.5 ui-monospace,monospace;color:#9CA3AF}
        #pru-hitung{display:none;margin-top:8px;background:#451A03;color:#FDE68A;
          border:1px solid #F59E0B;border-radius:10px;padding:8px 10px;
          font:700 14px ui-monospace,monospace;text-align:center}
        #pru-laporan{font-size:12px;color:#F3F4F6}
        #pru-log .ok{color:#22C55E} #pru-log .sukses{color:#052E16;background:linear-gradient(90deg,#4ADE80,#A3E635);font-weight:800;border-radius:6px;padding:2px 6px;margin:2px 0} #pru-log .err{color:#EF4444} #pru-log .warn{color:#F59E0B}
        #pru-laporan-aksi{display:none;gap:8px;margin-top:8px}
        #pru-laporan-aksi button{flex:1;min-height:40px;font-size:13px}
        #pru-buka{display:none;align-items:center;gap:6px;min-height:40px;border-radius:999px;padding:6px 12px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
        #pru-buka:active{cursor:grabbing}
        #pru-buka .titik{width:9px;height:9px;border-radius:50%;background:#9CA3AF}
        #pru-buka .titik.jalan{background:#22C55E}
        #prsocial-utama-panel.minimize{width:auto;max-height:none;padding:0;border:0;background:transparent;box-shadow:none}
        #prsocial-utama-panel.minimize .isi{display:none}
        #prsocial-utama-panel.minimize #pru-buka{display:flex}
      </style>
      <button id="pru-buka" type="button" title="Tap buka panel, tahan-geser untuk pindah posisi"><span class="titik"></span><span id="pru-buka-teks">PR 0/5</span></button>
      <div class="isi">
      <div id="pru-wm">✦ 0xMahfuDz ✦</div>
      <div class="kepala" title="Geser untuk pindah posisi panel, klik dua kali kembali ke kanan bawah"><span id="pru-titik"></span><h3>pr.social Akun Utama</h3>
        <span id="pru-capringkas"></span>
        <button id="pru-min" type="button" title="Minimize panel">−</button></div>
      <div id="pru-status"></div>
      <div class="baris"><span>Cap</span><input id="pru-cap" type="number" min="1" max="999" value="${S.cap}">
        <span>Jeda</span><input id="pru-jmin" type="number" min="5" max="600" value="${S.jedaMin}">–<input id="pru-jmax" type="number" min="5" max="900" value="${S.jedaMax}"><span>dtk</span></div>
      <div class="aksi">
        <button id="pru-scan" type="button">Scan saja</button>
        <button id="pru-mulai" type="button">Mulai LIVE</button>
        <button id="pru-stop" type="button">Berhenti</button>
      </div>
      <div class="tab">
        <button id="pru-tab-log" type="button">Log</button>
        <button id="pru-tab-laporan" type="button">Laporan</button>
      </div>
      <div id="pru-hitung"></div>
      <div id="pru-log"></div>
      <div id="pru-laporan"></div>
      <div id="pru-laporan-aksi">
        <button id="pru-salin" type="button">Salin laporan</button>
        <button id="pru-unduh" type="button">Unduh (.txt)</button>
      </div>
      </div>`;
    document.body.appendChild(panel);
    panel.querySelector('#pru-scan').onclick = () => scanSaja();
    panel.querySelector('#pru-mulai').onclick = () => {
      if (Date.now() < mulaiSiapSampai) { mulaiSiapSampai = 0; mulaiLive(); }
      else {
        mulaiSiapSampai = Date.now() + 3000; gambar();
        setTimeout(gambar, 3100);
      }
    };
    panel.querySelector('#pru-stop').onclick = () => berhenti('ditekan tombol Berhenti');
    panel.querySelector('#pru-min').onclick = () => { S.minimize = true; save(); };
    panel.querySelector('#pru-buka').onclick = () => {
      if (Date.now() < abaikanKlikSampai) return; // baru selesai drag, bukan tap
      S.minimize = false; save();
    };
    panel.querySelector('#pru-salin').onclick = () => salinLaporan();
    panel.querySelector('#pru-unduh').onclick = () => unduhLaporan();
    panel.querySelector('#pru-tab-log').onclick = () => { tabAktif = 'log'; gambar(); };
    panel.querySelector('#pru-tab-laporan').onclick = () => { tabAktif = tabAktif === 'laporan' ? 'log' : 'laporan'; gambar(); };
    for (const [id, key] of [['#pru-cap', 'cap'], ['#pru-jmin', 'jedaMin'], ['#pru-jmax', 'jedaMax']]) {
      panel.querySelector(id).onchange = (e) => {
        S[key] = Math.max(1, Number(e.target.value) || DEFAULTS[key]); save();
      };
    }
    pasangDrag(panel.querySelector('.kepala'));
    pasangDrag(panel.querySelector('#pru-buka'));
    panel.querySelector('.kepala').addEventListener('dblclick', (e) => {
      if (e.target.closest('button,input')) return;
      S.posisi = null; save();
    });
    gambar();
  }

  /* ---------- drag posisi panel/pil ---------- */
  let abaikanKlikSampai = 0;
  function terapkanPosisi() {
    if (!panel) return;
    if (!S.posisi) {
      panel.style.left = ''; panel.style.top = '';
      panel.style.right = ''; panel.style.bottom = '';
      return;
    }
    const r = panel.getBoundingClientRect();
    const pos = posisiDariRasio(S.posisi, r.width, r.height,
      window.innerWidth, window.innerHeight, 8);
    if (!pos) return;
    panel.style.left = pos.x + 'px'; panel.style.top = pos.y + 'px';
    panel.style.right = 'auto'; panel.style.bottom = 'auto';
  }
  function pasangDrag(handle) {
    if (!handle) return;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      // Tombol/input di header (mis. minimize) tetap klik biasa, bukan drag.
      if (handle.classList.contains('kepala') && e.target.closest('button,input')) return;
      const r = panel.getBoundingClientRect();
      const mulai = { x: e.clientX, y: e.clientY, kiri: r.left, atas: r.top,
        lebar: r.width, tinggi: r.height, geser: false };
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* abaikan */ }
      const gerak = (ev) => {
        const dx = ev.clientX - mulai.x, dy = ev.clientY - mulai.y;
        if (!mulai.geser && !geserCukup(dx, dy, 6)) return;
        mulai.geser = true;
        const pos = clampPosisi(mulai.kiri + dx, mulai.atas + dy,
          mulai.lebar, mulai.tinggi, window.innerWidth, window.innerHeight, 8);
        panel.style.left = pos.x + 'px'; panel.style.top = pos.y + 'px';
        panel.style.right = 'auto'; panel.style.bottom = 'auto';
        ev.preventDefault();
      };
      const selesai = (ev) => {
        handle.removeEventListener('pointermove', gerak);
        handle.removeEventListener('pointerup', selesai);
        handle.removeEventListener('pointercancel', selesai);
        if (!mulai.geser) return; // tap/klik biasa, biarkan onclick jalan
        abaikanKlikSampai = Date.now() + 350;
        const r2 = panel.getBoundingClientRect();
        S.posisi = rasioPosisi(r2.left, r2.top, r2.width, r2.height,
          window.innerWidth, window.innerHeight, 8);
        save();
        if (ev) ev.preventDefault();
      };
      handle.addEventListener('pointermove', gerak);
      handle.addEventListener('pointerup', selesai);
      handle.addEventListener('pointercancel', selesai);
    });
  }
  window.addEventListener('resize', () => terapkanPosisi());
  window.addEventListener('orientationchange', () => setTimeout(terapkanPosisi, 100));

  async function salinLaporan() {
    const teks = buatLaporan(S.riwayat, S.sesiId);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(teks);
      } else {
        const ta = document.createElement('textarea');
        ta.value = teks; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      log('Laporan tersalin, siap ditempel ke Muse.', 'ok');
    } catch (e) {
      log('Salin laporan gagal, pakai tombol Unduh laporan (.txt).', 'err');
    }
  }

  function unduhLaporan() {
    const teks = buatLaporan(S.riwayat, S.sesiId);
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const nama = 'prsocial-laporan-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
      '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.txt';
    const url = URL.createObjectURL(new Blob([teks], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = nama;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    log('Laporan diunduh: ' + nama, 'ok');
  }

  function gambar() {
    if (!panel) return;
    segarkanTanggalUTC(); // panel terbuka melewati tengah malam UTC ikut reset
    panel.classList.toggle('minimize', !!S.minimize);
    panel.classList.toggle('jalan', !!S.jalan);
    terapkanPosisi();
    const q = (x) => panel.querySelector(x);
    const titik = q('#pru-titik');
    if (titik) titik.className = S.jalan ? 'jalan' : (S.fase === 'berhenti' ? 'err' : (S.fase === 'selesai' ? 'jalan' : ''));
    const bukaTeks = q('#pru-buka-teks');
    if (bukaTeks) {
      bukaTeks.textContent = (S.fase === 'cooldown' && sisaDetik(S.cooldownSampai) > 0)
        ? 'PR ⏳ ' + formatHitungMundur(sisaDetik(S.cooldownSampai))
        : (S.fase === 'jeda' && sisaDetik(S.jedaSampai) > 0)
          ? 'PR ⏳ ' + formatHitungMundur(sisaDetik(S.jedaSampai))
          : 'PR ' + (S.selesaiSesi || 0) + '/' + S.cap;
    }
    const bukaTitik = q('#pru-buka .titik');
    if (bukaTitik) bukaTitik.className = 'titik' + (S.jalan ? ' jalan' : '');
    const capR = q('#pru-capringkas');
    if (capR) capR.textContent = (S.selesaiSesi || 0) + '/' + S.cap;
    const mulai = q('#pru-mulai');
    if (mulai) {
      const siap = Date.now() < mulaiSiapSampai;
      mulai.textContent = siap ? 'Tekan lagi untuk LIVE' : 'Mulai LIVE';
      mulai.classList.toggle('siap', siap);
    }
    const st = q('#pru-status'), lg = q('#pru-log'), lp = q('#pru-laporan');
    if (!st || !lg) return;
    let sisaJeda = '';
    let teksHitung = '';
    if (S.fase === 'jeda' && sisaDetik(S.jedaSampai) > 0) {
      sisaJeda = ' · jeda ' + formatHitungMundur(sisaDetik(S.jedaSampai));
      teksHitung = '⏳ Jeda ' + formatHitungMundur(sisaDetik(S.jedaSampai)) +
        ' — tugas berikutnya sesudah ini';
    }
    if (S.fase === 'cooldown' && sisaDetik(S.cooldownSampai) > 0) {
      const sisa = sisaDetik(S.cooldownSampai);
      sisaJeda = '\nCooldown pr.social (follow sedang dicek): coba lagi dalam ' +
        formatHitungMundur(sisa) +
        ' (' + (S.cooldownBeruntun || 0) + '/' + COOLDOWN_MAKS + ')';
      teksHitung = '⏳ Cooldown ' + formatHitungMundur(sisa) + ' (' +
        (S.cooldownBeruntun || 0) + '/' + COOLDOWN_MAKS +
        ') — scan lagi otomatis sesudah ini';
    }
    const hitungEl = q('#pru-hitung');
    if (hitungEl) {
      hitungEl.textContent = teksHitung;
      hitungEl.style.display = (teksHitung && tabAktif === 'log') ? 'block' : 'none';
    }
    st.textContent =
      (diPR ? 'pr.social' : diIG ? 'Instagram' : location.hostname) + ' · ' + S.fase +
      (S.jalan ? ' (jalan)' : '') + sisaJeda +
      (S.target ? '\nTarget @' + S.target + ' · reward ' + S.reward : '') +
      (S.hasilVerifikasi ? '\n✓ ' + S.hasilVerifikasi : '') +
      (S.alasan ? '\nBerhenti: ' + S.alasan : '') +
      (adaGM ? '' : '\nPERINGATAN: GM storage tidak ada, pasang lewat Tampermonkey.');
    if (lp) {
      const r = ringkasSesi(S.riwayat, S.sesiId);
      const rows = (S.riwayat || []).filter((x) => !S.sesiId || x.sesiId === S.sesiId).slice(-5);
      lp.textContent = 'Dicoba ' + r.dicoba + ' · selesai ' + r.selesai + ' · on review ' + r.onReview +
        ' · gagal ' + r.gagal + ' · diabaikan ' + r.diabaikan + ' · reward ' + r.totalReward +
        (rows.length ? '\n' + rows.map((x) => '• @' + x.target + ' ' + x.reward + ' | ' + x.hasil +
          ' | api-check ' + (x.apiCheckTerkirim ? 'terkirim' : 'belum') +
          '\n  ' + (x.statusServer || '(belum ada status server)')).join('\n')
          : '\nBelum ada tugas dicoba sesi ini.');
    }
    const htmlLog = logArr.slice(-30).map((x) =>
      '<div class="' + x.jenis + '">' + x.jam + ' ' +
      String(x.msg).replace(/[<>&"]/g, '') + '</div>').join('');
    if (htmlLog !== gambar._htmlLog) { gambar._htmlLog = htmlLog; lg.innerHTML = htmlLog; }
    lg.style.display = tabAktif === 'log' ? 'block' : 'none';
    if (lp) lp.style.display = tabAktif === 'laporan' ? 'block' : 'none';
    const la = q('#pru-laporan-aksi');
    if (la) la.style.display = tabAktif === 'laporan' ? 'flex' : 'none';
    const tl = q('#pru-tab-log'), tp = q('#pru-tab-laporan');
    if (tl) tl.classList.toggle('aktif', tabAktif === 'log');
    if (tp) tp.classList.toggle('aktif', tabAktif === 'laporan');
    if (tabAktif === 'log') { gambar._scrollLog = htmlLog; lg.scrollTop = lg.scrollHeight; }
  }

  /* ---------- pr.social ---------- */
  async function apiPR(path, method) {
    const r = await fetch(path, {
      method: method || 'GET',
      credentials: 'include',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: method === 'POST' ? '{}' : undefined
    });
    const teks = await r.text();
    let data = null;
    try { data = JSON.parse(teks); } catch (e) { /* bukan JSON */ }
    return { status: r.status, data, teks: teks.slice(0, 300) };
  }

  function pesanDari(res) {
    return pesanServer(res.data, res.teks, res.status);
  }

  async function scanTugas() {
    const res = await apiPR('/api/cabinet/tasks');
    if (res.status === 429 || adaBahaya(pesanDari(res), '')) throw new Error('pr.social membatasi (429/bahaya): ' + (pesanDari(res) || ('HTTP ' + res.status)));
    if (!res.data) throw new Error('Scan gagal, balasan bukan JSON HTTP ' + res.status + '. Sudah login pr.social?');
    return { tugas: parseTugas(res.data), aktif: res.data.active || null };
  }

  async function scanSaja() {
    if (!diPR) { log('Scan hanya di pr.social/tasks. Buka halaman itu dulu.', 'warn'); return; }
    try {
      log('Dry-run: scan tugas...');
      const { tugas } = await scanTugas();
      S.tugasTerakhir = tugas.slice(0, 10); save();
      if (!tugas.length) log('Tidak ada tugas follow IG.', 'warn');
      tugas.slice(0, 10).forEach((t, i) =>
        log((i + 1) + '. @' + t.target + ' reward ' + t.reward));
      log('Dry-run selesai, tidak ada tugas diambil.', 'ok');
    } catch (e) { log(String(e.message || e), 'err'); }
  }

  async function mulaiLive() {
    if (!diPR) { log('Mulai LIVE dari pr.social/tasks.', 'warn'); return; }
    S.jalan = true; S.fase = 'scan'; S.alasan = ''; S.gagalTombol = 0; S.abaikan = []; S.alasanAbaikan = ''; S.cancelGagal = 0; S.cooldownBeruntun = 0; S.cooldownSampai = 0;
    S.sesiId = 'sesi-' + Date.now();
    resetHitunganCap(S, Date.now(), true); // sesi baru: cap mulai 0, total lama dibuang
    save();
    log('LIVE mulai. Cap sesi ini 0/' + S.cap + '.', 'warn');
    putaranPR();
  }

  async function putaranPR() {
    if (!S.jalan || !diPR) return;
    segarkanTanggalUTC();
    if (capTercapai(S)) {
      S.jalan = false; S.fase = 'selesai'; S.alasan = 'cap hari ini selesai';
      log('★ Cap selesai ' + (S.selesaiSesi || 0) + '/' + S.cap, 'sukses'); save(); return;
    }
    try {
      S.fase = 'scan'; save();
      const hasilScan = await scanTugas();
      const aktif = hasilScan.aktif;
      const tugas = saringTugas(hasilScan.tugas, S.abaikan);
      if (aktif && (aktif.order_id || aktif.id) &&
          tugasDiabaikan(S.abaikan, aktif.order_id || aktif.id, aktif.target || aktif.username)) {
        S.order = aktif.order_id || aktif.id;
        S.target = bersihTarget(aktif.target || aktif.username || S.target);
        log('Tugas aktif @' + S.target + ' termasuk yang diabaikan, batalkan dulu...', 'warn');
        return batalkanDanLanjut(S.alasanAbaikan || 'tombol Follow/Ikuti tidak ketemu');
      }
      if (aktif && (aktif.order_id || aktif.id)) {
        S.order = aktif.order_id || aktif.id;
        S.target = bersihTarget(aktif.target || aktif.username || '');
        S.reward = Number(aktif.reward || 0);
        mulaiCatatTugas();
        perbaruiCatatan({ statusServer: statusDariRespons({ active: aktif }, 'tugas aktif dari scan').statusServer });
        log('Tugas aktif ditemukan: @' + S.target + ' reward ' + S.reward, 'warn');
        return keInstagram();
      }
      if (!tugas.length) { berhenti('tugas follow IG kosong/semuanya sudah diabaikan sesi ini'); return; }
      log('Scan dapat ' + tugas.length + ' tugas, coba reward tertinggi dulu.');
      for (const t of tugas.slice(0, 10)) {
        if (!S.jalan) return;
        const res = await apiPR('/api/tasks/' + encodeURIComponent(t.id) + '/start', 'POST');
        const msg = pesanDari(res);
        // Sukses dicek DULU: ok:true/completion in_progress lanjut
        // follow, tidak boleh kalah klasifikasi bahaya dari isi JSON.
        if (startBerhasil(res.data, res.status)) {
          const src = (res.data && (res.data.completion || res.data.active || res.data.order || res.data.task)) || {};
          S.order = src.order_id || src.id || t.id;
          S.target = bersihTarget(src.target || src.username || t.target);
          S.reward = Number(src.reward != null ? src.reward : t.reward);
          mulaiCatatTugas();
          perbaruiCatatan({ statusServer: statusDariRespons(res.data, msg).statusServer });
          S.cooldownBeruntun = 0; S.cooldownSampai = 0;
          log('Start berhasil: @' + S.target + ' reward ' + S.reward, 'ok');
          return keInstagram();
        }
        const kelas = klasifikasiStart(msg, res.status);
        if (kelas === 'cooldown') {
          log('Cooldown pr.social @' + t.target + ': follow sedang dicek server, bukan slot penuh. ' + msg, 'warn');
          return tungguCooldown(msg);
        }
        if (kelas === 'bahaya' || adaBahaya(msg, '')) { berhenti('pr.social 429/bahaya saat start: ' + (msg || ('HTTP ' + res.status))); return; }
        if (kelas === 'slot_penuh') { log('Slot penuh @' + t.target + ', cari berikutnya.', 'warn'); continue; }
        log('Ditolak lain @' + t.target + ': ' + msg, 'warn');
      }
      berhenti('semua tugas ditolak lain/slot penuh (bukan cooldown)');
    } catch (e) {
      if (cooldownPR(e.message || e)) return tungguCooldown(String(e.message || e));
      berhenti(String(e.message || e));
    }
  }

  /* Ticker UI 1 detik: khusus memperbarui hitung mundur di panel,
     pil minimize, dan baris live tab Log. Terpisah dari loop tunggu
     supaya tampilan tetap jalan walau loop sedang tidur, panel
     diminimize, atau halaman baru dimuat ulang. */
  let timerUI = null;
  function pastikanTimerUI() {
    if (timerUI) return;
    timerUI = setInterval(() => {
      if (S.fase === 'cooldown' || S.fase === 'jeda') {
        // Ambil state terbaru (tombol Berhenti/minimize dari tab lain).
        // Adopsi state terbaru utuh, termasuk Berhenti/minimize dari tab lain.
        S = Object.assign({}, DEFAULTS, ambil(K_STATE, S));
        gambar();
        cobaSelesaikanCooldown();
        cobaSelesaikanJeda();
      }
    }, 1000);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    // Tab latar diperlambat browser: begitu terlihat lagi, hitung
    // mundur langsung benar dan deadline lewat langsung diselesaikan.
    gambar(); cobaSelesaikanCooldown(); cobaSelesaikanJeda();
  });
  window.addEventListener('focus', () => {
    gambar(); cobaSelesaikanCooldown(); cobaSelesaikanJeda();
  });

  /* Selesai cooldown tepat deadline, idempoten: dipanggil loop tunggu,
     ticker, dan visibilitychange; yang pertama mengubah fase menang,
     panggilan lain tidak melakukan apa-apa. */
  function cobaSelesaikanCooldown() {
    if (!S.jalan || S.fase !== 'cooldown' || !diPR) return false;
    if (sisaDetik(S.cooldownSampai) > 0) return false;
    S.fase = 'scan'; S.cooldownSampai = 0; save();
    log('Cooldown selesai, scan+start lagi.', 'ok');
    putaranPR();
    return true;
  }
  function cobaSelesaikanJeda() {
    if (!S.jalan || S.fase !== 'jeda' || !diPR) return false;
    if (sisaDetik(S.jedaSampai) > 0) return false;
    S.fase = 'scan'; S.jedaSampai = 0; save();
    putaranPR();
    return true;
  }

  let cooldownLoopAktif = false;
  async function tungguCooldown(msg, lanjut) {
    if (cooldownLoopAktif && lanjut) { pastikanTimerUI(); gambar(); return; }
    if (!lanjut) S.cooldownBeruntun = (S.cooldownBeruntun || 0) + 1;
    if (S.cooldownBeruntun > COOLDOWN_MAKS) {
      berhenti('cooldown pr.social ' + COOLDOWN_MAKS + 'x beruntun masih ditolak, berhenti: ' + msg);
      return;
    }
    S.fase = 'cooldown';
    if (!lanjut || !(S.cooldownSampai > Date.now())) {
      S.cooldownSampai = Date.now() + COOLDOWN_DETIK * 1000;
    }
    save(); pastikanTimerUI(); gambar();
    const sisaAwal = sisaDetik(S.cooldownSampai);
    log('Cooldown ' + S.cooldownBeruntun + '/' + COOLDOWN_MAKS +
      ': tunggu ' + formatHitungMundur(sisaAwal) +
      ', lalu scan+start lagi otomatis. Hitung mundur jalan di panel/log.', 'warn');
    if (cobaSelesaikanCooldown()) return; // deadline sudah lewat saat muat ulang
    cooldownLoopAktif = true;
    let sisaLogTerakhir = sisaAwal;
    try {
      while (S.jalan && S.fase === 'cooldown') {
        const sisa = sisaDetik(S.cooldownSampai);
        if (sisa <= 0) break;
        if (tonggakLogCooldown(sisa, sisaLogTerakhir)) {
          sisaLogTerakhir = sisa;
          log('Cooldown masih ' + formatHitungMundur(sisa) + ' lagi...', 'warn');
        }
        gambar();
        // Tidur pas sampai detik berikutnya/deadline, tidak lebih.
        await tidur(Math.min(1000, Math.max(50, S.cooldownSampai - Date.now())));
        const baru = Object.assign({}, DEFAULTS, ambil(K_STATE, S));
        if (baru.fase === 'cooldown' || !baru.jalan) S = baru;
      }
    } finally { cooldownLoopAktif = false; }
    cobaSelesaikanCooldown();
  }

  let pollTimer = null;
  function pantauTabIG() {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      const baru = Object.assign({}, DEFAULTS, ambil(K_STATE, {}));
      const berubah = baru.fase !== S.fase || baru.hasilVerifikasi !== S.hasilVerifikasi;
      S = baru;
      if (berubah) gambar();
      if (!S.jalan) { clearInterval(pollTimer); pollTimer = null; return; }
      if (S.fase === 'ke_pr' || S.fase === 'check') {
        clearInterval(pollTimer); pollTimer = null;
        log('Tab Instagram selesai' + (S.hasilVerifikasi ? ' (' + S.hasilVerifikasi + ')' : '') + ', lanjut api-check.', 'ok');
        cekDanLanjut();
      }
      if (S.fase === 'abaikan') {
        clearInterval(pollTimer); pollTimer = null;
        batalkanDanLanjut(S.alasanAbaikan || 'tombol Follow/Ikuti tidak ketemu');
      }
    }, 2000);
  }

  function keInstagram() {
    if (!S.target) { berhenti('target Instagram kosong sesudah start'); return; }
    S.fase = 'tunggu_ig'; S.hasilVerifikasi = ''; S.tabBaru = true; save();
    const url = 'https://www.instagram.com/' + S.target + '/';
    log('Buka tab baru Instagram @' + S.target + ', dashboard pr.social tetap terbuka...');
    let tab = null;
    try {
      if (typeof GM_openInTab === 'function') tab = GM_openInTab(url, { active: true, insert: true, setParent: true });
      else tab = window.open(url, '_blank');
    } catch (e) { tab = null; }
    if (tab) { pantauTabIG(); return; }
    S.tabBaru = false; S.fase = 'ke_ig'; save();
    log('Tab baru diblokir browser, fallback buka Instagram di tab ini.', 'warn');
    setTimeout(() => { location.href = url; }, 1200);
  }

  /* Batalkan tugas yang tombolnya tidak ketemu/tidak bisa diklik,
     catat diabaikan, lalu lanjut scan tugas berikutnya. Cancel hanya
     dari dashboard pr.social (tab IG tidak bisa memanggilnya). */
  async function batalkanDanLanjut(alasan) {
    if (!diPR) return;
    const order = S.order, target = S.target;
    S.abaikan = tambahAbaikan(S.abaikan, order, target);
    mulaiCatatTugas();
    perbaruiCatatan({ follow: 'diabaikan', followDetail: alasan, hasil: 'diabaikan',
      waktuSelesai: sekarang(), pesan: 'diabaikan: ' + alasan });
    S.fase = 'cancel'; save();
    log('Diabaikan @' + target + ': ' + alasan + ' (' + S.gagalTombol + '/' +
      GAGAL_TOMBOL_MAKS + ' gagal tombol beruntun). Batalkan tugas order ' + order + '...', 'warn');
    let cancelOk = false, cancelMsg = '';
    try {
      const res = await apiPR('/api/tasks/' + encodeURIComponent(order) + '/cancel', 'POST');
      cancelMsg = 'HTTP ' + res.status + ' ' + pesanDari(res);
      cancelOk = (res.status >= 200 && res.status < 300) ||
        /no active|not found|already|tidak ada|sudah/i.test(cancelMsg);
      if (res.status === 429 || adaBahaya(cancelMsg, '')) {
        perbaruiCatatan({ statusServer: 'cancel: ' + cancelMsg });
        berhenti('cancel kena 429/bahaya: ' + cancelMsg); return;
      }
    } catch (e) { cancelMsg = String(e.message || e); }
    perbaruiCatatan({ statusServer: 'cancel ' + (cancelOk ? 'ok' : 'gagal') + ': ' + cancelMsg });
    log('Cancel @' + target + ': ' + cancelMsg, cancelOk ? 'ok' : 'warn');
    S.order = null; S.target = ''; S.hasilVerifikasi = ''; S.alasanAbaikan = '';
    if (!cancelOk) {
      S.cancelGagal = (S.cancelGagal || 0) + 1;
      if (S.cancelGagal >= 2) { save(); berhenti('cancel tugas diabaikan gagal 2x, berhenti agar tidak loop tugas sama: ' + cancelMsg); return; }
    } else S.cancelGagal = 0;
    if (keputusanGagalTombol(S.gagalTombol) === 'berhenti') {
      save(); berhenti('tombol Follow/Ikuti gagal ' + GAGAL_TOMBOL_MAKS + 'x beruntun, berhenti total'); return;
    }
    if (!S.jalan) { save(); return; }
    // Jeda pendek lalu scan tugas berikutnya, tugas ini tidak diambil lagi.
    S.fase = 'jeda'; S.jedaSampai = Date.now() + 15000; save();
    log('Lanjut scan tugas berikutnya sesudah jeda 15 detik.');
    tungguJeda();
  }

  async function cekDanLanjut() {
    if (!S.jalan || !diPR || !S.order) return;
    try {
      S.fase = 'check';
      mulaiCatatTugas();
      perbaruiCatatan({ apiCheckTerkirim: true, apiCheckWaktu: sekarang(),
        follow: S.hasilVerifikasi ? 'terverifikasi' : 'tidak terverifikasi',
        followDetail: S.hasilVerifikasi || '' });
      save();
      log('Kirim api-check order ' + S.order + ' ...');
      const res = await apiPR('/api/tasks/' + encodeURIComponent(S.order) + '/api-check', 'POST');
      const msg = pesanDari(res);
      let st = statusDariRespons(res.data, 'HTTP ' + res.status + ' ' + msg);
      // Baca ulang keadaan tugas aktif dari server, catat apa adanya.
      try {
        const sesudah = await scanTugas();
        if (sesudah.aktif && String(sesudah.aktif.order_id || sesudah.aktif.id) === String(S.order)) {
          const st2 = statusDariRespons({ active: sesudah.aktif }, 'active sesudah api-check');
          st = { statusServer: st.statusServer + ' | ' + st2.statusServer,
            hasil: st.hasil !== 'belum' ? st.hasil : st2.hasil };
        } else {
          st = { statusServer: st.statusServer + ' | active sesudah api-check: tidak ada/tugas lain',
            hasil: st.hasil };
        }
      } catch (e2) {
        st = { statusServer: st.statusServer + ' | baca status sesudah api-check gagal: ' +
          String(e2.message || e2), hasil: st.hasil };
      }
      perbaruiCatatan({ statusServer: st.statusServer, hasil: st.hasil,
        waktuSelesai: sekarang() });
      save();
      if (res.status === 429 || adaBahaya(msg, '')) { berhenti('api-check 429/bahaya: ' + msg); return; }
      const d = res.data || {};
      const diterima = st.hasil === 'selesai' || st.hasil === 'on review' ||
        d.ok === true || (d.active && d.active.checking === true);
      log('api-check: HTTP ' + res.status + ' ' + msg + ' | hasil: ' + st.hasil +
        ' | status server: ' + st.statusServer, diterima ? 'sukses' : 'warn');
      if (!diterima) {
        perbaruiCatatan({ hasil: st.hasil === 'ditolak' ? 'ditolak' : 'gagal',
          pesan: 'api-check belum diterima server: ' + msg });
        berhenti('api-check belum sukses, berhenti agar tidak spam: ' + msg); return;
      }
      if (st.hasil === 'belum') {
        // Server menerima (ok) tapi tidak menyatakan selesai/review: catat jujur.
        perbaruiCatatan({ pesan: 'server menerima api-check, status akhir belum dinyatakan server' });
      }
      segarkanTanggalUTC();
      S.selesaiSesi = (S.selesaiSesi || 0) + 1; S.order = null; S.target = ''; S.gagalTombol = 0;
      if (capTercapai(S)) {
        S.jalan = false; S.fase = 'selesai'; S.alasan = 'cap hari ini selesai';
        log('★ Cap selesai ' + (S.selesaiSesi || 0) + '/' + S.cap, 'sukses'); save(); return;
      }
      const jeda = Math.round(S.jedaMin + Math.random() * Math.max(0, S.jedaMax - S.jedaMin));
      S.fase = 'jeda'; S.jedaSampai = Date.now() + jeda * 1000; save();
      log('Jeda ' + jeda + ' detik sebelum tugas berikutnya.');
      tungguJeda();
    } catch (e) { berhenti(String(e.message || e)); }
  }

  async function tungguJeda() {
    pastikanTimerUI(); gambar();
    if (cobaSelesaikanJeda()) return;
    while (S.jalan && S.fase === 'jeda') {
      const sisa = sisaDetik(S.jedaSampai);
      if (sisa <= 0) break;
      gambar();
      await tidur(Math.min(1000, Math.max(50, S.jedaSampai - Date.now())));
      const baru = Object.assign({}, DEFAULTS, ambil(K_STATE, S));
      if (baru.fase === 'jeda' || !baru.jalan) S = baru;
    }
    cobaSelesaikanJeda();
  }

  /* ---------- Instagram ---------- */
  function labelTombol(el) {
    return (el.innerText || el.textContent || el.getAttribute('aria-label') || '').trim();
  }
  function tombolFollow() {
    const els = Array.from(document.querySelectorAll('button, [role="button"]'));
    return els.filter((el) => {
      const t = labelTombol(el);
      const aria = el.getAttribute('aria-label') || '';
      return keadaanFollow([t, aria]) !== 'tidak_ketemu';
    });
  }
  function teksTombol() {
    return tombolFollow().flatMap((b) => [labelTombol(b), b.getAttribute('aria-label') || ''])
      .filter(Boolean);
  }

  async function putaranIG() {
    if (!S.jalan || !diIG) return;
    if (adaBahaya(document.body ? document.body.innerText.slice(0, 4000) : '', location.href) &&
        /challenge|checkpoint/i.test(location.href + document.title)) {
      berhenti('Instagram checkpoint/challenge. Selesaikan manual di aplikasi/browser, bot berhenti.');
      return;
    }
    const userDiUrl = bersihTarget(location.pathname.split('/').filter(Boolean)[0] || '');
    if (S.target && userDiUrl && userDiUrl.toLowerCase() !== S.target.toLowerCase()) {
      log('Tab Instagram ini bukan target @' + S.target + ', bot tidak klik di sini.', 'warn'); return;
    }
    S.fase = 'follow'; save();
    log('Di Instagram, cari tombol Follow @' + S.target + ' ...');
    for (let i = 0; i < 15; i++) {
      if (!S.jalan) return;
      const btns = tombolFollow();
      const teks = teksTombol();
      const keadaan = keadaanFollow(teks);
      if (keadaan === 'sudah') {
        S.gagalTombol = 0; S.hasilVerifikasi = '@' + S.target + ' sudah ' + (labelSukses(teks) || 'diikuti');
        perbaruiCatatan({ follow: 'terverifikasi', followDetail: S.hasilVerifikasi });
        log('Sudah ' + (labelSukses(teks) || 'Diikuti') + ', selesai di tab Instagram.', 'ok');
        return balikPR();
      }
      if (keadaan === 'belum') {
        const btn = btns.find((b) => keadaanFollow([labelTombol(b), b.getAttribute('aria-label') || '']) === 'belum');
        if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
          return abaikanTugas('tombol Follow/Ikuti tidak bisa diklik (nonaktif)');
        }
        log('Klik ' + (labelTombol(btn) || 'Ikuti') + ' sekali...');
        try { btn.click(); } catch (e) {
          return abaikanTugas('tombol Follow/Ikuti tidak bisa diklik: ' + String(e.message || e));
        }
        for (let j = 0; j < 10; j++) {
          await tidur(1000);
          const teks2 = teksTombol();
          if (keadaanFollow(teks2) === 'sudah') {
            S.gagalTombol = 0; S.hasilVerifikasi = '@' + S.target + ' tombol berubah jadi ' + (labelSukses(teks2) || 'Diikuti');
            perbaruiCatatan({ follow: 'terverifikasi', followDetail: S.hasilVerifikasi });
            log('Follow terverifikasi: tombol berubah jadi ' + (labelSukses(teks2) || 'Diikuti') + '.', 'ok');
            return balikPR();
          }
          if (adaBahaya(document.body.innerText.slice(0, 3000), location.href) &&
              /try again later|coba lagi nanti|feedback_required/i.test(document.body.innerText)) {
            berhenti('Instagram membatasi sesudah klik Follow (feedback_required/Coba Lagi Nanti).');
            return;
          }
        }
        return abaikanTugas('tombol Ikuti/Follow tidak berubah jadi Diikuti/Mengikuti/Following sesudah klik');
      }
      await tidur(1000);
    }
    return abaikanTugas('tombol Follow/Ikuti tidak ketemu di profil @' + S.target);
  }

  /* Tugas ini diabaikan saja: dashboard pr.social yang membatalkan
     (cancel) lalu scan tugas berikutnya. Bot TIDAK berhenti total,
     kecuali gagal tombol sudah 5x beruntun (diputuskan di dashboard
     sesudah cancel) atau ada checkpoint/challenge/feedback. */
  function abaikanTugas(alasan) {
    if (adaBahaya(document.body ? document.body.innerText.slice(0, 3000) : '', location.href) &&
        /checkpoint|challenge|feedback_required|try again later|coba lagi nanti/i
          .test(location.href + ' ' + (document.body ? document.body.innerText.slice(0, 3000) : ''))) {
      berhenti('Instagram checkpoint/challenge/feedback_required, berhenti total.');
      return;
    }
    S.gagalTombol = (S.gagalTombol || 0) + 1;
    S.abaikan = tambahAbaikan(S.abaikan, S.order, S.target);
    S.alasanAbaikan = alasan;
    S.fase = 'abaikan';
    perbaruiCatatan({ follow: 'diabaikan', followDetail: alasan, hasil: 'diabaikan',
      pesan: 'diabaikan: ' + alasan });
    save();
    log('Diabaikan @' + S.target + ': ' + alasan + ' (' + S.gagalTombol + '/' +
      GAGAL_TOMBOL_MAKS + '). Dashboard membatalkan tugas ini lalu lanjut tugas berikutnya.', 'warn');
    if (S.tabBaru) {
      setTimeout(() => { try { window.close(); } catch (e) { /* abaikan */ } }, 1000);
      setTimeout(() => log('Tab belum tertutup otomatis, tutup tab Instagram ini manual, dashboard sudah lanjut.', 'warn'), 2500);
    } else {
      setTimeout(() => { location.href = 'https://pr.social/tasks'; }, 1200);
    }
  }

  function balikPR() {
    S.fase = 'ke_pr'; save();
    if (S.tabBaru) {
      log('Selesai follow @' + S.target + '. Tab ini ditutup, dashboard pr.social lanjut api-check.', 'ok');
      setTimeout(() => { try { window.close(); } catch (e) { /* abaikan */ } }, 1000);
      setTimeout(() => log('Tab belum tertutup otomatis, tutup tab Instagram ini manual, dashboard sudah lanjut.', 'warn'), 2500);
    } else {
      setTimeout(() => { location.href = 'https://pr.social/tasks'; }, 1200);
    }
  }

  /* ---------- mulai ---------- */
  function init() {
    buatPanel(); pastikanTimerUI(); gambar();
    if (!S.jalan) return;
    if (diIG) putaranIG();
    else if (diPR && S.fase === 'abaikan') batalkanDanLanjut(S.alasanAbaikan || 'tombol Follow/Ikuti tidak ketemu');
    else if (diPR && (S.fase === 'ke_pr' || S.fase === 'check')) cekDanLanjut();
    else if (diPR && S.fase === 'tunggu_ig') pantauTabIG();
    else if (diPR && S.fase === 'jeda') tungguJeda();
    else if (diPR && S.fase === 'cooldown') { tungguCooldown('lanjut cooldown sesudah muat ulang', true); }
    else if (diPR && (S.fase === 'scan' || S.fase === 'ke_ig')) putaranPR();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
