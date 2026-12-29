const assert = require('assert');
const m = require('../prsocial-utama.user.js');

assert.strictEqual(m.bersihTarget('@prsocial.app'), 'prsocial.app');
assert.strictEqual(m.bersihTarget('https://www.instagram.com/lara_sawaya/?x=1'), 'lara_sawaya');

const tugas = m.parseTugas({ list: { rows: [
  { id: 1, platform: 'instagram', action: 'follow', target: '@a', reward: 0.002 },
  { id: 2, platform: 'instagram', action: 'follow', target: '@b', reward: 0.0043 },
  { id: 3, platform: 'tiktok', action: 'follow', target: '@c', reward: 9 },
  { id: 4, platform: 'instagram', action: 'like', target: '@d', reward: 9 }
] } });
assert.deepStrictEqual(tugas.map(t => t.id), [2, 1]);

assert.strictEqual(m.slotPenuh('All places are taken'), true);
assert.strictEqual(m.slotPenuh('ok'), false);
assert.strictEqual(m.keadaanFollow(['Follow']), 'belum');
assert.strictEqual(m.keadaanFollow(['Following']), 'sudah');
assert.strictEqual(m.keadaanFollow(['Requested']), 'sudah');
assert.strictEqual(m.keadaanFollow(['Ikuti']), 'belum');
assert.strictEqual(m.keadaanFollow(['Diikuti']), 'sudah');
assert.strictEqual(m.keadaanFollow(['Mengikuti']), 'sudah');
assert.strictEqual(m.keadaanFollow(['Diminta']), 'sudah');
assert.strictEqual(m.labelSukses(['Kirim pesan', 'Diikuti']), 'Diikuti');
assert.strictEqual(m.keadaanFollow(['Message']), 'tidak_ketemu');
assert.strictEqual(m.adaBahaya('feedback_required Coba Lagi Nanti', ''), true);
assert.strictEqual(m.adaBahaya('halaman profil biasa', 'https://instagram.com/x/'), false);
assert.strictEqual(m.DEFAULTS.cap, 5);
assert.strictEqual(m.DEFAULTS.minimize, false);

// status server apa adanya, tidak dikarang
assert.strictEqual(m.statusDariRespons({ active: { paid: true, status: 'paid' } }, '').hasil, 'selesai');
assert.strictEqual(m.statusDariRespons({ active: { checking: true, status: 'checking' } }, '').hasil, 'on review');
assert.strictEqual(m.statusDariRespons({ ok: true }, 'ok').hasil, 'belum');
assert.ok(m.statusDariRespons({ ok: true }, 'ok').statusServer.includes('ok=true'));
assert.strictEqual(m.statusDariRespons({ status: 'rejected' }, '').hasil, 'ditolak');
assert.ok(m.statusDariRespons({}, '').statusServer.includes('tidak memberi field status'));

const riwayat = [
  { sesiId: 's1', order: 1, target: 'a', reward: 0.0043, waktuMulai: '19.20', waktuSelesai: '19.21',
    follow: 'terverifikasi', followDetail: '@a tombol berubah jadi Diikuti',
    apiCheckTerkirim: true, apiCheckWaktu: '19.21', hasil: 'on review', statusServer: 'checking=true', pesan: '' },
  { sesiId: 's1', order: 2, target: 'b', reward: 0.002, waktuMulai: '19.22', waktuSelesai: '19.23',
    follow: 'tidak terverifikasi', followDetail: '', apiCheckTerkirim: false, apiCheckWaktu: '',
    hasil: 'gagal', statusServer: '', pesan: 'tombol tidak berubah' },
  { sesiId: 's0', order: 3, target: 'lama', reward: 9, hasil: 'selesai' }
];
assert.deepStrictEqual(m.ringkasSesi(riwayat, 's1'),
  { dicoba: 2, selesai: 0, onReview: 1, gagal: 1, diabaikan: 0, totalReward: 0.0043 });
const laporan = m.buatLaporan(riwayat, 's1', '29 Des 2026 19.25');
assert.ok(laporan.includes('dicoba 2, selesai 0, on review 1, gagal/ditolak 1, diabaikan (tombol tidak ketemu) 0'));
assert.ok(laporan.includes('@a reward 0.0043 order 1'));
assert.ok(laporan.includes('follow: terverifikasi'));
assert.ok(laporan.includes('api-check terkirim: ya'));
assert.ok(laporan.includes('status server: checking=true'));
assert.ok(!laporan.includes('@lama'));
// cooldown pr.social bukan slot penuh/bahaya
assert.strictEqual(m.cooldownPR('Your follows are being checked. Please try again in a few minutes.'), true);
assert.strictEqual(m.klasifikasiStart('Your follows are being checked. Please try again in a few minutes.', 400), 'cooldown');
assert.strictEqual(m.klasifikasiStart('All places are taken', 400), 'slot_penuh');
assert.strictEqual(m.klasifikasiStart('HTTP 429', 429), 'bahaya');
assert.strictEqual(m.klasifikasiStart('task not available', 400), 'ditolak_lain');
assert.strictEqual(m.COOLDOWN_DETIK, 300);
assert.strictEqual(m.COOLDOWN_MAKS, 3);
assert.strictEqual(m.DEFAULTS.cap, 5);
console.log('test logika userscript: semua lolos');

