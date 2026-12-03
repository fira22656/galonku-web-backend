import { Router, Response } from 'express';
import { db } from '../config/db.js';
import { authenticateToken, isAdmin, AuthRequest } from '../middleware/auth.js';

const router = Router();

// 1. GET /api/couriers -> Ambil semua profil kurir + orderan yang sedang diantar (jika BUSY)
router.get('/', authenticateToken, async (_req: AuthRequest, res: Response) => {
  try {
    const [couriers]: any = await db.query('SELECT * FROM couriers ORDER BY id ASC');

    // Ambil pengantaran yang sedang berjalan (ONGOING) beserta detail order & pembeli
    const [activeDeliveries]: any = await db.query(`
      SELECT 
        cd.id AS deliveryId,
        cd.courierId,
        cd.orderId,
        cd.assignedAt,
        o.totalAmount,
        o.deliveryAddress,
        o.notes,
        o.status AS orderStatus,
        u.name AS customerName,
        u.phone AS customerPhone
      FROM courier_deliveries cd
      JOIN \`order\` o ON cd.orderId = o.id
      LEFT JOIN user u ON o.userId = u.id
      WHERE cd.status = 'ONGOING'
    `);

    const formatted = couriers.map((c: any) => {
      const currentTask = activeDeliveries.find((d: any) => d.courierId === c.id) || null;
      const cleanPhone = (c.phone || '').replace(/[^0-9]/g, '');
      const waMessage = currentTask
        ? encodeURIComponent(
            `Halo ${c.name}, tolong antar Pesanan #${currentTask.orderId} ke alamat: ${currentTask.deliveryAddress || 'Sesuai aplikasi'}. Terima kasih!`
          )
        : encodeURIComponent(`Halo ${c.name}, silakan bersiap di depo GalonKu.`);

      return {
        ...c,
        activeOrder: currentTask,
        whatsappUrl: `https://wa.me/${cleanPhone}?text=${waMessage}`,
      };
    });

    res.json({ success: true, data: formatted });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil data kurir', error: error.message });
  }
});

// 2. GET /api/couriers/unassigned-orders -> Daftar orderan masuk yang BELUM ditugaskan ke kurir
router.get('/unassigned-orders', authenticateToken, isAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const [orders]: any = await db.query(`
      SELECT 
        o.*,
        u.name AS customerName,
        u.email AS customerEmail
      FROM \`order\` o
      LEFT JOIN user u ON o.userId = u.id
      WHERE o.courierId IS NULL 
        AND o.status IN ('PENDING', 'DIPROSES')
      ORDER BY o.createdAt ASC
    `);

    res.json({ success: true, data: orders });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil orderan belum ditugaskan', error: error.message });
  }
});

// 3. POST /api/couriers/:id/assign -> Admin klik "Tugaskan Kurir" dan memilih 1 orderId
router.post('/:id/assign', authenticateToken, isAdmin, async (req: AuthRequest, res: Response) => {
  const courierId = Number(req.params.id);
  const { orderId } = req.body;

  if (!orderId) {
    return res.status(400).json({ success: false, message: 'orderId wajib dipilih!' });
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    // Cek kurir
    const [couriers]: any = await connection.query('SELECT * FROM couriers WHERE id = ?', [courierId]);
    if (couriers.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Kurir tidak ditemukan' });
    }
    if (couriers[0].status !== 'AVAILABLE') {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Kurir sedang bertugas (BUSY) atau tidak aktif' });
    }

    // Cek order
    const [orders]: any = await connection.query('SELECT * FROM `order` WHERE id = ?', [orderId]);
    if (orders.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Pesanan tidak ditemukan' });
    }
    if (orders[0].courierId) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Pesanan ini sudah ditugaskan ke kurir lain' });
    }

    // Update kurir jadi BUSY
    await connection.query("UPDATE couriers SET status = 'BUSY' WHERE id = ?", [courierId]);

    // Update order jadi DIANTAR & simpan courierId
    await connection.query(
      "UPDATE `order` SET courierId = ?, status = 'DIANTAR' WHERE id = ?",
      [courierId, orderId]
    );

    // Catat ke riwayat pengantaran (ONGOING)
    await connection.query(
      "INSERT INTO courier_deliveries (courierId, orderId, assignedAt, status) VALUES (?, ?, NOW(), 'ONGOING')",
      [courierId, orderId]
    );

    await connection.commit();
    res.json({
      success: true,
      message: `Kurir ${couriers[0].name} berhasil ditugaskan untuk Pesanan #${orderId}`,
    });
  } catch (error: any) {
    await connection.rollback();
    res.status(500).json({ success: false, message: 'Gagal menugaskan kurir', error: error.message });
  } finally {
    connection.release();
  }
});

