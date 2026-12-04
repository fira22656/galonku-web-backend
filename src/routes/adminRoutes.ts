import { Router } from 'express';
import { db } from '../config/db.js';
import { authenticateToken, isAdmin } from '../middleware/auth.js';

const router = Router();

// GET /api/admin/dashboard-stats -> Statistik Utama, Grafik 7 Hari & Laporan Keuangan Hari Ini
router.get('/dashboard-stats', authenticateToken, isAdmin, async (_req, res) => {
  try {
    const [totalIncome]: any = await db.query(
      "SELECT COALESCE(SUM(totalAmount), 0) AS total FROM `order` WHERE status = 'SELESAI'"
    );
    const [todayIncome]: any = await db.query(
      "SELECT COALESCE(SUM(totalAmount), 0) AS total, COUNT(*) AS count FROM `order` WHERE DATE(createdAt) = CURDATE() AND status != 'DIBATALKAN'"
    );
    const [orderRows]: any = await db.query('SELECT COUNT(*) AS total FROM `order`');
    const [productRows]: any = await db.query('SELECT COUNT(*) AS total FROM product');
    const [courierRows]: any = await db.query(
      "SELECT COUNT(*) AS available FROM couriers WHERE status = 'AVAILABLE'"
    );

    // Data Grafik Penjualan 7 Hari Terakhir
    const [dailyChart]: any = await db.query(`
      SELECT 
        DATE_FORMAT(createdAt, '%Y-%m-%d') AS tanggal,
        COUNT(*) AS jumlahPesanan,
        COALESCE(SUM(totalAmount), 0) AS pendapatan
      FROM \`order\`
      WHERE createdAt >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
        AND status != 'DIBATALKAN'
      GROUP BY DATE_FORMAT(createdAt, '%Y-%m-%d')
      ORDER BY tanggal ASC
    `);

    // Produk Best Seller
    const [bestSellers]: any = await db.query(`
      SELECT p.id, p.name, p.price, p.stock, COALESCE(SUM(oi.quantity), 0) AS totalTerjual
      FROM product p
      LEFT JOIN orderitem oi ON p.id = oi.productId
      GROUP BY p.id
      ORDER BY totalTerjual DESC
      LIMIT 5
    `);

    res.json({
      success: true,
      data: {
        totalPendapatan: Number(totalIncome[0]?.total || 0),
        pendapatanHariIni: Number(todayIncome[0]?.total || 0),
        pesananHariIni: Number(todayIncome[0]?.count || 0),
        totalPesanan: Number(orderRows[0]?.total || 0),
        totalProduk: Number(productRows[0]?.total || 0),
        kurirTersedia: Number(courierRows[0]?.available || 0),
        grafikHarian: dailyChart,
        bestSellers,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil statistik dashboard', error: error.message });
  }
});

// GET /api/admin/financial-report -> Laporan Keuangan Hari Ini & Detail Transaksi
router.get('/financial-report', authenticateToken, isAdmin, async (req, res) => {
  try {
    const dateFilter = (req.query.date as string) || new Date().toISOString().slice(0, 10);

    const [summary]: any = await db.query(
      `SELECT 
         COUNT(*) AS totalTransaksi,
         COALESCE(SUM(totalAmount), 0) AS totalPemasukan,
         COALESCE(SUM(CASE WHEN paymentMethod = 'cod' THEN totalAmount ELSE 0 END), 0) AS pemasukanCod,
         COALESCE(SUM(CASE WHEN paymentMethod != 'cod' THEN totalAmount ELSE 0 END), 0) AS pemasukanNonTunai
       FROM \`order\`
       WHERE DATE(createdAt) = ? AND status != 'DIBATALKAN'`,
      [dateFilter]
    );

    const [transactions]: any = await db.query(
      `SELECT o.id, o.totalAmount, o.paymentMethod, o.paymentStatus, o.status, o.createdAt, u.name AS customerName
       FROM \`order\` o
       LEFT JOIN user u ON o.userId = u.id
       WHERE DATE(o.createdAt) = ?
       ORDER BY o.createdAt DESC`,
      [dateFilter]
    );

    res.json({
      success: true,
      date: dateFilter,
      summary: summary[0],
      transactions,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil laporan keuangan', error: error.message });
  }
});

export default router;