# pr.social Akun Utama — Userscript Kiwi

Eksperimen akun utama pr.social yang jalan **di dalam browser**, tanpa kunci API.
Cookie pr.social dan Instagram tetap di browser, script tidak membaca/mengirim cookie.

## Pasang

1. Di Kiwi Browser, pasang ekstensi **Tampermonkey** dari Chrome Web Store.
2. Buka Tampermonkey → **Tambah script baru** → hapus isi bawaan → tempel seluruh isi
   `prsocial-utama.user.js` → simpan (Ctrl+S / menu Simpan).
   Cara lain: Tampermonkey → Utilitas → Impor dari file, pilih `prsocial-utama.user.js`.
3. Pastikan script aktif (saklar hijau).

## Siapkan akun

1. Di Kiwi yang sama, login **pr.social akun utama**.
2. Di Kiwi yang sama, login **instagram.com akun utama** (akun yang terhubung di pr.social).
3. Buka `https://pr.social/tasks`. Panel **pr.social Akun Utama** muncul di kanan bawah.

## Cara jalan

1. Atur **cap** (batas tugas **sesi ini**, bawaan 5) dan **jeda** (bawaan 30–90 detik).
   Hitungan cap mulai **0 tiap Mulai LIVE** dan reset saat tanggal UTC berganti
   (07:00 WIB); total sesi/hari sebelumnya tidak terbawa (v0.10.0, bug
   "Cap selesai 200/10" sesudah LIVE mulai).
2. Tekan **Scan saja (dry-run)** dulu: hanya menampilkan tugas, tidak mengambil apa pun.
3. Kalau hasil scan masuk akal, tekan **Mulai LIVE** dua kali dalam 3 detik
   (tekan pertama tombol berubah kuning "Tekan lagi untuk LIVE").
   Bot: scan tugas follow IG reward tertinggi → start → buka profil Instagram →
   buka tab baru Instagram (dashboard pr.social tetap terbuka) → klik tombol Ikuti/Follow asli → verifikasi Diikuti/Mengikuti/Following/Diminta/Requested → tab Instagram ditutup → dashboard api-check →
   api-check → jeda acak → ulangi sampai cap selesai.
4. Tekan **Berhenti** kapan saja untuk menghentikan.
5. Panel ringkas (maks 300px, kanan bawah): header titik status + hitungan cap,
   satu baris cap+jeda, tombol **Scan saja** dan **Mulai LIVE**; saat jalan tombol
   Mulai diganti **Berhenti** di posisi yang sama.
6. Panel bisa **diminimize**: tekan tombol **−**, panel mengecil jadi pil kecil
   **PR selesai/cap** dengan titik status. Tap pil untuk membuka lagi.
   Keadaan minimize diingat antar halaman/situs.
   Panel dan pil bisa **dipindah posisi**: tahan-geser header panel (baris judul)
   atau tahan-geser pilnya, lalu lepas. Posisi diingat antar halaman/situs dan
   tetap dijaga di dalam layar. Tap/klik biasa tetap jalan bila tidak digeser,
   tombol di panel tidak ikut drag. Klik dua kali header panel untuk
   mengembalikan posisi ke kanan bawah bawaan.
7. **Log terbuka secara bawaan** di panel, **Laporan** di tab sebelahnya;
   tap tab untuk membuka/menutup. Tombol Salin/Unduh laporan hanya muncul
   di tab Laporan.

## Laporan hasil tugas

Panel menampilkan laporan sesi berjalan: ringkasan (dicoba, selesai, on review,
gagal, total reward) dan riwayat tugas terakhir. Tiap tugas dicatat:

- target, reward, nomor order, waktu mulai/selesai dicatat;
- follow terverifikasi atau tidak (termasuk tombol berubah jadi Diikuti/Mengikuti);
- api-check terkirim atau belum, beserta waktunya;
- hasil: selesai / on review / ditolak / gagal / belum;
- **status server apa adanya** dari field balasan pr.social (mis. `paid=true`,
  `checking=true`, `status=...`). Bila server tidak menyatakan selesai/review,
  laporan menulis apa adanya, tidak dikarang.

Dua tombol di panel:

- **Salin laporan**: menyalin laporan sesi sebagai teks, siap ditempel/dikirim ke Muse.
- **Unduh laporan (.txt)**: mengunduh file `prsocial-laporan-YYYYMMDD-HHmm.txt`
  berisi laporan yang sama.

## Bot berhenti sendiri bila

- Instagram checkpoint/challenge/feedback_required atau "Coba Lagi Nanti".
- pr.social HTTP 429 asli atau kata bahaya di field error/message server.
  Angka 429 di dalam id/hash JSON sukses (ok:true, completion in_progress)
  bukan bahaya: start dianggap berhasil dan bot lanjut follow (v0.9.0).
- Tombol Ikuti/Follow tidak ketemu/tidak bisa diklik/tidak berubah sesudah
  klik: tugas itu **dibatalkan (cancel) dan diabaikan saja**, bot lanjut scan
  tugas berikutnya (tugas/target yang sama tidak diambil lagi sesi itu).
  Tercatat di log dan laporan sebagai **diabaikan**. Batas aman: gagal tombol
  **5 kali beruntun** baru bot berhenti total. Follow berhasil mereset hitungan.
- Tab baru diblokir browser: bot fallback tab yang sama dengan pesan jelas.
- Semua tugas slot penuh/ditolak lain (slot penuh satu tugas dicari penggantinya).
- Pesan "Your follows are being checked. Please try again in a few minutes"
  adalah **cooldown pr.social**, bukan slot penuh: bot tunggu 5 menit, lalu
  scan+start lagi otomatis. Hitung mundur update **tiap 1 detik** di status
  panel, baris live di atas Log, dan pil minimize (PR ⏳ m:ss); log berkala
  ditulis tiap menit lalu 30 dan 10 detik terakhir. Timer dihitung dari
  deadline tersimpan, jadi tetap benar sesudah pindah halaman, minimize,
  atau muat ulang, dan selesai tepat waktu. Maks 3x cooldown
  beruntun, sesudah itu bot berhenti. Log membedakan slot penuh, cooldown,
  dan ditolak lain. Cap yang kamu atur tidak diubah script (bawaan 5).
- api-check belum sukses (berhenti agar tidak spam).
- Cap sesi ini selesai.

## Catatan

- Ini eksperimen akun baru. Mulai cap 5, jangan dinaikkan cepat.
- Bila Instagram membatasi, berhenti hari itu, selesaikan verifikasi manual di aplikasi resmi.
- Jalur Kunci API belum ada di script ini; nanti ditambah terpisah bila eksperimen utama terbukti.

Bahasa tombol Instagram Indonesia dan Inggris dikenali: Ikuti/Follow, Diikuti/Mengikuti/Following, Diminta/Requested, termasuk aria-label.
