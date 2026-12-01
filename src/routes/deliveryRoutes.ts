import { Router, Request, Response } from 'express';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    data: [
      {
        code: 'dropoff',
        title: 'Drop Off (Diantar Kurir)',
        subtitle:
          'Kurir GalonKu akan mengantar langsung sampai depan pintu kamar atau rumah Anda.',
        shippingFee: 0,
        originalFee: 5000,
        etaLabel: '15-30 Mnt',
        badgeLabel: 'Paling Praktis',
      },
      {
        code: 'pickup',
        title: 'Pick Up (Ambil Sendiri)',
        subtitle:
          'Ambil langsung galon di depot resmi GalonKu terdekat dari lokasi Anda kapan saja.',
        shippingFee: 0,
        etaLabel: 'Siap 10 Mnt',
        badgeLabel: '',
        depotInfo: 'Depot Kebayoran (450m)',
      },
    ],
  });
});

export default router;