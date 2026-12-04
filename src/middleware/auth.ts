import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../config/db.js';

export interface AuthRequest extends Request {
  user?: any;
  file?: Express.Multer.File;
}

export const authenticateToken = (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ success: false, message: 'Akses ditolak, token tidak ditemukan' });
  }

  jwt.verify(token, process.env.JWT_SECRET || 'secret_galonku', (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Token tidak valid atau kedaluwarsa' });
    }
    req.user = user;
    next();
  });
};

export const isAdmin = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User tidak terautentikasi' });
    }

    const [rows]: any = await db.query('SELECT role FROM `user` WHERE id = ?', [userId]);
    const role = rows[0]?.role?.toUpperCase();

    if (role !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'Akses khusus Admin!' });
    }

    next();
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Gagal memverifikasi role admin', error: error.message });
  }
};