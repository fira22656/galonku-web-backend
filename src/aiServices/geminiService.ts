import { GoogleGenerativeAI } from '@google/generative-ai';
import fs from 'fs';
import { db } from '../config/db.js';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

// 1. Chatbot Pelanggan GalonKu (Adaptif: Teks Biasa vs Kartu Rekomendasi/Pesanan Cepat)
export const chatWithGalonAI = async (userId: number, message: string) => {
  const [products]: any = await db.query('SELECT id, name, price, stock FROM product');
  const productList = products
    .map((p: any) => `- ID:${p.id} | ${p.name}: Rp${Number(p.price)} (Stok: ${p.stock})`)
    .join('\n');

  const systemGuide = `
Kamu adalah "GalonKu AI Assistant", asisten virtual aplikasi pemesanan air galon GalonKu.

[DAFTAR PRODUK DI DATABASE]
${productList || '- ID:1 | Galon Aqua 19L: Rp20000 (Stok: 50)'}

[PANDUAN INFO TOKO GALONKU]
1. Jam Operasional: Setiap hari pukul 07.00 - 21.00 WIB.
2. Metode Pembayaran: BCA Virtual Account, GoPay, dan Bayar di Tempat (COD).
3. Estimasi Pengantaran: Kurir lapangan mengantar dalam waktu 25 - 45 menit setelah pesanan diproses.
4. Tukar Galon: Siapkan galon kosong di depan rumah untuk ditukar saat kurir tiba.
5. Estimasi Kebutuhan Air: 1 orang dewasa butuh sekitar 1 galon (19L) per minggu.

[ATURAN FORMAT JAWABAN - WAJIB JSON VALID TANPA MARKDOWN]
Balas HANYA dengan JSON murni dengan struktur berikut:
{
  "type": "TEXT" atau "ORDER_CARD",
  "reply": "jawaban ramah bahasa Indonesia sesuai pertanyaan user",
  "orderCard": null atau {
    "productId": angka_id_produk_dari_daftar,
    "productName": "nama produk",
    "quantity": angka_jumlah_galon,
    "unitPrice": angka_harga_satuan,
    "subtotal": angka_subtotal,
    "deliveryFee": 5000,
    "total": angka_subtotal_plus_5000,
    "deliveryAddress": "alamat yang disebut user atau null",
    "estimatedTime": "25-35 menit"
  }
}

KAPAN MENGGUNAKAN "TEXT" vs "ORDER_CARD":
- Gunakan "type": "TEXT" dan "orderCard": null jika user hanya bertanya informasi umum (jam buka, metode bayar, estimasi kurir, cara pesan, keluhan). JANGAN rekomendasikan produk kalau tidak ditanya!
- Gunakan "type": "ORDER_CARD" dan isi objek "orderCard" HANYA jika user ingin memesan galon, meminta rekomendasi produk galon, atau menanyakan kebutuhan galon untuk beberapa orang/hari.
`;

  const model = genAI.getGenerativeModel({
    model: 'gemini-3.5-flash-lite',
    systemInstruction: systemGuide,
  });

  const result = await model.generateContent(message);
  const rawText = result.response.text().replace(/```json|```/g, '').trim();

  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = { type: 'TEXT', reply: rawText, orderCard: null };
  }

  await db.query(
    'INSERT INTO ailog (userId, type, prompt, response, createdAt) VALUES (?, "CHATBOT", ?, ?, NOW())',
    [userId, message, JSON.stringify(parsed)]
  );

  return parsed;
};

// 2. Scan Foto Galon
export const processGalonImage = async (userId: number, imagePath: string) => {
  const model = genAI.getGenerativeModel({ model: 'gemini-3.5-flash-lite' });
  const imageBuffer = fs.readFileSync(imagePath);

  const prompt = `Analisis foto galon air ini. Balas HANYA dalam format JSON valid tanpa markdown:
{"brand": "nama merek galon atau Tidak Diketahui", "condition": "Layak / Rusak / Kosong", "notes": "penjelasan singkat"}`;

  const result = await model.generateContent([
    prompt,
    {
      inlineData: {
        data: imageBuffer.toString('base64'),
        mimeType: 'image/jpeg',
      },
    },
  ]);

  const rawText = result.response.text().replace(/```json|```/g, '').trim();
  let aiResult: any;
  try {
    aiResult = JSON.parse(rawText);
  } catch {
    aiResult = { brand: 'Terdeteksi', condition: 'Baik', notes: rawText };
  }

  await db.query(
    'INSERT INTO ailog (userId, type, response, imagePath, createdAt) VALUES (?, "SCAN", ?, ?, NOW())',
    [userId, JSON.stringify(aiResult), imagePath]
  );

  return aiResult;
};