// posisi panel/pil bisa digeser, diingat sebagai rasio, tetap dalam layar
assert.strictEqual(m.DEFAULTS.posisi, null);
assert.deepStrictEqual(m.clampPosisi(-50, 9999, 300, 200, 400, 800), { x: 8, y: 592 });
assert.deepStrictEqual(m.clampPosisi(50, 60, 300, 200, 400, 800), { x: 50, y: 60 });
// panel lebih besar dari layar: tetap di margin, tidak negatif
assert.deepStrictEqual(m.clampPosisi(100, 100, 500, 900, 400, 800), { x: 8, y: 8 });
const rasio = m.rasioPosisi(8, 592, 300, 200, 400, 800);
assert.deepStrictEqual(rasio, { rx: 0, ry: 1 });
// rasio sama di layar lebih besar: tetap pojok kiri bawah ruang gerak
assert.deepStrictEqual(m.posisiDariRasio(rasio, 300, 200, 1000, 800), { x: 8, y: 592 });
assert.deepStrictEqual(m.posisiDariRasio({ rx: 1, ry: 0 }, 300, 200, 400, 800), { x: 92, y: 8 });
// rasio rusak/kosong aman
assert.strictEqual(m.posisiDariRasio(null, 300, 200, 400, 800), null);
assert.deepStrictEqual(m.posisiDariRasio({ rx: 9, ry: -9 }, 300, 200, 400, 800), { x: 92, y: 8 });
// ambang drag: tap kecil bukan drag, geser jauh drag
assert.strictEqual(m.geserCukup(2, 2), false);
assert.strictEqual(m.geserCukup(10, 0), true);
console.log('test posisi drag: semua lolos');

// timer cooldown/jeda dari deadline tersimpan
const t0 = 1000000;
assert.strictEqual(m.sisaDetik(t0 + 300000, t0), 300);
assert.strictEqual(m.sisaDetik(t0 + 299500, t0), 300); // ceil ke detik tampil
assert.strictEqual(m.sisaDetik(t0 + 1000, t0), 1);
assert.strictEqual(m.sisaDetik(t0, t0), 0);            // tepat deadline selesai
assert.strictEqual(m.sisaDetik(t0 - 60000, t0), 0);    // lewat deadline (tab latar/muat ulang)
assert.strictEqual(m.sisaDetik(0, t0), 0);
assert.strictEqual(m.sisaDetik(null, t0), 0);
// hitung mundur turun 1 detik tiap detik dari deadline yang sama
assert.strictEqual(m.sisaDetik(t0 + 300000, t0 + 1000), 299);
assert.strictEqual(m.sisaDetik(t0 + 300000, t0 + 61000), 239);
assert.strictEqual(m.formatHitungMundur(300), '5:00');
assert.strictEqual(m.formatHitungMundur(299), '4:59');
assert.strictEqual(m.formatHitungMundur(61), '1:01');
assert.strictEqual(m.formatHitungMundur(9), '0:09');
assert.strictEqual(m.formatHitungMundur(0), '0:00');
assert.strictEqual(m.formatHitungMundur(-5), '0:00');
// log berkala hanya di tonggak, tidak spam tiap detik, tidak dobel
assert.strictEqual(m.tonggakLogCooldown(240, 300), true);
assert.strictEqual(m.tonggakLogCooldown(239, 240), false);
assert.strictEqual(m.tonggakLogCooldown(60, 120), true);
assert.strictEqual(m.tonggakLogCooldown(60, 60), false);
assert.strictEqual(m.tonggakLogCooldown(10, 30), true);
assert.strictEqual(m.tonggakLogCooldown(5, 10), false);
console.log('test timer cooldown: semua lolos');

// tombol tidak ketemu: abaikan tugas, lanjut berikutnya, berhenti di 5x beruntun
assert.strictEqual(m.GAGAL_TOMBOL_MAKS, 5);
assert.strictEqual(m.keputusanGagalTombol(1), 'abaikan');
assert.strictEqual(m.keputusanGagalTombol(4), 'abaikan');
assert.strictEqual(m.keputusanGagalTombol(5), 'berhenti');
let abaikan = m.tambahAbaikan([], 111, 'targeta');
abaikan = m.tambahAbaikan(abaikan, 111, 'targeta'); // dedupe
assert.strictEqual(abaikan.length, 2); // kunci order + target, dedupe
assert.strictEqual(m.tugasDiabaikan(abaikan, 111, 'lain'), true);
assert.strictEqual(m.tugasDiabaikan(abaikan, 222, 'targeta'), true); // target sama order baru
assert.strictEqual(m.tugasDiabaikan(abaikan, 222, 'targetb'), false);
assert.deepStrictEqual(
  m.saringTugas([{ id: 111, target: 'targeta' }, { id: 222, target: 'targetb' }], abaikan)
    .map(t => t.id), [222]);
