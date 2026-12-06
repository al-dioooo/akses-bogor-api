# Arsitektur

Sumber keputusan: [ADR-0013](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0013-tech-stack-nextjs-fastify.md), [ADR-0025](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0025-api-dan-postgresql-di-vps-sendiri.md), [ADR-0026](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0026-api-dan-postgresql-di-evergarden-oci.md), [ADR-0029](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0029-akun-better-auth-dan-sesi-lewat-server-web.md), [ADR-0030](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0030-email-transaksional-resend.md), dan [ADR-0048](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0048-web-di-host-sendiri-di-evergarden-oci.md). Diagram di bawah memuat bagian yang sudah ada dan yang direncanakan; yang direncanakan ditandai garis putus-putus.

```mermaid
flowchart LR
  B[Browser / PWA] -->|halaman + cookie sesi| W[akses-bogor-web<br/>Next.js di Evergarden, lewat Cloudflare Tunnel]
  W -->|render di server, Bearer sesi| F[akses-bogor-api<br/>Fastify + Better Auth di Evergarden, lewat Cloudflare Tunnel]
  F --> DB[(PostgreSQL 17 + PostGIS di Evergarden)]
  DB -.->|pg_dump tiap malam| BK[(R2 privat: cadangan)]
  F -->|foto laporan, WebP tanpa metadata| R2[(Cloudflare R2: bucket foto privat dan publik)]
  F -->|kode masuk| E[Resend: email]
  F -->|kunci publik| G[Google: verifikasi ID token]
  F -->|token peta sementara, pencarian tempat| M[Mapbox: Tokens API, Search Box]
```

