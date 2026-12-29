# Mekanisme userscript pr.social akun utama

## Kenapa userscript, bukan Termux

Bot Termux terbukti bisa scan + start tugas pr.social, tetapi request Instagram dari
Termux kena 429 lalu `feedback_required` walau cookie lengkap dan User-Agent disamakan.
Instagram tidak percaya pola request Termux. Userscript jalan di sesi browser asli Kiwi:
follow diklik di DOM Instagram, cookie tidak pernah dibaca script.

## Alur

1. `pr.social/tasks`: panel muncul. Dry-run default, LIVE harus tekan Mulai + konfirmasi.
2. Scan `GET /api/cabinet/tasks` (same-origin, cookie browser), saring follow Instagram,
   urut reward tertinggi.
3. Start `POST /api/tasks/{order}/start`. Slot penuh → coba tugas berikutnya (maks 10).
   Tugas aktif yang sudah ada dipakai lebih dulu.
4. Pindah tab yang sama ke `instagram.com/{target}/`, cari tombol Follow/Ikuti di DOM,
   klik sekali, verifikasi berubah Following/Mengikuti/Requested/Diminta.
5. Balik `pr.social/tasks`, submit `POST /api/tasks/{order}/api-check`.
6. Sukses → hitung cap hari ini, jeda acak 30–90 detik (bisa diatur), ulangi.
7. State + log disimpan `GM_setValue` agar lanjut sesudah pindah halaman antar situs.
   Tanpa GM storage (bukan Tampermonkey), state tidak lanjut antar situs dan panel memperingatkan.

## Pengaman berhenti

Checkpoint/challenge/feedback_required/429, tombol Follow tidak ketemu 3x,
semua slot penuh, api-check belum sukses, cap selesai, tombol Berhenti.
Klik Follow hanya sekali per tugas, tidak spam.

## Pemisahan jalur

Hanya akun utama, tanpa kunci API. Di kode ada penanda `JalurUtama` dan komentar
jalur Kunci API nanti ditambah sebagai modul terpisah, belum diimplementasikan.

## Belum terbukti

Belum dijalankan live. Bentuk balasan start/api-check sukses mengikuti pola bot Termux
(`ok`/`active`/`paid`); bila server membalas bentuk lain, log panel menampilkan pesan
server persis untuk iterasi berikutnya. Teks tombol Follow Indonesia/Inggris ditangani.