// 4. POST /api/couriers/:id/complete -> Admin klik "Selesai" saat kurir kembali ke depo
router.post('/:id/complete', authenticateToken, isAdmin, async (req: AuthRequest, res: Response) => {
  const courierId = Number(req.params.id);
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    // Cari pengantaran ONGOING milik kurir ini
    const [deliveries]: any = await connection.query(
      "SELECT * FROM courier_deliveries WHERE courierId = ? AND status = 'ONGOING' ORDER BY id DESC LIMIT 1",
      [courierId]
    );

    if (deliveries.length === 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Kurir ini tidak memiliki tugas aktif' });
    }

    const activeDelivery = deliveries[0];

    // 1. Tandai riwayat pengantaran COMPLETED
    await connection.query(
      "UPDATE courier_deliveries SET status = 'COMPLETED', completedAt = NOW() WHERE id = ?",
      [activeDelivery.id]
    );

    // 2. Tandai order SELESAI (dan lunas jika COD)
    await connection.query(
      "UPDATE `order` SET status = 'SELESAI', paymentStatus = IF(paymentMethod = 'cod', 'PAID', paymentStatus) WHERE id = ?",
      [activeDelivery.orderId]
    );

    // 3. Kembalikan status kurir jadi AVAILABLE & tambah totalDeliveries +1 (misal 7 -> 8)
    await connection.query(
      "UPDATE couriers SET status = 'AVAILABLE', totalDeliveries = totalDeliveries + 1 WHERE id = ?",
      [courierId]
    );

    const [updatedCourier]: any = await connection.query('SELECT * FROM couriers WHERE id = ?', [courierId]);

    await connection.commit();
    res.json({
      success: true,
      message: `Pengantaran selesai! Total pengantaran ${updatedCourier[0].name} sekarang: ${updatedCourier[0].totalDeliveries}`,
      data: updatedCourier[0],
    });
  } catch (error: any) {
    await connection.rollback();
    res.status(500).json({ success: false, message: 'Gagal menyelesaikan pengantaran', error: error.message });
  } finally {
    connection.release();
  }
});

// 5. GET /api/couriers/:id/history -> Riwayat pengantaran per kurir
router.get('/:id/history', authenticateToken, isAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const courierId = Number(req.params.id);
    const [history]: any = await db.query(
      `
      SELECT 
        cd.*,
        o.totalAmount,
        o.deliveryAddress,
        u.name AS customerName
      FROM courier_deliveries cd
      JOIN \`order\` o ON cd.orderId = o.id
      LEFT JOIN user u ON o.userId = u.id
      WHERE cd.courierId = ?
      ORDER BY cd.assignedAt DESC
      `,
      [courierId]
    );

    res.json({ success: true, data: history });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil riwayat kurir', error: error.message });
  }
});

// 6. POST /api/couriers -> Admin tambah kurir baru (opsional)
router.post('/', authenticateToken, isAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, phone, vehiclePlate } = req.body;
    if (!name || !phone) {
      return res.status(400).json({ success: false, message: 'Nama dan nomor HP kurir wajib diisi' });
    }
    const [result]: any = await db.query(
      'INSERT INTO couriers (name, phone, vehiclePlate) VALUES (?, ?, ?)',
      [name, phone, vehiclePlate || null]
    );
    res.status(201).json({ success: true, message: 'Kurir berhasil ditambahkan', id: result.insertId });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal menambahkan kurir', error: error.message });
  }
});

export default router;