- Browser tidak pernah terhubung langsung ke API, database, atau R2. Server web menyimpan token sesi di cookie miliknya dan mengirimnya ke API sebagai `Authorization: Bearer`; setiap request yang menyentuh data akun diperiksa sesi dan perannya di API ([ADR-0029](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0029-akun-better-auth-dan-sesi-lewat-server-web.md)).
- Aplikasi, migrasi, dan seed memakai satu koneksi (`DATABASE_URL`) ke PostgreSQL di mesin yang sama, lewat Unix socket dengan autentikasi peer. Produksi berjalan di Evergarden, VM OCI region Batam, bersama web; cara deploy ada di [README](../README.md#deployment).
- Foto diperkecil di browser, lalu diperiksa ulang, disandikan ulang dengan sharp, dan dihapus metadata EXIF-nya di API sebelum disimpan ke bucket R2 privat ([ADR-0023](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0023-hingga-sepuluh-foto-bertag-per-laporan.md), [ADR-0031](https://github.com/al-dioooo/akses-bogor-docs/blob/main/decisions/0031-foto-laporan-di-bucket-r2-privat.md)). Di development tanpa R2, foto disimpan di folder `.data/foto`.

## Alur Request

```mermaid
sequenceDiagram
  participant K as Klien
  participant F as Fastify
  participant DB as PostgreSQL
  K->>F: Request
  F->>F: CORS, rate limit, validasi skema Zod
  F->>DB: Query lewat Drizzle
  DB-->>F: Data
  F-->>K: Respons sesuai skema, atau { galat, pesan }
```

## Model Data

Mengikuti model data di [PRD bagian 9](https://github.com/al-dioooo/akses-bogor-docs/blob/main/product/prd.md). Skema ada di [src/db/schema.ts](../src/db/schema.ts), migrasi di [drizzle/](../drizzle).

```mermaid
erDiagram
  districts ||--o{ places : "kecamatan"
  places ||--|{ place_facilities : "4 fasilitas"
  places ||--o{ reports : "perubahan, kekurangan"
  places ||--o{ photos : "foto terbit"
  reports ||--o{ photos : "foto laporan"
  users |o--o{ reports : "pelapor, verifikator"
  users |o--o{ photos : "unggahan belum terpasang"
  districts |o--o{ reports : "kecamatan hasil hitung"
  users |o--o{ audit_log : "pengubah"
  reports ||--o{ report_clarifications : "pertanyaan dan jawaban"
  report_clarifications |o--o{ photos : "foto dari jawaban"
  reports ||--o{ report_emails : "email yang menunggu"
  knowledge_sources ||--o{ knowledge_passages : "potongan teks"
  knowledge_sources ||--o{ osm_features : "fitur OSM"
  knowledge_sources ||--o{ transit_routes : "rute bus dan angkot"
  knowledge_sources ||--o{ disability_counts : "jumlah terdaftar"
  knowledge_sources ||--o{ osm_places : "tempat umum OSM"
  districts ||--o{ disability_counts : "per kecamatan"
  districts ||--o{ osm_places : "di kecamatan"
```

| Tabel | Isi | Keputusan |
| --- | --- | --- |
| `districts` | Enam kecamatan Kota Bogor dengan batas wilayah (MultiPolygon) dari OpenStreetMap, diisi migrasi | ADR-0010, ADR-0034 |
| `places` | Lokasi yang sudah terbit: kategori, titik (SRID 4326), patokan, deskripsi, status dan ringkasan fasilitas yang disimpan, tanggal verifikasi terakhir | ADR-0004, ADR-0015, ADR-0018 |
| `place_facilities` | Jawaban, alasan, dan catatan untuk setiap fasilitas; alasan hanya boleh ada saat Tidak tersedia | ADR-0017, ADR-0022 |
| `reports` | Laporan baru, perubahan, dan kekurangan dengan isian apa adanya, titik dan kecamatan hasil hitung, kunci draf, status verifikasi, alasan baku R1–R6, pertanyaan klarifikasi yang sedang terbuka, dan catatan internal verifikator | ADR-0006, ADR-0019, ADR-0033, ADR-0036 |
| `report_clarifications` | Pertanyaan klarifikasi verifikator dan jawaban pelapor, berurutan, masing-masing dengan tenggat 7 hari | ADR-0036 |
| `photos` | Berkas di R2, tag objek, teks alternatif, keterangan, dan status moderasi, area yang dikaburkan saat terbit, dan klarifikasi asal foto. Foto yang baru diunggah mencatat pengunggahnya sampai dipasang ke laporan | ADR-0023, ADR-0031, ADR-0037 |
| `users` | Nama tampilan, email (unik tanpa membedakan huruf besar), peran, waktu dan versi persetujuan Kebijakan Privasi | ADR-0011, ADR-0014, ADR-0029 |
| `sessions`, `accounts`, `verifications` | Milik Better Auth: sesi (token tanpa tanda tangan), tautan akun Google, dan kode email (HMAC). Kolom token Google, IP, dan user agent selalu kosong | ADR-0029 |
| `photo_deletions` | Berkas foto di R2 yang menunggu dihapus, mis. foto laporan belum terbit milik akun yang dihapus | ADR-0024 |
| `audit_log` | Siapa mengubah apa dan kapan, tanpa data pribadi; pengubah kosong dengan label `sistem` atau `skrip` untuk tindakan tanpa akun, dan kosong tanpa label berarti akunnya sudah dihapus | FR-35, ADR-0024, ADR-0038 |
| `report_emails` | Email status laporan yang menunggu dikirim atau dicoba ulang: hanya id laporan dan jenis email | ADR-0039 |
| `knowledge_sources` | Sumber basis pengetahuan agen rute: jenis, judul, alamat, lisensi, atribusi, tanggal ambil, dan SHA-256 unduhan. Menghapus sumber menghapus semua barisnya | ADR-0042 |
| `knowledge_passages` | Potongan teks regulasi, dokumen AksesBogor, dan rute angkutan dengan sitasi; kolom `search` (tsvector `simple`) dihitung PostgreSQL, kolom `search_stem` (bentuk dasar) dihitung API | ADR-0042, ADR-0044 |
| `osm_features` | Fitur OpenStreetMap di Kota Bogor (tangga, kerb, ramp, lift, pintu masuk, guiding block, halte, tempat bertag `wheelchair`) dengan tag dalam daftar izin; data ODbL | ADR-0042 |
| `transit_routes` | Relasi rute bus dan angkot OpenStreetMap, garisnya dipotong ke Kota Bogor, dengan halte berurutan; data ODbL | ADR-0042 |
| `disability_counts` | Jumlah penyandang disabilitas terdaftar di Dinas Sosial per kecamatan, tahun, dan jenis, dari Open Data Kota Bogor; label asli sumber hanya untuk sitasi | ADR-0043 |
| `osm_places` | Kampus, masjid, halte, dan rumah sakit di Kota Bogor dari OpenStreetMap, dengan kecamatannya; tempat tanpa lokasi AksesBogor berkategori sama dalam 50 m dihitung sebagai belum punya data; data ODbL | ADR-0004, ADR-0043 |

Saat akun dihapus, `reporter_id` di laporan, `reviewer_id`, penanya klarifikasi, dan pengubah di log audit menjadi kosong (`ON DELETE SET NULL`); penghapusan laporan yang belum terbit beserta klarifikasi, foto, dan antrean emailnya dijalankan `deleteAccount` di `src/auth/account-service.ts` dalam satu transaksi (ADR-0024). Klarifikasi pada laporan yang sudah terbit tetap tersimpan tanpa nama pelapor dan hanya dilihat verifikator.

## Struktur Folder

| Folder | Isi |
| --- | --- |
| `src/config` | Validasi environment variable |
| `src/bootstrap` | Tahap penyusunan aplikasi yang dipanggil `buildApp` di `src/app.ts` (ADR-0060), berurutan: instance Fastify (`server-setup.ts`), database (`database-setup.ts`), objek bersama seperti mailer, akun, penyimpanan foto, klien peta, dan model AI (`container-setup.ts`), plugin swagger, CORS, dan rate limit (`app-plugin-setup.ts`), penanganan galat (`error-handler-setup.ts`), pendaftaran route (`routes-setup.ts`), dan penjadwal latar belakang (`background-job-setup.ts`). Penyedia petunjuk dibuat di `hint-routes-setup.ts` saja, di luar container yang memegang model AI (ADR-0052) |
| `src/db` | Klien Drizzle dan skema tabel |
| `drizzle` | Migrasi SQL hasil `pnpm db:generate` |
| `src/http` | Kelas galat dan skema respons galat, pemeriksaan bersama untuk route (`guards.ts`: akun belum diatur, galat 401/403/503), kunci rate limit dan galat 429 dengan `retry-after` (`rate-limit.ts`), dan header `no-store` (`reply.ts`) |
| `src/domain` | Aturan bisnis tanpa HTTP, mis. aturan status lokasi |
| `src/places` | Lokasi dan kecamatan dalam lapisan handler dan service (ADR-0060): handler HTTP route lokasi dan kecamatan (`places-handler.ts`), kandidat OSM sebagai GeoJSON, lokasi wajib ada, dan pemeriksaan data disabilitas (`places-service.ts`), query baca lokasi (`queries.ts`), dan skema Zod (`schemas.ts`) |
| `src/reports` | Laporkan dalam lapisan handler dan service (ADR-0060): handler HTTP dengan batas unggah foto per akun (`reports-handler.ts`), simpan foto dan kirim laporan atau terbit langsung oleh admin (`reports-service.ts`), aturan kirim laporan (`submit.ts`), cek kecamatan dan lokasi mirip (`location.ts`), Laporan saya dan klarifikasi, dan skema Zod |
| `src/photos` | Pemeriksaan dan pemrosesan foto (sharp), penyimpanan R2 atau folder lokal, dan pembersihan berkas (ADR-0031) |
| `src/map` | Token Mapbox sementara untuk browser (ADR-0016), pencarian tempat lewat Search Box (ADR-0032), rute jalan kaki lewat Directions dengan hambatan OSM di dekatnya, hanya untuk browser pengguna (ADR-0042), skema Zod route Peta dan rute (`schemas.ts`), serta lapisan handler dan service route Peta (ADR-0060): handler HTTP (`map-handler.ts`) dan token serta pencarian dengan galat penyedia (`map-service.ts`) |
| `src/auth` | Akun (ADR-0029) dalam lapisan handler dan service (ADR-0060): handler HTTP route masuk dan keluar (`auth-handler.ts`) dan route `/me` (`account-handler.ts`), konfigurasi Better Auth dan pemeriksaan sesi (`auth-service.ts`), kode masuk lewat email, masuk dengan Google, dan keluar (`sign-in-service.ts`), lengkapi dan ubah akun, hapus akun, dan pembersihan berkala (`account-service.ts`), aturan akun (`rules.ts`), dan skema Zod route masuk dan `/me` (`schemas.ts`) |
| `src/email` | Isi email dan pengirim Resend atau log (ADR-0030) |
| `src/admin` | Admin dalam lapisan handler dan service (ADR-0060): handler HTTP tim verifikasi dan kelola tempat (`admin-handler.ts`), peran akun (`roles.ts`, ADR-0035), baca tempat untuk admin (`places.ts`), ubah, turunkan, dan terbit langsung (`edit.ts`, ADR-0051), dan skema Zod (`schemas.ts`) |
| `src/audit` | Penulis log audit dan pembanding nilai sebelum dan sesudah (ADR-0038) |
| `src/verification` | Panel verifikator, dengan handler HTTP di `verification-handler.ts` (ADR-0060) dan modul logika sebagai service: antrean, laporan untuk diperiksa, foto laporan yang belum terbit beserta moderasinya (`photos.ts`, ADR-0037), dan lokasi yang perlu dicek ulang (ADR-0035, ADR-0036) |
| `src/knowledge` | Basis pengetahuan agen rute: pengolah data OSM, regulasi, dan dokumen, penulisan per sumber, dan retrieval full-text (ADR-0042) |
| `src/contribute` | Data untuk kontributor: jumlah disabilitas terdaftar, tempat umum OSM tanpa data AksesBogor, prioritas kecamatan, dan batas kecamatan untuk peta (ADR-0043), dengan skema Zod route kecamatan (`schemas.ts`) |
| `src/agent` | Alat untuk model agen kontributor dan asisten rute publik, daftar alat dengan larik `tools` format OpenAI, adapter Claude API dan OpenRouter, putaran agen untuk `POST /agent/ask` dan `POST /route-assistant/ask`, instruksi sistem, pemeriksaan jawaban, batas harian, skema Zod route agen dan asisten (`schemas.ts`), handler HTTP agen dengan pemeriksaan akses dan batas per akun atau per IP (`agent-handler.ts`, ADR-0060), jatah pertanyaan kontributor (`agent-service.ts`), serta handler dan service asisten rute publik (`assistant-handler.ts`, `assistant-service.ts`) (ADR-0042, ADR-0043, ADR-0047, ADR-0050) |
| `src/hints` | Petunjuk aksesibilitas dari Mapbox dan Google dan salinan tersimpan (ADR-0052), dengan handler HTTP (`hints-handler.ts`, ADR-0060) dan pencarian tempat lalu petunjuk (`hints-service.ts`). Hanya `routes/hints-route.ts`, `bootstrap/hint-routes-setup.ts`, dan skrip petunjuk serta verifikasi Street View yang boleh mengimpornya; agen dan asisten tidak pernah (`test/hints-not-for-ai.test.ts`) |
| `src/routes` | Route Fastify, satu berkas `<domain>-route.ts` per kelompok (ADR-0060): path, skema Zod, rate limit per klien, dan handler yang dipasang. Handler dan service ada di folder domainnya. `health-route.ts` tanpa handler karena hanya satu jawaban tetap |
| `scripts` | Skrip pendukung, mis. pembuat `docs/openapi.json`, dan pengambil data basis pengetahuan di `scripts/pengetahuan/` |
| `test` | Tes Vitest dengan `app.inject`; tes database memakai PGlite + PostGIS di dalam proses |
| `docs` | Diagram ini dan API spec |