// laporan mencatat diabaikan terpisah dari gagal
const riwayatAbaikan = [
  { sesiId: 's2', order: 9, target: 'x', reward: 0.003, hasil: 'diabaikan',
    follow: 'diabaikan', followDetail: 'tombol Follow/Ikuti tidak ketemu',
    apiCheckTerkirim: false, statusServer: 'cancel ok: HTTP 200', pesan: 'diabaikan' }
];
assert.strictEqual(m.ringkasSesi(riwayatAbaikan, 's2').diabaikan, 1);
assert.strictEqual(m.ringkasSesi(riwayatAbaikan, 's2').gagal, 0);
const lapAbaikan = m.buatLaporan(riwayatAbaikan, 's2', '29 Des 2026');
assert.ok(lapAbaikan.includes('diabaikan (tombol tidak ketemu) 1'));
assert.ok(lapAbaikan.includes('userscript v0.10.0'));
console.log('test abaikan tombol tidak ketemu: semua lolos');

// bug 29 Des 23:38: angka 429 di id JSON sukses bukan bahaya
const respSukses = { ok: true, completion: { id: 383942950, order_id: 5093848,
  user_id: 981502, social_account_id: 2786437, status: 'in_progress',
  screenshot_path: null, ai_verified: null, started_at: '2026-12-29 16:38:46' } };
assert.strictEqual(m.pesanServer(respSukses, JSON.stringify(respSukses), 200), '');
assert.strictEqual(m.startBerhasil(respSukses, 200), true);
assert.strictEqual(m.klasifikasiStart(m.pesanServer(respSukses, '', 200), 200), 'ditolak_lain');
assert.strictEqual(m.adaBahaya(JSON.stringify(respSukses), ''), false);
// 429 asli tetap bahaya: HTTP status, atau kata di field error
assert.strictEqual(m.klasifikasiStart('', 429), 'bahaya');
assert.strictEqual(m.klasifikasiStart('Too many requests', 400), 'bahaya');
assert.strictEqual(m.startBerhasil({ error: 'Too many requests' }, 429), false);
assert.strictEqual(m.pesanServer({ error: 'All places are taken' }, '', 400), 'All places are taken');
assert.strictEqual(m.klasifikasiStart(m.pesanServer({ error: 'All places are taken' }, '', 400), 400), 'slot_penuh');
console.log('test 429 palsu di id JSON: semua lolos');

// bug 30 Des 01:14: Cap selesai 200/200, LIVE mulai, Cap selesai 200/10
// total lama terbawa padahal cap baru 10. Cap = tugas sesi ini saja.
const tCap = Date.UTC(2026, 11, 29, 18, 16, 38); // 30 Des 01:16 WIB
assert.strictEqual(m.tanggalUTC(tCap), '2026-12-29');
let stCap = { cap: 10, selesaiHariIni: 200, tanggal: '2026-12-29' }; // state lama, tanpa selesaiSesi
assert.strictEqual(m.resetHitunganCap(stCap, tCap, false), true);
assert.strictEqual(stCap.selesaiSesi, 0);
assert.strictEqual(m.capTercapai(stCap), false); // bukan 200/10 lagi
stCap = { cap: 200, selesaiSesi: 200, selesaiHariIni: 200, tanggal: '2026-12-29' };
assert.strictEqual(m.capTercapai(stCap), true); // sesi itu memang selesai 200/200
stCap.cap = 10;
assert.strictEqual(m.resetHitunganCap(stCap, tCap, true), true); // Mulai LIVE sesi baru
assert.strictEqual(stCap.selesaiSesi, 0);
assert.strictEqual(m.capTercapai(stCap), false);
stCap.selesaiSesi = 9;
assert.strictEqual(m.resetHitunganCap(stCap, tCap + 60000, false), false); // tanggal UTC sama, hitungan sesi utuh
assert.strictEqual(stCap.selesaiSesi, 9);
assert.strictEqual(m.resetHitunganCap(stCap, Date.UTC(2026, 11, 30, 0, 0, 1), false), true); // UTC berganti
assert.strictEqual(stCap.selesaiSesi, 0);
assert.strictEqual(stCap.tanggal, '2026-12-30');
console.log('test cap sesi reset: semua lolos');

// status sesudah api-check dicatat apa adanya, tidak dikarang selesai/review
const stApi = m.statusDariRespons(
  { active: { paid: false, checking: false, site_check: true, check_late: false } },
  'active sesudah api-check');
assert.strictEqual(stApi.statusServer,
  'paid=false, checking=false, site_check=true, check_late=false, pesan=active sesudah api-check');
assert.strictEqual(stApi.hasil, 'belum');
console.log('test status api-check apa adanya: semua lolos');
