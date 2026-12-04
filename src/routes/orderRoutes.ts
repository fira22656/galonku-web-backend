import { Router, Response } from 'express';
// @ts-ignore
import midtransClient from 'midtrans-client';
import { authenticateToken, isAdmin, AuthRequest } from '../middleware/auth.js';
import {
  createOrder,
  saveMidtransPaymentInfo,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  deleteOrder,
} from '../services/orderService.js';
import { db } from '../config/db.js';

const router = Router();

const coreApi = new midtransClient.CoreApi({
  isProduction: false,
  serverKey: process.env.MIDTRANS_SERVER_KEY || '',
  clientKey: process.env.MIDTRANS_CLIENT_KEY || '',
});

// POST /api/orders -> Buat pesanan + Midtrans (COD / QRIS / BCA VA / GoPay)
router.post('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const {
      items,
      delivery_address,
      delivery_method,
      notes,
      payment_method,
      customer_name,
      customer_email,
    } = req.body;

    if (!userId) {
      return res.status(401).json({ success: false, message: 'User tidak terautentikasi' });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Item pesanan tidak boleh kosong' });
    }

    const method = (payment_method || 'cod').toLowerCase();
    const result = await createOrder(
      userId,
      items,
      delivery_address,
      notes,
      method,
      delivery_method || 'DELIVERY'
    );
    const midtransOrderId = `GALONKU-${result.orderId}-${Date.now()}`;
    let paymentInfo: any = { method };

    if (method === 'bca_va' && process.env.MIDTRANS_SERVER_KEY) {
      const chargeRes = await coreApi.charge({
        payment_type: 'bank_transfer',
        transaction_details: { order_id: midtransOrderId, gross_amount: result.totalAmount },
        bank_transfer: { bank: 'bca' },
        customer_details: {
          first_name: customer_name || 'Pelanggan GalonKu',
          email: customer_email || 'customer@galonku.id',
        },
      });
      paymentInfo = {
        method: 'bca_va',
        midtransOrderId,
        vaNumber: chargeRes.va_numbers?.[0]?.va_number || '',
        transactionStatus: chargeRes.transaction_status,
      };
      await saveMidtransPaymentInfo(result.orderId, midtransOrderId, paymentInfo);
    } else if (method === 'gopay' && process.env.MIDTRANS_SERVER_KEY) {
      const chargeRes = await coreApi.charge({
        payment_type: 'gopay',
        transaction_details: { order_id: midtransOrderId, gross_amount: result.totalAmount },
        customer_details: {
          first_name: customer_name || 'Pelanggan GalonKu',
          email: customer_email || 'customer@galonku.id',
        },
      });
      const qrAction = chargeRes.actions?.find((a: any) => a.name === 'generate-qr-code');
      const deeplinkAction = chargeRes.actions?.find((a: any) => a.name === 'deeplink-redirect');
      paymentInfo = {
        method: 'gopay',
        midtransOrderId,
        qrUrl: qrAction?.url || '',
        deeplinkUrl: deeplinkAction?.url || '',
        transactionStatus: chargeRes.transaction_status,
      };
      await saveMidtransPaymentInfo(result.orderId, midtransOrderId, paymentInfo);
    } else if (method === 'qris' && process.env.MIDTRANS_SERVER_KEY) {
      const chargeRes = await coreApi.charge({
        payment_type: 'qris',
        transaction_details: { order_id: midtransOrderId, gross_amount: result.totalAmount },
        qris: { acquirer: 'gopay' },
        customer_details: {
          first_name: customer_name || 'Pelanggan GalonKu',
          email: customer_email || 'customer@galonku.id',
        },
      });
      const qrAction = chargeRes.actions?.find((a: any) => a.name === 'generate-qr-code');
      paymentInfo = {
        method: 'qris',
        midtransOrderId,
        qrUrl: qrAction?.url || '',
        qrString: chargeRes.qr_string || '',
        transactionStatus: chargeRes.transaction_status,
      };
      await saveMidtransPaymentInfo(result.orderId, midtransOrderId, paymentInfo);
    }

    res.status(201).json({
      success: true,
      message: 'Pesanan berhasil dibuat',
      data: { ...result, payment: paymentInfo },
    });
  } catch (error: any) {
    console.error('Error createOrder:', error);
    res.status(500).json({ success: false, message: 'Gagal membuat pesanan', error: error.message });
  }
});

// GET /api/orders/payment-status/:midtransOrderId
router.get('/payment-status/:midtransOrderId', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const midtransOrderId = String(req.params.midtransOrderId);
    const statusRes = await (coreApi as any).transaction.status(midtransOrderId);
    const txStatus = statusRes.transaction_status;

    if (txStatus === 'settlement' || txStatus === 'capture') {
      const parts = midtransOrderId.split('-');
      const dbOrderId = Number(parts[1]);
      if (!isNaN(dbOrderId)) {
        await updateOrderStatus(dbOrderId, 'DIPROSES', 'PAID');
      }
    }

    res.json({ success: true, status: txStatus, data: statusRes });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal cek status pembayaran', error: error.message });
  }
});

// GET /api/orders -> Riwayat pesanan user
router.get('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const [orders]: any = await db.query(
      `SELECT o.*, c.name AS courierName, c.phone AS courierPhone 
       FROM \`order\` o 
       LEFT JOIN couriers c ON o.courierId = c.id 
       WHERE o.userId = ? ORDER BY o.createdAt DESC`,
      [userId]
    );
    res.json({ success: true, data: orders });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil riwayat pesanan', error: error.message });
  }
});

router.get('/manage/all', authenticateToken, isAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const status = req.query.status as string | undefined;
    const orders = await getAllOrders(status);
    res.json({ success: true, data: orders });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil semua pesanan', error: error.message });
  }
});

router.get('/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const orderId = Number(req.params.id);
    const order = await getOrderById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Pesanan tidak ditemukan' });
    }
    res.json({ success: true, data: order });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengambil detail pesanan', error: error.message });
  }
});

router.patch('/:id/status', authenticateToken, isAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const orderId = Number(req.params.id);
    const { status } = req.body;
    const allowedStatus = ['PENDING', 'DIPROSES', 'DIANTAR', 'SELESAI', 'DIBATALKAN'];

    if (!status || !allowedStatus.includes(status.toUpperCase())) {
      return res.status(400).json({
        success: false,
        message: `Status tidak valid. Pilih: ${allowedStatus.join(', ')}`,
      });
    }

    const updated = await updateOrderStatus(orderId, status.toUpperCase());
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Pesanan tidak ditemukan' });
    }

    res.json({ success: true, message: `Status pesanan berhasil diubah menjadi ${status.toUpperCase()}` });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal mengubah status pesanan', error: error.message });
  }
});

router.delete('/:id', authenticateToken, isAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const orderId = Number(req.params.id);
    const deleted = await deleteOrder(orderId);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Pesanan tidak ditemukan' });
    }
    res.json({ success: true, message: 'Pesanan berhasil dihapus' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal menghapus pesanan', error: error.message });
  }
});

export default router;